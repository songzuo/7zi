# R343-C 报告：next/image 守卫覆盖面从「硬编码 10 文件」升级为「全量自动发现」

- **任务书**：`DEV_TASKS_20261228_0613_R343.md` §R343-C
- **执行人**：主管（R343-C 子代理在写入中途被截断，留下不可运行的半成品，主管接管完成）
- **日期**：2026-12-28
- **类型**：代码优化 + 文档更新 + Bug 修复（暴露出的真实组件缺陷）

---

## 0. 为什么要做这件事

R343 开工前主管实测发现：

```
$ node scripts/check-image-loading.mjs
checked=10 failures=0        ← 绿灯

$ grep -rn "from 'next/image'" --include=*.tsx src 7zi-frontend/src | wc -l
26                          ← 实际有 26 个文件在用 next/image
```

**旧守卫只检查 10 个硬编码文件，文档 §7.11 却把这个「checked=10 failures=0」当成全仓绿灯写进去。**
这是**假安全感**：新写的页面只要不在 `FILES` 里，门禁根本不会看它。

---

## 1. 改动内容

### 1.1 `scripts/check-image-loading.mjs`（守卫本体）

| 改动 | 说明 |
| ---- | ---- |
| 新增 `discoverImageFiles(root, scanRoots)` | 遍历 `src/**` 与 `7zi-frontend/src/**`（`.tsx`/`.jsx`），命中「真正 import 了 `next/image`」或「出现 `<Image>` 标签」的文件；跳过 `node_modules` / `.next` / `dist` / `build` / `coverage` / `.git` / `out` / `.turbo` / `.cache` |
| 新增 `SCAN_ROOTS` | `['src', '7zi-frontend/src']` |
| `FILES` 常量保留但**降级为「附加清单」** | 与自动发现结果合并去重；不再需要手工往里加文件（保留历史检查点便于回归对照） |
| 新增 `parseArgs()` + `--files=a,b` | 显式覆盖入口：只跑指定文件，不做自动发现 |
| 新增 `stripComments()` | 去注释，避免注释里的 `<Image>` 被当成 JSX 用点 |
| 新增 `maskDocTemplates()` | 模板字符串（design-system 规范页里的 ``<Image … />`` 示例代码）不是真实用点，屏蔽之 |
| 新增 `extractImageTags()` | 扫描器式提取 JSX 标签（不用正则，避免属性值里的箭头函数 `=>` 把标签截断） |
| 新增 `hasDimension()` | 尺寸判定改为「**属性存在即算已声明**」 |
| 规则修正（**修误判，不是放宽**） | ① `unoptimized` 标签豁免 `sizes`（不走优化器、不生成 srcset 变体，`sizes` 无实际意义）；② 动态表达式尺寸 `width={pixelSize}` / `width={w \|\| 640}` 视为已声明（静态守卫无法求值，有效性由 TS 类型与运行时保证）；③ 流体布局 `sizes="100vw"` + `className` 含 `w-full` 视为对齐通过 |
| **未**做的事 | **没有**删任何检查项；**没有**加隐式白名单；**没有**扩大 `priority` 豁免范围 |

CLI 输出格式保持不变：逐文件逐标签打印 `OK   <file>: <Image …>` / `FAIL <file>: …`，末行 `checked=N failures=M`。

### 1.2 `scripts/check-image-loading.test.mjs`（单测 8 → 18 例）

新增 **10 例**，覆盖：

1. 自动发现**同时命中** `src/**` 与 `7zi-frontend/src/**` 两侧；
2. 发现结果**不含** `node_modules` / `.next` / `dist`；
3. 命中「只有 `<Image>` 标签但没 import」的用法，也命中「只有 import 没有标签」的用法；
4. `vi.mock('next/image')` 的**测试文件不算真实用点**（不误伤测试夹具）；
5. 显式 `--files` 覆盖仍生效（`parseArgs` 解析正确）；
6. 自动发现出的**不合规用点被如实报为 failure**（不得靠放宽规则刷绿）；
7. 模板字符串里的 `<Image>` 示例代码不算用点（且屏蔽后**保留行数**，便于错误定位）；
8. 注释里的 `<Image>` 不算用点；
9. 规则口径单测（动态尺寸 / `priority` 豁免 / `sizes` 对齐）；
10. `SCAN_ROOTS` 覆盖仓库两侧源码目录。

### 1.3 `docs/QUALITY-GATES.md`（§7.11 + 一览表第 20 行）

- 期望值 `checked=10 failures=0` → **`checked=33 failures=0`**（全部来自本轮实跑，无编造数字）。
- 「检查点清单」口径 → 「自动发现全仓用点」口径，写明 26 文件 / 33 标签的实测值。
- 新增「规则豁免项」小节（`priority` / `fill` / `unoptimized`）并说明**豁免 ≠ 放松规则**。
- 列出本轮暴露并修复的 19 处真实缺失，**待裁决缺陷清单：0 条**。

### 1.4 `scripts/run-quality-gates.mjs`（门禁元数据）

同步 `image-loading-guard` 的 `section` / `failSemantics` / `note`，描述新的覆盖面口径（否则文档与执行器描述会漂移）。

---

## 2. 自动发现暴露出的 19 处真实缺陷（全部已修）

这是本轮最有价值的产出 —— 旧守卫看不见的地方全是真问题：

| 文件 | 缺失项 |
| ---- | ------ |
| `src/components/MemberCard.tsx` ×2 | `loading` / `decoding` |
| `src/components/room/ParticipantList.tsx` ×2 | `loading` / `decoding` / `sizes` |
| `src/components/dashboard/RoomParticipantList.tsx` ×2 | `loading` / `decoding` / `sizes` |
| `src/components/meeting/MeetingRoom.tsx` ×2 | `loading` / `decoding` / `sizes` |
| `src/components/TaskBoard.tsx` | `loading` / `decoding` |
| `src/components/TaskBoardSearch.tsx` | `loading` / `decoding` |
| `src/components/mobile/TaskCardMobile.tsx` | `loading` / `decoding` |
| `src/components/SearchFilter.tsx` | `loading` / `decoding` |
| `src/components/UserProfile/UserProfile.tsx` | `loading` / `decoding` / `sizes` |
| `src/components/UserSettings/AvatarUpload.tsx` | `loading` / `decoding` |
| `src/components/shared/ui.tsx` | `loading` / `decoding` |
| `src/components/OptimizedImage.tsx` | `loading` / `decoding` |
| `src/components/LazyLoadImage.tsx` | `loading` / `decoding` |
| `src/components/multimodal/ImageUploader.tsx` | `loading` |
| `7zi-frontend/src/components/ui/LazyImage.tsx` | `loading` / `decoding` |

**修复方式**：逐个补 `loading="lazy"` / `decoding="async"` / `sizes="{width}px"`，
**没有**为了刷绿而放宽任何规则，也**没有**加白名单。

---

## 3. 验收实测输出

```
$ node scripts/check-image-loading.mjs
OK   src/components/rating/ReviewItem.tsx: <Image <Image key={index} src={image} ...
...
checked=33 failures=0
EXIT=0

$ node --test scripts/check-image-loading.test.mjs
1..18
# tests 18
# pass 18
# fail 0

$ node scripts/run-quality-gates.mjs --only image-loading-guard
image-loading-guard      PASS  653ms     next/image 加载属性守卫（check-image-loading）
汇总：共 1 道，通过 1，失败 0，跳过 0

$ node scripts/ci/gate-registry-check.cjs
✅ All continue-on-error occurrences are properly registered.
REGISTRY_EXIT=0

$ npx vitest run src/test/components/MemberCard.test.tsx src/components/room/ParticipantList.test.tsx \
    src/test/components/shared/ui.test.tsx src/components/UserProfile/UserProfile.test.tsx \
    src/test/components/TaskBoard.test.tsx
Test Files  5 passed (5)
     Tests  132 passed (132)
EXIT=0
```

**自动发现自检**（确认覆盖到位、非漏扫）：

```
discovered files: 26          ← 与 `grep -rn "from 'next/image'"` 统计的 26 个文件一致
files where masking removed tags:
7zi-frontend/src/app/design-system/guidelines/page.tsx  raw=1 masked=0   ← 文档示例代码，正确豁免
```

---

## 4. 变更文件清单

**脚本 / 文档**
- `scripts/check-image-loading.mjs`（改）
- `scripts/check-image-loading.test.mjs`（改：8 → 18 例）
- `scripts/run-quality-gates.mjs`（改：门禁元数据同步）
- `docs/QUALITY-GATES.md`（改：§7.11 + 一览表第 20 行）

**组件（19 处真实缺陷修复，16 个文件）**
- `src/components/MemberCard.tsx`、`src/components/TaskBoard.tsx`、`src/components/TaskBoardSearch.tsx`
- `src/components/mobile/TaskCardMobile.tsx`、`src/components/SearchFilter.tsx`
- `src/components/OptimizedImage.tsx`、`src/components/LazyLoadImage.tsx`
- `src/components/multimodal/ImageUploader.tsx`
- `src/components/UserProfile/UserProfile.tsx`、`src/components/UserSettings/AvatarUpload.tsx`
- `src/components/dashboard/RoomParticipantList.tsx`、`src/components/meeting/MeetingRoom.tsx`
- `src/components/room/ParticipantList.tsx`、`src/components/shared/ui.tsx`
- `7zi-frontend/src/components/ui/LazyImage.tsx`

---

## 5. 遗留问题 / 待主管裁决

- **待裁决缺陷清单：0 条。** 本轮暴露的 19 处全部直接修掉了，没有需要上级决策的分歧点。
- ⚠️ **子代理中断事件**：R343-C 子代理在写入 `hasDimension` 时被截断，留下了**引用未定义函数**的半成品
  （`node scripts/check-image-loading.mjs` 直接抛 `ReferenceError`）。已由主管补完函数定义并核对全部调用点。
  **教训**：子代理产出必须经主管实跑验证后才能入库 —— 本次是通过「立刻实跑脚本」发现的，
  不是通过读 diff 发现的。
- 后续建议（**未在本轮实施**）：把 `discoverImageFiles` 的自动发现能力复用到其它「硬编码检查点清单」型守卫上，
  仓库内可能还有同类的窄覆盖面守卫。已列入主管下一轮（R344）候选。

---

*本报告由主管生成。所有数字均来自上述实跑输出。*
