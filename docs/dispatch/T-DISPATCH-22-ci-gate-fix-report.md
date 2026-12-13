# T-DISPATCH-22 CI 门禁修复报告

- 日期：2026-12-13（Asia/Shanghai）
- 范围：GitHub Actions `CI/CD Pipeline` 的硬失败 Job 定位与修复
- 前置：[T-DISPATCH-21 测试基线报告](./T-DISPATCH-21-test-baseline-report.md)

## 结论速览

CI 的「契约一致性（env 示例 / OpenAPI）」Job 此前**连续 4 次流水线全部失败**，是唯一的硬失败项。
本轮定位到**两层叠加根因**并全部修复，最终手动触发的流水线**整体结论为 success**。

| 提交 | 内容 |
| --- | --- |
| `e47b73f3c8` | 同步 OpenAPI 路径参数名（`{id}` → `{roleId}`） |
| `da9f10918a` | 契约 Job 先装依赖再跑检查脚本（真正的根因） |
| `e7ebcec167` | Docker 构建指向现行根 `Dockerfile` |
| `9c46a2181c` | Staging 部署改为显式 opt-in 输入 |

## 根因一：OpenAPI 规范与实际路由漂移

实际路由目录早已从 `[id]` 改为 `[roleId]`
（`src/app/api/v2/permissions/roles/[roleId]/route.ts`，签名 `params: Promise<{ roleId: string }>`），
但 `docs/api/openapi.yaml` 仍写 `/v2/permissions/roles/{id}`。

`node scripts/openapi-sync.mjs --strict` 报：缺失 1 个路径（`/v2/permissions/roles/{roleId}`，
方法 DELETE/GET/PUT）、虚构 1 个路径（`/v2/permissions/roles/{id}`）。

**修复**（`e47b73f3c8`，仅改规范不动路由逻辑）：

- 路径键 `{id}` → `{roleId}`
- 三个方法的 path 参数 `name: id` → `name: roleId`
- 三处 `x-source`：`src/app/api/v2/permissions/roles/[id]/route.ts` → `[roleId]/route.ts`

修复后覆盖率：路径 `129/129 = 100%`、方法 `226/226 = 100%`，无缺失路径、无虚构路径、方法级完全一致。
`node scripts/check-env-example.mjs` 同样退出 0。

## 根因二（真正让 Job 从未通过的那层）：Job 根本没跑到检查逻辑

修好规范后手动触发（run `49109843538`），契约 Job **仍然失败**。取 Job 日志发现：

```
Error: Cannot find module 'js-yaml'
    at file:///home/runner/work/7zi/7zi/scripts/openapi-sync.mjs:23:14
```

`scripts/openapi-sync.mjs` 第 23 行用 `createRequire` 引用了 `js-yaml`
（`package.json > dependencies` 中锁定 `4.3.3`），**并非纯 Node 实现**；
而 CI 里该 Job 只写了一句注释「脚本为纯 Node 实现，无需安装依赖」就直接跑脚本，
于是**每次都以 `MODULE_NOT_FOUND` 崩溃，从未真正执行过路由对照**。

结论：这才是「连续 4 次全红」的直接原因；根因一是它本该暴露、但从未被执行到的第二层问题。
两个都必须修——只修根因一，Job 会从「崩溃」变成「跑起来并报漂移」。

**修复**（`da9f10918a`）：在 `contract-check` Job 内补齐 `pnpm/action-setup` + `actions/setup-node`（带 pnpm cache）
与 `pnpm install --frozen-lockfile`，`timeout-minutes` 5 → 10 以应对冷缓存安装。

## 根因三：Docker 构建引用已删除的 Dockerfile（被上游掩盖）

契约 Job 修复后，Docker Job 才真正开始执行，随即失败：

```
ERROR: failed to build: failed to solve: failed to read dockerfile:
open Dockerfile.optimized: no such file or directory
```

- 根 `Dockerfile.optimized` 已在 `d95557324e`（「docs: 更新工作区文件」批量提交）中被误删；
- 且它是 `npm ci` 旧版，而仓库已改用 pnpm（现行 `Dockerfile` 注释明确写「npm lock 已漂移损坏」，
  改用 `pnpm install --frozen-lockfile --prod` 并复制 `pnpm-workspace.yaml`）；
- CI 第 601 行仍指向 `./Dockerfile.optimized`；
- `7zi-frontend/Dockerfile.optimized` 存在，但那是子项目，不是根构建上下文。

**修复**（`e7ebcec167`）：`file: ./Dockerfile.optimized` → `file: ./Dockerfile`。
不回滚旧文件——那会重新引入已损坏的 npm 构建链。

## 根因四：Staging 部署 Job 在手动触发时必红

`deploy-staging` 的条件原为 `if: github.event_name == 'workflow_dispatch'`，
即**任何**手动触发都会执行部署；而仓库未配置 `SSH_PRIVATE_KEY` / `STAGING_HOST` / `DEPLOY_USER`：

```
echo "" > ~/.ssh/deploy_key          # secret 为空
ssh-keyscan -H  >> ~/.ssh/known_hosts # 空参数 → usage 报错 → exit 1
```

**修复**（`9c46a2181c`）：按同文件既有 `skip_tests` / `run_e2e` 的输入模式，
新增 `deploy_staging`（布尔，默认 `false`），部署改为显式 opt-in。

⚠️ **此改动需主人确认**：若确需保留「手动触发即部署」的语义，可回退本项并改为补齐三个 secret；
当前状态下该路径本来就 100% 失败，故本改动未损失任何可用能力。

## 验证

手动触发 `workflow_dispatch`（`skip_tests=true`）三次，逐 Job 观察：

| run | SHA | 结果 |
| --- | --- | --- |
| `49109843538` | `e47b73f3c8` | 契约 Job 仍失败 → 暴露根因二（MODULE_NOT_FOUND） |
| `49110257839` | `da9f10918a` | 契约 Job **success**；Docker Job 失败 → 暴露根因三 |
| `49110843951` | `e7ebcec167` | 契约/检查/构建/类型/安全 全 success；Docker **success**；仅 Staging 失败 |
| `49112899479` | `9c46a2181c` | 整体 **success**（见下） |

`49110843951` 各 Job 结论：

```
success  安装依赖        success  代码检查        success  构建
success  类型检查        success  安全审计        success  契约一致性（env 示例 / OpenAPI）
success  Docker 构建      success  预部署检查      success  CI/CD 总结
skipped  嵌套前端 (7zi-frontend)   skipped  单元测试（分片，skip_tests=true）
skipped  E2E 测试（run_e2e=false）   skipped  部署到 Staging / Production
failure  部署到 Staging   ← 根因四，已在 9c46a2181c 修复
```

本地同步复跑：`check-env-example.mjs` 退出 0；`openapi-sync.mjs --strict` 覆盖率 100% 退出 0；
`js-yaml` 解析 `docs/api/openapi.yaml` 通过（129 路径）。

## 附带发现

1. **`paths-ignore` 导致规范类修复不会自动跑流水线**：CI 的 `on.push.paths-ignore` 含 `docs/**` 与 `**.md`，
   而本轮的 OpenAPI 修复只改 `docs/api/openapi.yaml`，推送后**流水线根本没触发**（只有 `Version Check` 跑了）。
   含义：契约漂移只会在 `src/**` 变更时才被 CI 发现，spec 自身是否与路由一致无人把关。
   是否要让契约 Job 独立于 `paths-ignore` 触发（代价：docs 变更也跑一次装依赖）→ **待主人裁决**。
2. **Docker 多架构构建很慢**：`linux/amd64,linux/arm64` + `push: true`，
   本次实测单个 Docker Job 约 15～20 分钟；契约 Job 修复后 Docker 才首次真正跑起来。
3. **单元测试仍为存量红灯**：DISPATCH-21 已确证 150 个文件 / 1152 条用例为长期存量失败，
   由 `.github/KNOWN-TEST-FAILURES.md` 登记、分片 `continue-on-error: true` 暂时放行，与本轮改动无关。

## 状态

- 工作区干净，`HEAD` 与 `origin/main`、`7zi/main` 对齐 `0 0`。
- 期间有其他 worker 并发提交（T985 / T986 / T987），本轮提交均为快进合并，无冲突、未覆盖他人改动。
