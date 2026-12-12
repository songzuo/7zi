# R184-C 可访问性与前端质量抽检报告

| 项目 | 内容 |
|---|---|
| 任务 | R184-C 无障碍审计（只读抽检 + 报告，本轮不改业务代码） |
| 日期 | 2026-12-12 |
| 基线 commit | `315a2156fc`（main） |
| 抽检范围 | `src/`（根 Next 应用，261 个 tsx/jsx 文件）、`7zi-frontend/src/`（241）、`workflow-engine/frontend/src/`（5），共 **506 个源文件**（排除 `*.test.*` / `*.stories.*` / `test/setup` / coverage / node_modules） |
| 方法 | Python 多行标签解析（brace/quote 感知）逐标签扫描 + 人工抽样复核关键样本；单行 grep 仅作对照 |
| 标准对照 | WCAG 2.2 A/AA：1.1.1 非文本内容、1.3.1 信息与关系、2.1.1 键盘、2.4.2 页面标题、2.4.6 描述符、3.3.2 标签或说明、4.1.2 名称/角色/值 |

> **结论先行**：图片 alt 维度健康（0 处真缺失）；主要风险集中在三处——① 表单控件「视觉 label 未与控件关联」（167 处）与「完全无 label」（84 处），且根级 `FormField` 组件本身未做 id/htmlFor 接线，是系统性根因；② 纯图标按钮缺 `aria-label` 约 100 处（`title` 不能替代）；③ `div/span/tr` 点击无键盘处理约 40 处（真交互型，另有 23 处遮罩背板属可接受模式）。`index.html`/根 layout 的 lang/title/viewport 基本合规，仅 2 处低优问题（见 §5）。

---

## 1. 总览计数表

| 类别 | 总量 | 合规 | 问题 | 问题占比 |
|---|---:|---:|---:|---:|
| `<img>` / next `<Image>` | 49 | 49（alt 均存在） | **0 真缺失**；6 处 `alt=""`（其中 2 处头像应改描述性） | 0% / 4% 待优化 |
| `<button>` | 887 | 89 带 `aria-label/labelledby`，686 含可见文本，4 spread | **约 100 纯图标无 aria-label**（粗扫 108，人工复核含误报，见 §3.2） | ~11% |
| `<input>/<textarea>/<select>` | 350 | 73 明确合规（id+htmlFor 33、包裹式 label 36、aria 4） | **167 视觉 label 未关联 + 84 完全无 label + 13 FormField 未接线**（另 7 spread 待核、6 动态 id 大概率合规） | ~75% 未明确合规 |
| `div/span/li/tr onClick` | 76 | 3 有 kb/role、10 stopPropagation 容器、23 遮罩背板 | **40 真交互无键盘处理** | 53% |

正面基线：全仓 `aria-label` 172 行、`role=` 108 行、`alt=` 71 行、`htmlFor` 54 行、`onKeyDown/Up/Press` 34 行——已有零星良好实践（如 `NotificationItem.tsx:81` 的 `role="button" tabIndex`、`[locale]/tasks/page.tsx:417` 的 `role="dialog" aria-modal aria-labelledby`），但未成体系。

**工程化缺口**：两处 ESLint 配置均未引入 `eslint-plugin-jsx-a11y`，也无 axe/Lighthouse 依赖——上述问题无自动门禁拦截，只能靠人工 grep。建议见 §6。

---

## 2. 图片 alt（维度结论：健康 ✅，仅 2 处低优）

多行标签解析后 **49 个 `<img>`/`<Image>` 全部带 `alt=`，真缺失 0**。单行 grep 显示的 12+33 处「缺失」均为跨行写法的误报（alt 在后续行），已逐一排除。

| # | file:line | 现状 | 严重度 | 建议 |
|---|---|---|---|---|
| A1 | `7zi-frontend/src/components/rooms/RoomPanel.tsx:432` | `<img src={selectedMember.avatar} alt="" />`，旁有成员姓名文本 | 低 | 头像装饰性可保留 `alt=""`，但更稳妥写描述性 alt（读屏用户在成员列表语境下能获知是谁）：`alt={`${selectedMember.name} 的头像`}` |
| A2 | `7zi-frontend/src/components/rooms/RoomPanel.tsx:516` | 同上（成员行头像） | 低 | 同 A1：`alt={`${member.name} 的头像`}` |
| A3 | `src/components/rating/ReviewItem.tsx:200` | `alt={\`Review image ${index + 1}\`}` 通用文案 | 低 | 勉强合规；可接受，理想为评论内容相关描述。非必须改 |

其余 4 处 `alt=""` 均为占位图/模糊背景图（`LazyLoadImage.tsx:96-97`、`OptimizedImage.tsx:113` 等），装饰性用途，合规 ✅。

**修复示例（A1/A2，如后续轮次处理）**：
```tsx
<img src={member.avatar} alt={`${member.name} 的头像`} className="h-full w-full" />
```

---

## 3. 表单控件 label（维度结论：最高风险 🔴）

350 个控件中仅 73 个（21%）被明确判定合规。问题分三档：

### 3.1 【高】视觉 label 未关联控件——167 处

页面上有 `<label>角色名称</label>`，但 label 无 `htmlFor` 且 input 无 `id`：点击 label 不聚焦控件，读屏不播报名称，label 仅视觉存在。**Top 文件**：

| file | 数量 |
|---|---:|
| `7zi-frontend/src/components/WorkflowEditor/PropertiesPanel/NodeProperties.tsx` | 27 |
| `workflow-engine/frontend/src/App.tsx` | 17 |
| `src/components/permissions/PermissionManagementDashboard.tsx` | 13 |
| `7zi-frontend/src/app/notification-demo/enhanced/page.tsx` | 8（demo 页，优先级低） |
| `7zi-frontend/src/components/WorkflowEditor/PropertiesPanel/EdgeProperties.tsx` | 7 |
| `src/components/admin/FeedbackManagementPanel.tsx` | 7 |
| `src/components/UserSettings/UserSettingsPage.tsx` | 6 |

代表样本 file:line：

- `src/components/permissions/PermissionManagementDashboard.tsx:327` `<label>角色名称 *</label>` → `:328` `<input type="text" … required />`（无 id）
- `7zi-frontend/src/components/WorkflowEditor/PropertiesPanel/NodeProperties.tsx:176` `<label …>` → `:179` `<input value={data.label} … />`（同文件另有 26 处同模式）
- `workflow-engine/frontend/src/App.tsx:532` `<label>Label</label>` → `:533` `<input … />`（同文件另有 16 处）

**修复示例**：
```tsx
// 方式一（推荐）：htmlFor + id 配对；列表内用动态 id
<label htmlFor={`node-label-${node.id}`}>节点名称</label>
<input id={`node-label-${node.id}`} value={data.label} onChange={…} />

// 方式二（无关联 label 时）：aria-label 兜底
<input aria-label="节点名称" value={data.label} onChange={…} />
```

### 3.2 【高】完全无 label——84 处（其中 placeholder 冒充 label 54 处）

控件无 label、无 aria，交互者（尤其读屏）无法知晓用途；54 处只有 `placeholder`，placeholder 不是 label（消失后无提示，读屏常不播报），违反 WCAG 3.3.2 / 1.3.1。

**Top 文件**：`src/components/permissions/PermissionManagementDashboard.tsx` 5、`7zi-frontend/src/app/admin/rate-limit/components/RequestLogs.tsx` 3、`7zi-frontend/src/components/alerts/AlertHistory.tsx` 3、`src/components/workflow/NodeEditorPanel.tsx` 3、`workflow-engine/frontend/src/App.tsx` 3 等。

代表样本 file:line：

- `7zi-frontend/src/app/admin/rate-limit/components/RequestLogs.tsx:118` 搜索框仅 `placeholder="Search by IP, path, API key, or user ID..."`
- `7zi-frontend/src/components/WorkflowEditor/NodePalette.tsx:104` 搜索节点仅 `placeholder="搜索节点..."`
- `7zi-frontend/src/components/WorkflowEditor/NodeSearchPanel.tsx:123` 同型
- `7zi-frontend/src/components/ui/ai-chat/ChatInput.tsx:146` `<textarea>` 仅 ref/onKeyDown，无任何名称（聊天输入框，属核心交互，优先级高于 demo 页）
- `src/components/workflow/NodeEditorPanel.tsx`（3 处 select/input 无名称）

**修复示例**（搜索框模板）：
```tsx
<label htmlFor="node-search" className="sr-only">搜索节点</label>
<input id="node-search" type="text" placeholder="搜索节点..." … />
// 或在不便加可见 label 时：
<input type="text" aria-label="搜索节点" placeholder="搜索节点..." … />
```

注：`type="file"` 的隐藏 input（如 `ScreenshotAnnotation.tsx:411` 配按钮触发）由触发按钮命名即可，不单列；复核时已剔除纯隐藏文件控件。

### 3.3 【中】共享组件未接线（系统性根因，建议优先修一处、全仓受益）

- `src/components/form/FormField.tsx:43` 渲染 `<label className="block …">{label}</label>`，**未生成 id、未给 children 注入 htmlFor/aria-labelledby，全文无 `useId`/`cloneElement`**。经它包裹的 13 处控件（`src/components/dashboard/ManualOverride.tsx` 8 处，如 `:740-741` `<FormField label="任务标题">` + `<input>`；`7zi-frontend/src/components/alerts/AlertRuleForm.tsx` 5 处）视觉有 label 但 AT 不关联，错误提示也未与控件做 `aria-describedby` 绑定（同文件 `:124-125` 仅 input 自身设了 aria-invalid/describedby，label 侧未接）。
- 动态 id 的 6 处（`7zi-frontend/src/components/ui/Input.tsx:309,459`、`src/app/[locale]/tasks/page.tsx:444`、`src/components/blog/NewsletterSubscribeForm.tsx:53`、`src/components/ui/Input.tsx:44`）经复核为组件内部生成 id 并配 label 的模式，大概率合规，未计入问题。
- spread 透传 7 处（`FormField.tsx:114,178,212,251`、`Switch.tsx:13`、`Checkbox.tsx:11`、`Select.tsx:13`）由调用方负责命名，未计入。

**修复示例**（FormField 一次性接线，收益最大）：
```tsx
// src/components/form/FormField.tsx
const autoId = useId().replace(/:/g, '')
const inputId = props.id ?? `${autoId}-input`
return (
  <div>
    {label && <label htmlFor={inputId}>{label}{required && <span aria-hidden="true">*</span>}</label>}
    {React.isValidElement(children)
      ? React.cloneElement(children as React.ReactElement, { id: inputId } as never)
      : children}
    …
  </div>
)
```

### 合规表单样本（正面参照，无需改）

`7zi-frontend/src/app/register/page.tsx:223-231`（`htmlFor="email"` + `id="email"`）、`7zi-frontend/src/app/[locale]/login/page.tsx:181-190`（`id="remember-me"` + `htmlFor`）、`src/components/ContactForm.tsx`、`src/components/EnhancedFeedbackModal.tsx` 共 33 处 id+htmlFor 与 36 处包裹式 label（含 `notification-center.tsx`、`DataExportImport`），证明正确模式已在仓内存在，缺的是推广与门禁。

---

## 4. 按钮 aria-label（维度结论：中高风险 🟠）

887 个 `<button>`：89 个带 `aria-label/labelledby`，686 个含可见文本（名称由文本提供，合规），粗扫 108 个「纯图标子节点且无 aria-label」。人工复核确认其中混有误报，特此更正以免误导修复工作量：

- `7zi-frontend/src/app/notification-demo/enhanced/page.tsx:448,707` 子节点实为 `{isSending ? <Loader2/> Sending... : <Send/> Send Notification}`，**含文本，合规**（粗扫误判）；
- `7zi-frontend/src/components/feedback/EnhancedFeedbackModal.tsx:431,462` 子节点为三元字符串（`'🐛 问题'`、`'高'` 等），**含文本，合规**（但缺 `aria-pressed`/radio 语义，见下）。

**扣除误报后，真纯图标无 aria-label 约 100 处。Top 文件**：

| file | 数量 |
|---|---:|
| `7zi-frontend/src/components/WorkflowEditor/PropertiesPanel/NodeProperties.tsx` | 5 |
| `src/components/meeting/MeetingRoom.tsx` | 5 |
| `7zi-frontend/src/components/ui/ai-chat/ChatWindow.tsx` | 4 |
| `7zi-frontend/src/components/workflow/WorkflowExecutionTimeline.tsx` | 4 |
| `7zi-frontend/src/components/feedback/FeedbackModal.tsx` | 3（含星级评分） |
| `src/components/ErrorDisplay.tsx` | 3 |

代表样本 file:line（多处仅有 `title=`——`title` 不可靠：触屏无 hover、读屏常不播报，**不能替代 `aria-label`**；其 54/108 带 title）：

- `7zi-frontend/src/app/register/page.tsx:296` 密码可见性切换（Eye/EyeOff），`:369` 确认密码同型——**认证页核心交互，建议优先**
- `7zi-frontend/src/components/WorkflowEditor/KeyboardShortcutsPanel.tsx:109` 关闭按钮（`<X/>`）、`NodeSearchPanel.tsx:134` 同型
- `7zi-frontend/src/components/notifications/NotificationCenter.tsx:152` 关闭、`:144` 全部已读（仅 title）
- `src/components/meeting/MeetingRoom.tsx:162` 复制 Room ID（仅 `title="Copy room ID"`）、`:365,379,393` 等会议控制图标按钮
- `7zi-frontend/src/app/admin/rate-limit/components/RequestLogs.tsx:210,220` 上/下一页（ChevronLeft/Right，无 title 无 aria）
- `7zi-frontend/src/components/feedback/FeedbackModal.tsx:321` 星级评分按钮（仅 Star 图标，读屏用户无法操作评分）

**修复示例**：
```tsx
<button type="button" onClick={() => setShowPassword(v => !v)}
  aria-label={showPassword ? '隐藏密码' : '显示密码'} aria-pressed={showPassword}>
  {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
</button>
```
星级评分另建议给容器加 `role="radiogroup" aria-label="评分"`、每个星加 `role="radio" aria-checked={rating >= star} aria-label={`${star} 星`}`。

---

## 5. div 点击无键盘处理（维度结论：中高风险 🟠）

76 个 `div/span/li/tr onClick` 中：**40 真交互无键盘**、23 遮罩背板（`fixed inset-0 … onClick={onClose}`，靠 Esc/关闭按钮退出属可接受模式，仅建议加 `aria-hidden` 更规范）、10 `stopPropagation` 容器（无交互语义，不计问题）、3 已有 `role/tabIndex`（如 `NotificationItem.tsx:81`、`TemplateSelector.tsx:216`，正面样本）。

**40 处真交互 Top 场景**：卡片/任务/房间选择列表（键盘用户完全无法选中）。

代表样本 file:line：

- `src/components/room/RoomCard.tsx:118,292,372` 房间卡片 ×3（`cursor-pointer` + onClick，无 tabIndex/role/键盘）
- `src/components/MemberCard.tsx:104,164` 成员卡片 ×2
- `src/components/dashboard/RecentActivity.tsx:188,205,234` 活动条目 ×3
- `src/components/permissions/PermissionManagementDashboard.tsx:158,497` 角色/权限条目选择
- `src/components/meeting/MeetingRoom.tsx:159` `<span onClick={handleCopy}>` Room ID 点击复制（旁边 `:162` 已有按钮，span 属冗余入口，应改按钮或删除点击）
- `src/components/admin/FeedbackManagementPanel.tsx:307` `<tr onClick>` 表格行选中
- `7zi-frontend/src/components/ui/Card.tsx:103`、`7zi-frontend/src/shared/components/ui/Card.tsx:40` 通用 Card 组件透传 onClick 到 div——**组件级根因**，改一处则所有使用方受益
- `src/components/workflow/NodePalette.tsx:140` 节点调板项（点击添加节点，核心工作流编辑交互）

**修复示例**（优先用原生按钮，其次补键盘）：
```tsx
// 首选：原生按钮（自动获得焦点/Enter/Space）
<button type="button" onClick={handleClick} className="…text-left">…</button>

// 次选：仅当须保留 div 布局时
<div role="button" tabIndex={0} onClick={handleClick}
  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleClick() } }}>
```
表格行（FeedbackManagementPanel:307）建议在首列放真实 `<button>`，而非给 `<tr>` 加 role（tr 加 tabindex 读屏支持不一）。

---

## 6. index.html / 根 layout 检查（维度结论：基本合规 ✅，2 处低优）

| 文件 | lang | title | viewport | 备注 |
|---|---|---|---|---|
| `public/index.html`（静态占位页） | `en` ✅ | `OpenClaw Workspace` ✅ | `width=device-width, initial-scale=1.0` ✅ | 无 meta description（低优，静态页可忽略） |
| `workflow-engine/frontend/index.html` | `en` ✅ | `Workflow Engine v1.10.0` ✅ | ✅ | 含 description + theme-color ✅ |
| `src/app/layout.tsx`（根 Next 应用，Next 16） | L128 `<html lang={htmlLang}>`，经 `localeToHtmlLang(x-locale)` 动态 ✅ | L27-30 `metadata.title.default/template` ✅ | **未导出 `viewport`**，走 Next 默认（`width=device-width, initial-scale=1`）✅ 合规但未显式声明 `viewportFit`（刘海屏安全区） | 低优：与 7zi-frontend 对齐补 `export const viewport` |
| `7zi-frontend/src/app/layout.tsx` | L97 写死 `lang="zh-CN"` ✅（本站中文单语，无 [locale] 动态需求） | L48-51 metadata title ✅ | L84-93 独立 `viewport` export + L137 手写 meta 双写，`maximumScale: 5, userScalable: true` ✅ **未禁缩放，合规** | ⚠️ L142 跳转链接 `href="#main-content"`，但 7zi-frontend/src/app 内**不存在 `id="main-content"`**（grep 0 命中）——skip link 指向空锚点，点击无跳转。低优：给主容器加 `id="main-content"`（或 `<main id="main-content" tabIndex={-1}>`），否则删除该链接 |
| `html/index.html` | Vitest 构建产物（title=Vitest），非业务页面 | — | — | 忽略，不纳入审计 |

另：根应用 `src/app/layout.tsx` 无 skip-to-content 链接（7zi-frontend 有但锚点失效，见上）。两处择一修复即可，不阻塞。

---

## 7. 修复优先级建议（供后续轮次排期，本轮不动代码）

| 优先级 | 事项 | 预期工作量 | 理由 |
|---|---|---|---|
| **P0** | `FormField.tsx` 接线（§3.3 示例）+ `ui/Card.tsx`×2 键盘/按钮化（§5） | 小（2-3 文件） | 组件根因，一处改、全仓受益 |
| **P0** | 认证页图标按钮 aria-label：`register/page.tsx:296,369` 密码切换 | 极小 | 核心路径，改动低风险 |
| P1 | 表单 label 系统治理：NodeProperties(27+2)、EdgeProperties(7)、PermissionManagementDashboard(13+5)、App.tsx(17+3)、FeedbackManagementPanel(7+2) 按 §3.1/3.2 模式补 htmlFor/id 或 aria-label | 中（脚本辅助批改） | 258 处无障碍名称缺失，是 WCAG 1.3.1/3.3.2 系统性不合规 |
| P1 | 会议/聊天/通知图标按钮补 aria-label（MeetingRoom 5、ChatWindow 4、NotificationCenter 关闭钮等），同步考虑用 `aria-pressed`/`radiogroup` 的评分与开关模式 | 中 | 核心交互可用性 |
| P2 | 列表卡片 div 点击（RoomCard/MemberCard/RecentActivity/TaskList 等 40 处）按钮化 | 中 | 键盘可达性 |
| P2 | `RoomPanel.tsx:432,516` 头像 alt 描述性化；7zi-frontend skip link 锚点；根 layout 显式 viewport | 极小 | 低优收尾 |
| P2（工程化） | 引入 `eslint-plugin-jsx-a11y`（recommended，先 warn 观察基线再升 error）于两处 eslint 配置；CI 增加 axe 冒烟（如 Playwright + axe-core 扫主路由） | 小 | 防复发，本轮问题无门禁 |

---

## 附录 A：扫描口径与误报处理

1. 扫描用 Python 按标签多行解析（brace depth + 引号感知找 `>`），避免单行 grep 的跨行误报——alt 维度单行 grep 的 45 处「缺失」经多行复核为 0 真缺失。
2. input 分类：`id+htmlFor` / 包裹式 `<label>` / `aria-label` 为合规；「前置视觉 label 但未关联」单列一档（167）；`FormField label=` 包裹但组件未接线单列（13）；`{...props}` spread 7 处与动态 id 6 处单列待核，未计入问题数。
3. button「含文本」判定含三元字符串、i18n 调用、模板变量；图标三元表达式判为纯图标。已人工复核 `notification-demo/enhanced:448,707`、`EnhancedFeedbackModal:431,462` 为误报并在 §4 更正。
4. div onClick 中 `inset-0` 遮罩背板（23）与 `stopPropagation` 容器（10）已剔除出问题口径，理由见 §5。
5. 范围外未检：CSS 颜色对比度、焦点可见性、动画 `prefers-reduced-motion`、读屏实测——建议后续以 axe/Lighthouse 自动化补检。

## 附录 B：本轮边界

按任务约束，本轮**未修改任何业务代码**，仅新增本报告。上述示例代码供后续修复轮次参考；`RoomPanel` 头像 alt 与 skip link 锚点虽属极低风险文案级修复，因与在改代码潜在冲突，本轮一并仅记录未动。

---

## 7. 进展补记（2026-12-12）

- §3.3 FormField 系统性接线已实现：`src/components/form/FormField.tsx` 现生成稳定 id，将 label `htmlFor` 与子控件 `id` 配对（子控件已有 id 时保留），错误/提示文本经 `aria-describedby` 关联，必填星号加 `aria-hidden`。回归测试 `src/components/form/__tests__/T948-formfield-a11y.test.tsx`（6 例）及既有 form 测试共 137 例通过。
- §3.1/§3.2 的页面级视觉 label（167 处）与无 label 控件（84 处）、§4 图标按钮 aria-label、§5 可点击 div 键盘支持仍待后续轮次逐项处理；建议引入 `eslint-plugin-jsx-a11y`/axe 门禁防复发。
- §3.2/§5 第二批：`7zi-frontend/src/components/ui/Card.tsx` 与 `src/shared/components/ui/Card.tsx` 可点击卡片补 `role="button"`/`tabIndex=0` 与 Enter/Space 触发（卡片内真实控件的键盘事件不重复触发，调用方 `onKeyDown` 保留）；`register/page.tsx` 两个密码可见性图标按钮补本地化 `aria-label`、`aria-pressed` 与图标 `aria-hidden`；`ChatInput` textarea 补默认 accessible name（可由调用方 `aria-label` 覆盖），发送/停止按钮补 `aria-label` 与 `type="button"`、SVG 标记 `aria-hidden`；`RoomPanel.tsx` 两处成员头像 `alt` 改为包含成员姓名；`7zi-frontend/src/app/layout.tsx` 跳转链接的 `#main-content` 锚点落在主内容容器（`tabIndex={-1}`）。回归测试 `T950-card-chatinput-a11y.test.tsx` 8 例通过。根 `src/app/layout.tsx` 已有页面级 `<main>`，本批未加全局 main 以免 landmarks 重复，根 viewport 另有 `src/app/viewport.tsx` 口径待后续核准。
- 根 layout 复核：`src/app/layout.tsx` 无 skip link 但多处页面已自带 `<main>`（tasks/dashboard/blog 等），本批不叠加全局 `<main>` 以免 landmarks 重复；显式 viewport 已有 `src/app/viewport.tsx`（与 `[locale]/viewport.tsx` 同口径，含 `viewportFit:'cover'`），该文件当前 `maximumScale:1.0` 且注释了 `userScalable`，与无障碍「允许缩放」存在张力，待单独裁决后统一（本批未改缩放口径）。
- 根 viewport 已裁决并落地（R189）：`src/app/layout.tsx` 新增 `export const viewport`（`maximumScale: 5`、`userScalable: true`、`viewportFit: 'cover'`、themeColor），与 `7zi-frontend` 口径一致；`src/app/viewport.tsx` 与 `[locale]/viewport.tsx` 两份既有配置同步改为 `maximumScale: 5` + `userScalable: true`。原 `maximumScale: 1.0` 禁缩放口径废弃（WCAG 1.4.4）。
