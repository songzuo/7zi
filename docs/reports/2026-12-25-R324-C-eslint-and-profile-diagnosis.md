# R324-C — eslint 清理 + profile 页 TS 故障诊断报告

- 日期：2026-12-25
- 执行代理：R324-C
- 范围：`7zi-frontend/src/app/api/**` lint 清理 + `src/app/profile/page.tsx` TypeScript 故障诊断

---

## 1. ESLint 清理（`7zi-frontend/src/app/api/**`）

### 1.1 基线

`cd 7zi-frontend && npx eslint src/app/api --max-warnings=0` → exit 1，`✖ 12 problems (0 errors, 12 warnings)`

12 个 warning 全部为 `@typescript-eslint/no-unused-vars`：

| 文件 | 位置 | 说明 |
|---|---|---|
| `src/app/api/ai/conversations/route.ts` | 14:35 | `type AIConversation` 导入未使用 |
| `src/app/api/performance/alerts/route.ts` | 260:12, 359:12, 440:12 | `catch (error)` 中 error 未使用 |
| `src/app/api/performance/cache/route.ts` | 38:12, 85:12, 127:12 | 同上 |
| `src/app/api/performance/queries/route.ts` | 74:12, 110:12, 161:12 | 同上 |
| `src/app/api/performance/stats/route.ts` | 100:12, 139:12 | 同上 |

### 1.2 修改方式（严格不改 catch 块内逻辑）

- 11 处 `} catch (error) {` → `} catch {`
  块内原有 `return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 })` 等语句**逐字保留**，仅删除未使用的绑定名。
- 1 处未使用类型导入：`src/app/api/ai/conversations/route.ts` 的
  `import { conversationsStore, type AIConversation } from '@/lib/ai/conversations/store'`
  → `import { conversationsStore } from '@/lib/ai/conversations/store'`
  （文件中第 23 行只是注释里提到 `AIConversation.status`，并非类型引用；`AIConversation` 在
  `__tests__/route.test.ts` 与 `[id]/archive/__tests__/route.test.ts` 中有独立导入，不受影响。）

### 1.3 验收结果

```
cd 7zi-frontend && npx eslint src/app/api --max-warnings=0
→ 无输出，EXIT=0 ✅
```

Diff 规模：5 个文件，12 insertions / 12 deletions（仅 catch 关键字与一行 import）。

---

## 2. profile 页 TS 故障诊断

### 2.1 关键事实纠正（与任务书描述有出入）

任务书描述为「`7zi-frontend` 的 `src/app/profile/page.tsx`」。实测：

- `7zi-frontend/src/app/profile/page.tsx` **存在且完全正常**（`'use client'` + `MobileLayout` + 主题切换），不是报错源；
  `7zi-frontend/src/components/UserProfile/` 目录同样不存在。
- 真正的报错文件在**主仓根目录**：`/root/.openclaw/workspace/src/app/profile/page.tsx`，
  且它当前是 **untracked（`?? src/app/profile/`）** —— 确实是其他 worker 的在制品，按硬约束**保留未删除**。
- 主仓的 `src/components/ProfilePage/` 是**空目录**（存在但 0 文件），
  而 `src/components/UserProfile/UserProfile.tsx`（479 行）真实存在。

### 2.2 tsc 基线（主仓 `npx tsc --noEmit`）

```
src/app/profile/page.tsx(33,12): error TS2552: Cannot find name 'ProfileHeader'.
src/app/profile/page.tsx(38,12): error TS2304: Cannot find name 'ProfileEditForm'.
src/app/profile/page.tsx(43,12): error TS2304: Cannot find name 'AvatarUploader'.
src/app/profile/page.tsx(48,12): error TS2304: Cannot find name 'ProfileStatsCard'.
src/app/profile/page.tsx(49,12): error TS2304: Cannot find name 'ProfileStatsCard'.
src/app/profile/page.tsx(50,12): error TS2304: Cannot find name 'ProfileStatsCard'.
```
共 6 个错误，全部集中在该文件（主仓其余文件 tsc 干净）。

### 2.3 页面意图分析

原 `src/app/profile/page.tsx` 是一个 **server component**，导出了 `metadata`，并渲染四个从未被创建过的组件：
`ProfileHeader` / `ProfileEditForm` / `AvatarUploader` / `ProfileStatsCard ×3`。
其文档注释明确声明 API 集成面：

- `GET /api/user/profile?userId=X` → `{ success, profile }`
- `PATCH /api/user/profile` → `{ success, profile }`（仅 name/bio 可写）
- `POST /api/user/avatar` → `{ success, data: { avatarUrl, avatar } }`
- `DELETE /api/user/avatar` → `{ success, data: { avatarUrl: null, avatar: null } }`

### 2.4 既有组件与真实端点核对

| 组件 | 状态 | 实际使用的端点 |
|---|---|---|
| `src/components/UserProfile/UserProfile.tsx` | ✅ 存在，479 行，'use client' | `GET /api/auth/me`、`PATCH /api/user/settings`、`POST/DELETE /api/user/avatar` |
| `src/components/UserSettings/UserSettingsPage.tsx` | ✅ 存在 | `GET/PATCH /api/user/settings`（含主题 / 通知 / 隐私 / 安全分区） |
| `src/components/UserSettings/AvatarUpload.tsx` | ✅ 存在 | 本地预览组件（仅预览，不落盘） |
| `src/components/dashboard/StatsCard.tsx` | ✅ 存在 | 纯展示组件，需要外部喂 `value` |
| `ProfileHeader` / `ProfileEditForm` / `AvatarUploader` / `ProfileStatsCard` | ❌ 全仓不存在（含 `src/components/ProfilePage/` 空目录、git 历史无任何提交） | — |

**关键结论**：

1. **`ProfileHeader` + `ProfileEditForm` + `AvatarUploader` 三个语义可被 `UserProfile` 完全覆盖。**
   `UserProfile` 组件内部已实现：头像预览与上传（`POST /api/user/avatar`）、头像删除（`DELETE /api/user/avatar`）、
   姓名 / 邮箱展示、编辑模式下的 name / bio 表单（`PATCH /api/user/settings`）。
   其 `userId` prop 已被标注为废弃（"资料读取改由 /api/auth/me 按登录令牌主体确定"），传空串即可。

2. **`ProfileStatsCard`（×3）无法忠实还原。**
   仓库中不存在「用户维度统计」端点：
   - `/api/v1/tenants/[id]/stats` 是**租户**维度，与本页无关；
   - `src/app/api/user/` 下只有 `avatar` / `preferences` / `profile` / `settings` 四个端点，
     均不返回统计聚合数据。
   因此**不臆造**统计卡片（编造假数据会误导用户）。改为承接「设置摘要」语义，
   使用同样存在且已在其它路由使用的 `UserSettingsPage`。

3. 该页面自身不改动 API 契约注释以外的行为；`metadata` 导出保留（仍是 server component 外壳，
   内部渲染 client component 合法）。

### 2.5 修复内容（`src/app/profile/page.tsx`）

- 新增 import：`import { UserProfile } from '@/components/UserProfile'`、
  `import { UserSettingsPage } from '@/components/UserSettings'`。
- 三个未定义组件 → `<UserProfile userId="" />`。
- `ProfileStatsCard ×3` → `<UserSettingsPage />`。
- 保留原有 `metadata` 导出、API 契约注释与安全说明，并**追加**一段「组件映射说明」，
  记录每个被替换组件的去向与 StatsCard 不可还原的原因，避免后人误以为是随手删减。
- **未删除** `src/app/profile/page.tsx`，**未创建**任何虚构组件。

### 2.6 验收结果

```
cd /root/.openclaw/workspace && npx tsc --noEmit
→ 无输出，EXIT=0 ✅   （profile 页 6 个错误归零，主仓其余部分无回归）

npx eslint src/app/profile/page.tsx
→ 无输出，EXIT=0 ✅
```

---

## 3. 回归测试（7zi-frontend）

```
cd 7zi-frontend && npx vitest run src/app/api
→ Test Files  63 passed (63)
   Tests       893 passed (893)
   Duration    100.11s
→ EXIT=0 ✅
```
与任务书基线（63 文件 / 893 用例）完全一致，无回归。

---

## 4. 改动文件清单

| 文件 | 改动 |
|---|---|
| `7zi-frontend/src/app/api/ai/conversations/route.ts` | 移除未使用的 `type AIConversation` 导入 |
| `7zi-frontend/src/app/api/performance/alerts/route.ts` | 3 × `catch (error)` → `catch` |
| `7zi-frontend/src/app/api/performance/cache/route.ts` | 3 × `catch (error)` → `catch` |
| `7zi-frontend/src/app/api/performance/queries/route.ts` | 3 × `catch (error)` → `catch` |
| `7zi-frontend/src/app/api/performance/stats/route.ts` | 2 × `catch (error)` → `catch` |
| `src/app/profile/page.tsx` | 4 个未定义组件 → `UserProfile` + `UserSettingsPage`；补 import 与映射说明注释 |
| `docs/reports/2026-12-25-R324-C-eslint-and-profile-diagnosis.md` | 本报告（新增） |

未执行任何 `git add / commit / stash / checkout / reset / clean`；未跑全量 vitest。

## 5. 遗留与建议（供后续 worker 参考）

1. **`src/components/ProfilePage/` 是空目录** —— 建议在确认无其他 worker 在制品后清理（本次未动）。
2. **用户维度统计缺失** —— 若产品确实需要 `/profile` 上的 3 张统计卡，
   需先新增真实端点（例如 `GET /api/user/stats`），再补 `ProfileStatsCard` 组件，
   不建议在前端硬编码假数据。
3. **主仓与 `7zi-frontend` 双份 profile 页并存** —— 两侧 `/profile` 实现不同（主仓走
   `UserProfile` + `UserSettingsPage`，7zi-frontend 走 `MobileLayout` + 主题切换），
   若需要统一行为需单独开任务。
4. 主仓 `src/app/api/user/profile/route.ts`（GET/PATCH profile）目前**没有任何前端调用方**
   （全仓引用仅测试 mock），实际生效的读端点是 `/api/auth/me`、写端点是 `/api/user/settings`。
   原 profile 页注释描述的契约与真实调用链存在偏差，建议后续统一。
