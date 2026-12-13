# T968 — 7zi-frontend 锁文件同步 + 原生构建批准（2026-12-13）

> 主人已批准执行 `cd 7zi-frontend && pnpm install --lockfile-only` 同步脱节锁文件；连带 T964 登记的 onlyBuiltDependencies 与未声明 socket.io 一并处理。

## 结论

| 项 | 结果 |
|---|---|
| 锁文件同步 | ✅ 已同步：新增 `prom-client@15.1.3`、zod `^3.25.76 → ^4.6.7`、新增 `socket.io@^4.8.4`；diff 223 行（+189/−34） |
| Docker deps 验证 | ✅ `docker build --target deps` 通过：COPY/corepack + `pnpm install --frozen-lockfile --prod` 成功（31.8s)，`ERR_PNPM_OUTDATED_LOCKFILE` 已消除 |
| onlyBuiltDependencies | ✅ `pnpm.onlyBuiltDependencies: [better-sqlite3, @swc/core, sharp]` 已写入前端 `package.json`（pnpm 10 读取该字段） |
| socket.io 未声明 | ✅ 已补 `"socket.io": "^4.8.4"` 到 `dependencies`（与根仓版本一致），随锁文件同步 |

## 过程要点（踩坑记录）

1. 直接在 `7zi-frontend/` 目录执行 `pnpm install --lockfile-only` **不会**更新前端锁文件：前端是根 workspace 成员（`pnpm root -w` 指向根 `node_modules`)，pnpm 10 解析到根 workspace，更新的是根锁文件且前端锁 diff 为 0（实测）。
2. 正确做法在隔离目录执行：将 `package.json`/`pnpm-lock.yaml`/`.npmrc` 拷至 `/tmp/t968-fe` 后 `pnpm install --lockfile-only --ignore-scripts`，生成后拷回。根锁文件全程未动（`git diff` 为空校验）。
3. 沙箱中出现的 `@babel/core` peer 警告为既存，与本轮无关。

## 仍登记未处理（本轮范围外）

- 前端基础镜像仍 `node:20-*`，与 `engines.node>=22` 不一致（pnpm 默认仅告警；建议后续单独对齐 node:22)。
- 前端 CI（`7zi-frontend/.github/workflows/*`)仍为 npm 口径，须后续任务统一到 pnpm。
- `Dockerfile.optimized` 与 `Dockerfile.production.optimized` 为逐字双副本，建议后续只保留一份。

## 合规

- 仅改 `7zi-frontend/package.json`（补 socket.io + onlyBuiltDependencies）与 `7zi-frontend/pnpm-lock.yaml`（同步）+ 本报告；未删改任何依赖版本号（zod 规格以清单 `^4.6.7` 为准，锁文件向清单对齐）。
- 备份留存于 `/tmp/t968-package.json.bak`、`/tmp/t968-pnpm-lock.yaml.bak`。
