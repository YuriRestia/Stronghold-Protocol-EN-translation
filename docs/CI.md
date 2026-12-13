# CI（持续集成）

分片只分配测试文件，不减少全量测试集合。#835 和 #836 一起落地；`.github/workflows/ci.yml` 的配置为：

- `test (os, node, shard)`：Ubuntu / Windows × Node 22 × 片 0–3，共 8 个任务。每个任务做 setup 检查、自己一片的测试和服务器冒烟测试，超时 20 分钟。
- `node24`：Ubuntu / Node 24，只跑 `npm run test:guards`（分片、工作流接线、测试运行器），超时 15 分钟。维护者 #833 接受此范围，不代表 Node 24 全量套件已验证。
- `tooling`：Ubuntu / Node 22 跑 lint、导入边界和类型检查；lint 警告不失败。
- `golden`：独立 Ubuntu / Node 22，全量 `npm run golden`，有差异则失败，绝不更新期望。
- `golden-refresh`（fork，`.github/workflows/golden-refresh.yml`）：只能手动运行（workflow_dispatch），在所选分支上按版本跑 `npm run golden:update`，只把变动的黄金文件和移动场景的摘要作为保留 3 天的 artifact 上传；只读权限，从不提交或推送。用法见 [test/golden/README.md](../test/golden/README.md)「Refreshing on GitHub」。

## 何时跑哪一档（fork）

| 事件 | 档位 | 检查名 |
|---|---|---|
| 推送 `dev-0.2` | 全量（上面四类任务）；同样的代码已有绿色的 `staging` 全量运行时跳过（2026-12-13 起，见下） | `full CI` |
| 推送 `staging`（2026-12-12 起） | 全量，每次推送一次；发布脚本读这次运行，不再等 dev-0.2 推送的运行（那次运行现在也会因此跳过） | `full CI` |
| 推送 `feature/**`（2026-12-12 起） | 快速档 `quick` + `tooling` + `golden-fast`（`npm run golden:fast`，只比较不更新） | `quick CI` |
| 拉取请求进 `dev-0.2` | 全量（未改） | `full CI` |
| 拉取请求进其他分支 | 快速档（未改，不含 golden-fast） | `quick CI` |
| 手动（workflow_dispatch） | 全量（未改） | `full CI` |

`feature/**` 推送先跑 `open-pr` 任务：本仓库里若有从该分支发出的打开的拉取请求，那次 `pull_request` 运行已经覆盖它，推送运行就什么也不做（不重复跑同样的检查）；查询失败按「没有拉取请求」处理。并发组仍是 `ci-<ref>`，同一分支的新推送取消旧运行。其他分支的推送不跑 CI。

`dev-0.2` 推送（2026-12-13 起）先跑 `tested` 任务（`tools/ci-already-tested.mjs`，只读令牌 `actions: read` + `contents: read`）：读取最新的绿色 `staging` 推送运行（`ci.yml`，结论 success，且其 `full CI` 任务 success；按提交去重，最多 10 个），逐个 `git fetch --depth=1` 该提交并与推送的提交比较整棵树。树相同，或只差变更日志文件（`FORK-CHANGELOG.md`、根目录的 `CHANGELOG*.md`、`changes/**`，即发布的折叠提交），就输出 `tested=yes`：全量档的 `test`、`node24`、`golden`、`tooling` 跳过，`full CI` 通过并打印覆盖它的 staging 运行链接（任务摘要里也有）。其他情况都跑全量：没有绿色的 staging 运行（例如推送时 staging 运行还没跑完）、还有其他文件不同（直接推到 `dev-0.2` 的紧急修复、带别的改动的合并）、API 或 git 出错。`tested` 任务设了 `continue-on-error`，它本身坏了也只是输出为空、照跑全量，不会让运行变红。拉取请求、手动运行、`staging` 和 `feature/**` 推送不受影响，检查名不变。

本机 `npm run ci`（`node tools/ci.mjs`）依次复跑 setup、全量测试、冒烟、CI 守卫、lint、导入边界和类型检查。
`--only`、`--keep-going`、`--list` 见 [CONTRIBUTING.md](../CONTRIBUTING.md)。本地测试步骤清除继承的 `SHARD` 和 `JUNIT`，保证全量且不意外写报告；全量黄金另跑 `npm run golden`。本地不复制 CI 的系统或 Node 版本矩阵。

## 分片契约

`ci-shards.json` 保存四片的计权输入；`tools/ci-shards.mjs` 读取与 `tools/ci.mjs` 相同的 `TEST_FILES`，按权重降序依次放入最轻的一片，同权重按文件名、同负载按片号裁决。

1. 每个测试文件恰好出现一次，新增文件按 `defaultMs` 计权。
2. 最大与最小估计负载之比不超过 `MAX_IMBALANCE = 1.3`。
3. 分配不依赖时钟、网络或随机数。
4. workflow 必须列齐 `0..SHARD_COUNT-1`，每个片号一次；漏片、重复片或改变系统/Node 组合会让 `test/ci.test.js` 失败。

`test/ci-shards.test.js` 检查文件覆盖、陈旧键、未测量占比和负载；`test/test-run.test.js` 检查环境到执行文件的映射。

```bash
npm run shards -- --check
node tools/ci-shards.mjs --print 0
node tools/ci-shards.mjs --run 0
SHARD=2 npm test
```

`npm test` 未设 `SHARD` 时仍跑全量；手动设置才跑指定片。`JUNIT=report.xml npm test` 可额外输出 JUnit，reporter 参数必须位于测试文件之前。CI 没有启用 JUnit 上传。

## 权重来源与更新

采用 #836 的表，不使用 #835 的旧表。来源是作者评论所报的 CI run **39617468541**：`fullmatch-coop.test.js` 中位数 **235132 ms**，Windows 片 0 墙钟 **397 s**。本轮未独立复核 GitHub run；这些是计权出处，不是本机重新测出的性能结论。文件耗时相加是估计工作量，因文件并行而不等于任务墙钟；不要拿本机耗时替换 CI 权重。

新增文件通常无需重新计权；某文件明显变慢后，从可归属到文件的 CI 报告更新：

```bash
node tools/test-timings.mjs report.xml
node tools/ci-shards.mjs --write --timings report.xml
```

解析器只接受 `<testcase file="…" time="…">`，没有 `file` 的报告拒绝计权，不从用例名猜路径。部分 Node 版本的 JUnit 不提供 `file`；应先取得带文件信息的报告，路径按 test/ 或 plugins/ 归一到仓库。多个报告取每个文件的下中位数；未出现的文件保留原权重。每次改表后重新检查最慢任务墙钟，再决定超时；20 分钟保留 runner 机型差异和负载余量。

## 改工作流

`test/version-assets.test.js` 的 add-only FX 用例只测试元数据合并，使用 PNG 参数且禁止导入 Pillow，
保证未安装图像编码器的 CI 也执行该项。真实 WebP 编码检查由带 Pillow 守卫的纹理测试覆盖（#881）。

先核对目标仓库的分支与工作流，不把 fork 的分支假设写进上游。分片数、矩阵和守卫需同时更新；保留独立 Golden 与 Python 3.8 语法检查；后者固定在 `ubuntu-24.04`：`ubuntu-latest` 自 2026-11-02 起换成 Ubuntu 26.04，`actions/setup-python` 没有它的 Python 3.8 构建（history §37.96），换机型前先查 actions/python-versions 的清单。与改动无关的失败应在报告中说明来源，不能通过缩小测试集合隐藏。
