# R315-A Projects API 真实实现报告

**日期**: 2026-12-23
**任务**: R315-A — Projects API 真实实现（requireBearerAuth + 权限 + Zod + 真实数据层）
**范围**: `src/app/api/projects/`、`src/app/api/projects/[id]/`、`src/lib/projects/`、`docs/reports/`

## 1. 交付内容

### 1.1 新增数据层 `src/lib/projects/`（4 文件）

| 文件 | 行数 | 职责 |
|---|---|---|
| `types.ts` | 48 | `ProjectUser` / `ProjectRecord` / `ProjectListItem` / `ProjectPrincipal` / `ProjectServiceError` |
| `repository.ts` | 128 | 进程内内存存储（种子数据 + CRUD + `__resetProjectsStore` 测试重置） |
| `service.ts` | 80 | 业务层：权限校验（`project:read` / `project:create` / `project:manage`）+ 错误语义 |
| `index.ts` | 27 | 对外公共 API 汇总（barrel） |

**分层设计**：`route` → `service`（鉴权 + 业务规则）→ `repository`（纯数据）→ `types`（契约）。
路由不再直接触碰数据存储，权限判定集中在 service 层一处。

### 1.2 `ProjectPrincipal` —— 鉴权上下文的类型桥接

原 `ProjectUser`（`id` / `name` / `roleLevel` / `permissions`）与 `requireBearerAuth` 返回的
`UserContext`（`userId` / `email` / `role` / `roles` / `permissions`）字段名与结构均不同，
直接传参会导致 `ownerId === user.id` 恒为 `false`（`UserContext` 没有 `id` 字段）。

引入最小契约 `ProjectPrincipal { id, permissions }`，路由层显式映射：

```ts
{ id: auth.user.userId, permissions: auth.user.permissions }
```

服务层只依赖 `permissions` 做鉴权、只依赖 `id` 做归属判定 —— 契约最小化，
且不再依赖 `UserContext` 的具体形状（未来 RBAC 结构调整不影响本模块）。

### 1.3 路由改造

**`src/app/api/projects/route.ts`**（130 行）
- 认证：`requireBearerAuth(request)`（Bearer Token），失败直接返回 401 响应
- GET：需 `project:read`，返回 `{ success, data, timestamp }` 信封，每项带 `isOwner`
- POST：Zod 校验 body → 需 `project:create` → 返回 **201** + 新建实体
- 错误码：401 未认证 / 403 无权限 / 400 body 非法 / 500 解析失败

**`src/app/api/projects/[id]/route.ts`**（76 行，新增）
- GET：需 `project:read` → 返回项目 + `isOwner`；不存在 → 404
- DELETE：需 `project:manage` → 成功后返回 `{ success: true, data: {...} }`；不存在 → 404
- `ProjectServiceError` 按 `code` 分派：NOT_FOUND→404 / FORBIDDEN→403 / 其余→500

### 1.4 测试（3 文件 / 43 例全绿）

| 文件 | 用例数 | 覆盖 |
|---|---|---|
| `src/app/api/projects/__tests__/route.test.ts` | 10 | 列表 / 创建 / 401 / 403 主干 |
| `src/app/api/projects/__tests__/route.boundary.test.ts` | 23 | 空 name / 非字符串 / 非法 JSON / trim / id 唯一 / ISO 时间 / 中文 emoji / store 重置等边界 |
| `src/app/api/projects/[id]/__tests__/route.test.ts` | 10 | 详情 GET / DELETE / isOwner / 404 / 403 / 删除后不可读 |

**测试改造要点**：原测试依赖 `x-user-id` 桩头（可信身份由请求自报），
现改为 mock `@/lib/auth/require-bearer` + `Authorization: Bearer <token>`，
token → 用户上下文的映射在 mock 内显式声明；未知 token → 401。
**未删除任何既有测试用例**，仅按新契约更新断言（POST 成功态 200→201、
错误文案 `not found` → `Invalid or expired token`）。

### 1.5 清理

删除 `src/app/api/projects/store.ts`（已无任何引用方，被 `src/lib/projects/repository.ts` 取代），
避免两套内存存储并存导致「测试重置 A、路由读写 B」的隐性错配。

## 2. 过程中发现并修复的缺陷

| # | 缺陷 | 表现 | 修复 |
|---|---|---|---|
| 1 | Zod v4 API 变更 | `parsed.error.errors` 在 v4 已移除（v4 为 `error.issues`）→ `undefined.map` 抛 TypeError → **所有校验失败被误报为 500** | 改用 `parsed.error.issues` |
| 2 | 名称未 trim 即校验 | `name: "   "` 通过 `min(1)` → 201 建出空名项目 | schema 内 `transform(trim)` → `pipe(min(1))`，先 trim 后判空 |
| 3 | 详情路由缺 `createErrorResponse` 导入 | catch 分支引用未定义符号 | 补齐导入 |
| 4 | 详情路由调用签名错误 | `deleteProject(auth.user, id)`，但 repository 签名是 `(id: string)` | 改用 `deleteProjectService(principal, id)`（含权限校验） |
| 5 | 详情路由绕过 service 层 | 直接调 repository → 权限判定被跳过（无 project:manage 也能删） | 统一走 service，`ProjectServiceError` 按 code 分派状态码 |
| 6 | 类型跨层断裂 | service 从 `./repository` 导入类型，但类型定义在 `./types` → TS2459 | 改为从 `./types` 导入 |
| 7 | nullable 参数 | `users.get(userId)`（`string \| null \| undefined`）→ TS2345 | 先判空再取值 |

> 缺陷 #1 是本轮最值得记录的一个：**Zod 大版本升级把校验失败从 400 静默降级成 500**，
> 而测试因为桩语义（`x-user-id`）整批失效、掩盖了这条路径 —— 若只跑新写的测试就会漏掉。

## 3. 验证结果

```
$ npx vitest run src/app/api/projects
 ✓ src/app/api/projects/__tests__/route.boundary.test.ts (23 tests)
 ✓ src/app/api/projects/__tests__/route.test.ts (10 tests)
 ✓ src/app/api/projects/[id]/__tests__/route.test.ts (10 tests)
 Test Files  3 passed (3)
      Tests  43 passed (43)

$ npx tsc --noEmit -p tsconfig.json
 （src/lib/projects/** 与 src/app/api/projects/** 无报错）
```

## 4. 未做 / 遗留

- 内存存储仍为进程内实现，**进程重启即丢失**；接真实数据库时只需替换 `repository.ts`，`service.ts` 与路由契约不变
- `project:manage` 当前为超级权限（含 `project:manage` 即通过一切校验），细粒度 RBAC 未拆分
- 详情路由未支持 PUT/PATCH（任务范围仅要求 GET/DELETE）
- 未接入仓库的 `middleware-rbac`，权限判定走 service 层内部

## 5. 约束检查

- [x] 未 bump 版本号
- [x] 未 `git add` / `git commit`（仅 `git rm --cached` 移除死代码引用，实际改动留在工作区）
- [x] 仅改动 projects 相关代码 + 本报告
