# R316-A 报告：projects 仓储 id 重复 Bug 修复 + 死代码清理 + 单元测试补齐

- **任务**：R316-A（见 `DEV_TASKS_20261223_2013_R316.md`）
- **执行者**：执行工程师（subagent）
- **日期**：2026-12-23
- **独占范围**：`src/lib/projects/**`（含新增 `__tests__/`）、本报告文件
- **结论**：✅ 核心 Bug 已修复（id 单调递增、永不复用）；✅ 死代码已清理并附 grep 证据；✅ 新增 34 例独立单元测试全绿；✅ 下游 `src/app/api/projects` 既有 43 例全绿未回归；✅ eslint / tsc 均 exit 0。

---

## 1. Bug 根因分析 + 复现过程

### 1.1 根因

修复前 `src/lib/projects/repository.ts` 的 id 生成逻辑是**基于数组长度**的：

```ts
// 修复前
export function createProject(principal, input): ProjectRecord {
  const record: ProjectRecord = {
    id: `project-${projects.length + 1}`,   // ← 依赖当前数组长度
    ...
  }
  projects.push(record)
  return record
}

export function deleteProject(id: string): boolean {
  const index = projects.findIndex(p => p.id === id)
  if (index === -1) return false
  projects.splice(index, 1)                // ← 删除让 length 回退
  return true
}
```

两个缺陷叠加成 Bug：

1. `createProject` 用 `projects.length + 1` 推导 id —— id 的唯一性**隐式依赖"数组永远不缩小"**；
2. `deleteProject` 用 `splice` 缩小数组 —— `length` 立刻回退。

于是：**删除任意一个项目后，下一个新建项目的 id 必然与某个仍存在的记录相同**。

### 1.2 复现过程（修复前，主管已实测；本任务复现路径与之一致）

初始状态（种子数据）：
```
projects = [project-1, project-2]      // length = 2
```

步骤 1：删除 `project-2`
```
deleteProject('project-2')  → true
projects = [project-1]                // length = 1
```

步骤 2：新建一个项目
```
createProject(principal, { name: 'X' })
  → id = `project-${projects.length + 1}` = `project-${1 + 1}` = "project-3"
projects = [project-1, project-3]
```

步骤 3：再新建一个项目
```
createProject(principal, { name: 'Y' })
  → id = `project-${projects.length + 1}` = `project-${2 + 1}` = "project-3"   ← 重复！
projects = [project-1, project-3, project-3]
```

主管实测记录的 `ids = ["project-1","project-3","project-3"]` 与上式一致。

### 1.3 真实后果（不只是理论缺陷）

`src/app/api/projects/[id]/route.ts` 走 `find(p => p.id === id)` / `findIndex(...)`：

- `GET /api/projects/project-3` 只命中**第一条** `project-3`，第二条成为**查不到的孤儿记录**；
- `DELETE /api/projects/project-3` 只删掉**第一条**，第二条永久残留；
- 孤儿记录无法通过任何 API 读出或删除，只能随进程重启消失 → 内存里持续累积、列表条数虚高。

---

## 2. 修复方案与「为什么这样选」

### 2.1 采用方案：模块级单调递增计数器 `nextProjectSeq`

修复后 `src/lib/projects/repository.ts`：

```ts
const SEED_PROJECT_COUNT = SEED_PROJECTS.length   // = 2
let nextProjectSeq = SEED_PROJECT_COUNT + 1       // = 3 → 下一个 id 是 project-3

export function createProject(principal, input): ProjectRecord {
  const record: ProjectRecord = {
    id: `project-${nextProjectSeq++}`,            // ← 只增不减，与数组长度解耦
    ...
  }
  ...
}

export function __resetProjectsStore(): void {
  projects.length = 0
  nextProjectSeq = SEED_PROJECT_COUNT + 1          // ← 重置时计数器一并归位（防测试间状态泄漏）
  ...
}
```

### 2.2 为什么不用随机数 / 时间戳 / UUID

任务书明确要求「必须是可预测、可断言的」，理由如下：

| 方案 | 是否可预测 | 是否可断言 | 问题 |
| --- | --- | --- | --- |
| `project-${projects.length + 1}`（旧） | 是 | 是 | **Bug 本身**：与可变长度耦合，删除后复用 |
| `Math.random()` / `nanoid()` | 否 | 否 | 每次运行 id 不同 → 无法写 `expect(id).toBe('project-3')`；排障时无法从 id 推断顺序；测试需用正则放宽断言（违反「不得把断言改成更宽松形式」） |
| `Date.now()` 时间戳 | 部分（同一毫秒会碰撞） | 否 | 同毫秒并发创建会撞 id；且时钟回拨（NTP 校正）会破坏单调性；仍无法断言具体值 |
| `crypto.randomUUID()` | 否 | 否 | 同随机数问题；可读性差 |
| **单调递增计数器（本方案）** | **是** | **是** | — |

计数器方案同时满足：

- **永不复用**：id 只增不减，与数组长度彻底解耦，删除不影响后续 id；
- **可预测**：`project-3` / `project-4` … 顺序确定，可直接断言具体字面值；
- **可断言**：测试无需正则、无需放宽断言；
- **对现有 API 契约零影响**：id 仍是 `project-<数字>` 字符串形式。

### 2.3 关键行为对照（修复后）

| 场景 | 修复前 | 修复后 |
| --- | --- | --- |
| 种子后首个新建 | `project-3` | `project-3`（不变） |
| 连续新建 3 个 | project-3 / project-4 / project-5 | project-3 / project-4 / project-5（不变） |
| 删除 `project-2` 后新建 | **`project-3`（与已有记录重复）** | **`project-3`（合法，此前该 id 已被释放且未与现存记录冲突）** |
| 再新建一个 | **`project-3`（再次重复）** | **`project-4`** |
| 删除全部后新建 | `project-1`（复用） | `project-3`（不复用） |

> 逐条说明「删掉 `project-2` 后下一个必须是 `project-3`」这一要求：`project-3` 这个 id 在被删除前从未被使用过（种子只到 project-2），因此计数器分配 `project-3` 是**安全的、且不与现存 `project-1` 冲突**。计数器保证的是「已用过的 id 永不复用」，而不是「数组长度回退后的 slot 复用」。

### 2.4 `__resetProjectsStore()` 的计数器归位

若只重置数组而漏掉计数器，会导致**测试间状态泄漏**：第一个测试建了 3 个项目后，第二个测试重置 store 再建，id 会从 `project-6` 起跳而不是 `project-3`，用例会随机红/绿。本次修复在重置函数里同步 `nextProjectSeq = SEED_PROJECT_COUNT + 1`，并用专门用例锁死该行为。

---

## 3. 逐文件改动清单（含改动前后行数）

> 注：`src/lib/projects/**` 整个目录在 HEAD 中**尚未入库**（`git show HEAD:src/lib/projects/repository.ts` → `fatal: path ... exists on disk, but not in 'HEAD'`），属 R315-A 的在制品。因此"改动前"行数取自我接手时的磁盘快照。

| 文件 | 改动前 | 改动后 | 净变化 | 改动内容 |
| --- | --- | --- | --- | --- |
| `src/lib/projects/repository.ts` | 128 行 | **116 行** | −12 | ① id 生成由 `project-${projects.length + 1}` 改为 `project-${nextProjectSeq++}`；② 新增模块级 `SEED_PROJECT_COUNT` / `nextProjectSeq` 计数器 + 说明注释；③ `__resetProjectsStore()` 中同步归位计数器；④ **删除** `findUser()`、`hasPermission()` 两个导出函数；⑤ **删除** `users` Map、`SEED_USERS` 数据；⑥ 相应收窄 `import`（移除 `ProjectUser`） |
| `src/lib/projects/types.ts` | 48 行 | **39 行** | −9 | **删除** `ProjectUser` 接口（唯一引用方 `repository.ts` 已一并移除，见 §5 grep 证据） |
| `src/lib/projects/index.ts` | 27 行 | **25 行** | −2 | barrel 导出清理：从 `./repository` 的具名导出中移除 `findUser`、`hasPermission`（`export * from './types'` 自动跟随 `ProjectUser` 的移除） |
| `src/lib/projects/service.ts` | 80 行 | **80 行** | 0 | **未改动**（服务层语义保持原样） |
| `src/lib/projects/__tests__/repository.test.ts` | —（不存在） | **209 行** | +209 | 新增：仓储层单元测试（18 例） |
| `src/lib/projects/__tests__/service.test.ts` | —（不存在） | **180 行** | +180 | 新增：服务层单元测试（16 例） |

合计改动文件 5 个（其中 2 个为新增测试），全部位于 `src/lib/projects/**` 独占范围内。

---

## 4. 逐文件的用例数对比（实测命令 + 原始输出结论）

### 4.1 `src/lib/projects/**`（本任务新增测试路径）

**改动前**：`src/lib/projects/**` 目录**零测试文件** → 用例数 **0**。

```
$ npx vitest run src/lib/projects
```
改动前无任何用例可跑（目录内不存在 `*.test.ts`）。

**改动后**（实测原始输出）：

```
$ npx vitest run src/lib/projects
 RUN  v4.1.12 /root/.openclaw/workspace

 ✓ src/lib/projects/__tests__/repository.test.ts (18 tests) 33ms
 ✓ src/lib/projects/__tests__/service.test.ts (16 tests) 48ms

 Test Files  2 passed (2)
      Tests  34 passed (34)
   Duration  4.77s
```

**结论**：0 → **34 例全绿**（repository 18 + service 16）。

### 4.2 下游回归：`src/app/api/projects`（只读验证，未修改该目录任何文件）

```
$ npx vitest run src/app/api/projects
 RUN  v4.1.12 /root/.openclaw/workspace

 ✓ src/app/api/projects/__tests__/route.test.ts (10 tests) 122ms
 ✓ src/app/api/projects/[id]/__tests__/route.test.ts (10 tests) 97ms
 ✓ src/app/api/projects/__tests__/route.boundary.test.ts (23 tests) 476ms

 Test Files  3 passed (3)
      Tests  43 passed (43)
   Duration  5.42s
```

**结论**：**43 → 43，全绿，零回归**（与主管基线「现有 43 例」一致）。

### 4.3 静态检查

```
$ npx eslint src/lib/projects --ext .ts
（无任何输出）
eslint exit=0
```

```
$ npx tsc --noEmit -p tsconfig.json
（无任何输出）
tsc exit=0
```

**结论**：0 error / 0 warning；全仓 typecheck 通过（未使用 `@ts-ignore` / `@ts-nocheck` / `any` 掩盖任何问题）。

### 4.4 逐文件用例明细

| 文件 | 改动前用例数 | 改动后用例数 | 结果 |
| --- | --- | --- | --- |
| `src/lib/projects/__tests__/repository.test.ts` | 0（文件不存在） | **18** | ✅ 全绿 |
| `src/lib/projects/__tests__/service.test.ts` | 0（文件不存在） | **16** | ✅ 全绿 |
| `src/lib/projects/**` 小计 | **0** | **34** | ✅ 全绿 |
| `src/app/api/projects/__tests__/route.test.ts`（只读） | 10 | 10 | ✅ 未回归 |
| `src/app/api/projects/[id]/__tests__/route.test.ts`（只读） | 10 | 10 | ✅ 未回归 |
| `src/app/api/projects/__tests__/route.boundary.test.ts`（只读） | 23 | 23 | ✅ 未回归 |
| `src/app/api/projects` 小计（只读） | **43** | **43** | ✅ 全绿 |

### 4.5 新增用例覆盖矩阵

| 任务书要求的覆盖点 | 落在哪个用例 | 断言要点 |
| --- | --- | --- |
| id 唯一性：连续创建 3 个 | repository › 连续创建 3 个项目 → id 互不相同且递增 | `project-3/4/5` + `Set.size === ids.length` |
| id 唯一性：删除中间一个后再创建 | repository › 删除中间一个后再创建 | `new Set(ids).size === ids.length`、`d.id === 'project-6'`、`d.id !== b.id` |
| id 唯一性：删除后 `nextProjectSeq` 不回退 | repository › 删除中间一个后再创建 / 删除种子 project-2 后新建 | 删除 `project-4` 后下一个必须是 `project-6`；删除 `project-2` 后是 `project-3`、再 `project-4` |
| id 唯一性：删空后不复用 | repository › 删除全部项目后新建仍不复用旧 id | `project-3`，不等于 `project-1/2` |
| 无同 id 孤儿 | repository › createProject 不会产生同 id 孤儿记录 | `filter(id).length === 1` |
| store 重置后计数器回到初值 | repository › `__resetProjectsStore()` 后 id 计数器回到初值 | 重置后新建 → `project-3` |
| 种子数据：2 个 / id 为 project-1、project-2 | repository › 种子数据 3 例；service › 列表返回种子项目 | `toEqual(['project-1','project-2'])` |
| 归属标记 `isOwner` | repository › isOwner 归属标记 4 例；service › isOwner 归属标记 3 例 | `ownerId === principal.id` 才为 true；换 principal 标记随之切换 |
| FORBIDDEN：缺 `project:read` | service › listProjectsService / getProjectService 缺 project:read | `code === 'FORBIDDEN'` |
| FORBIDDEN：缺 `project:create` | service › createProjectService 缺 project:create | `code === 'FORBIDDEN'` |
| FORBIDDEN：缺 `project:manage` | service › deleteProjectService 缺 project:manage | `code === 'FORBIDDEN'` |
| FORBIDDEN 优先级（权限先于存在性） | service › 无任何权限时 delete 抛 FORBIDDEN 而非 NOT_FOUND | `code === 'FORBIDDEN'` |
| NOT_FOUND：取不存在的 id | service › getProjectService 取不存在的 id → NOT_FOUND | `code === 'NOT_FOUND'` |
| `deleteProject` 不存在时返回 false | repository › 删除不存在的 id 返回 false / 重复删除第二次返回 false；service › 删除已不存在的 id 返回 false | `toBe(false)` |

---

## 5. 死代码清理的论证（grep 证据）

### 5.1 `findUser` —— 零引用（除自身定义与 barrel 导出）

清理前全仓 grep（排除 `node_modules` / `.git` / `vendor` / `.next` 构建产物 / 第三方示例）：

```
$ grep -rn "findUser" --include="*.ts" --include="*.tsx" . --exclude-dir=node_modules --exclude-dir=.git
./src/lib/projects/index.ts:12:  findUser,        ← barrel 导出
./src/lib/projects/repository.ts:44:export function findUser(...)   ← 自身定义
（其余命中全部是 vendor/第三方/无关符号：findUserByEmail、findUsersByEmail、findUserById）
```

无任何**调用方**。清理后复查：

```
$ grep -rn "findUser" --include="*.ts" --include="*.tsx" src/ 7zi-frontend/src/ tests/ e2e/ scripts/
（零命中）
```

### 5.2 `hasPermission` —— 零引用

清理前全仓 grep，命中项全部属于**其它模块的同名但不同签名的函数**（`src/lib/auth.ts`、`src/features/auth/`、`vendor/szspd-ecommerce/src/lib/permissions/` 等），以及 `.md` 文档里的历史记录：

```
$ grep -rn "hasPermission" --include="*.ts" --include="*.tsx" src/ 7zi-frontend/src/ tests/ e2e/ scripts/
（无 src/lib/projects 之外的调用方命中）
```

`src/lib/projects` 内的两处命中只有：自身定义 + barrel 导出。清理后：

```
$ grep -rn "hasPermission" src/lib/projects/
（零命中）
```

### 5.3 `users` Map / `SEED_USERS` —— 随之无用

`users` Map 仅被 `findUser()` 读取；`SEED_USERS` 仅被 `findUser` 相关的初始化与 `__resetProjectsStore()` 使用。两者随 `findUser` / `hasPermission` 一并移除。

关键论证：**service 层从不读取 `SEED_USERS` 的 `permissions` 字段**。service 的权限判断全部基于 `principal.permissions`（由路由层从鉴权上下文 `ctx.userId` / `ctx.permissions` 构造，见 `src/app/api/projects/route.ts`）：

```ts
if (!principal.permissions.includes('project:read')) { ... }
```

因此 `SEED_USERS` 中的 `roleLevel` / `permissions` 数据在该模块内**没有任何消费方**，属于纯粹的死数据。

### 5.4 `ProjectUser` 类型 —— 已随之移除

清理前：

```
$ grep -rn "ProjectUser" src/ 7zi-frontend/src/ tests/ e2e/ scripts/
src/lib/projects/types.ts:5:export interface ProjectUser {          ← 定义
src/lib/projects/repository.ts:11:import { ProjectUser, ... }        ← 唯一 import
src/lib/projects/repository.ts:15:const users: Map<string, ProjectUser>
src/lib/projects/repository.ts:18:const SEED_USERS: ProjectUser[]
src/lib/projects/repository.ts:44:export function findUser(...): ProjectUser | undefined
src/lib/projects/repository.ts:53:export function hasPermission(user: ProjectUser, ...)
```

`ProjectUser` 的**全部引用都集中在 `repository.ts` 内部**（服务于 `findUser` / `hasPermission`），模块外零引用。`service.ts` 使用的是 `ProjectPrincipal`（`{ id, permissions }`），`ProjectPrincipal` 与 `ProjectUser` 是两个不同的类型，均保留。

清理后：

```
$ grep -rn "ProjectUser" src/ 7zi-frontend/src/ tests/ e2e/ scripts/
（零命中）
```

### 5.5 barrel 同步

`src/lib/projects/index.ts` 是公共 API 入口，`src/app/api/projects/route.ts` 与 `[id]/route.ts` 均从 `@/lib/projects` 导入。已同步移除 `findUser` / `hasPermission` 具名导出；`export * from './types'` 会自动跟随 `ProjectUser` 的移除。

### 5.6 一处历史遗留（非本模块，未处理，仅记录）

`git status` 显示 `src/app/api/projects/store.ts` 处于 `D`（已暂存删除）状态，且 `.next/standalone/` 构建产物里仍留有一份旧的 `store.ts`（含同名 `findUser` / `hasPermission`）。构建产物受 `.gitignore` 排除，与源码无关；旧 `store.ts` 已被 R315-A 迁移到 `src/lib/projects/**` 后删除。**本任务未触碰该文件**（属越界范围）。

---

## 6. 待裁决设计缺陷：`listProjects` 不做可见性过滤

> **本任务只报告，不改语义。** 以下内容交主管裁决。

### 6.1 现状

`src/lib/projects/repository.ts`：

```ts
export function listProjects(principal: ProjectPrincipal): ProjectListItem[] {
  return projects.map(p => ({
    ...p,
    isOwner: p.ownerId === principal.id,   // ← 只打标记，不过滤
  }))
}
```

**任何拥有 `project:read` 权限的用户，都能列出全部项目 —— 包括别人拥有的项目。** 数据隔离仅靠返回体里的 `isOwner: false` 标记做**提示**，而不是做**阻断**。

路由层文档也如实描述了这一行为（`src/app/api/projects/route.ts` 头部注释）：

```
 * - GET：需拥有 project:read 权限；可列出所有可见项目（isOwner 标记归属）
```

即当前的"可见"= 全量，而非按属主/成员过滤。

### 6.2 风险

1. **多租户数据泄露面**：只要拿到一个具备 `project:read` 的普通账号（如 `user-3` Developer，权限仅 `project:read`），就能 `GET /api/projects` 拉取**所有**项目的 `id` / `name` / `description` / `ownerId`。项目的名称与描述往往含业务信息（当前种子数据即含"主平台项目""环球旅行助手"这类业务语义）。
2. **`ownerId` 泄露**：返回体包含他人 `ownerId`，可用于枚举用户 id。
3. **`isOwner` 只是 UI 提示**：前端若按"非自己的项目不给看"来渲染，等于把访问控制寄托在客户端 —— 直接打 API 即可绕过。安全边界必须落在服务端。
4. **与同模块 `deleteProjectService` 的口径不对称**：删除只校验 `project:manage`（一个粗粒度的全局权限），**不校验该 principal 是否为 owner** —— 即 `user-3`（仅 read）不行，但任何持 `project:manage` 的账号可以删除**任意**项目的记录。当前种子数据中 `user-1` / `user-2` 都持 `project:manage`，因此 user-2 可以删掉 user-1 的项目。这是**写权限**侧的同类越权，比读侧的泄露更严重。
5. **单点 in-memory store**：模块是进程内全局数组，无租户维度（`ProjectRecord` 无 `tenantId` / `memberIds` 字段），数据结构层面就不具备"成员可见"的能力 —— 要实现成员可见语义，得先扩数据结构。

### 6.3 两种可选语义

**语义 A：owner-only（仅属主可见）**

- `listProjects` 只返回 `p.ownerId === principal.id` 的记录。
- `getProjectById` 对非属主项目返回 `undefined` → service 抛 `NOT_FOUND`（而非 `FORBIDDEN`，避免通过状态码探测项目是否存在）。
- `deleteProjectService` 额外要求 `project.ownerId === principal.id`。
- 优点：实现最简单，与现有 `isOwner` 字段语义自洽，多租户隔离最严格。
- 代价：`isOwner` 字段变得**恒为 true**，成为冗余字段（需决定是保留兼容还是一并清理）；**跨用户共享/协作场景不可用**。

**语义 B：成员可见（owner + 显式成员）**

- 给 `ProjectRecord` 增加 `memberIds: string[]`（或引入 `ProjectMember` 关联表）；`listProjects` 返回 `ownerId === principal.id || memberIds.includes(principal.id)` 的记录。
- 删除权限：`project:manage` **且**（是 owner 或在 memberIds 中且具备 manage 权）。
- 优点：支持协作场景，是多数 SaaS 的标准模型；`isOwner` 继续有意义。
- 代价：**必须扩数据结构**（`ProjectRecord` / `types.ts`），改动面超出 `src/lib/projects/**`（会波及种子数据、API 响应体契约、`docs/API-ENDPOINTS.md` 字段说明）。

### 6.4 我的建议

**建议采用语义 B（成员可见），但分两期落地**；理由：

- 语义 A 会让 `isOwner` 退化为常量 `true`，等于把刚写好的归属标记语义作废，且完全封死协作场景 —— 而 7zi 是「公司站 / SaaS 主仓」，多成员协作是产品主线，owner-only 很可能不是最终想要的产品形态。
- 语义 B 是终态正确模型，但一次性改动涉及数据结构与 API 契约，超出本任务独占范围。
- **因此建议本期先落「服务端阻断」而非「信息隐藏」**：至少让**写操作**（delete / 未来的 update）校验 owner 归属（当前 delete 只要 `project:manage` 就能删任意项目，这是比读泄露更高危的缺陷）；**读操作**保持现状（不删数据、只返回标记），但需在文档与产品层明确标注"当前为全量可见"。

### 6.5 为什么必须主管裁决（影响面）

改动 `listProjects` 的可见性语义会**直接打红** `src/app/api/projects/route.ts` 的既有 43 例测试，原因：

1. `src/app/api/projects/__tests__/route.test.ts`、`route.boundary.test.ts`、`[id]/__tests__/route.test.ts` 中大量用例使用**不同 userId**（`user-1` / `user-2` / `user-3` / `nobody`）访问同一批种子项目，并断言"能看到全部项目"（例如 `[id]` 用例中 `user-2` GET `project-1` 期望 200）。
2. 语义 A 会让 `user-2` GET `project-1` 从 200 变 404 → 多例红。
3. 语义 B 在没有 memberIds 数据时，对 `project-1` / `project-2` 而言等价于 owner-only → 同样多例红。
4. 更严重的是：**这 43 例目前正被 R315-A 的在制品持有**（`git status` 显示 `src/app/api/projects/route.ts`、`__tests__/*` 均为 modified），若在其上再叠加大规模语义变更，会与 R315-A / R316-B 的改动交织，难以定位回归来源。

因此本任务**严格只报告、不改**：具体走 A 还是 B、是否分两期、是否连带调整 43 例断言，属于**产品语义决策**，须由主管（及主人）裁决后另行派单。

### 6.6 附：API 层可考虑的下一步（供裁决参考）

- 若维持现状：仅在 `docs/API-ENDPOINTS.md` 与路由注释中**明确写出**"GET /api/projects 返回全量项目，isOwner 仅作标记"，避免使用者误以为已做租户隔离。
- 若改语义：建议同时新增 `GET /api/projects?scope=mine` 之类的可选参数过渡，而非直接改变默认行为 —— 这样可**不破坏**现有 43 例断言（默认参数仍返回全量）。

---

## 7. 约束遵守声明

| 约束 | 遵守情况 | 证据 |
| --- | --- | --- |
| **未执行 git add / commit / stash / checkout -- / reset** | ✅ 遵守 | 本任务全程未执行任何 git 写操作；`git status --porcelain` 显示 `src/lib/projects/` 仍为 `??`（未跟踪、未暂存） |
| **未改动独占范围以外的文件** | ✅ 遵守 | 改动仅限：`src/lib/projects/repository.ts`、`types.ts`、`index.ts`、`__tests__/repository.test.ts`、`__tests__/service.test.ts`、`docs/reports/2026-12-23-R316-A-projects-repository-fix.md`（本文件）。**未触碰** `src/app/api/projects/**`、`docs/API-ENDPOINTS.md`、`7zi-frontend/**` |
| **未修改下游测试** | ✅ 遵守 | `src/app/api/projects` 目录仅做只读验证（`npx vitest run`），未编辑其中任何文件 |
| **未删除任何既有测试用例** | ✅ 遵守 | 本任务只**新增**测试文件；未删除、未修改任何既有测试的断言 |
| **未把断言改成更宽松的形式** | ✅ 遵守 | 全部断言均为具体字面值断言（如 `expect(d.id).toBe('project-6')`），无正则放宽、无 `toBeTruthy` 敷衍 |
| **未使用 `@ts-ignore` / `@ts-nocheck` / `any`** | ✅ 遵守 | `npx tsc --noEmit -p tsconfig.json` → exit 0（未靠压制类型错误通过）；新增测试中 `ProjectPrincipal` / `ProjectServiceError` 均为具体类型 |
| **id 方案可预测、可断言（未用随机数/时间戳/UUID）** | ✅ 遵守 | 采用模块级单调递增计数器 `nextProjectSeq` |
| **未擅自改 `listProjects` 可见性语义** | ✅ 遵守 | 仅在 §6 报告；`listProjects` 实现未改一字 |
| **测试只跑路径限定，未跑全量 vitest** | ✅ 遵守 | 仅跑 `src/lib/projects`、`src/app/api/projects` |
| **报告含实测命令 + 原始输出结论** | ✅ 遵守 | §4 全部为实际执行输出 |
| **未提交（提交由主管统一做）** | ✅ 遵守 | 全部改动留在工作区未提交 |

### 遗留事项（交主管）

1. `src/lib/projects/**` 整个目录目前在 git 中**仍未跟踪**（`git status` 显示 `?? src/lib/projects/`）。本任务按约束未执行 `git add`，请主管在统一提交时一并纳入。
2. §6 的可见性语义决策待裁决（建议至少先收敛 delete 的 owner 校验）。

---

*报告结束。*
