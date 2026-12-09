<!-- English: add `?template=en.md` to this page's URL for the English template (.github/PULL_REQUEST_TEMPLATE/en.md), or `?template=release.md` for release PRs (.github/PULL_REQUEST_TEMPLATE/release.md). -->

> [!IMPORTANT]
> 选择一种改动类型，并填写以下内容。没有相关内容填“无”，不适用填“不适用”。

## 改动类型

- [ ] fix: 修复
- [ ] feature: 功能
- [ ] docs: 文档
- [ ] refactor: 重构
- [ ] test: 测试
- [ ] chore: 维护

## 改动说明

> [!NOTE]
> 写清问题、原因和范围。

- 改动说明：
- 期望效果：
- 关联 Issue / PR：

## 依据与假设

> [!NOTE]
> 涉及规则时附官方数据字段、PRTS 或实测；未确认细节及处理方式写入 [ASSUMED]，代码中同步标注。

- 来源依据：
- [ASSUMED]：

## 验证结果

> [!NOTE]
> 运行相关测试、npm run ci 和 npm run golden，如实记录结果及未运行或跳过原因。Golden 变化说明场景及原因；重构不得改变结果，预期结果有意变化时运行 npm run golden:update 并同提交。界面改动附截图。

- 验证方法：
- 相关测试：
- npm run ci：
- npm run golden：
- Golden 变化：
- 截图/录屏：

## 适用性说明

- 不适用项：
- 原因：

## 检查清单

> [!IMPORTANT]
> 最后一步：回顾回答，仅勾选已完成的项目。

- [ ] 本 PR 只处理一个主题
- [ ] 已运行相关测试、npm run ci 和 npm run golden，并如实填写结果
- [ ] 涉及规则时，已同步文档并运行文档检查
- [ ] 涉及干员 kit 时，仅一名干员，并附上逐项勾选的 Fidelity checklist
- [ ] 涉及界面或玩家可见文本时，已检查实际渲染组件（无 `<$` / `<@` 原始标记泄漏，已通过浏览器或 `test/ui/no-raw-markup.test.js` 验证），并按适用情况遵循 `fish-edition/PLAYER_TEXT.md`
- [ ] 新增或修改菜单 / 弹窗时，满足退出方式要求（非全屏菜单至少 2 种退出方式，全屏弹窗至少 3 种；仅主菜单及已明确列出的强制对局决策弹窗可豁免）
