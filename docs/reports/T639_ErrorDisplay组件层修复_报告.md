# T639 · ErrorDisplay 组件层修复报告

任务：T637 遗留第 3 项 —— `src/components/ErrorDisplay.tsx` 组件层根治可访问性播报缺失。
执行日期：2026-12-09。未 commit / 未 push，未碰 `.env.*`，未跑全仓 `tsc`。

## 根因

- `ErrorDisplay`（默认 / compact / fullscreen 三种 variant）根节点均无 `role="alert"`，
  读屏器在错误页出现时不会主动播报；默认变体的「显示/隐藏错误详情」按钮也无
  `aria-expanded` 状态、无 `aria-controls`，详情区无 id，展开状态对辅助技术不可感知。
- 仓内先例：`NetworkErrorBoundary.tsx:132` 用 `role="alert"`（非 `aria-live`），
  本单与之对齐选 `role="alert"`。
- 调用链：`error.tsx` → `ErrorBoundary`（`src/components/ErrorBoundary.tsx:117` 渲染
  `ErrorDisplay`）/ `ErrorBoundaryFactory` → `ErrorBoundary` → `ErrorDisplay`。
  T637 已在页面级用 `<main role="alert">` 包裹三个 error.tsx 兜底；组件层补 alert 后
  两层嵌套会双重播报，需同步摘除页面层 role（见下「双重 alert 处理」）。

## 改动文件与行号

### 1. `src/components/ErrorDisplay.tsx`（本单主改，目标文件改前无他人未提交改动）

| 行号 | 改动 |
| --- | --- |
| 3 | `import { useId, useState, useCallback }` |
| 139-140 | 新增 `const detailsId = useId()`（详情区稳定唯一 id） |
| 200-203 | compact 变体根节点补 `role="alert"` |
| 224-227 | fullscreen 变体根节点补 `role="alert"` |
| 297 | 默认变体根节点补 `role="alert"` |
| 316-317 | 「显示/隐藏错误详情」按钮补 `aria-expanded={showDetails}`、`aria-controls={detailsId}` |
| 325 | 详情区 `<div id={detailsId} ...>` |

props、文案、布局、样式、行为未变，只加可访问性属性（共 7 处替换，单进程顺序写入）。

### 2. 页面级 error.tsx 双重 alert 摘除（T637 兜底，仅限允许的三个文件）

| 文件 | 改动 |
| --- | --- |
| `src/app/[locale]/blog/error.tsx` | `<main role="alert">` → `<main>`；注释更新为 T639 说明（行 3-6、13） |
| `src/app/[locale]/blog/[slug]/error.tsx` | 同上 |
| `src/app/[locale]/tasks/error.tsx` | `<main role="alert">` → `<main>`（行 15）；该文件原有 T637 未提交改动，本次为外科式叠加，只删 role 属性 |

### 3. 新增回归测试

`src/components/__tests__/T639_ErrorDisplay.a11y.test.tsx`（71 行，5 个用例）：
三种 variant 恰好一个 `role="alert"`；展开按钮 `aria-expanded` false→true→false 切换；
`aria-controls` 指向详情区 id 且内容为 digest；双实例 id 互不相同。

## 双重 alert 处理说明

T637 的三个页面文件（blog、blog/[slug]、tasks）以 `<main role="alert">` 包裹，
其子链最终都渲染 `ErrorDisplay`。组件层补 `role="alert"` 后若不摘页面层，读屏器会
嵌套双重播报。本次仅在上述三个允许文件内把 `<main role="alert">` 改回 `<main>`
（landmark 保留，播报职责归组件层）。摘除后全仓 `src/app/**/error.tsx` 已无
`role="alert"` 属性（仅剩注释文字提及）。其余 error.tsx（T637 未包裹者）本就直达
组件层，自然受益，未动。

## 验证（实测）

前置：`git diff HEAD > /tmp/t639-backup-pre.patch`（63953 行，在制品备份完成）。

测试命令（相关文件，未跑全仓 tsc）：
`npx vitest run <files>`（`NODE_OPTIONS=--max-old-space-size=4096`）

| 阶段 | 文件 | 结果 |
| --- | --- | --- |
| 改前基线 | ErrorBoundary.test.tsx + NetworkErrorBoundary.test.tsx | 43 tests：42 passed / 1 failed |
| 改后 | T639 新测试 + ErrorBoundary + NetworkErrorBoundary | 48 tests：47 passed / 1 failed |

- 唯一失败为预存问题，两阶段逐字一致，非本单引入：
  `ErrorBoundary.test.tsx > 导航功能 > 点击返回首页应该跳转到根路径`
  （期望 `window.location.href === '/'`，实测 mock href；行 244）。
- 改前另跑 `T444_boundary.regression.test.tsx`：含 7 个 MemberCard hover 预存失败，
  与本单无关，未纳入改后复跑范围。
- 新测试 `T639_ErrorDisplay.a11y.test.tsx`：5/5 通过。
- `git diff --check`（触碰的 4 个已改文件）：干净，exit 0。
- ErrorDisplay 专属现成测试此前不存在（仅 ErrorBoundary 间接覆盖），本单已补。

## 纪律合规

- 未覆盖/还原任何他人在制品；目标文件改前无未提交改动，页面三文件均为 T637 在制品
  上的外科叠加（报告已注明）。
- 同一文件改动合并为单进程顺序写入，无并行 edit。
- 未 commit、未 push、未碰 `.env.*`、未跑全仓 `tsc --noEmit`。
