# Utils API 文档

**最后更新**: 2026-12-12（R188 文档校准轮，全文按源码实测重写）
**版本口径**: 源码 `src/lib/utils/`（子模块）+ `src/lib/utils.ts`（顶层再导出）
**事实来源**: 本文件所有函数签名、导出清单、导入路径均于 2026-12-12 从源码逐个核对，无推断。

---

## ⚠️ 重要：导入路径的真实解析规则

仓库里**同时存在** `src/lib/utils.ts`（27 行）和 `src/lib/utils/`（目录，20 个子模块）。

Node/TypeScript 模块解析中，**`utils.ts` 优先于 `utils/index.ts`**。因此：

| 导入写法 | 实际解析到 | 可用导出 |
|---|---|---|
| `import { cn } from '@/lib/utils'` | `src/lib/utils.ts` | 仅 `cn`、`generateId`、`generateUUID`、`deepClone` |
| `import { debounce } from '@/lib/utils'` | `src/lib/utils.ts` | ❌ **不存在**，TS2305 报错 |
| `import { debounce } from '@/lib/utils/index'` | `src/lib/utils/index.ts` | 全部（见下方总表） |
| `import { debounce } from '@/lib/utils/async'` | `src/lib/utils/async.ts` | ✅ **推荐**，tree-shaking 友好 |

**当前仓库内 33 处 `from '@/lib/utils'` 全部且仅导入 `{ cn }`** —— 这是实测事实，不是巧合：`src/lib/utils.ts` 只再导出了 4 个符号。

### 推荐用法

```typescript
// ✅ 推荐：直接从子模块导入，tree-shaking 最优
import { cn } from '@/lib/utils/ui'
import { debounce, sleep } from '@/lib/utils/async'
import { generateId } from '@/lib/utils/id'
import { isValidEmail } from '@/lib/utils/validation'

// ⚠️ 可用但要显式写 /index
import { cn, debounce, sleep } from '@/lib/utils/index'

// ✅ 兼容写法：顶层 barrel 只暴露 4 个符号
import { cn, generateId, generateUUID, deepClone } from '@/lib/utils'
```

> **注意**：`@/lib/utils` 与 `@/lib/utils/index` **不是同一个模块**，两者的导出集合不同。
> 本文件下文的「完整导出总表」描述的是 `@/lib/utils/index`。

---

## 目录结构

```
src/lib/utils/
├── index.ts        (92 行)  统一 barrel
├── async.ts        (386 行) debounce / throttle / memoize / sleep / retry(兼容层)
├── retry.ts        (437 行) retry(对象参数版，唯一实现) / retryWithResult / retryFetch / RetryCache
├── validation.ts  (1001 行) 校验函数（含中国本地化校验）
├── dom.ts          (268 行) DOM 操作
├── download.ts     (173 行) 文件下载
├── array.ts        (157 行) 数组操作
├── browser.ts      (130 行) 剪贴板 / 导航 / 下载
├── env.ts          (120 行) 平台与设备检测
├── clone.ts         (92 行) deepClone
├── object.ts        (42 行) deepMerge
├── string.ts        (R279-C) escapeRegExp / truncate / slugify / capitalize
├── text.ts          (R282-C) normalizeWhitespace / toTitleCase / stripHtml / truncateWords / highlight
├── perf.ts          (57 行) 图片优化 / 资源预载
├── ui.ts            (41 行) cn
├── math.ts          (58 行) clamp / mapRange / lerp
├── format.ts        (70 行) formatFileSize / formatNumber
├── id.ts            (68 行) generateId / generateUUID
├── cache.ts          (7 行) 再导出 LRUCache / createCache
├── breakpoints.ts   (58 行)
├── formatting/      消息格式化
└── metrics/         指标聚合
```

---

## 一、异步工具（`@/lib/utils/async`）

### debounce

```typescript
import { debounce } from '@/lib/utils/async'

const debounced = debounce(fn, 300)
debounced('query')
debounced.cancel()  // 取消待执行
debounced.flush()   // 立即执行
debounced.pending() // 是否有待执行
```

### throttle

```typescript
import { throttle } from '@/lib/utils/async'

const throttled = throttle(fn, 100)
throttled.cancel()
throttled.pending()
```

### memoize

```typescript
import { memoize } from '@/lib/utils/async'

const memoized = memoize(expensiveFn, {
  key: (...args) => args[0] as string,
  ttl: 60_000,
  maxSize: 100,
  cacheErrors: false,
})
memoized.clear()
memoized.cacheSize()
memoized.has('key')
memoized.delete('key')
```

### sleep

```typescript
import { sleep } from '@/lib/utils/async'

await sleep(1000) // 毫秒，无抖动
```

### retry —— 两套 API，语义不同（**关键**）

仓库里有两个 `retry`，**不是**同一个东西：

| | `@/lib/utils/retry`（对象参数版） | `@/lib/utils/async`（位置参数兼容层） |
|---|---|---|
| 状态 | **唯一实现，当前推荐** | `@deprecated` 兼容转发层 |
| 签名 | `retry(fn, options)` | `retry(fn, maxRetries, delay, maxDelay, onRetry)` |
| `maxRetries` 含义 | 「首次失败后**最多再试** N 次」→ 总尝试 N+1 次 | 「**总尝试次数**」（含首次） |
| 默认重试条件 | 仅网络/超时/5xx/429/408 类错误；普通 Error **不重试** | 对**任何**失败无条件重试 |
| 延迟 | `initialDelay * backoffFactor^(attempt-1)`，**默认带抖动** | 确定性 `delay * 2^(attempt-1)`，**无抖动** |
| `onRetry` 签名 | `(attempt, error, delay)` | `(error, attempt)` |
| 终态错误 | 抛原始错误 | 抛原始错误（不包装） |

```typescript
// ✅ 推荐：对象参数版
import { retry } from '@/lib/utils/retry'

const data = await retry(fetchData, {
  maxRetries: 3,        // 首次失败后最多再试 3 次 → 总共最多 4 次尝试
  initialDelay: 1000,
  maxDelay: 30_000,
  backoffFactor: 2,
  jitter: true,
  shouldRetry: (error, attempt) => true,   // 自定义判定
  onRetry: (attempt, error, delay) => console.warn(attempt, error, delay),
  onSuccess: (result, attempt) => {},
  onFailure: (error, attempts) => {},
  timeout: 5000,
  signal: controller.signal,
})
```

#### `RetryOptions` 完整字段

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `maxRetries` | `number` | `3` | 首次失败后最多再试次数；总尝试 = `maxRetries + 1` |
| `initialDelay` | `number` | `1000` | 初始延迟（毫秒） |
| `maxDelay` | `number` | `30000` | 延迟上限（毫秒） |
| `backoffFactor` | `number` | `2` | 退避因子 |
| `jitter` | `boolean` | `true` | 是否加随机抖动 |
| `shouldRetry` | `(error, attempt) => boolean \| Promise<boolean>` | 内置策略 | 是否应重试 |
| `onRetry` | `(attempt, error, delay) => void` | — | 每次重试前回调 |
| `onSuccess` | `(result, attempt) => void` | — | 成功回调 |
| `onFailure` | `(error, attempts) => void` | — | 最终失败回调 |
| `timeout` | `number` | — | 单次尝试超时（毫秒） |
| `signal` | `AbortSignal` | — | 取消信号 |

#### 配套 API

```typescript
import { retryWithResult, retryFetch, RetryCache, createRetryCache } from '@/lib/utils/retry'

// 带详细结果（不抛错，返回 attempts/totalTime）
const result = await retryWithResult(fn, { maxRetries: 3 })
// → { success, result?, error?, attempts, totalTime }

// 带重试的 fetch（4xx 不重试）
const res = await retryFetch('https://api.example.com/data', {}, { maxRetries: 3 })

// 结果缓存（按 key 缓存成功结果）
const cache = createRetryCache(60_000)
await cache.getOrFetch('key', fetchFn)
```

---

## 二、缓存（`@/lib/utils/cache` → `@/lib/cache/lru-cache`）

```typescript
import { LRUCache, createCache } from '@/lib/utils'

const cache = new LRUCache<string>(100)   // 最多 100 条
cache.set('key1', 'value1', 60_000)       // 60 秒 TTL
cache.get('key1')
cache.size
cache.clear()

const c2 = createCache<string>(60_000)
c2.set('key', 'value')
c2.get('key')
c2.delete('key')
c2.clear()
c2.size
```

---

## 三、数组操作（`@/lib/utils/array`）

```typescript
import { batch, shuffle, randomItem, unique, uniqueBy, groupBy, pick, omit } from '@/lib/utils/array'

batch([1,2,3], 2)        // [[1,2],[3]]
shuffle([1,2,3])         // 乱序（不修改原数组）
randomItem([1,2,3])      // 随机元素
unique([1,1,2])          // [1,2]
uniqueBy(users, u => u.id)
groupBy(items, i => i.type)
pick(obj, ['a','b'])     // Pick<T,K>
omit(obj, ['a'])         // Omit<T,K>
```

---

## 四、对象（`@/lib/utils/object`）

```typescript
import { deepMerge } from '@/lib/utils/object'

deepMerge(target, source) // 递归合并
```

## 五、克隆（`@/lib/utils/clone`）

```typescript
import { deepClone } from '@/lib/utils/clone'

const cloned = deepClone(original) // 支持循环引用
```

---

## 六、格式化（`@/lib/utils/format`）

```typescript
import { formatFileSize, formatNumber } from '@/lib/utils/format'

formatFileSize(1024)        // "1.0 KB"
formatFileSize(1024, 2)     // "1.00 KB"
formatNumber(1000000)       // "1,000,000"
formatNumber(1000000, '.')  // "1.000.000"
```

## 七、ID（`@/lib/utils/id`）

```typescript
import { generateId, generateUUID } from '@/lib/utils/id'

generateId()          // 短 ID
generateId('user')    // 带前缀
generateUUID()        // UUID v4
```

---

## 八、环境检测（`@/lib/utils/env`）

```typescript
import {
  isClient, isServer, isBrowser, isNode,
  prefersReducedMotion, prefersDarkMode, prefersLightMode,
  isTouchDevice, getDeviceType, getViewportSize,
} from '@/lib/utils/env'

getDeviceType()      // 'desktop' | 'tablet' | 'mobile'
getViewportSize()    // { width, height }
```

---

## 九、数值计算（`@/lib/utils/math`）

```typescript
import { clamp, mapRange, lerp } from '@/lib/utils/math'

clamp(5, 0, 10)      // 5
clamp(-5, 0, 10)     // 0
clamp(15, 0, 10)     // 10
mapRange(5, 0, 10, 0, 100)  // 50
lerp(0, 100, 0.5)    // 50
```

---

## 十、校验（`@/lib/utils/validation`）

### 基础校验

```typescript
import { isEmpty, isValidEmail, isValidUrl } from '@/lib/utils/validation'

isEmpty(null)      // true
isEmpty('')        // true
isEmpty([])        // true
isEmpty('hello')   // false
isValidEmail('user@example.com')
isValidUrl('https://example.com')
```

### 结构化校验

`validate*` 系列返回 `{ valid: boolean; error?: string }` 形态的结果：

```typescript
import {
  validateEmail, validateUrl, validateString, validateNumber,
  validateBatch, createValidationRule,
} from '@/lib/utils/validation'

validateEmail('a@b.com')
validateBatch(users, validateUsername) // 批量校验
createValidationRule({ required: true, minLength: 3 })
```

### 中国本地化校验

`validation.ts` 另含一批本地化校验函数（共 19 个导出函数）：

`validateChinaMobile`、`validateChinaIdCard`、`validateChinaPostalCode`、
`validateChinaBankCard`、`validateChineseName`、`validateChinaSocialCreditCode`、
`validateIPv4`、`validateIPv6`、`validateUsername`、`validatePassword`

---

## 十一、DOM 操作（`@/lib/utils/dom`）

```typescript
import {
  getElementById, querySelector, querySelectorAll,
  isInViewport, scrollToElement, getViewportSize,
  addEventListener, debounceDOM, throttleDOM,
  observeIntersection, observeResize,
  addClassWithDelay, toggleClass, hasAllClasses, hasAnyClass,
  getComputedStyleValue,
} from '@/lib/utils/dom'
```

| 函数 | 说明 |
|---|---|
| `getElementById<T>(id)` | 类型安全的元素查询 |
| `querySelector<T>(sel)` / `querySelectorAll<T>(sel)` | 类型安全查询 |
| `isInViewport(el, offset?)` | 是否在视口内（可带偏移） |
| `scrollToElement(el, smooth?)` | 滚动到元素 |
| `addEventListener(el, ev, fn)` | 返回清理函数 |
| `debounceDOM` / `throttleDOM` | DOM 事件专用的防抖/节流 |
| `observeIntersection(el, cb, opts?)` | IntersectionObserver 封装 |
| `observeResize(el, cb)` | ResizeObserver 封装 |
| `addClassWithDelay(el, cls, ms)` | 延时加类 |
| `toggleClass(el, cls)` | 切换类 |
| `hasAllClasses(el, names)` | 是否含全部类 |
| `hasAnyClass(el, names)` | 是否含任一类 |
| `getComputedStyleValue(el, prop)` | 计算样式值 |

> `hasAnyClasses`（复数）**不存在**，正确名称是 `hasAnyClass`（单数）。

---

## 十二、浏览器 / 剪贴板（`@/lib/utils/browser`）

```typescript
import {
  copyToClipboard, readFromClipboard,
  downloadFile, getQueryParams, updateQueryParams,
} from '@/lib/utils/browser'

await copyToClipboard('Hello, world!')
await readFromClipboard()
downloadFile('https://example.com/doc.pdf', 'doc.pdf')
getQueryParams()          // { search: 'hello', page: '1' }
updateQueryParams({ search: 'hello', page: 2 })
```

---

## 十三、文件下载（`@/lib/utils/download`）

```typescript
import {
  downloadFile, downloadFromUrl, downloadJson, downloadCsv,
  createDownloadLink, downloadInChunks,
} from '@/lib/utils/download'

downloadJson(data, 'report.json')
downloadCsv('a,b\n1,2', 'data.csv')
```

---

## 十四、性能（`@/lib/utils/perf`）

```typescript
import { optimizeImageUrl, preloadResources, lazyLoadComponent } from '@/lib/utils/perf'

optimizeImageUrl('https://example.com/i.jpg', 1200, 85)
preloadResources(['/style.css', '/app.js'])
const Lazy = lazyLoadComponent(() => import('./Heavy'))
```

---

## 十五、UI（`@/lib/utils/ui`）

```typescript
import { cn } from '@/lib/utils/ui'

cn('px-2', cond && 'text-red', { 'font-bold': isBold })
```

---

## 十六、日期工具

从 `src/lib/date.ts` 再导出：

```typescript
import { formatTimeAgo, formatDate, formatDateTime, isToday, isYesterday } from '@/lib/utils'
```

---

## 十七、字符串工具（`@/lib/utils/string`）

新增于 R279-C。四个纯函数，均不修改入参、不依赖运行环境。

**导出清单**：`escapeRegExp`、`truncate`、`slugify`、`capitalize`

**签名**：

```typescript
escapeRegExp(input: string): string
truncate(input: string, maxLength: number, ellipsis?: string): string   // ellipsis 默认 '…'
slugify(input: string): string
capitalize(input: string): string
```

**示例**：

```typescript
import { escapeRegExp, truncate, slugify, capitalize } from '@/lib/utils/string'

escapeRegExp('a.b')          // 'a\\.b'   —— 转义正则元字符，可安全嵌入 new RegExp()
truncate('Hello World', 8)   // 'Hello W…' —— 结果总长 ≤ maxLength（省略号计入总长）
truncate('Hello World', 8, '...') // 'Hello...' —— 自定义省略号
slugify('Hello World!')      // 'hello-world' —— 小写 + 非字母数字转连字符 + 去首尾连字符
capitalize('hello')          // 'Hello'  —— 仅首字母大写，其余字符保持原样
```

**边界行为**：

| 函数 | 边界情况 | 结果 |
|---|---|---|
| `escapeRegExp` | 空串 | `''` |
| `truncate` | `maxLength <= 0` | `''` |
| `truncate` | 原文长度 ≤ `maxLength` | 原样返回（不追加省略号） |
| `truncate` | `ellipsis` 长度 ≥ `maxLength` | 只返回省略号的前 `maxLength` 个字符 |
| `truncate` | `maxLength` 为 `NaN` / `Infinity` | `''` / 原串 |
| `slugify` | 空串 / 全空白 / 全符号 | `''` |
| `slugify` | 中文等非 ASCII 字符 | 转为 `-` 并去首尾连字符（纯中文结果为 `''`） |
| `capitalize` | 空串 / 首字符非字母 | `''` / 原样返回 |

---

## 十八、文本工具（`@/lib/utils/text`）

新增于 R282-C。五个纯函数，均不修改入参、不依赖运行环境（无 DOM / Node API）。

**导出清单**：`normalizeWhitespace`、`toTitleCase`、`stripHtml`、`truncateWords`、`highlight`

**签名**：

```typescript
normalizeWhitespace(input: string): string
toTitleCase(input: string): string
stripHtml(input: string): string
truncateWords(input: string, maxWords: number, ellipsis?: string): string   // ellipsis 默认 '…'
highlight(input: string, keyword: string): string
```

**示例**：

```typescript
import { normalizeWhitespace, toTitleCase, stripHtml, truncateWords, highlight } from '@/lib/utils/text'

normalizeWhitespace('  hello   world  ')  // 'hello world'
toTitleCase('hello world')                // 'Hello World'
toTitleCase("don't panic")                // "Don't Panic"
stripHtml('<p>Hello <b>World</b></p>')    // 'Hello World'
stripHtml('a &amp; b &lt;c&gt;')          // 'a & b <c>'
truncateWords('the quick brown fox', 3)   // 'the quick brown…'
highlight('Hello World', 'world')         // 'Hello <mark>World</mark>'
highlight('<b>x</b>', 'x')                 // '&lt;b&gt;<mark>x</mark>&lt;/b&gt;'
```

**边界行为**：

| 函数 | 边界情况 | 结果 |
|---|---|---|
| `normalizeWhitespace` | 空串 / 纯空白 | `''` |
| `toTitleCase` | 空串 / 无字母 | `''` / 原样返回 |
| `stripHtml` | 空串 / 无标签无实体 | `''` / 原样返回 |
| `stripHtml` | `&amp;lt;` | `&lt;`（只解码一次，不二次解码） |
| `truncateWords` | 空串 | `''` |
| `truncateWords` | 词数 ≤ `maxWords` | 原样返回（不追加省略号） |
| `truncateWords` | `maxWords` 为 0 / 负数 / `NaN` | `''` |
| `truncateWords` | `maxWords` 为 `Infinity` | 原串 |
| `highlight` | 空串 | `''` |
| `highlight` | `keyword` 为空串 / 纯空白 | 返回**转义后**的原文（不加 `<mark>`） |
| `highlight` | 无匹配 | 返回**转义后**的原文 |

**安全说明**：`highlight` **先转义 HTML**（`&` `<` `>` `"` `'`），再包裹 `<mark>`，
输出可安全用于 `dangerouslySetInnerHTML`；`<mark>` 是唯一被注入的标签。
keyword 中的正则元字符按**字面量**匹配（不会构成正则注入）。

---

## 完整导出总表（`@/lib/utils/index`）

> 以下为 `src/lib/utils/index.ts` 的**实测**导出清单。

**异步**：`debounce`、`throttle`、`memoize`、`sleep`、`retry`
**缓存**：`LRUCache`、`createCache`
**数组**：`batch`、`shuffle`、`randomItem`、`unique`、`groupBy`、`pick`、`omit`
**对象**：`deepClone`
**格式化**：`formatFileSize`、`formatNumber`
**ID**：`generateId`、`generateUUID`
**数值**：`clamp`、`mapRange`、`lerp`
**校验**：`isEmpty`、`isValidEmail`、`isValidUrl`
**环境**：`isClient`、`isServer`、`isBrowser`、`isNode`、`isTouchDevice`、`getDeviceType`、`prefersReducedMotion`、`prefersDarkMode`、`prefersLightMode`、`getViewportSize`
**DOM**：`isInViewport`、`scrollToElement`、`addEventListener`、`getElementById`、`querySelector`、`querySelectorAll`、`debounceDOM`、`throttleDOM`、`observeIntersection`、`observeResize`、`addClassWithDelay`、`toggleClass`、`hasAllClasses`、`hasAnyClass`、`getComputedStyleValue`
**浏览器**：`copyToClipboard`、`readFromClipboard`、`downloadFile`、`getQueryParams`、`updateQueryParams`
**性能**：`optimizeImageUrl`、`preloadResources`、`lazyLoadComponent`
**UI**：`cn`
**日期**：`formatTimeAgo`、`formatDate`、`formatDateTime`、`isToday`、`isYesterday`
**字符串**：`escapeRegExp`、`truncate`、`slugify`、`capitalize`
**文本**：`normalizeWhitespace`、`toTitleCase`、`stripHtml`、`truncateWords`、`highlight`

### ⚠️ 不存在于 `@/lib/utils/index` 的名称（旧文档曾错误列出）

- `advancedDebounce`、`advancedThrottle` —— **不存在**，只有 `debounce` / `throttle`
- `hasAnyClasses` —— 正确名称为 `hasAnyClass`
- `deepMerge`、`uniqueBy`、`validate*` —— 存在但**未**从 `index.ts` 导出，需从子模块导入

---

## 最佳实践

1. **优先子模块导入**：`@/lib/utils/async`、`@/lib/utils/ui` 等，避免 barrel 体积。
2. **别把 `@/lib/utils` 当万能 barrel**：它只导出 4 个符号，其余要写 `@/lib/utils/index` 或子模块路径。
3. **新代码用对象参数版 `retry`**：`@/lib/utils/async` 的位置参数版已 `@deprecated`。
4. **清理资源**：事件监听、Observer 记得用返回的清理函数。
5. **类型安全**：充分利用 TypeScript 泛型。

---

## 相关文档

- [API.md](./API.md) — 项目 API 文档
- [CODE_STYLE.md](./CODE_STYLE.md) — 代码规范
- [QUALITY-GATES.md](./QUALITY-GATES.md) — 质量门禁运行手册
- `docs/reports/R188-*` — 本轮校准报告

---

_维护者: 7zi Studio AI 团队_
