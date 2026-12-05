# 参与贡献

欢迎提 Issue 和 Pull Request：bug、和官方规则不一致的地方、新干员的战斗逻辑、翻译、文档都可以。动手之前先看一眼
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)（代码地图：哪个规则在哪个文件）。English summary at the end.

## 1. 准备环境

需要 Node.js 22 或 24（CI 在这两个版本上跑）。

```bash
git clone https://github.com/sganggs/Stronghold-Protocol.git
cd Stronghold-Protocol
npm install        # postinstall 把 pixi / preact / three 复制到 public/vendor
npm run setup      # 下载美术 / 音频（只跑测试可以不下载，缺素材的用例会自动跳过）
npm run dev        # 启动服务器（node --watch，改了服务器代码自动重启）：http://localhost:3000
```

`npm run doctor` 检查 Node 版本、素材、端口。官方数据表由 `tools/build-data.mjs` 下载到 `.cache/gamedata/`，改数据时才需要。

## 2. 运行测试

只跑和改动相关的测试，提交 PR 前再跑一次全部：

```bash
node --test test/content/op_siege.test.js                        # 一个文件
node --test --test-name-pattern="S3" test/content/op_siege.test.js  # 文件里的部分用例
npm test                                                         # 全部（需要浏览器 / 素材的用例自动跳过；不带文件的 node --test 还会跑 test/ 下的辅助模块和夹具）
npm run golden                                                   # 黄金结果：整套固定种子的战斗和对局
GOLDEN_FULL=1 node --test test/golden.test.js                    # 同上，node:test 形式
npm run golden:update                                            # 有意改变玩法时重新生成
npm run lint && npm run check:imports && npm run typecheck       # 代码检查、导入边界、类型
```

提交 PR 前可以一条命令跑一遍 GitHub CI（`.github/workflows/ci.yml`）的 test、node22 守卫和 tooling 检查：`npm run ci`（或 `node tools/ci.mjs`）。
依次是 setup 检查、`npm test`、服务器冒烟测试（在空闲端口启动、请求 `/healthz` 和首页、运行 doctor，然后关掉）、CI 守卫、lint、导入边界、
类型；第一步失败就停下并打印每步结果和耗时。`--keep-going` 失败后继续，`--only lint,test` 只跑指定步骤，`--list` 列出步骤。
不包含 `npm ci`（依赖请自己装），也不跑 Node 版本 × 系统的矩阵。
全量 Golden 在独立的 Ubuntu / Node 24 job 中运行，本地另跑 `npm run golden`。发现差异直接失败并列出场景和字段，CI 不更新期望结果。

另有独立检查 `local-extract (Python 3.8 syntax)`（`.github/workflows/local-extract-python.yml`）：用 setup 接受的最低 Python 3.8 执行 `python -m compileall -q -f tools/local-extract`，不安装提取依赖、不需要官方素材。

`ci-shards.json` 是把 `npm test` 的全量切成 4 片的权重表，每个测试文件恰好属于一片，按测到的耗时均衡：`npm run shards -- --check`
打印每片的负载和偏差，`--print 0` 列出某片的文件，`--run 0` 只跑那一片。新增测试文件不用重新测量，按默认权重落进最轻的一片；
一个文件明显变慢之后用 `node tools/ci-shards.mjs --write --timings report.xml` 重新计权（report 由
`node --test --test-reporter=junit --test-reporter-destination=report.xml …` 生成）。`test/ci-shards.test.js` 守着
「每个文件恰好一片」和「偏差不超过 1.3×」。权重来源、超时口径与测量上的坑见 [docs/CI.md](docs/CI.md)。

CI 测试矩阵为 Ubuntu/Windows × Node 24 × 四片（8 个任务）；（fork）线上服务器升级前，临时的 Node 22 任务只跑 `test:guards` 和插件沙箱测试。本地 `npm run ci` 的测试步骤清掉继承的 `SHARD`/`JUNIT`，仍跑全量；`SHARD=2 npm test` 可手动复现一片。

CI 分两档（GitHub #43）。完整档：推送到 dev-0.2、合入 dev-0.2 的 PR，跑全部测试，每种系统 × Node 组合分 3 个运行器
（`node tools/test-tier.mjs --shard k/3`），汇总成 `full CI` 检查。快速档：合入其他分支（`mini/*` 分支、叠放 PR 的下层分支）的 PR，一个 Ubuntu 运行器，
跳过 `tools/test-tier.mjs` 里 `SLOW_TEST_FILES` 列出的耗时文件（`npm run test:quick`），汇总成 `quick CI` 检查；
这些分支之后以自己的 PR 合入 dev-0.2，那时跑完整档。本地 `npm run ci -- --quick` 跑快速档。

浏览器测试默认不跑，需要本机 Chrome（路径不标准时设置 `CHROME_PATH`），用环境变量打开：

```bash
SP_E2E=1 node --test test/ui/mock.e2e.test.js                    # 界面端到端（不需要素材）
SP_REAL_E2E=1 node --test test/ui/real.e2e.test.js               # 真实对局（需要已下载的素材）
RENDER_E2E=1 node --test 'test/render/*.browser.test.js'         # 渲染
SIM_E2E=1 node --test 'test/sim/*.browser.test.js'               # 浏览器里的战斗模拟
npm run test:browser                                             # 全部浏览器测试，最慢的先跑（--gate：修复用的快速子集；--list：只列文件）
RENDER_E2E=1 npm run test:perf                                   # 帧率与每帧耗时门槛：单独运行（全部浏览器测试里不检查）；不设 RENDER_E2E 时只跑模拟测速和人机备战的 CPU 上限
```

多个浏览器测试同时在一台机器上跑时，按"车道"计算：每个同时运行的测试文件占一个车道，启动真实服务器或同时驱动两名玩家浏览器的文件占两个（`node tools/browser-suite.mjs --slots <文件>` 输出 1 或 2）。车道总数不要超过这台机器实测能承受的数量：在 8 核台式机上是 2（3 条车道时，渲染测试慢了约四分之一，脚本插件的 5 秒预检超时）。

某个浏览器测试失败时，先用 `node tools/test-repro.mjs <文件> --test "<测试名>"` 在一两分钟内复现，不要整个文件反复跑：它把这条测试单独跑 N 次（`--runs`，默认 5），再在文件里排在它前面的测试之后各跑 N 次（`--before "<测试名>"` 指定，`--orders` 取前面的全部），用的是同一个文件进程（文件自己的 before 钩子、服务器和浏览器，顺序和整文件运行时一样，只是跳过中间的测试）。单独通过不能证明是机器负载：前一条测试留下的状态（缓存、页面、全局变量）只有按同样顺序才会出现。`--cpu 4` 让 Chrome 的 CPU 慢四倍来模拟负载；Chrome 默认加上 `tools/perfbench.mjs` 的 GPU 参数（`--own-flags` 只用文件自己的参数，和 `npm run test:browser` 一样）。结果是一张表（情形 / 次数 / 通过 / 失败 / 第一次失败的信息），每次运行的 spec 输出、页面控制台和失败时的截图放在 `test/e2e/out/repro/`；有失败时退出码非 0。`--list` 列出文件里的测试。设置 `SP_LANE_DIR`（车道锁所在的文件夹）时它占 `fix-browser-3.lock`（两车道的文件再占 `fix-browser-2.lock`），`perf-quiet` 存在时等待。

每次运行（`test-repro`、`npm run test:browser`，以及任何带 JUnit 文件的 `node --test` 运行：`node tools/test-repro.mjs --report <junit.xml>`）之后都有一张失败报告和 `failures.json`：每条失败的测试写明文件、完整测试名、第一行错误、它从文件开始算起第几秒开始（有钩子记录时是准确值，只有 JUnit 时是前面测试时间之和，标 ≈）、它自己跑了多久、整个文件的总时间、文件里在它之前跑过的测试，以及截图和控制台。`tools/browser-suite.json` 也保存每条测试的时间（`--weigh`），运行前按所选的测试算出预计时间，运行后打印实际时间。`--rerun-failed <failures.json>` 只重跑失败的测试：先单独跑；单独通过就说明“依赖前面的测试”，再只在它之前实际跑过的那些测试之后跑一次；开跑前先打印要花的时间。`--changed <git 范围>`（`HEAD` 表示工作区相对 HEAD）只跑改动可能影响的测试：测试文件里改的是哪个 `test()` 就跑哪个；改的是辅助函数或常量，就跑实际执行过改动那几行（或用到那个名字）的测试；改的是页面代码（`public/js`、CSS）或进程内服务器的代码，就跑覆盖率图里用到改动那几行（CSS 是匹配到改动的规则）的测试。（fork）覆盖率图由浏览器测试套件记录（`npm run test:browser`，除非加 `--no-coverage`）；`test-repro` 只在加 `--coverage` 时记录（测试进程按代码块、页面脚本按函数、样式按匹配的规则，以及页面请求过的其他仓库文件）。它存放在 `test/e2e/out/coverage/`，设置 `SP_COVERAGE_DIR` 时放在那里（所有工作目录共用一份），每个文件上限 16 MB、总共 400 MB（`SP_COVERAGE_CAP_MB`），超出时先删除记录时间最早的图。测试导入的工具或脚本按行定位，和辅助文件一样；数据文件、语言包或开发页面按页面请求过它的测试定位（进程内服务器启动时读取的游戏数据：整文件运行）；文档、计时表和提取器的 Python 什么也不启动；其他文件（package 文件等）让所有候选文件整文件运行。还没有覆盖记录的文件、记录早于请求记录功能的文件、改了 before / after 钩子等公共准备、或者启动独立服务器进程的文件，都会说明原因并整文件运行。从不悄悄跳过。`--budget K` 给每条有测量时间的测试设超时 max(下限, K × 测量时间)（`--budget-floor`，默认 20 秒）；超时在报告里写成“stopped by budget after N s (expected M s)”，和真正的失败分开。

真实服务器的浏览器测试不必按游戏计时器的速度等待：`startRealServer({ fast })` 启动的测试服务器（`test/e2e/fastServer.mjs`）接受两种只供测试工具使用的控制（`test/e2e/harnessControl.mjs`，经测试进程的 IPC 通道，任何网络连接都够不到）：`srv.endPhase(房间码, 阶段)` 让当前有时限的阶段立刻到时（走的就是到时的那个回调），`srv.hold(房间码)` / `srv.release(房间码)` 冻结 / 恢复正在进行的战斗（服务器和页面的战斗时钟一起停，和单人暂停是同一条路径，但不显示「暂停中」）。在检查之间结束固定的过场阶段，在战斗中检查时先冻结，就可以把 `combatSpeed` 调高。正式服务器（`server/index.js`）不加载它们（`test/match/harness-control.test.js`）。同盟流程的四段真实服务器测试拆成 `test/e2e/coop-{facing,coop,solo,result}.e2e.test.js` 四个文件，可以并行跑。

无头 Chrome 默认就用真实 GPU，不要在测试里写死某个平台的图形参数（Windows 上的 `--use-angle=metal` 会退回软件渲染）。需要指定时用 `tools/perfbench.mjs` 的 `gpuArgs()`，它在没有可用 GPU 的机器上也能拿到 WebGL；对用它启动的测试，设置 `SP_E2E_SOFTWARE_GL=1` 可强制软件渲染。`RENDER_E2E=1 node --test test/render/gpu-renderer.browser.test.js` 会打印实际使用的渲染器。

布局适配测试（语言 × 文字大小 × 界面大小 × 窗口或设备的矩阵）平时只跑固定的抽样：每种语言、每档文字大小、每个窗口和设备至少一次，任意两项的取值至少同测一次（每种语言和文字大小都新开页面的测试：每个取值一次，另加每种语言的特大），再加上风险组合（最小的手机配特大、最长的语言配特大）。`test/helpers/matrix.js` 会打印 `# matrix <名字>: …`，列出跑了哪些组合，失败可按原样重现（`SP_MATRIX_SEED=<n>` 换一组抽样）。开发周期结束时的完整浏览器测试设置 `SP_FULL_MATRIX=1`，跑全部组合。

改了模拟（`server/sim/`）之后，可以检查各浏览器算出的战斗和服务器是否仍然逐位一致：`node tools/sim-check.mjs`
在 Node 里记录黄金结果的整套战斗，然后在任意设备（包括手机）的浏览器里打开服务器的 `/dev/sim-check.html` 重放比较；
加 `--engines chromium,firefox,webkit` 直接在无界面的浏览器里跑（Firefox 和 WebKit 需要先装 playwright）。不一致时
页面指出首次检测到差异的区间，以及结果、抽样快照或已记录状态的差别。`--diff` 可定位导出的状态向量字段；仅快照或深层状态差异不保证能定位字段。
参考数据含运行代码、数据与场景内容指纹，修改后必须重新生成；空筛选、未完成或运行异常均不算通过。细节见 docs/SIM.md
「11. Tools」。

**黄金结果**（[test/golden/README.md](test/golden/README.md)）：只重构、不改玩法的提交不能改变
`test/golden/*.json`；有意改变玩法时运行 `npm run golden:update`，把新文件和改动放在同一个提交里，并在提交说明里写清
哪些场景变了、为什么。

## 3. 忠实原则

这是官方玩法的复刻，规则以官方为准：

- **出处**：官方数据表（`.cache/gamedata/excel/`：character_table、skill_table、uniequip_table / battle_equip_table、
  activity_table 的 act2autochess、enemy_database、关卡文件）和 [PRTS](https://prts.wiki/)（干员页、技能和天赋的「备注」、
  卫戍协议相关页面）。数值尽量取 blackboard，不要凭记忆写数字。官方实测的截图或录像也很有价值，请附在 Issue / PR 里。
- **查不到出处**的细节按最简单、最接近官方的方式实现，在代码注释和 PR 描述里标 `[ASSUMED]`。维护者拍板的写成
  “the owner's decision of YYYY-MM-DD”。有意和官方不同的规则只能由维护者决定，并写进设计文档（[docs/DESIGN.md](docs/DESIGN.md)
  是索引：现行规则在 `docs/design/`，各版本的修订与依据在 `docs/history/`）。
- **版权**：不要把技能描述、剧情等受版权保护的文本大段复制进代码、文档或 PR，引一小句并注明出处即可。不要提交任何游戏
  素材文件（`public/assets/` 已被 `.gitignore` 排除）。
- **数据**：不要手改 `data/*.json`。改 `tools/build-data.mjs`，用 `node tools/build-data.mjs --offline` 重新生成，再比较
  JSON，确认只变了想改的部分。

## 4. 提交与 PR

- 一个 PR 只做一件事；干员的 kit 一个 PR 只放一名，便于审阅。
- 提交信息一行写清改了什么（中文或英文都可以），相关的 Issue 写上编号，例如 `余 S2 casts with an enemy on its x-1 (#32)`。
  只写改动本身，不加 `Co-Authored-By:`、`Generated with …` 这类署名尾行（维护者的约定）。合并的 PR 会在 CHANGELOG
  里写明并致谢作者。
- PR 描述写：改了什么、为什么、出处（数据表字段、PRTS 链接）、`[ASSUMED]` 的地方、跑了哪些测试、黄金结果里哪些场景变了。
  界面改动附截图。
- 规则改了，相关文档一起改：`docs/design/` 里对应的规则（章节号与文件见 docs/DESIGN.md 的索引）、`docs/history/` 里当前版本的
  修订记录、docs/SIM.md、docs/META.md、docs/DATA.md 等。
  `test/docs-consistency.test.js` 固定了文档里的一些句子，改文档后跑一下。
- JavaScript 用两个空格缩进，不要引入 Tab。
- 战斗结算：内容代码调用 `battle` 上的操作（`dealDamage`、`dealElementDamage`、`dealHPLose`、`heal`、`healElement`），
  公共辅助函数只从 `server/sim/attack.js` 导入，不直接引用 `server/sim/attack/` 的内部文件（ESLint 会报错）。简短示例见
  [server/sim/AGENTS.md](server/sim/AGENTS.md)，阶段与钩子的完整约定见 docs/SIM.md §4。
- 代码和注释用英文；玩家文档（README、PLAYING、DEPLOY）用简体中文，技术文档用英文。界面上的文字写中文并用 `t('…')`
  包起来，英文放进 `public/i18n/en.json`（[docs/I18N.md](docs/I18N.md)）。
- 翻译成新的语言：一个语言就是 `public/i18n/` 里的一个文件，不用改代码。`node tools/i18n.mjs template <语言代码>` 生成骨架，
  翻译后用 `node tools/i18n.mjs check <语言代码>` 检查，步骤见 [docs/I18N.md](docs/I18N.md)「Adding a language」；语言包是
  内容包的第一种，格式见 [docs/PACKS.md](docs/PACKS.md)。
- 提交的代码以 GPL-3.0-or-later 发布。本项目坚持非商业，请不要加入广告、付费、打赏等任何变现功能。

## 5. 添加干员（自选编队）

自选编队里的每名 6★ 干员都需要一个自己的战斗文件（kit），写法见
[server/sim/content/kits/README.md](server/sim/content/kits/README.md) 的「How to add an operator (自选)」。简要步骤：

1. 数据已经生成好：`data/backups.json` 的 `units[charId]`（各形态的数值、技能、天赋、模组）和 `tokens`（召唤物）。
   先对照官方数据表和 PRTS 核对。
2. 新建 `server/sim/content/kits/ops/op-<codename>.js`（codename 是 charId 去掉 `char_<n>_`），默认导出只有一个键：charId。
3. 把文件名加进 `server/sim/content/kits/index.js` 的 `OPERATOR_KIT_FILES`，这名干员就能在自选编队里选了。
4. 写测试 `test/content/op_<codename>.test.js`（照 `test/content/op_siege.test.js` 的写法：每个形态、每个模组、每个技能），
   跑 `node --test test/content/kits_layout.test.js`，再 `npm run golden:update`（只应新增 `test/golden/diy.json` 的场景）。
5. PR 里逐项勾选 README 里的「Fidelity checklist」。

目前池子里的 71 名干员都已经有 kit；改进现有的 kit 也按同样的清单来。相关讨论见 GitHub issue #136。

---

## English summary

- **Setup**: Node.js 22 or 24; `npm install`, `npm run setup` (art and audio — optional for tests), `npm run dev`.
  The code map is [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- **Tests**: run the targeted files (`node --test <file>`, `--test-name-pattern`), then `npm test` and
  `npm run golden` before a pull request (a bare `node --test` also runs the helpers and fixtures under test/);
  `npm run lint`, `npm run check:imports`, `npm run typecheck`.
  `npm run ci` (or `node tools/ci.mjs`) runs the test and tooling checks of `.github/workflows/ci.yml` in one go and stops at the first
  failure (`--keep-going`, `--only <steps>`, `--list`); it does not run `npm ci`. CI has two tiers (GitHub #43): the
  full tier (pushes to dev-0.2, pull requests into dev-0.2: every test file over 4 shards per OS on Node 22, the Node 24 CI
  guards and the Golden job, the `full CI` check) and the quick tier (pull requests into any other branch — `mini/*`, a
  stack: one Ubuntu runner without `SLOW_TEST_FILES` of `tools/test-tier.mjs`, the `quick CI` check); `npm run ci --
  --quick` runs the quick tier locally. The full Golden corpus runs in a separate Ubuntu / Node 22 job; run `npm run
  golden` separately locally. Differences fail with scenario and field details; CI never updates expected results.
  Browser suites
  are opt-in: `SP_E2E=1`, `SP_REAL_E2E=1` (needs downloaded art), `RENDER_E2E=1`, `SIM_E2E=1` (a local Chrome,
  `CHROME_PATH`). `npm run test:browser` (tools/browser-suite.mjs) runs every browser file in one go, slowest first
  (`--gate` for a short smoke set, `--list` to print the order); the fps floors and per-frame budgets are checked only by
  `RENDER_E2E=1 npm run test:perf`, alone, since side by side Chrome's frame rate follows the machine's load (without
  `RENDER_E2E` it runs the sim speed benchmarks and the bot prep CPU guard of `test/match/bot-smarter.test.js`). When
  several browser runs share a machine, count lanes: one per test file running at once, two for a file that starts a real
  server or drives two players' browsers (`node tools/browser-suite.mjs --slots <file>` prints 1 or 2), and keep the total
  at what the machine was measured to take: 2 on an 8-core desktop (at 3, render tests ran about a quarter slower and a
  script plugin's 5 s preflight timed out).
  To reproduce a failing browser test, run `node tools/test-repro.mjs <file> --test "<name>"` instead of whole-file reruns:
  it runs that test alone N times (`--runs`, default 5), then N times right after each earlier test of the file you name
  (`--before "<name>"`, or `--orders` for all of them), in the file's own process (its before hooks, server and browser,
  in file order, minus the tests in between), and prints case / runs / pass / fail / first failure. Passing alone does
  not prove load: state an earlier test leaves behind (a warm cache, a page, a global) only shows in the same order.
  `--cpu 4` throttles Chrome's CPU to imitate load; Chrome gets the GPU flags of `tools/perfbench.mjs` unless
  `--own-flags` (the file's own flags only, as `npm run test:browser` starts it). Each run's spec output, page console
  and failure screenshots go to `test/e2e/out/repro/`; `--list` prints the file's tests. With `SP_LANE_DIR` (the lane
  locks' folder) it takes `fix-browser-3.lock` (plus `fix-browser-2.lock` for a two-lane file) and waits while
  `perf-quiet` exists.
  After every run (`test-repro`, `npm run test:browser`, and any `node --test` run's JUnit file through
  `node tools/test-repro.mjs --report <junit.xml>`) there is a failure table plus `failures.json`: per failed test its
  file, full name, first error line, when it started counted from the file's start (exact from the hook's records; from a
  JUnit file alone the sum of the tests before it, marked ≈), how long it ran, the file's total, the tests that ran before
  it in that file, and its screenshots and console. `tools/browser-suite.json` keeps per-test times too (`--weigh`): the
  expected time of a run is printed from exactly the selected tests before it starts, the actual time after it.
  `--rerun-failed <failures.json>` reruns only the failed tests: each alone first; one that passes alone is reported as
  depending on earlier tests and runs again after exactly the tests that ran before it; the cost is printed first.
  `--changed <git range>` (`HEAD`: the working tree against HEAD) runs only what a change can affect: a test file's
  edited `test()` blocks; for a helper or a constant, the tests that ran the changed lines (or a line using the name);
  for app code (`public/js`, CSS) and in-process server code, the tests whose recorded coverage used the changed lines
  (for CSS, matched the changed rule). (fork) The browser suite (`npm run test:browser`, unless `--no-coverage`) records
  that coverage map; `test-repro` records it only with `--coverage` (the test process by block, the pages' scripts by
  function, style sheets by matched rule, and every other repository file a page requested). It lives in
  `test/e2e/out/coverage/`, or in `SP_COVERAGE_DIR` (one map for every checkout), capped at 16 MB a file and 400 MB in
  all (`SP_COVERAGE_CAP_MB`); past the cap the maps recorded longest ago are removed. A tool or script a test imports is
  placed by line like a helper; a data file, language pack or dev page by the tests whose pages requested it (game data
  an in-process server read at start: the whole file); docs, timing tables and the extractor's Python start nothing; any
  other file (package files) runs every candidate file whole. A file with no record yet, a record made before requests
  were logged, a change to shared setup (a before / after hook) or a file that starts a separate server process runs
  whole, with the reason printed. Nothing is skipped silently. `--budget K` gives each test with a measured time the timeout max(floor, K x that time) (`--budget-floor`,
  default 20 s); the report says "stopped by budget after N s (expected M s)", apart from real failures.
  Real-server browser tests need not wait at game-timer speed: the test server of `startRealServer({ fast })`
  (`test/e2e/fastServer.mjs`) answers two harness-only controls (`test/e2e/harnessControl.mjs`, over the test process's
  IPC channel; no socket reaches them): `srv.endPhase(room, phase)` expires the current timed phase through its own
  deadline callback, and `srv.hold(room)` / `srv.release(room)` freeze and resume a running battle (server and page
  clocks, the solo pause's path without its plate). End the fixed steps once their checks are done and hold a battle
  around in-battle checks, so `combatSpeed` can go up. The production entry never loads them
  (`test/match/harness-control.test.js`). The four co-op flows are four files, `test/e2e/coop-{facing,coop,solo,result}.e2e.test.js`. A refactor never changes `test/golden/*.json`; an intended gameplay change runs
  `npm run golden:update` and commits the digests with the change, naming the scenarios that moved.
  After a sim change, `node tools/sim-check.mjs` checks that browsers still give the server's bits: it traces the golden
  battle corpus in Node; `/dev/sim-check.html` replays it on any device (`--engines chromium,firefox,webkit` headless).
  The layout-fit browser tests (language × 文字大小 × 界面大小 × window or device matrices) check a fixed sample by
  default: every language, text size, window and device at least once, every pair of values together at least once (a
  test that opens a fresh page per language and text size: each value once, plus 特大 in every language), plus the risky
  corners (the smallest phone at 特大, the longest language at 特大). `test/helpers/matrix.js` prints `# matrix <name>: …`
  with the combinations it ran, so a failure replays as is (`SP_MATRIX_SEED=<n>` picks another sample). The end-of-cycle
  browser run sets `SP_FULL_MATRIX=1` to check every combination.
- **Fidelity**: the official tables (`.cache/gamedata/excel/`) and PRTS (including the 备注 notes) are the sources;
  numbers come from the blackboards. Anything no source settles is marked `[ASSUMED]` in the code and the pull
  request; owner decisions are cited with their date; deliberate deviations are the owner's call and go into the design
  document (docs/DESIGN.md is its index: the rules in `docs/design/`, the per-release revisions in `docs/history/`).
  Do not paste copyrighted game text at length (quote briefly, cite) and never commit game assets.
  Never hand-edit `data/*.json`: change `tools/build-data.mjs`, rebuild with `--offline`, compare the JSON.
- **Code**: two-space indentation, no tabs. Battle content calls the settlement operations on `battle` (`dealDamage`,
  `dealElementDamage`, `dealHPLose`, `heal`, `healElement`) and imports helpers only from `server/sim/attack.js`, never
  from `server/sim/attack/` (ESLint refuses it); short examples in [server/sim/AGENTS.md](server/sim/AGENTS.md), the
  stages and hooks in docs/SIM.md §4.
- **Commits and pull requests**: one change per pull request, one operator per kit pull request. A one-line commit
  message saying what changed, with the issue number; no attribution trailers such as `Co-Authored-By:` or
  `Generated with …` (the maintainers' convention) — merged pull requests are credited in the CHANGELOG. Describe the
  sources, the `[ASSUMED]` items, the tests and the golden scenarios that moved; update the docs a rule change makes
  wrong. Code and comments in English; player-facing text in Chinese through `t('…')` with the English in
  `public/i18n/en.json`. A new language is one file in `public/i18n/` and no code: `node tools/i18n.mjs template <code>`,
  translate, `node tools/i18n.mjs check <code>` (docs/I18N.md "Adding a language"; packs in general: docs/PACKS.md).
  Code is GPL-3.0-or-later; no monetisation features.
- **Adding an operator (自选)**: follow "How to add an operator (自选)" in
  [server/sim/content/kits/README.md](server/sim/content/kits/README.md): `op-<codename>.js` keyed by the charId,
  registered in `OPERATOR_KIT_FILES`, a test `test/content/op_<codename>.test.js`, the fidelity checklist in the pull
  request. All 71 operators of the current pool have kits; improvements follow the same checklist (GitHub issue #136).
