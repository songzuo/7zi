# T987 报告：环境变量文档与 catalog 对齐（生成/校验脚本）

- 任务单：`docs/dev-task-20261213-R199-T985-986-987.md` — T987
- 日期：2026-12-13
- 执行者：开发子代理（R199-T987-env-doc-table）
- 工作副本：`/root/.openclaw/workspace`

---

## 1. 目标

把 `docs/ENVIRONMENT-VARIABLES.md`（原仅覆盖约 30 个变量）与 `scripts/env-catalog.mjs` 的
**293 个变量**对齐，并提供可复现的生成 / 校验脚本 + 脚本单测。

---

## 2. 改动文件清单

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `scripts/gen-env-doc-table.mjs` | 新增 | 生成 / 校验 / 写入脚本（默认输出预览、`--write` 写回、`--check` 校验、`--json` 输出统计、`--doc <path>` 指定目标文档） |
| `scripts/gen-env-doc-table.test.mjs` | 新增 | Vitest 单测，22 例 |
| `docs/ENVIRONMENT-VARIABLES.md` | 修改 | **纯新增 417 行**（`git diff --numstat` = `417 0`，无删改），新增「📚 变量总表（由 scripts/gen-env-doc-table.mjs 生成，勿手改）」一节 + 目录锚点 |
| `vitest.config.mts` | 修改 | `test.include` 白名单 `scripts/gen-env-doc-table.test.mjs`（其余 scripts/*.test.mjs 用的是 node:test API，不能整目录纳入） |

未触碰：`scripts/env-catalog.mjs`（只读）、`src/**`（并行子代理在改）、`package.json` 版本号、`.env.production`。
未执行任何 git commit / push / reset / clean。

---

## 3. 脚本用法

```bash
node scripts/gen-env-doc-table.mjs                 # 打印生成的表格（预览，不落盘）
node scripts/gen-env-doc-table.mjs --write         # 写入 docs/ENVIRONMENT-VARIABLES.md 标记区块
node scripts/gen-env-doc-table.mjs --check         # 校验文档区块与 catalog 是否一致（漂移则 exit 1）
node scripts/gen-env-doc-table.mjs --json          # 输出统计 JSON
node scripts/gen-env-doc-table.mjs --check --doc <path>  # 校验指定文档（测试用）
```

实现要点：

- 单一事实来源 = `scripts/env-catalog.mjs` 的 `GROUPS`（**只读**）。
- 自动区块用 HTML 注释标记包裹：
  `<!-- ENV_CATALOG_TABLE_START -->` … `<!-- ENV_CATALOG_TABLE_END -->`
  手工维护的正文（概述 / 开发配置 / 生产配置 / FAQ 等）不被覆盖。
- 渲染结构：每组一个 `#### 分组标题` 小节 + 可选 `> note` + 四列表格
  （`| 变量名 | 说明 | 类型 | 默认值 |`）。
- 单元格转义（`escapeCell`）：反斜杠先转义 → 管道符 `|` 转 `\|` → 换行/回车/制表符折叠为单空格 → 去首尾空白，
  避免破坏 Markdown 表格结构。
- `writeDoc` 幂等：区块已存在则原地替换；不存在则在「## 💻 开发环境配置」之前插入整节。
- `--check` 漂移时打印首个差异行（行号 + 期望/实际）并 `exit 1`。
- 导出纯函数（`renderTable` / `escapeCell` / `levelLabel` / `stats` / `extractBlock` / `writeDoc` / `normalize`）供单测直接 import。

---

## 4. 生成表格统计

```
$ node scripts/gen-env-doc-table.mjs --json
{
  "groups": 19,
  "variables": 293,
  "byLevel": {
    "required": 23,
    "optional": 223,
    "dev": 30,
    "recommended": 17
  }
}
```

- 变量总数：**293**（与 `scripts/env-catalog.mjs` 的 `GROUPS` 全量一致）
- 分组数：**19**
- 原文档覆盖约 30 个 → 现覆盖 293 个，缺口 263 个已补齐
- 文档区块位置：`docs/ENVIRONMENT-VARIABLES.md` 第 98 行（START）→ 第 504 行（END）

`LEGACY_ONLY` 的 21 个保留项（当前代码未直接读取的兼容项）按任务口径**未纳入**总表，
如需纳入可在 `GROUPS` 中补登后重跑脚本。

---

## 5. 实跑验证结果

### 5.1 `--check`（退出码 0）

```
$ node scripts/gen-env-doc-table.mjs --check; echo "EXIT=$?"
✓ docs/ENVIRONMENT-VARIABLES.md 变量总表与 env-catalog 一致（293 个变量 / 19 组）
EXIT=0
```

### 5.2 单测

```
$ npx vitest run scripts/gen-env-doc-table.test.mjs --reporter=dot

 RUN  v4.1.12 /root/.openclaw/workspace

······················

 Test Files  1 passed (1)
      Tests  22 passed (22)
   Start at  20:38:08
   Duration  5.66s (transform 1.47s, setup 1.82s, import 183ms, tests 990ms, environment 2.07s)
```

覆盖点：

| 断言 | 结果 |
| --- | --- |
| 渲染表格包含全部 293 个变量名（逐个 `` `NAME` `` 断言） | ✅ |
| 包含 `HEALTH_MEMORY_LIMIT_MB` / `HEALTH_PROBE_TIMEOUT_MS` / `WORKFLOW_API_URL` / `JWT_SECRET` | ✅ |
| 按组输出标题 / note / 四列表头 | ✅ |
| 统计 19 组 / 293 变量 | ✅ |
| 转义：管道符、反斜杠、换行 / 回车 / 制表符、null/undefined | ✅ |
| 转义后行仍保持 4 列（按未转义 `\|` 切分验证） | ✅ |
| `extractBlock` 取区块 / 缺标记返回 null | ✅ |
| `writeDoc` 原地替换 / 首次插入，区块外内容保留 | ✅ |
| `--check` 同步时退出码 0（临时副本） | ✅ |
| `--check` 过期时退出码非 0 且提示「漂移」 | ✅ |
| `--check` 缺标记区块时退出码非 0 | ✅ |
| `--write` 写入临时副本后 `--check` 通过 | ✅ |
| 真实文档 `--check` 退出码 0 | ✅ |
| 真实文档区块与 catalog 一致 | ✅ |
| 真实文档原有 9 个章节标题全部保留 | ✅ |
| `--json` 输出统计 | ✅ |

---

## 6. 遗留项 / 后续建议

1. **`LEGACY_ONLY` 21 项未入总表** —— 当前按任务口径只对齐 `GROUPS`。若希望总表覆盖
   「历史保留项」，建议在 `env-catalog.mjs` 里给 `LEGACY_ONLY` 单列一节（保留项 / 兼容说明），
   再重跑 `--write`；本任务不改该文件。
2. **「默认值」列语义** —— 该列取自 catalog 的第 4 个字段（示例值 / 占位符），非真实运行时默认值。
   文档已加注说明，避免误读。
3. **CI 卡口未接入** —— 建议在 CI 流水线加一步
   `node scripts/gen-env-doc-table.mjs --check`（与 `gen-docs-index.mjs --check` 同级），
   防止 catalog 与文档漂移。本任务未改 CI 配置。
4. **`vitest.config.mts` 改动** —— 为让 `npx vitest run scripts/gen-env-doc-table.test.mjs`
   能被 include 命中，白名单了单个文件。若后续希望 scripts/ 下更多用例进 Vitest，
   需先把那些 node:test 风格的用例改造或另建 vitest 专用目录。
5. **未做**：`git commit` / `push`（按硬性要求留待主代理统一处理）。
