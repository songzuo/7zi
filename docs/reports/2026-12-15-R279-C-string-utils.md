# R279-C 报告 — 新增 string 工具模块（2026-12-15）

> 任务：R279 三路并行中的**任务 C**（新功能开发 + 文档更新）。
> 执行人：开发工程师子代理（R279-C）。

---

## 一、基线

| 项 | 值 |
|---|---|
| 仓库 | `/root/.openclaw/workspace` |
| 分支 | `main` |
| 基线 HEAD | `72e5839e19 docs(index): 刷新自动清单计数 1093->1096` |
| 备份 | `git diff HEAD > /tmp/R279-C.patch`（改动前生成） |
| 他人在制品 | `M HEARTBEAT.md`、`M botmem`（submodule 指针）—— **未触碰** |

基线工作区已有他人在制品（HEARTBEAT.md / botmem），本任务全程未修改、未提交这两项。
并行边界：任务 A 改 `src/lib/utils/object.ts` / `array.ts`，任务 B 新增 object/validation 测试文件——
本任务未触碰上述任何文件。

---

## 二、设计决策

1. **纯函数、无环境依赖**：`string.ts` 不引用 DOM / Node API，可在任意环境（含 SSR）安全调用。
2. **`truncate` 的长度约定**：采用「**结果总长 ≤ maxLength**（省略号计入总长）」。
   即保留前缀长度 = `maxLength - ellipsis.length`。该约定写入 TSDoc 并在文档表中列出，
   避免出现「截断后反而变长」的经典 bug。
3. **`truncate` 边界**：
   - `maxLength <= 0` → `''`；
   - `maxLength` 为 `NaN` → `''`；为 `Infinity` → 原串；
   - 原文长度 ≤ `maxLength` → 原样返回（不追加省略号）；
   - `ellipsis` 长度 ≥ `maxLength` → 只返回省略号的前 `maxLength` 个字符（可能为 `''`）。
4. **`escapeRegExp` 转义集合**：`. * + ? ^ $ { } ( ) | [ ] \ /`。
   `/` 通常用作 `new RegExp(str)` / `String.replace` 的分隔符形式，一并转义更安全。
   采用单次 `replace` + 预编译正则，避免逐字符拼接。
5. **`slugify` 只保留 ASCII `[a-z0-9]`**：连续非 ASCII 字母数字折叠为单个 `-`，再去首尾 `-`。
   中文等字符会被替换为 `-`（纯中文输入结果为 `''`）——这是常见 slug 规范的既定行为，
   已在 TSDoc 与文档中显式说明，避免调用方误以为支持 unicode slug。
6. **`capitalize` 只改首字符**：`charAt(0).toUpperCase() + slice(1)`，其余字符**保持原样**
   （不做全小写化），与「首字母大写」的常规语义一致；首字符非字母时自然无变化。
7. **不修改 `src/lib/utils.ts`**（顶层 barrel，仅暴露 `cn` / `generateId` / `generateUUID` / `deepClone`）：
   该文件与 `@/lib/utils` 的模块解析规则绑定（`utils.ts` 优先于 `utils/index.ts`），
   改动会破坏既有契约。本次只在 `src/lib/utils/index.ts`（`@/lib/utils/index` 路径）追加再导出。

---

## 三、导出清单

新模块 `src/lib/utils/string.ts`：

| 导出 | 签名 |
|---|---|
| `escapeRegExp` | `(input: string) => string` |
| `truncate` | `(input: string, maxLength: number, ellipsis?: string) => string`（`ellipsis` 默认 `'…'`） |
| `slugify` | `(input: string) => string` |
| `capitalize` | `(input: string) => string` |

再导出点：`src/lib/utils/index.ts`（新增 `export { escapeRegExp, truncate, slugify, capitalize } from './string'`），
并在文件顶部 `@deprecated` 注释块的模块清单中补上
`- @/lib/utils/string (escapeRegExp, truncate, slugify, capitalize)`。

**未**从 `src/lib/utils.ts` 导出（按任务要求保持顶层 barrel 契约不变）。

---

## 四、改动文件清单

| 文件 | 性质 |
|---|---|
| `src/lib/utils/string.ts` | 新增 |
| `src/lib/utils/index.ts` | 修改（再导出 + 顶部注释块） |
| `src/lib/utils/__tests__/string-20261215.test.ts` | 新增（32 例） |
| `docs/UTILS_API.md` | 修改（新增「十七、字符串工具」小节 + 目录结构 + 完整导出总表） |
| `docs/reports/2026-12-15-R279-C-string-utils.md` | 新增（本报告） |

---

## 五、验证输出

### 1. 定向单测

```
$ npx vitest run src/lib/utils/__tests__/string-20261215.test.ts

 RUN  v4.1.12 /root/.openclaw/workspace
 ✓ src/lib/utils/__tests__/string-20261215.test.ts (32 tests) 23ms

 Test Files  1 passed (1)
      Tests  32 passed (32)
   Start at  20:17:37
   Duration  2.04s
```

**32/32 全绿。**

覆盖范围：
- `escapeRegExp`：全部正则元字符逐个断言、空串、纯字母数字、构造出的正则在字面量输入上匹配、
  unicode/中文、emoji、重音字符不崩。
- `truncate`：正常截断（总长 ≤ maxLength）、未超长原样返回、空串、`maxLength <= 0`、
  精确边界、自定义省略号（`'...'` / `''`）、省略号长于 maxLength、`NaN` / `Infinity`、
  全空白、unicode、中文、重音字符。
- `slugify`：小写化 + 连字符、连续分隔符折叠、去首尾连字符、空串 / 全空白 / 全符号、
  保留数字、中文转连字符、重音字符、幂等性。
- `capitalize`：首字母大写、其余字符保持原样、空串、首字符非字母（数字 / 空格 / 符号）、
  中文 / 重音 / emoji 不崩。

### 2. 类型检查

```
$ npx tsc --noEmit
EXIT=0
```

（根 tsconfig，全量检查通过；未触发 OOM，无需使用 `scripts/type-check-tests.mjs` 分片。）

---

## 六、遗留建议

1. **`truncate` 的长度单位**：当前按 JS 字符串 **code unit** 计算（`String.length`），
   对 emoji / 部分组合字符可能切出半个代理对。当前默认省略号 `…` 为单 code unit，
   常见场景安全；若未来需要「按字符/字素簇」计数，建议另加 `truncateByGrapheme`
   或引入 `Intl.Segmenter`，**不要**在原函数上直接改语义（会破坏既有调用方）。
2. **`slugify` 的 unicode 支持**：如需保留中文（例如中文站点 URL），
   建议新增独立函数（如 `slugifyUnicode`），避免改动既有 `slugify` 的 ASCII-only 契约。
3. **导入路径提醒**：`@/lib/utils` 仍只暴露 4 个符号；新函数请从
   `@/lib/utils/string`（推荐，tree-shaking 最优）或 `@/lib/utils/index` 导入。
   已在 `docs/UTILS_API.md` 的「导入路径的真实解析规则」小节保持一致口径。
4. **后续可考虑**：把 `escapeRegExp` 与仓库内已有的高亮/搜索转义逻辑做一次对照，
   若存在重复实现可统一到本模块（属任务 A/B 边界之外，未擅自改动）。
