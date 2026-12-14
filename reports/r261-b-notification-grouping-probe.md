# R261-B 通知分组探针报告

> 范围：只读探针，未改任何源码/测试，未 commit。探针输出留 `/tmp/r261b/`（`vitest-out.txt` 为原用例复现；独立探针脚本因脱离工程 alias 解析失败，未采用，结论以原用例实测+静态证据为准）。

## 根因层级

**测试期望的分组顺序与实现契约不一致（契约层），不是分组/去重丢数据（实现层无丢条）**。

实测失败为 `expected 1 to be 2`（`notification-system.test.ts:326`），且断言 `:325 groups toHaveLength(2)` 已通过——即共有 2 组，INFO 组在，只是排在第二位（`groups[0]` 是 SUCCESS，count=1）。原背景记述「期望 INFO=2 实得 1」实为**顺序错位**，非 INFO 分组计数错误。

## 证据链（文件:行）

### 1. 用例本身

- `7zi-frontend/src/lib/services/__tests__/notification-system.test.ts:298-330`「should group notifications by type」：
  - 顺序塞入：INFO/MEDIUM「Info 1」(`:299-305`)、INFO/MEDIUM「Info 2」(`:307-313`)、SUCCESS/HIGH「Success 1」(`:315-321`)，均 `userId:'user-1'`。
  - 断言：`groups` 长度 2（`:325`）；`groups[0].count===2 && type===INFO`（`:326-327`）；`groups[1].count===1 && type===SUCCESS`（`:328-329`）。**无注释说明期望依据**，仅隐含假设「INFO 组排第一」。
  - 分组配置（`beforeEach`，`:28-42`）：`groupByType:true, groupByPriority:false, groupByUser:true`，余项 false。
- 实测复现（`/tmp/r261b/vitest-out.txt`）：`FAIL ... expected 1 to be 2` 于 `:326:31`；`groups` 长度断言 `:325` 通过。

### 2. 实现层（无去重丢条、无过滤挤掉）

- 客户端 `7zi-frontend/src/lib/services/client-notification-manager.ts`：
  - `addNotification`（`:183-199`）：生成新 id（`generateSecureId`）+ `Date.now()` 后 `saveNotification` 入 IndexedDB，无去重合并。
  - `getGroups`（`:228-304`）：先取通知（带 `since = now - maxGroupAge`），按 `generateGroupId` 入 `groupsMap`，逐条 `count++` 并 `push`（`:268-270`），**无任何去重/过滤丢弃逻辑**；类型/优先级过滤仅在传入相应 filter 时生效（`:282-289`，本例只有 userId）。
  - 分组键 `generateGroupId`（`:310-340`）：启用项拼 `type:x|user:y`。本例两条 INFO/MEDIUM/user-1 同键 `type:INFO|user:user-1` → 同组 count=2；SUCCESS 独立成组。
  - **排序是关键**：`groups.sort((a,b)=>b.updatedAt-a.updatedAt)`（`:291-292`）。三条通知在同一毫秒内快速塞入时 `createdAt` 极可能同值/递增到 SUCCESS 最大 → SUCCESS 组 `updatedAt` ≥ INFO 组 → SUCCESS 排首位。`groups[0].count` 因此为 1（SUCCESS），与实测吻合。IndexedDB 取数亦按 `createdAt` 倒序（`notification-indexeddb.ts` `getNotifications` 排序段），不改变组内计数。
- 结论：实现层**没有**「分组丢一条 / 去重合并 / 过滤挤掉」；纯粹是排序口径与测试隐含假设冲突，且同毫秒时序使结果不稳定（retry 后仍失败）。

### 3. 契约层（文档与双实现口径）

- 设计文档 `7zi-frontend/REPORT_NOTIFICATION_CENTER_v1122_20260404.md`：
  - `:19`「实现通知分组与聚合（相同类型的通知合并显示）」；`:296-311` §5.1 分组策略仅定义 `GroupingConfig` 字段，**未规定组间排序**；分组示例（`:311-320`）为「任务分配 (3)」在「任务完成 (2)」前，仅示意无排序规则。
  - `:335-338` §5.2 优先级排序「紧急 > 高 > 中 > 低；同优先级按时间倒序」——该规则在文档语境是**通知列表**排序，未明示适用于通知**分组**列表。
- 后端（服务端）`7zi-frontend/src/lib/services/notification-manager.ts`：`getGroups`（`:395-441`）组排序同样是 `b.updatedAt - a.updatedAt`（`:429-430`，注释「Sort by updated time descending」），且其计数在 `addToGroup`（`:169-219`）累加，无去重。**前后端同口径：updatedAt 倒序**。
- 客户端 `getGroups` 注释 `:291`「按更新时间倒序」与后端一致。
- 仓内先例（其他测试依赖口径）：
  - 服务端 `notification-manager.test.ts:153-157`「按类型分组」两条 INFO → 断言 `groups[0].count===2`，但该用例**只有一组**，不依赖组间顺序。
  - 同文件 `:376-392` 组断言只查长度/过滤/上限，不查顺序；`:549-550` 亦为单组 count 断言。**没有任何仓内用例锁定「多组间按类型/插入序」的顺序**。
  - 调用方 `src/lib/services/use-notifications.ts:81-99` `useNotificationGroups` 直接透传 `getGroups` 结果给 UI，未对顺序另行假设。

## 判定

**契约未定（需主人拍板）**，但偏向「测试期望有误」：

- 实现与文档、与后端同口径（`updatedAt` 倒序）三方一致，且无任何调用方/测试依赖「首组必为 INFO」。
- 文档 §5.2 的「优先级序」从未被明示为分组排序，实现也未按此排序分组——若主人认为分组应按优先级序（SUCCESS/HIGH 也应排第一，则本用例断言方向恰好相反），或按类型固定序、或按插入序，均属新定契约，需拍板后双端同步改。

## 选项与建议口径（≤2 个）

### 选项 A（建议）：维持 `updatedAt` 倒序契约，改测试断言为顺序无关

- 改动面：仅 `notification-system.test.ts:323-329`（按 type 查找组再断言 count，或断言为集合比较）。
- 调用方影响：零（UI 现行为不变）。
- 与 B 差异：不改任何运行时行为；仅消除对不稳定同毫秒排序的依赖。

### 选项 B：改分组排序为「优先级序（紧急>高>中>低）→ updatedAt 倒序」并同步双端与文档

- 改动面：`client-notification-manager.ts:292`、`notification-manager.ts:377,430` 两处排序；`REPORT_NOTIFICATION_CENTER...md` §5.1/5.2 补明分组排序规则；`notification-system.test.ts` 与服务端测试相应断言（本例 SUCCESS/HIGH 将确实排首位，断言需对调）。
- 调用方影响：`useNotificationGroups` 展示顺序变化（组列表重排），需回归通知中心 UI。
- 与 A 差异：改变产品行为（高优先级组恒置顶），影响面与回归成本远大于 A；且文档现行 §5.2 本就可解读为已如此规定，选 B 等于追认该解读。

建议选 **A**：三方证据（文档未定组序、双端实现一致、零调用方依赖）均支持现行实现，问题仅在用例把瞬时顺序写死。

## 可立即执行项清单（主人拍板前均不得执行）

- [ ] 【需拍板·选 A 后】改 `notification-system.test.ts:325-329` 为顺序无关断言 —— 拍板前禁止执行。
- [ ] 【需拍板·选 B 后】改双端 `getGroups` 排序 + 文档 §5.1/5.2 + 双端测试断言 —— 拍板前禁止执行。
- [ ] 【无需拍板亦不得擅自】在本报告范围外做任何源码/测试改动、commit —— 本探针已遵守，后续执行须另行派单。

---

## 主管复核结论（2026-12-15 02:52，R261-C 复核后追加）

1. **根因层级确认**：契约层（组序未定）+ 同毫秒排序不稳定，非实现丢条。报告独立探针（/tmp/r261b/probe.test.ts）实测：两条 INFO 同组 count=2、SUCCESS 独立成组，计数无误；`expected 1 to be 2` 是 `groups[0]` 恰为 SUCCESS 组（updatedAt 最大）。
2. **订正报告 §3 文档引用**：`REPORT_NOTIFICATION_CENTER_v1122_20260404.md:296-311` §5.1 仅定义 `GroupingConfig` 字段，未规定组间排序；§5.2（:335-338）「紧急>高>中>低、同优先级按时间倒序」语境是通知**列表**排序，未明示适用于分组列表——报告判定正确，引用时勿张冠李戴。
3. **选项 A 证据充分，推荐 A**：文档未定组序 + 双端实现一致（`client-notification-manager.ts:292` 与 `notification-manager.ts:429-430` 均为 updatedAt 倒序）+ 零调用方/测试依赖首组顺序。但 A/B 仍属产品口径，**须主人拍板后才可派单**（探针已明确禁止先斩后奏）。
