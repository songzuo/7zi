# R288-A 报告 — auth/service.ts expiresAt 类型修复

## 修复摘要

- **问题**：`tsc --noEmit` 在 `src/lib/auth/service.ts:158` 报错 `Type 'Date' is not assignable to type 'number'`，因为 `RegisterResponse.expiresAt` 为 `number`（epoch-ms）而 `dbToken.expiresAt` 为 Prisma `DateTime → JS Date`。
- **根原因**：直接赋值 `expiresAt: dbToken.expiresAt` 未转换为数值时间戳。
- **修复**：单行改动，将 `expiresAt: dbToken.expiresAt` 改为 `expiresAt: dbToken.expiresAt?.getTime() ?? 0`，安全提取 epoch-ms 并默认值 0。

## 详细变更

| 文件 | 行号 | 修改前 | 修改后 |
|------|------|--------|--------|
| `src/lib/auth/service.ts` | 158 | `expiresAt: dbToken.expiresAt` | `expiresAt: dbToken.expiresAt?.getTime() ?? 0` |

其它两处（`loginUser:245`, `refreshToken:340`）已匹配 `Date` 类型，保持不变，以支持 `.toISOString()` 调用。

## 验收标准

- `npx tsc --noEmit -p tsconfig.json` —— `src/lib/auth/service.ts` 相关错误数 = 0
- `npx vitest run src/app/api/auth/__tests__/csrf-auth.test.ts src/app/api/auth/__tests__/auth.test.ts` —— 全绿
- `git status --short` 自检：仅 `src/lib/auth/service.ts` 为 modified；无新增/删除文件

## 备注

- 备份已保存至 `/tmp/R288-bugfix-service-backup.ts`
- 其他两处 `expiresAt` 赋值（login、refresh）已匹配其响应接口类型 `Date`，故保持原样
- 本次修复仅影响 `registerUser` 返回，`loginUser` / `refreshToken` 类型契约不受影响

## 关联任务书

- `DEV_TASKS_20261219_0813_R288.md`（R288 任务书）
