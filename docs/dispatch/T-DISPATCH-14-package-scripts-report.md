# T-DISPATCH-14：package.json 脚本与依赖口径审计报告（只读）

> 派发：T-DISPATCH-14；审计时间：2026-12-13；范围：根 `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`、`.nvmrc`、`.github/workflows/*` 的引用方式。未执行 install，未修改任何文件，未联网跑 `outdated`。

## 结论：整体健康，无阻断问题

### 健康项

- **唯一锁**：`pnpm-lock.yaml`（lockfileVersion 9.0）已被追踪，无 `package-lock.json` / `yarn.lock` / `bun.lock*`，与 T969「依赖收敛——移除 bull/redis 与双锁」一致，属有意收敛。
- **lock ↔ package.json 同步**：42 个 dependencies + 36 个 devDependencies 全部在 lockfile 中有记录，无缺项。
- **包管理器锁定**：`packageManager: pnpm@10.32.1`，CI 全部使用 `pnpm install --frozen-lockfile`，无 `npm ci` 混用（仅 workflows/README 文档残留）。
- **Node 一致**：`engines.node >=22.0.0` 与 `.nvmrc: 22` 一致。
- **版本家族对齐**：next/@next/bundle-analyzer/eslint-config-next 同为 `^16.5.1`；react/react-dom/react-is 同为 `^19.3.1`；vitest/@vitest/coverage-v8 同为 `^4.1.12`。
- **脚本引用文件全部存在**：`strip-standalone-env.mjs`、包体检查、测试报告生成、`scripts/ci/*.cjs`、`tsconfig.test.json`、`performance-benchmark.ts`、三套 Playwright 配置（含 v191 套件文件）、`tests/api-integration/` 均在位，无悬空引用。

### 问题与建议（按优先级）

1. **Overrides 三处并存，有漂移风险（中）**：`package.json > pnpm.overrides`（15 项）、`package.json > overrides`（npm 口径，17 项，多 `cross-spawn`、`engine.io`）、`pnpm-workspace.yaml > overrides`（15 项）三份并存。workspace 头注释已说明 pnpm 12 不再读 package.json 的 pnpm 字段，建议以 `pnpm-workspace.yaml` 为唯一事实源，另两处删除或加注保留原因。另注意：workspace 按 pnpm 12 行为设计，而 `packageManager` 锁定 10.32.1，本机 pnpm 12 与 CI corepack 10.x 两条路径的 override 生效范围不同，需确认预期口径（涉及改依赖配置，未在本轮执行）。
2. **脚本内 `npx` 破坏确定性（低-中）**：`test:api*` 用 `npx vitest`、`benchmark*` 用 `npx tsx`（tsx 已是 devDependency），npx 可能绕过 lockfile 拉临时包。建议改 `pnpm exec`。
3. **别名/近重复脚本（低）**：无重名、无完全重复；纯转发别名 `typecheck → type-check`、`dep:warn → check:deps`；近重复 `dep:check` vs `check:deps`（仅差 `--warning`，语义已在 DISPATCH-11 订正 README）。build 变体共 9 个，尾部重复 standalone 剥离步骤，建议后续参数化（非紧急）。
4. **嵌套 `pnpm run` 硬编码（低）**：`build:check`、`test:all` 等内部调用 `pnpm run …`；统一 pnpm 口径下无碍，仅登记。
5. **文档残留（低）**：`.github/workflows/README.md:67` 仍写 `npm ci`，建议顺手更新为 pnpm 口径。
6. **其他小项**：`prisma.seed` 配置与种子文件在位，但 `prisma`/`@prisma/client` 不在依赖中（README 已声明未安装，清理需确认）；9 项精确版本锁定与 `^` 混用（`@types/three 0.183.1` 与 `three ^0.183.2` 有小漂移，建议注释或跟随）；`prebuild:check-deps` 以 `|| echo` 兜底永不阻断构建，若为软门禁建议写明；`pnpm outdated` 未跑（需联网，超出只读约束），建议维护窗口另行安排。

## 处置状态

本报告仅登记，未改 `package.json`、lockfile 或 CI。涉及 overrides 收敛与 npx 改 pnpm exec 的修改，待裁决后另行派发，并须同步更新 lockfile 与跑通相关脚本。

## 后续处置补记（2026-12-13 晚）

- 第 2 项已处理（`8f8c17462d`）：`test:api*`、`benchmark*` 不再经 `npx` 解析；验证 `test:api` 15 files / 450 tests 与 `benchmark` 均通过。
- 第 5 项已处理（`468892dfab`）：`.github/workflows/README.md` 本地测试示例已统一为 pnpm 口径。
- 第 6 项 `@types/three` 小漂移已核查、**不做版本对齐升级**：注册表不存在 `@types/three@0.183.2`（`pnpm view` 返回 404，`0.183.x` 仅有 `0.183.0` / `0.183.1`），故无法与运行时 `three ^0.183.2` 精确同名对齐；当前 `pnpm run type-check`（`tsc --noEmit`）通过，无实际类型影响。后续如升级 `three`，应再看 `@types/three` 是否有对应发布，而非机械追平补丁号。
- 第 1 项 overrides 收敛仍待裁决，未动配置。
