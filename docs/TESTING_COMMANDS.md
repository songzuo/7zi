# 测试命令速查（Test Commands Quick Reference）

> **最后同步**：2026-11-06
> **维护者**：T447（第75轮文档同步 worker）；T460 补充 multimodal 域说明；T497 补 R87 实测基线
> **本文件是全仓测试命令的唯一权威出处**。其他文档（域 README、`docs/TESTING.md`、各域测试小节）出现重复的命令片段时，**以本文件为准**，并在原地留指针。
>
> ### 📌 当前实测基线（R87，2026-11-06 20:13~20:30）
>
> ```
> # 工作目录：/root/.openclaw/workspace（根树 SSOT，package.json v1.14.2）
> npx vitest run src/lib src/app src/test
> → 15293 total / 15262 pass / 18 fail / 13 pending
> ```
>
> ⚠️ **不是「测试全绿」**。失败分布：`src/lib/websocket/__tests__/integration.test.ts` 9、
> `src/lib/websocket/__tests__/collaboration.test.ts` 5、
> `src/lib/websocket/__tests__/server.test.ts` 3、
> `src/lib/monitoring/__tests__/enhanced-anomaly-detector.test.ts` 1。
> 详见 [`docs/dev/DEV_TASK_R87.md`](./dev/DEV_TASK_R87.md)。
>
> ⚠️ **源码根提示**：本文件所有命令都在**根树** `/root/.openclaw/workspace` 执行。
> 影子树 `7zi-frontend/src/**`（v1.14.1）**不进 CI**，其测试不计入上面这组数字。

---

## 1. 环境事实（实测自 `package.json` / `vitest.config.ts`）

| 项 | 实际值 | 来源 |
|---|---|---|
| 包名 | `7zi-frontend` | `package.json:2` |
| 版本 | `1.14.2` | `package.json:3` |
| 单元/集成测试框架 | Vitest（`pool: 'forks'`、`environment: 'jsdom'`、`globals: true`） | `vitest.config.ts:34-37,46` |
| 测试文件匹配范围 | `src/**`、`app/**`、`tests/**` 下的 `*.{test,spec}.{js,ts,jsx,tsx}` | `vitest.config.ts:38-42` |
| 单用例超时 | 60000 ms（60s） | `vitest.config.ts:49` |
| hook 超时 | 10000 ms（10s） | `vitest.config.ts:50` |
| retry | **0**（CI 不重试） | `vitest.config.ts:62` |
| 单 worker 内存上限 | 2048 MB（2GB） | `vitest.config.ts:30` |
| 覆盖率 provider | `v8`，reporter = `text/json/html/lcov` | `vitest.config.ts:81-86` |
| 覆盖率阈值 | lines 50 / functions 50 / branches 40 / statements 50 | `vitest.config.ts:87-92` |
| 路径别名 | `@` → `src/`，`@/lib/utils` → `src/lib/utils.ts` | `vitest.config.ts:99-103` |
| setup 文件 | `tests/setup.ts` | `vitest.config.ts:37` |
| E2E 框架 | Playwright（4 份 config） | `playwright*.config.ts` |

---

## 2. 全仓标准命令（npm scripts）

全部脚本均在**仓库根目录**执行。`npm run test` / `test:run` / `test:coverage` 三条都带
`NODE_OPTIONS='--max-old-space-size=4096'`（4G 堆上限），这是全仓跑 vitest 的必要条件。

### 2.1 Vitest（单元 + 集成）

```bash
# 监听模式（开发时）
npm run test

# 单次全量运行（CI / 收尾验收）
npm run test:run

# 全量 + 覆盖率
npm run test:coverage
```

### 2.2 API 集成测试（独立目录 `tests/api-integration`）

```bash
npm run test:api            # 单次运行
npm run test:api:watch      # 监听
npm run test:api:coverage   # 覆盖率
```

> 注意：`test:api` 会 `cd tests/api-integration` 再起一个 vitest 进程，**不带** 4G 堆上限，
> 大批量跑时若 OOM 请改用 `NODE_OPTIONS='--max-old-space-size=4096' npx vitest run` 直接指定目录。

### 2.3 Playwright E2E

仓库里有 **4 份** playwright config，分别对应不同测试集：

| config 文件 | 对应 npm 脚本 | 用途 |
|---|---|---|
| `playwright.config.ts` | `test:e2e` / `test:e2e:ui` / `test:e2e:debug` / `test:e2e:report` | 默认 E2E 集 |
| `playwright.tests.config.ts` | `test:e2e:new` / `:new:ui` / `:new:debug` / `:new:report` | 新版 E2E 集（报告目录 `tests/e2e/playwright-report`） |
| `playwright.v191.config.ts` | `test:v191` / `:v191:ui` / `:v191:debug` / `:v191:report` | v1.9.1 专项集（报告目录 `playwright-report/v191`） |
| `playwright.mobile.config.ts` | 无对应 script | 移动端视口，**需手动指定**：`npx playwright test --config=playwright.mobile.config.ts` |

```bash
npm run test:e2e                    # 默认 E2E
npm run test:e2e:ui                 # UI 模式
npm run test:e2e:chromium           # 仅 chromium 项目
npm run test:e2e:new                # 新版 E2E 集
npm run test:v191                   # v1.9.1 专项集
npm run test:v191:workflow          # v1.9.1 workflow 用例
npm run test:v191:task              # v1.9.1 任务创建用例
npm run test:v191:stress            # v1.9.1 stress-test 项目
npm run test:e2e:report             # 打开 HTML 报告
```

### 2.4 组合

```bash
npm run test:all    # = test:run && test:e2e
```

---

## 3. Vitest 常用参数（本仓库高频用法）

| 目的 | 命令 |
|---|---|
| 跑单个域 | `npx vitest run src/lib/backup` |
| 跑单个文件 | `npx vitest run src/lib/backup/__tests__/scheduler.test.ts` |
| 按文件名过滤 | `npx vitest run -t '关键词'`（按测试名匹配） |
| 覆盖率（限域） | `npx vitest run --coverage src/lib/search` |
| **JSON 报告（供主管核对数字）** | `npx vitest run <path> --reporter=json --outputFile=/tmp/base.json` |
| 监听 + 只跑变更 | `npx vitest --watch` |

> ⚠️ **vitest 4.x 已移除 `--reporter=basic`**，写这个参数会直接报错。
> 需要机器可读数字时用 `--reporter=json --outputFile=`，用 `jq` 读 `numFailedTests` / `numTotalTests`。

---

## 4. 四大域常用路径速查

下列路径与 `docs/` 下各域 README 的 §7「运行方式」小节**内容一致**，此处集中列出。

| 域 | 文档 | 单域运行命令 |
|---|---|---|
| backup | [`docs/backup/README.md`](./backup/README.md) | `npx vitest run src/lib/backup` |
| search | [`docs/search/README.md`](./search/README.md) | `npx vitest run src/lib/search src/lib/search-filter.test.ts src/lib/search-filter-enhanced.test.ts` |
| workflow | [`docs/workflow/README.md`](./workflow/README.md) | `npx vitest run src/lib/workflow` |
| agents-scheduler | [`docs/agents-scheduler/README.md`](./agents-scheduler/README.md) | `npx vitest run src/lib/agents/scheduler` |

补充路径：

```bash
# agents core 域（含导出可用性验证）
npx vitest run src/lib/agents src/lib/__tests__/lib-imports.test.ts

# auth API 集成（mock auth-service）
npx vitest run src/app/api/auth

# middleware 域
npx vitest run src/lib/middleware

# websocket 协作
npx vitest run src/lib/websocket

# multimodal API 域（audio + image 路由）
npx vitest run src/app/api/multimodal
```

### 4.1 multimodal API 域专有注意事项

`src/app/api/multimodal/**` 有两条容易踩的坑，**改测试前必读**：

1. **`MAX_AUDIO_UPLOAD_MB` 环境变量控制音频上传上限**（默认 100MB）。
   `src/app/api/multimodal/audio/route.ts` 的 `getMaxAudioSizeBytes()` 在**每次请求时**
   读取该变量，所以测试可以先设 `process.env.MAX_AUDIO_UPLOAD_MB = '1'` 再断言
   「文件过大 → 400」，用完记得 `delete process.env.MAX_AUDIO_UPLOAD_MB`。
2. **不能用 `new FormData()` 构造带体积的 multipart 请求体**。
   undici/jsdom 在序列化 FormData 时会丢掉 File 的内容，**实测解析后 `file.size` 变成 9**
   （只留了个短 blob），导致 route 里的「文件过大」分支永远不触发、断言恒为 200。
   必须手工拼 multipart 原始报文（`buildMultipartAudioRequest()` 辅助函数，
   见 `src/app/api/multimodal/audio/route.test.ts` 与 `audio/__tests__/route.test.ts`）。

> ⚠️ **技术债（2026-11-06 / T460 记录）**：`/api/multimodal/audio` 与
> `/api/multimodal/image` 路由**没有任何鉴权逻辑**（不校验 `Authorization` 头），
> 公开可调用。旧测试期望 401，与实现不符，T460 已「以实现为准」把断言改为
> 断言当前无鉴权，并保留用例名中的「（技术债）」标注。
> 接入鉴权属于跨域设计决策，需由主管/主人拍板后再统一实施。
> 另外，多模态路由的错误文案以 route 实现为准（例如
> `No audio file provided` / `Unsupported audio type: ...` / `Audio file too large. ...`），
> 断言不要再用旧文案 `audio file is required` / `Invalid audio file type`。

---

## 5. 冒烟 / 静态检查（不是测试，但常与测试同批跑）

```bash
npx tsc --noEmit          # 类型检查（验收要求：无新增错误）
npx eslint src --ext .ts,.tsx
npx prettier --check .
```

---

## 6. 常见坑

1. **跑全仓必须带 4G 堆上限**。直接 `npx vitest run`（不经 npm script）默认堆只有 ~2G，
   `src/lib` 全量（12000+ 用例）会 OOM。优先用 `npm run test:run`。
2. **单条 exec 不要跑超过 12 分钟的 vitest**。`src/lib` 全量在 4 核机器上约 5–8 分钟，
   叠加覆盖率会明显变长；超时应拆片跑。
3. **`--reporter=basic` 不存在**（vitest 4.x 已移除）。
4. **backup 域会往仓库里写文件**。`src/lib/backup/paths.ts` 已把目录改为可通过
   `BACKUP_DIR` / `EXPORT_DIR` 环境变量覆盖（运行时默认仍是 `cwd/backups`、`cwd/exports`）。
   跑 backup 测试前建议设临时目录：
   ```bash
   BACKUP_DIR=/tmp/bk-test EXPORT_DIR=/tmp/exp-test npx vitest run src/lib/backup
   ```
   否则会在仓库根留下 `.json` 备份文件，并让「should return empty array initially」类用例失败。
5. **`zz-*` / `_scratch` 开头的测试文件是调试残留**。例如
   `src/lib/workflow/__tests__/zz-dbg.test.ts`、`zz-t374-dbg.test.ts`、`zz-t374-dbg2.test.ts`、
   `src/lib/search/__tests__/_scratch.test.ts`。它们会被 `vitest run` 一并执行，
   在统计「域内用例总数」时应手动排除。
6. **`tests/` 目录下的测试也计入全量**。`vitest.config.ts` 的 `include` 同时匹配 `tests/**`，
   所以 `npm run test:run` 的 total 会大于 `src/` 部分的用例数之和。

---

## 7. 统计口径（本仓库通用）

统计某域用例数时，默认口径为**静态计数**：

```bash
# 统计某目录下所有测试文件的 it()/test() 条数
grep -chE '^\s*(it|test)\(' src/lib/<域>/__tests__/*.test.ts | paste -sd+ | bc
```

该口径**不等于实跑通过数**。要拿到「total / failed / passed」，必须实跑并读 JSON 报告：

```bash
npx vitest run src/lib/<域> --reporter=json --outputFile=/tmp/base_<域>.json
jq '{total: .numTotalTests, failed: .numFailedTests, passed: .numPassedTests}' /tmp/base_<域>.json
```

引用任何数字时，请写明是「静态计数」还是「实跑结果」，以及跑的日期与范围。
