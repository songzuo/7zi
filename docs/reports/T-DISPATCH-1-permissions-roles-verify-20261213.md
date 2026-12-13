# T-DISPATCH-1 — permissions roles API 在制品测试验证报告

- **日期**：2026-12-13
- **任务**：验证并修复 permissions roles API 的在制品测试（T988 产出 + T986 的 `[id]`→`[roleId]` 改名）
- **结论**：✅ **85/85 通过，0 失败，无需代码修复**（本代理未修改任何生产/测试代码，仅新增本报告）

---

## 1. 背景与在制品清单

验证开始时工作区（`git status --short`，限 permissions 范围）：

```
 M src/app/api/v2/permissions/__tests__/roles-id-route.test.ts
 M src/app/api/v2/permissions/roles/[roleId]/route.ts
?? docs/reports/T988-permissions-roles-api-tests-20261213.md
?? src/app/api/v2/permissions/roles/[roleId]/__tests__/
?? src/app/api/v2/permissions/roles/[roleId]/permissions/__tests__/
?? src/app/api/v2/permissions/roles/__tests__/
```

- `roles/[roleId]/route.ts` 的 diff：将动态段 `[id]` 统一改名为 `[roleId]`（Next.js 同层级动态段必须同名，否则 `getSortedRoutes` 抛错、应用启动崩溃），`params` 类型改 `Promise<{ roleId }>`，转发时映射为下游 `api.ts` 契约的 `{ id: roleId }`。GET/PUT/DELETE 三个方法一致。
- `__tests__/roles-id-route.test.ts` 的 diff：import 路径、`ctx` 参数键、describe 标题同步改为 `roleId`。
- 三个未跟踪测试文件（T988 产出）：`roles/__tests__/roles-route.test.ts`（16）、`roles/[roleId]/__tests__/role-id-route.test.ts`（20）、`roles/[roleId]/permissions/__tests__/role-permissions-route.test.ts`（23），合计 59 条。

验证前已读 `node_modules/next/dist/docs/app/getting-started/route-handlers.md`：本仓 Next 路由处理器以具名导出 `GET/POST/...(request, { params })` 形式定义，`params` 为 Promise（Next 15+ async params），与当前 `route.ts` 的 `await params` 写法一致，无需改动。

## 2. 运行的命令与结果

根仓测试框架为 **Vitest**（`package.json`：`test:run` = `vitest run`，已迁移自 Jest）；按任务要求用 `pnpm exec` 调用，未触碰根仓依赖安装。

```bash
cd /root/.openclaw/workspace
pnpm exec vitest run \
  'src/app/api/v2/permissions/__tests__/roles-id-route.test.ts' \
  'src/app/api/v2/permissions/__tests__/roles-route.test.ts' \
  'src/app/api/v2/permissions/__tests__/roles-roleid-permissions-route.test.ts' \
  'src/app/api/v2/permissions/roles/__tests__/roles-route.test.ts' \
  'src/app/api/v2/permissions/roles/[roleId]/__tests__/role-id-route.test.ts' \
  'src/app/api/v2/permissions/roles/[roleId]/permissions/__tests__/role-permissions-route.test.ts'
```

实际输出（退出码 0，Duration 16.92s）：

```
 ✓ src/app/api/v2/permissions/__tests__/roles-id-route.test.ts (9 tests)
 ✓ src/app/api/v2/permissions/roles/[roleId]/permissions/__tests__/role-permissions-route.test.ts (23 tests)
 ✓ src/app/api/v2/permissions/roles/__tests__/roles-route.test.ts (16 tests)
 ✓ src/app/api/v2/permissions/__tests__/roles-route.test.ts (6 tests)
 ✓ src/app/api/v2/permissions/roles/[roleId]/__tests__/role-id-route.test.ts (20 tests)
 ✓ src/app/api/v2/permissions/__tests__/roles-roleid-permissions-route.test.ts (11 tests)

 Test Files  6 passed (6)
      Tests  85 passed (85)
```

### 补充检查

| 检查 | 命令 | 结果 |
|---|---|---|
| 残留 `[id]` 引用 | `grep -rn 'roles/\[id\]' src/app/api/v2/permissions/...` | 无残留目录引用；仅 `route.ts` 注释中说明历史改名（合法），及转发映射 `{ params: { id: roleId } }`（下游 `api.ts` 契约，非问题） |
| 同层级参数一致性 | grep `roleId` 于 `[roleId]/route.ts` 与 `[roleId]/permissions/route.ts` | 两处均为 `Promise<{ roleId: string }>`，一致 ✅ |
| ESLint（被改生产文件） | `pnpm exec eslint src/app/api/v2/permissions/roles/[roleId]/route.ts ...` | 退出码 0；仅 4 条 warning 为测试文件被 eslint ignore 模式跳过（仓库既有配置），0 error |

## 3. Pass/Fail 数量

| 范围 | 文件数 | 用例数 | 通过 | 失败 |
|---|---|---|---|---|
| 本次在制品（T988 新增 3 文件） | 3 | 59 | 59 | 0 |
| 父级既有同名覆盖（T-H3，含本次改名的 roles-id-route） | 3 | 26 | 26 | 0 |
| **合计** | **6** | **85** | **85** | **0** |

## 4. 失败用例清单

**无。** 6 个文件 85 条用例全部通过，未发现真实 bug 或测试错误，故未做任何代码修改。

## 5. 修改的文件清单

| 文件 | 操作 |
|---|---|
| `docs/reports/T-DISPATCH-1-permissions-roles-verify-20261213.md` | **新增**（本报告） |

生产代码与测试代码**零改动**。未执行任何 `git reset/clean/stash`，未改 `.env.production`、AGENTS.md、globals.css；未做 git add/commit/push（留待主管处置在制品）。

## 6. 剩余风险

1. **T988 报告 §4 的 D1–D7 实现缺陷待决项仍然存在**（非本次失败项，测试当前是按现状固化的）：非法 JSON → 500 而非 400、PUT 无字段白名单、`name` 无类型校验、DELETE 失败码混淆等。需主管拍板后再另立任务修 `src/lib/permissions/v2/api.ts`，修时须同步更新对应测试断言。
2. **同名测试双份维护风险**：父级 `__tests__/roles-*.test.ts`（T-H3，26 条）与 roles 子树 `__tests__/`（T988，59 条）覆盖同一路由、断言深度不同。后续改路由契约时需两处同步，易漏改；建议主管决定是否去重（本任务未擅自删除他人在制品）。
3. **未覆盖层**（与 T988 报告 §6 一致）：中间件真实链路、仓储层 SQL、真实 HTTP 集成均不在本套件范围；`withFineGrainedPermission` 与 repository 均为 mock。
4. **未跑全仓测试与 type-check**：本次仅限定 permissions roles 路径（85 条）+ ESLint 定向检查；全量 `pnpm run test:run` 未跑（注意：项目实为 Vitest，任务书所称 "Jest" 与仓库现状不符，已按仓库实际框架执行）。
5. **在制品仍未入库**：`route.ts`/`roles-id-route.test.ts` 的修改与 3 个新测试目录、T988 报告仍在工作区未提交，需主管确认后走正常提交流程（注意同步铁律，勿覆盖其他 worker 改动）。
