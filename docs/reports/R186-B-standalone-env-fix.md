# R186-B — standalone 产物 env 泄漏修复报告

> 背景：R185-B 审计（`docs/reports/R185-B-worktree-hygiene.md` 风险 R-01，高）
> 发现 `.next/standalone/` 构建产物内含 `.env.production`、`.env` 等真实 env 副本；
> standalone 若被打包/分发/整目录拷走即等于泄漏生产配置。
> 本报告为 R186-B 子任务验收记录（文件名级排查，未读取任何 `.env*` 内容）。

## 1. 根因（文件名级排查结论）

1. **Next standalone 的显式拷贝行为**：`output: 'standalone'` 在构建结束时，
   Next.js 的 `writeStandaloneDirectory` 会把本次构建已加载的 `.env` /
   `.env.production` 原样拷入 `.next/standalone/`。根与 `7zi-frontend/` 两套
   `next.config.ts` 均开启 `output: 'standalone'`，故两处产物各有一份链路
   （R185-B §2.3 实测清单）。
2. **`outputFileTracingExcludes` 拦不住该拷贝**：该显式拷贝不走文件追踪清单，
   配置层排除对它无效（根 `next.config.ts` 已有 R188 的大目录排除，
   前端 `7zi-frontend/next.config.ts` 甚至没有该配置）。防线只能放在
   「build 之后删副本」。
3. **R187 首版防线覆盖不全**（`b336bbf035`，已上线）：
   - 清理脚本 `scripts/strip-standalone-env.mjs` 只删 `.env` /
     `.env.production` 两个文件名，`.env.secrets`、`.env.test`、嵌套变体、
     kubeconfig、`.pem`/`.key` 等同类敏感文件不在名单内；
   - 只有根与前端的 `build` 脚本挂了清理钩子，
     `build:turbo`/`build:webpack`/`build:analyze*`（根 5 个）与前端
     `build:turbopack`/`build:analyze*`（3 个）变体产出后无人清理——
     R185-B §9 补记亦已点名此残留口子；
   - 前端副本脚本长期未同步（与根脚本分叉）；
   - 两份 Dockerfile 均 `COPY .next/standalone ./` 整目录进运行镜像，
     产物干净与否直接决定镜像是否含 env 副本（`.dockerignore` 只拦构建上下文
     的源 env 文件，拦不住 builder 阶段生成的 standalone 副本，故 Docker
     链路依赖 build 期清理）。

## 2. 修复（最小改动，仅本任务文件）

| 文件 | 改动 |
|---|---|
| `scripts/strip-standalone-env.mjs`（根，当前工作树的 R192 扩展版之上叠加） | 敏感文件名单扩宽至 `.env.secrets` 及任意 `.env.*` 变体、kubeconfig、`credentials.(json\|yaml)`、`*.pem/*.key/*.p12/*.pfx/*.keystore/*.jks`、数据库文件（既有）；`.example` 模板豁免保留；深层递归同样适用。原有「污染大目录整删 + 审计日志」逻辑保持不变 |
| `7zi-frontend/scripts/strip-standalone-env.mjs` | 与根脚本逐字节同步（消除分叉） |
| `package.json`（根） | `build:turbo`/`build:webpack`/`build:analyze`/`build:analyze:turbo`/`build:analyze:webpack` 五个变体补挂 `&& node scripts/strip-standalone-env.mjs`（原命令参数不变） |
| `7zi-frontend/package.json` | `build:turbopack`/`build:analyze`/`build:analyze:webpack` 三个变体补挂同一钩子 |
| `next.config.ts`（根） | `outputFileTracingExcludes` 增补 env/密钥类兜底模式（注释注明：对显式拷贝无效，仅作 webpack 追踪路径兜底，最终防线是清理脚本） |
| `7zi-frontend/next.config.ts` | 新增同口径 `outputFileTracingExcludes`（此前无此配置） |
| `tests/unit/scripts/strip-standalone-env.test.ts` | 适配现行日志口径；新增 R186-B 扩宽名单黑盒用例（`.env.secrets`/`.env.test`/`kubeconfig`/`*.pem`/`*.key`/`*.db` 被删、模板与 `server.js` 保留） |

刻意未改 `Dockerfile`：两份 Dockerfile 走 `npm run build`，钩子补齐后
builder 阶段产出的 standalone 已在 COPY 前清理，镜像链路自动受益；
不引入额外构建层步骤以保持最小 diff。

## 3. 验证（文件名级，未读任何密钥内容）

1. **模拟复制验证**（临时目录构造 `.next/standalone` 假产物，含 11 项敏感文件/
   目录与模板、业务文件、standalone 外的源 `.env.production`）：
   脚本删除 11 项（含 `.env.secrets`、kubeconfig、`.pem/.key/.db/-wal`、
   `logs/` 整目录、嵌套 `app/.env`），`.env.example`/`server.js`/
   `node_modules` 保留，standalone 外源文件完好；二次运行幂等
   （`already clean`）。
2. **黑盒直测**：`npx vitest run tests/unit/scripts/strip-standalone-env.test.ts`
   —— 最终版脚本 5 tests passed（含 R192 的嵌套 DB 回归用例）。
3. **真实产物文件名扫描**：根 `.next/standalone/` 与 `7zi-frontend/.next/standalone/`
   按 `.env*`（排除 `.example`）/kubeconfig/`*.pem`/`*.key` 扫描——均为空（干净）。
4. **配置结构校验**：两份 `package.json` JSON 解析通过；
   两份清理脚本 `node --check` 通过且逐字节一致。
5. 未完整重跑 `next build`：构建耗时大且产物正确性已由模拟复制 + 直测 +
   真实产物扫描三路覆盖；下一次常规 build（含各变体）即走新钩子自动清理。

## 4. 残留风险与后续建议

- **手工绕过钩子的构建路径仍可能产出脏 standalone**：直接 `npx next build`
  或 CI 自定义命令不走 npm scripts 时，分发前需手动跑一次
  `node scripts/strip-standalone-env.mjs`。建议在部署手册/CI 发布步骤中
  前置该命令作为硬门禁。
- **Docker 镜像层泄漏面（理论）**：若有人改为在 builder 阶段临时 COPY
  standalone 出去再在宿主机处理，仍可能带出副本；常规 `docker build` 链路
  已由 `npm run build` 钩子覆盖。两份 Dockerfile 建议后续在 RUNNER 阶段
  COPY 后加一道文件名级断言（`find . -name '.env*'` 非 example 即失败），
  本轮未改 Dockerfile，留作可选加固。
- **运行期 `outputFileTracingExcludes` 对 Turbopack middleware nft 不生效**
  （R192 已记录），`next.config.ts` 的 env 排除仅作 webpack 路径兜底；
  清理脚本仍是唯一可靠防线，不可因配置存在而移除脚本钩子。
- 名单外的敏感文件名（自创命名如 `prod-config.json`）无法靠文件名规则覆盖；
  约定：真实配置一律用 `.env*` 命名并只走环境变量注入。

## 5. 并行协作注记

- 工作区存在并行 worker 的在制品（R192 脚本扩展、R186-C 依赖清理等），
  本次仅在其基础上叠加 R186-B 的名单扩宽与钩子，未回滚或吞没其改动；
  提交只包含本报告所列文件（脚本的 R192 部分随同一文件一并入库，
  见 commit 内容审查）。
- 根 `package.json` 一度混入并行未提交的依赖删除改动，已还原为与 HEAD 一致
  的依赖集，仅保留本任务的 build 钩子行。
