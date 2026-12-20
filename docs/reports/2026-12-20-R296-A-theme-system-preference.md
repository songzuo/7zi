# R296-A：useThemeEnhanced 系统偏好（暗色）检测失败修复

- 日期：2026-12-20
- 负责范围：`src/hooks/useThemeEnhanced.ts`、`src/hooks/__tests__/useThemeEnhanced.test.ts`
- 分支 / HEAD：main @ `ab8c7207c4`（未 commit，由主管统一入库）

---

## 1. 复现与失败断言原文

命令：

```bash
cd /root/.openclaw/workspace && npx vitest run src/hooks/__tests__/useThemeEnhanced.test.ts
```

失败用例（2 个）：

```
FAIL  src/hooks/__tests__/useThemeEnhanced.test.ts > useThemeEnhanced > Initial State > should detect system preference for dark mode
FAIL  src/hooks/__tests__/useThemeEnhanced.test.ts > useThemeEnhanced > Computed States > should return isDark correctly for system theme (dark)
```

断言原文（两处完全一致）：

```
AssertionError: expected false to be true // Object.is equality

- Expected
+ Received

- true
+ false
```

失败位置：

- `src/hooks/__tests__/useThemeEnhanced.test.ts:98` → `expect(result.current.systemPrefersDark).toBe(true)`
- `src/hooks/__tests__/useThemeEnhanced.test.ts:420` → `expect(result.current.isDark).toBe(true)`

修复前统计：`Test Files 1 failed (1) | Tests 2 failed | 29 passed (31)`。

---

## 2. 根因分析

### 2.1 结论：**生产代码缺陷**（不是测试过期，也不是测试桩问题）

三个候选原因逐一排除：

**(a) 测试桩 `createMockMediaQueryList` 没让 matchMedia 返回 matches=true —— 排除。**

`createMockMediaQueryList(true)` 构造的对象里 `matches: true`，`window.matchMedia = mockMatchMedia` 确实返回该对象。同一文件里「light 系统偏好」用例（`createMockMediaQueryList(false)`）断言 `systemPrefersDark === false` 是通过的 —— 说明 matchMedia 桩本身工作正常，区别只在 `matches` 的真假。桩没问题。

**(b) 微任务未 flush 属于「测试写法问题」—— 排除，理由如下。**

原实现：

```ts
const [systemPrefersDark, setSystemPrefersDark] = useState(false)

useEffect(() => {
  const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
  queueMicrotask(() => {
    setSystemPrefersDark(mediaQuery.matches)
  })
  ...
}, [])
```

`useState(false)` 的初值恒为 `false`，真正的系统偏好要等微任务执行后才写回 state。也就是说：

- **首次渲染**（以及与之同批提交的所有同步读取）拿到的 `systemPrefersDark` 一定是 `false`；
- 于是 `theme === 'system'` 时 `effectiveIsDark = systemPrefersDark = false`，**尽管系统偏好是暗色，isDark 首帧却是 false**；
- 下一个微任务跑完才纠正为 true。

如果只是「测试没等微任务」，那把它改成「测试写法问题」的前提是：**生产环境首帧渲染出来的 isDark 是对的**。但事实相反 —— 首帧渲染出来的就是错的。SSR 场景下 `window` 根本不存在，微任务路径完全走不到；客户端首帧（hydration 前后）也会先亮一帧再切暗色，属于典型的**主题闪烁（FOUC of theme）**。

而 `useThemeEnhanced` 的 `isDark` 是要被组件直接消费的（例如 `src/test/dark-mode/dark-mode.test.tsx` 里的 `data-testid="isDark"`、以及 `ThemeSelector` 的选中态）。首帧错误的主题值会被这些消费者真实看到。所以「首帧必须正确」是生产行为要求，不是测试洁癖。

顺带说明 `queueMicrotask` 的引入历史：commit `05667d3ee8`（2026-10-27）把它从同步调用改成了微任务（该提交同时改了 `src/hooks/useThemeEnhanced.ts`），此后 `38f793e8c1` 修测试时这两个用例还能过，是因为当时该测试文件带的 `@ts-nocheck` 与当时的断言顺序恰好掩盖了时序问题；`ab8c7207c4`（R295）摘掉 `@ts-nocheck`、把 matchMedia 桩改成严格类型的工厂函数后，时序问题暴露成硬失败。**结论：生产缺陷被测试重写「暴露」出来，缺陷本身在生产代码里。**

**(c) 断言过期 —— 排除。** 断言「系统偏好为暗色时 isDark 为 true」正是任务书里点名要保证的生产行为，且与 `src/stores/preferencesStore.ts` 的 `computeDarkMode()`（`theme === 'system'` → `window.matchMedia('(prefers-color-scheme: dark)').matches`）语义完全一致。断言没问题。

### 2.2 缺陷的准确描述

`useThemeEnhanced` 的 `systemPrefersDark` 初值是硬编码 `false`，真实值被推迟到微任务里写入。后果：

1. 首帧 `systemPrefersDark` 错误（false）；
2. `theme === 'system'` 时首帧 `isDark` 错误（false）；
3. 系统偏好为暗色的用户会看到一帧亮色主题 —— 主题闪烁。

---

## 3. 修复手法

只改生产代码 `src/hooks/useThemeEnhanced.ts`（**测试文件一行未动**，断言原样保留）：

1. 新增模块级工具函数 `readSystemPrefersDark()`：
   - `typeof window === 'undefined'` → `false`（SSR 安全）；
   - `typeof window.matchMedia !== 'function'` → `false`（老浏览器 / 测试环境兜底）；
   - 调用抛异常 → `false`（`try/catch` 兜底）。
2. `useState` 改为**惰性初始化**：`useState<boolean>(readSystemPrefersDark)`。
   React 只在首次挂载时调用该 initializer，因此首帧即拿到真实的系统偏好，`isDark` 从第一帧起就正确。
3. `useEffect` 里保留一次**同步**对齐 `setSystemPrefersDark(mediaQuery.matches)`（取代原来的 `queueMicrotask`）：
   - 覆盖「SSR 端渲染 → 客户端 hydrate」以及 matchMedia 结果在两次读取间变化的兜底；
   - 值相同时 React 自身 bail out，不会产生多余渲染。
4. `change` 事件的监听逻辑完全不变，实时跟随系统偏好的能力保留。

未使用 `it.skip` / 放宽断言 / 调大 timeout，未新增 `as any`。

---

## 4. 修复后验证

### 4.1 目标测试文件

```
 ✓ src/hooks/__tests__/useThemeEnhanced.test.ts (31 tests) 502ms

 Test Files  1 passed (1)
      Tests  31 passed (31)
```

### 4.2 类型检查

```bash
NODE_OPTIONS=--max-old-space-size=3072 npx tsc --noEmit -p tsconfig.json
# 无输出，退出码 0 → 0 错误
```

### 4.3 邻域回归（未引入新失败）

```bash
npx vitest run src/test/dark-mode/dark-mode.test.tsx src/stores/__tests__
# Test Files  1 failed | 6 passed (7)
#      Tests  4 failed | 213 passed (217)
```

`src/test/dark-mode/dark-mode.test.tsx` 的 4 个失败是**改动前就存在**的既有失败：把 `src/hooks/useThemeEnhanced.ts` 还原成 HEAD 版本重跑，结果完全相同（`4 failed | 13 passed (17)`）。该文件不在本次可写范围内，且失败点与本次改动无关（`ThemeSelector` 可见性等待超时）。详见第 6 节。

---

## 5. 改动文件清单

- `src/hooks/useThemeEnhanced.ts`（+34 / -6）：核心修复
- `src/hooks/__tests__/useThemeEnhanced.test.ts`：**未修改**（断言原样保留，全绿靠生产代码修复达成）
- `docs/reports/2026-12-20-R296-A-theme-system-preference.md`：本报告

补丁：`git diff HEAD > /tmp/r296-A.patch`（仓库根目录执行）。
注：该工作副本同时存在其它 worker 的未提交改动（`HEARTBEAT.md`、`botmem`、`src/components/analytics/__tests__/AnalyticsChart.test.tsx`、`src/lib/export/batch/batch-exporter.ts`），因此 `/tmp/r296-A.patch` 会包含这些**非本次**改动。本次改动可用 `git diff HEAD -- src/hooks/useThemeEnhanced.ts` 单独提取。
未执行 git commit。

---

## 6. 未修完 / 需主人裁决项

1. **`src/test/dark-mode/dark-mode.test.tsx` 既有 4 个失败（范围外，未动）**
   - 与本次修复无关（改动前后一致失败），失败点是 `waitFor(() => expect(screen.getByText('浅色模式')).toBeVisible())` 超时，涉及 `ThemeSelector` 组件可见性。
   - 该文件不在 R296-A 的可写范围内，如需处理请另行派单（涉及 `src/components/ui/ThemeSelector` 与该测试文件）。
2. **`preferencesStore` 与本 hook 的系统偏好读取路径重复**
   - `src/stores/preferencesStore.ts` 的 `computeDarkMode()` 也会调 `window.matchMedia`，本 hook 现在首帧也会调一次 —— 即 theme='system' 时首帧会有两次 `matchMedia` 调用（一次来自 store 的 `isDark` 快照计算，一次来自本 hook 的惰性初始化）。功能上无副作用（都是读操作），但若后续关心调用次数/性能，可考虑统一到 store 单点读取。此项涉及范围外文件，未擅自改动。
3. **`src/app/layout.tsx` 的内联主题脚本**（第 181 行）在 `<head>` 里同步根据 `localStorage` + `matchMedia` 应用 `dark` class，已经覆盖了「首屏闪烁」的主要场景；本次 hook 修复解决的是 React 侧组件消费 `isDark` 的首帧正确性，两者互补、未冲突。
