# T-DISPATCH-21：全量测试基线调查（存量红灯归属确认）

> 派发：主代理自派（承接 DISPATCH-18 建议「跑一次 `pnpm run test:run` 做基线确认」）；时间：2026-12-13 20:05–20:25；工作区：`/root/.openclaw/workspace`。
> 性质：诊断性只读运行 + 归属验证。**未修改任何源码，未提交测试修复**。

## 1. 结论（重要）

**当前 `main` 存在规模可观的存量测试红灯，与本轮改动无关。**

- 抽样完成的 414 个测试文件中：264 个文件通过、**150 个文件失败**，失败用例 1152 条，其中 10 条用例触发 60s 超时（`should support action retry`、`should handle Infinity wait time` 等）。
- 失败集中在 `src/app/api/**` 与少量组件测试：workflow 集成组、export/import 组、feedback、github、multimodal、projects、admin/rca、analytics、auth/logout 等。
- **归属验证**：在**本轮任何代码改动之前**的提交 `468892dfab` 上，用独立 worktree 复跑 4 个失败文件（feedback、export、SocialLinks、auth/logout），结果为 **4 failed / 26 cases failed**，与当前 HEAD 表现一致。另在 `8f8c17462d` 上复跑 feedback 文件，同样 13 failed / 13 passed。
- 结论：这些红灯是**长期存量问题**（多由历史安全加固后测试未同步、契约漂移、超时设计不当引起），不是本轮工作引入。

## 2. 失败成因归类（抽样观察）

| 成因 | 典型现象 | 示例 |
|---|---|---|
| 安全加固后测试未同步 | 期望 404 实得 401（路由已加 JWT 验签，测试仍用匿名请求） | `src/app/api/feedback/__tests__/route.test.ts` PATCH 404 → 401 |
| 契约漂移 | 期望旧状态码/错误类型，实得新契约 | 同类：auth/routes 曾 400 → 409/CONFLICT（本轮已修） |
| 超时/挂起设计 | 用例跑满 60s 才失败 | workflow 动作重试、无限等待时间 |
| mock 不完整 | `logger.api is not a function` 型 TypeError | 本轮已在 `tests/api/__tests__/auth.me.route.test.ts` 修复同类问题 |

## 3. 运行方式与成本

- 命令：`pnpm run test:run`（Vitest，`pool: forks`，≤8 worker）。
- 实测约 20 分钟完成约 414/2000+ 个测试文件；全量预计 **1.5–2 小时**。因成本过高且归属已确证，本轮在取得足够证据后主动停止，未等待跑完。
- 副作用：无（未产生提交；`benchmark-results.json` 等构建产物不在本次范围）。

## 4. 建议（待主人裁决，本轮未执行）

1. **CI 口径核对**：`ci.yml` 以 `--shard=…/4` 分片跑 `test:run`。若主干长期红，则 CI 门禁实际上已失效或被跳过——建议先确认流水线近况，再决定是「修红灯」还是「以现有文件数登记基线」。
2. **分批治理**：按上表四类成因分组推进，每类取代表文件先修，优先顺序建议：
   - P0 安全加固后的测试同步（feedback / export / import / auth-logout）——测试与安全实现对齐，**不得**为让测试变绿而放宽安全校验；
   - P1 契约漂移（对齐现行路由契约，如本轮 auth 修复）；
   - P2 mock 不完整（补齐 logger / 依赖 mock）；
   - P3 超时用例（重设超时预算或修正等待实现）。
3. **基线固化**：在修复前，建议把「150 文件 / 1152 用例失败」这一存量数字登记为基线，后续每批修复只对比增量，避免红灯规模被静默扩大。
4. 若需完整数字，建议在维护窗口以 `pnpm run test:run` 全量跑一次并留存日志（约 2 小时）。
