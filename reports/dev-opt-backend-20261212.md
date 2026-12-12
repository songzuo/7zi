# dev-opt backend 代码优化巡检报告（2026-12-12 续跑）

## 基线
- 工作区：`/root/.openclaw/workspace`，分支 `main`
- HEAD：`61850810d128047b4a3566dedb34fe138c9124fa`（`test(auth): 旧登录路由测试隔离安全层并对齐 setAuthCookies 契约（R196-E）`）
- 巡检时间：2026-12-12 22:54 GMT+8 起（续跑轮）

## 在制品避让（git status --short 原始）
```
M README.md
 M docs/INDEX.md
?? public/uploads/feedback/141bad9d-e113-4975-92d5-5e0842dd721a.png
?? public/uploads/feedback/2b685906-6a08-4148-9f0d-e0bedb8eaf61.gif
?? public/uploads/feedback/2f2e7baa-1524-43ed-98ae-7882d623c19d.png
?? public/uploads/feedback/75b95516-1ff2-497e-867e-c5ffad945320.png
?? public/uploads/feedback/8e45ddea-0c53-4a41-8e38-016c5244e080.webp
?? public/uploads/feedback/e418d3c9-ceb6-49b5-be58-0c531e0cfdcd.jpg
?? public/uploads/feedback/e850ddea-b88b-41f8-a69f-4c3c800387ac.png
?? public/uploads/feedback/f1ad9edd-35be-4091-951c-34f7908c48db.jpg
```
处理：以上 README.md、docs/INDEX.md、public/uploads/feedback/* 全部未触碰；`7zi-backend/.env` 未被 git 追踪（`git check-ignore` 命中根 `.gitignore:44:*.env`），未读取/未修改；各子目录 `node_modules/` 被忽略，未触碰；锁文件（package-lock.json）未修改；根 `package.json engines.node` 本轮工作区无该改动（7zi-backend/package.json `engines.node: >=22.0.0` 为已提交内容），未触碰。
注：本机无 `8zi-backend/` 目录（任务描述中的 8zi-backend 全量测试不适用本副本，见下验证）。

## 扫描范围
只读扫描 `7zi-backend/`：
- `websocket/`（websocket-server.js + lib/{auth,config,handlers,jwt-secret,room-manager,server}.js + __tests__/）
- `workflow-engine/`（server.js、jest.config.js、__tests__/{basic,port}.test.js；另注 jest 根配置中 `workflow-engine` project 指向仓外 `../workflow-engine/backend`，不在本次目录内，仅确认路径存在）
- `workflow-service/src/` 与 `websocket-service/src/`（独立部署子服务，仅作重复实现比对，未改）
- 根配置：`package.json`（scripts/jest projects/dependencies）、`eslint.config.js`、`.env.example` 及子服务 `.env.example`、`bin/start-*.sh`

扫描方法：`git ls-files 7zi-backend` 清单核对、`eslint` 全目录、`node --check` 全部被跟踪 JS、依赖引用 grep、重复文件 diff/md5、端口监听检查。

## 发现清单（已改 / 未改）

### 已改代码：无（0 文件）
本轮结论：未发现「单点、低风险、等价」的代码改动可安全落地，按任务「优先不改代码」原则零改动交付。未备份 diff（无改动可备份），故 `/tmp` 无 patch。

### 未改发现（按风险排序，均需人工决策，不在本轮落地）

1. **重复实现：jwt-secret 两份自包含副本（低风险重复，但不可直接合并）**
   - `websocket/lib/jwt-secret.js`（63 行）vs `websocket-service/src/lib/jwt-secret.js`（67 行）：`diff` 差异仅为文件头注释（后者声明 “Aligned with canonical… kept as self-contained copy because websocket-service is deployed independently” 及 `@returns {string|undefined}`），函数体逐字一致（`MIN_SECRET_LENGTH=64`、`DEV_FALLBACK_SECRET`、production 缺失/过短 exit(1)、非 production warn+回退）。
   - 判定：websocket-service 独立部署（自带 Dockerfile/package-lock），合并为共享引用会破坏独立部署契约 → 不改。建议仅保留现状，两边各有单测（`websocket/__tests__/jwt-secret.test.js`、`websocket-service/test/jwt-secret.test.js`）兜底同步。
   - 同类：websocket 双入口 `websocket/websocket-server.js`（组合根，lib 抽离）与 `websocket-service/src/index.js`（独立服务，端口默认 3002）为有意双轨，非死代码。

2. **根配置明显问题：eslint 依赖未声明（配置债，非代码风险）**
   - `eslint.config.js` 顶部 `import js from '@eslint/js'`、`import globals from 'globals'`，但 `package.json devDependencies` 仅声明 `eslint ^9.39.5`，未直接声明 `@eslint/js`、`globals`。
   - 证据：`npm ls @eslint/js globals eslint` 显示均经 eslint 传递依赖解析（`eslint@9.39.5 → @eslint/js@9.39.5`、`globals@14.0.0 经 @eslint/eslintrc`），当前 `npx eslint websocket/ workflow-engine/` 退出码 0。
   - 判定：补声明需改 `package.json`+锁文件，任务明确「不要触碰锁文件」且属依赖面变更 → 本轮不改，仅记录。建议后续单独 PR：`npm i -D @eslint/js globals` 并验证 eslint 仍 0 退出。
   - 附：`@jest/globals ^27.5.1` 与 `jest ^29.7.0` 大版本不一致（devDependencies），代码中未见 `@jest/globals` 引用（测试用全局 jest 对象）→ 疑似闲置依赖，同样需动锁文件，不落地。

3. **未使用依赖（根 package.json）**
   - grep 全量 `require()`：`@hono/node-server`、`ajv`、`ws` 无实际引用（`ws` 仅日志字符串误命中）；`express`/`body-parser` 实际由 `workflow-service/src/index.js` 使用（其自身有 package.json？根目录声明供 webpack？——根入口 `workflow-engine/server.js` 懒加载 workflow-service，依赖经根 node_modules 解析）；`cors`（websocket/lib/server.js）、`jsonwebtoken`（websocket/lib/auth.js）、`socket.io`（websocket/lib/server.js）、`uuid`（workflow-service WorkflowEngine.js）均在用。
   - 判定：删依赖需重算锁文件且可能影响 workflow-service 独立/懒加载解析 → 不改。建议后续用 depcheck 于隔离分支评估。

4. **死代码 / 配置不一致（仅记录）**
   - `.env.example`（根）用 `WS_PORT=3010`/`WF_PORT=3011`，与 `websocket/lib/config.js` 默认 3002、`workflow-engine/server.js` 默认 3001 不一致；但 `config.test.js` 已覆盖 WS_PORT 优先级，bin 脚本注入 WF_PORT，属部署侧约定非代码缺陷 → 不改（改默认值即改运行时逻辑，任务禁止）。
   - `websocket-service/.env.example` 含 TODO(P0) 硬编码 `JWT_SECRET=your-super-secret-jwt-key-here` 占位与 `NODE_ENV=production` 示例：仅示例文件，未被任何代码读取之外的逻辑引用，且任务禁止触碰 `.env*` 相关面 → 不改，仅提示部署时切勿直接 cp 为生产 .env。
   - `sleep/delay`：`setTimeout` 仅见于 room-manager 可注入定时器、WorkflowEngine 执行超时/延迟原语、executors 延迟、集成测试等待，均属运行时/测试语义 → 按要求不批量迁移、不改。
   - ESLint 干净（见验证），无未用变量/死代码告警；全部跟踪 JS `node --check` 通过，无语法级死代码。

## 验证命令与原始输出摘要

| # | 命令（均在 /root/.openclaw/workspace/7zi-backend，除注明） | 退出码 | 结果摘要 |
|---|---|---|---|
| 1 | `git status --short; git rev-parse HEAD` | 0 | HEAD=61850810…；在制品仅 README/INDEX/feedback 图片（见上），7zi-backend 干净 |
| 2 | `timeout 60 npx eslint websocket/ workflow-engine/` | 0 | 无任何输出（0 error/warn） |
| 3 | 全部跟踪 JS `node --check`（循环，timeout 10/文件） | 0 | 无 FAIL 输出，全部通过 |
| 4 | `timeout 120 npx jest websocket/__tests__/jwt-secret.test.js websocket/__tests__/config.test.js websocket/__tests__/room-manager.test.js websocket/__tests__/auth.test.js websocket/__tests__/handlers.test.js workflow-engine/__tests__/port.test.js workflow-engine/__tests__/basic.test.js --runInBand` | 0 | `Test Suites: 7 passed, 7 total; Tests: 98 passed, 98 total; Time: 3.204 s` |
| 5 | `timeout 30 npx jest --listTests` | 0 | 列出 18 个测试文件，含仓外 `../workflow-engine/backend/test/*` 6 个（路径存在） |
| 6 | `ss -ltnp \| grep -E ':3001\|:3002'` | 0 | `:3001` 被 docker-proxy 占用，`:3002` 被 grafana(pid 3616399) 占用 → 全量/集成测试会端口冲突，属环境既有占用，与本次（零改动）无关 |

全量 `npm test`（`test:websocket && test:workflow`，含 smoke/server.integration/production-guard 起真实端口进程）未跑：3001/3002 均被占用（证据见 #6），且本次零代码改动，子集测试（#4）已覆盖被扫描模块（jwt-secret/config/room-manager/auth/handlers/port/basic）。若需全量，应先释放端口或在 CI 干净环境运行。

## 风险与回滚方式
- 本轮零代码改动 → 运行时风险为零；唯一新增文件为本报告 `reports/dev-opt-backend-20261212.md`（未跟踪，不影响任何服务）。
- 回滚：删除本报告文件即可（`rm reports/dev-opt-backend-20261212.md`）；无代码 diff 需回滚，不涉及 commit/push/reset/clean（均未执行）。
- 后续若采纳未改项 2/3（补 eslint 声明、清理未用依赖）：须单独分支 + 更新锁文件 + 复跑命令 #2/#4，全量测试在端口空闲环境补跑 #6 前置检查。

## 结论
扫描范围内无低风险死代码、无可安全落地的等价单点改动；重复实现（jwt-secret 双副本）为独立部署有意设计。建议后续项：① eslint 直接依赖声明 ② depcheck 评估 @hono/node-server/ajv/ws/@jest/globals ③ .env.example 端口与默认值对齐说明。均需人工批准后另开 PR。
