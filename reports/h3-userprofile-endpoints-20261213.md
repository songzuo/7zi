# H3 修复报告：UserProfile 幽灵端点消除（2026-12-13）

> 范围：`src/components/UserProfile/` 及其配套后端。
> 背景：H3 契约审计（`reports/h3-api-contract-20261213.md`）确认用户资料页的
> `/api/users/*` 属幽灵路径——后端从未存在过对应 route.ts，页面实际调不通。

## 一、幽灵路径与处置

| 原调用（不存在） | 处置 | 新调用（已存在） |
| --- | --- | --- |
| `GET /api/users/${userId}` | 改为读取当前登录用户 | `GET /api/auth/me` |
| `PATCH /api/users/${userId}` | 改为更新用户设置 | `PATCH /api/user/settings` |
| `POST /api/users/${userId}/avatar` | 新增独立头像上传端点 | `POST /api/user/avatar` |
| `DELETE /api/users/${userId}/avatar` | 新增独立头像删除端点 | `DELETE /api/user/avatar` |

`/api/auth/me` 是当前唯一真实存在的「读取当前登录用户」端点，无需新增用户读取路由。

## 二、后端新增

### `src/app/api/user/avatar/route.ts`（新增）
- `POST`：`multipart/form-data`，字段名 `avatar`，落盘到上传目录后写回 `users.avatar`。
- `DELETE`：清空 `users.avatar` 并删除托管的头像文件。
- 之所以独立成路由：`/api/user/settings` 只接受字符串形式的 `avatar` 字段，无法承载
  multipart 二进制上传。

### `src/lib/auth/resolve-authenticated-user.ts`（新增）
抽出共用鉴权 helper，供 `/api/user/settings` 与 `/api/user/avatar` 共用，避免两套
鉴权逻辑漂移：
- 优先 `Authorization: Bearer <token>`，其次 httpOnly `auth_token` cookie；
- token 必须是已验证的**用户** token（agent token 不视为用户）；
- 请求自报 `user_id` 与 token 主体不一致时返回 403（IDOR 防护）。

### `src/lib/storage/avatar.ts`（新增）
头像类型白名单（JPG/PNG/GIF/WebP）、体积上限（默认 5MB）与落盘目录配置。

## 三、鉴权与安全

- 身份只来自已验证凭证，不接受请求体/查询串指定操作对象。
- 只能操作 token 主体自己的头像，无法改他人。
- 落盘文件名不含用户可控路径片段，避免目录穿越。
- 上传类型与体积均在服务端二次校验（不信任前端 `accept` 属性）。

## 四、已知取舍

- 组件保留了 `userId` 入参，但读取路径已不再使用它——身份一律以 token 主体为准。
  如后续该 prop 无其他用途，可清理以避免误导。

## 五、验证

- `vitest run src/components/UserProfile` → **2 个文件 / 48 用例全部通过**（含新增
  的「挂载时请求真实 `/api/auth/me`」「DELETE 后重载用户」断言）。
- `tsc --noEmit` → **0 错误**（修复了 `checkRequestedUserId` 返回类型复用
  `ResolvedUserId` 导致的联合类型属性访问错误：现单独定义 `AuthError`）。
- 改动文件 eslint → 0 error。

## 六、遗留

- 头像文件落盘目录的清理策略（孤儿文件回收）未实现，当前依赖删除时同步清理。
