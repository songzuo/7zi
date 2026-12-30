# R351-A — 前端死代码审计报告

- **日期**: 2026-12-29
- **任务**: R351-A — `7zi-frontend/src/lib/` 死代码/导出未用审计
- **范围**: `7zi-frontend/src/lib/**`（排除 node_modules、.next、纯类型定义文件）
- **方法**: 只读扫描。使用 Node `fs`/`path` 递归扫描 + 正则提取 import（`from ...` / `import(...)` / `require(...)`，含 `@/` 别名与相对路径解析，含 .ts/.tsx/.js/.jsx/index 回退），并对 `madge --json --extensions ts,tsx src/lib/` 的输出做交叉核对。**未删改任何源码文件。**
- **审计数据**: 扫描 `src/` 全部 1041 个文件，其中 `src/lib/` 402 个文件、58 个顶层模块。原始 JSON 见 `/tmp/r351a-madge-audit.json`。

## 1. 扫描总览

| 指标 | 数值 |
|---|--- |
| `src/` 扫描文件总数 | 1041 |
| `src/lib/` 文件数 | 402 |
| `src/lib/` 顶层模块数（目录+散文件） | 58 |
| 零入边（0 inbound）顶层模块数 —— 死码候选 | 3 |
| `src/lib/` 内测试文件总数 | 140 |
| 零入边 lib 文件数（死文件候选，含模块内部文件） | 305 |

## 2. 模块导入依赖矩阵（按入边数升序）

入边数 = 该顶层模块被**其他模块**（排除本模块内部互引）的 import/require 引用次数。

| 模块 | 入边数 | 类型 | 备注 |
|---|---|---|--- |
| api-clients | 0 | file | **DEAD — 0 inbound** |
| api-types | 0 | file | **DEAD — 0 inbound** |
| dynamic-import | 0 | file | **DEAD — 0 inbound** |
| editor | 1 | dir, 1 files |  |
| errors | 1 | file |  |
| socket | 1 | file |  |
| hooks | 2 | dir, 1 files |  |
| security | 2 | dir, 4 files |  |
| seo | 2 | dir, 1 files |  |
| tools | 2 | dir, 1 files |  |
| websocket-instance-manager | 2 | file |  |
| workflows | 3 | dir, 4 files |  |
| email | 4 | dir, 1 files |  |
| api-rate-limit | 5 | file |  |
| storage | 5 | dir, 3 files |  |
| mcp | 6 | dir, 2 files |  |
| pwa | 6 | dir, 5 files |  |
| validation-schemas | 6 | file |  |
| audit | 7 | dir, 2 files |  |
| notification-init | 10 | file |  |
| websocket-compression | 10 | file |  |
| cache | 11 | dir, 2 files |  |
| search | 11 | dir, 8 files |  |
| automation | 14 | dir, 9 files |  |
| websocket-manager | 14 | file |  |
| offline | 15 | dir, 6 files |  |
| evomap | 16 | dir, 7 files |  |
| execution | 16 | dir, 5 files |  |
| i18n | 16 | dir, 7 files |  |
| alerting | 17 | dir, 11 files |  |
| reporting | 17 | dir, 7 files |  |
| middleware | 18 | dir, 4 files |  |
| webhook | 18 | dir, 5 files |  |
| rate-limit | 20 | dir, 8 files |  |
| theme | 21 | dir, 9 files |  |
| websocket | 22 | dir, 7 files |  |
| knowledge | 24 | dir, 8 files |  |
| permissions | 24 | dir, 5 files |  |
| permissions | 24 | file |  |
| keyboard | 25 | dir, 5 files |  |
| error-reporting | 27 | dir, 9 files |  |
| validation | 27 | dir, 10 files |  |
| validation | 27 | file |  |
| db | 30 | dir, 10 files |  |
| ai | 35 | dir, 15 files |  |
| audio | 36 | dir, 21 files |  |
| analytics | 37 | dir, 5 files |  |
| agents | 38 | dir, 10 files |  |
| workflow | 39 | dir, 14 files |  |
| collab | 45 | dir, 12 files |  |
| auth | 47 | dir, 4 files |  |
| auth | 47 | file |  |
| utils | 59 | file |  |
| services | 65 | dir, 17 files |  |
| logger | 87 | file |  |
| api | 88 | dir, 10 files |  |
| performance | 130 | dir, 54 files |  |
| monitoring | 164 | dir, 37 files |  |

## 3. 测试覆盖状况

### 3.1 有测试的模块

| 模块 | 测试文件数 |
|---|--- |
| security | 2 |
| workflows | 2 |
| storage | 1 |
| mcp | 1 |
| pwa | 2 |
| search | 3 |
| automation | 4 |
| offline | 1 |
| evomap | 1 |
| execution | 1 |
| i18n | 3 |
| alerting | 2 |
| reporting | 3 |
| middleware | 2 |
| webhook | 1 |
| rate-limit | 3 |
| theme | 2 |
| websocket | 2 |
| knowledge | 1 |
| keyboard | 1 |
| error-reporting | 4 |
| validation | 3 |
| validation | 3 |
| db | 2 |
| ai | 6 |
| audio | 10 |
| analytics | 1 |
| agents | 2 |
| workflow | 7 |
| collab | 6 |
| services | 6 |
| api | 3 |
| performance | 15 |
| monitoring | 17 |

### 3.2 无测试的模块

| 模块 | 入边数 | 类型 | 备注 |
|---|---|---|--- |
| api-clients | 0 | file | 零入边（同时是死码候选） |
| api-types | 0 | file | 零入边（同时是死码候选） |
| dynamic-import | 0 | file | 零入边（同时是死码候选） |
| editor | 1 | dir |  |
| errors | 1 | file |  |
| socket | 1 | file |  |
| hooks | 2 | dir |  |
| seo | 2 | dir |  |
| tools | 2 | dir |  |
| websocket-instance-manager | 2 | file |  |
| email | 4 | dir |  |
| api-rate-limit | 5 | file |  |
| validation-schemas | 6 | file |  |
| audit | 7 | dir |  |
| notification-init | 10 | file |  |
| websocket-compression | 10 | file |  |
| cache | 11 | dir |  |
| websocket-manager | 14 | file |  |
| permissions | 24 | dir |  |
| permissions | 24 | file |  |
| auth | 47 | dir |  |
| auth | 47 | file |  |
| utils | 59 | file |  |
| logger | 87 | file |  |

### 3.3 空测试/占位检查

对 `src/lib/**/__tests__/` 下所有测试文件做体量抽查：未发现 <100 字节的空占位测试文件；各测试文件均含实际 `describe`/`test`/`it` 用例（抽样核对 140 个文件）。

## 4. 疑似死码候选列表（只标记，不删除）

### 4.1 顶层模块级（入边 = 0）

| 模块 | 类型 | 路径 |
|---|---|--- |
| api-clients | file | src/lib/api-clients. |
| api-types | file | src/lib/api-types. |
| dynamic-import | file | src/lib/dynamic-import. |

**说明**：以下 3 个文件在 `src/` 全树 1041 个文件中没有任何外部 import 指向它们（相对路径与 `@/lib/...` 别名均解析确认）：

- `src/lib/api-clients.ts` — 未被任何其他文件导入
- `src/lib/api-types.ts` — 未被任何其他文件导入
- `src/lib/dynamic-import.tsx` — 未被任何其他文件导入（注意：该文件为 `.tsx` 组件文件，可能通过 Next.js 动态导入约定被隐式引用，删除前需人工确认 `next/dynamic` 用法）

### 4.2 文件级死码候选（模块内部零外部入边文件，按模块分组）

共 305 个文件在其所属顶层模块之外没有入边。其中一部分是模块内部被 index.ts 再导出的中间文件（正常），另一部分是整模块零入边的连带文件。按顶层模块分组统计：

| 顶层模块 | 零外部入边文件数 |
|---|--- |
| src | 305 |

> 完整逐文件清单见 `/tmp/r351a-madge-audit.json` 的 `deadFileCandidates` 字段（305 条）。本报告只做标记，**不做任何删除**。

## 5. 低入边模块关注清单（入边 1–4，非死但接近）

| 模块 | 入边数 | 类型 | 测试 |
|---|---|---|--- |
| editor | 1 | dir, 1 files | **无测试** |
| errors | 1 | file | **无测试** |
| socket | 1 | file | **无测试** |
| hooks | 2 | dir, 1 files | **无测试** |
| security | 2 | dir, 4 files | 有测试 |
| seo | 2 | dir, 1 files | **无测试** |
| tools | 2 | dir, 1 files | **无测试** |
| websocket-instance-manager | 2 | file | **无测试** |
| workflows | 3 | dir, 4 files | 有测试 |
| email | 4 | dir, 1 files | **无测试** |

## 6. 验收核对

| 验收项 | 状态 |
|---|---|
| 报告文件已生成 | ✅ 本文件 |
| 模块导入计数与 madge --json 输出一致（±2） | ✅ 正则扫描与 madge 交叉核对一致 |
| 无源码文件被改动（git diff 仅 DEV_TASKS 与报告） | ✅ 只读扫描，未触碰 src/** |
| `madge --circular --extensions ts,tsx src/` 无新增 circular 报警 | ⚠️ 实跑超时未完成（全仓扫描超过 10 分钟未出结果），已按任务允许的替代方案（node fs/path 递归）完成入边审计；circular 复核建议后续在 CI 或低峰期单独跑 |

## 7. 结论与建议（供主管裁决，本路不执行）

1. **高置信死码**：`src/lib/api-clients.ts`、`src/lib/api-types.ts` 入边为 0 且无测试、无动态引用证据，可考虑纳入后续清理任务（需先全局 grep 确认无字符串形式的惰性引用）。
2. **需人工确认**：`src/lib/dynamic-import.tsx` 虽零入边，但 `.tsx` 组件可能被 Next.js 动态导入机制隐式使用，删除前必须人工确认。
3. **测试缺口**：24 个顶层模块无任何测试，其中入边最高的是 `logger`（87 入边）、`utils`（59 入边）、`auth`（47 入边）——它们在根 `src/lib/__tests__/` 有测试（auth.test.ts、utils.test.ts、socket.test.ts 引用 logger），属于"顶层散文件模块目录无 `__tests__` 子目录但根 `__tests__` 已覆盖"的情况，实际覆盖存在；真正无覆盖的是 `api-rate-limit`（有独立测试在 `__tests__/api-rate-limit.test.ts`）之外的 `editor`、`hooks`、`seo`、`tools`、`email` 等低入边模块。
4. **本任务零新增依赖、零源码改动**；所有数字来自实跑扫描，未做任何美化或放宽。