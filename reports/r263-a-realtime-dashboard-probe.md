# R263-A realtime-dashboard 解封定性探针（根仓）

结论：**串行也失败，未解封，未改任何文件。** 不是纯并行/单例跨测污染，而是实现—测试数据源断连 + 事件时序竞态。探针文件 `tests/integration/monitoring/__probe_r263a.test.ts` 已删净（主管复核 `git status` 无残留）。

## 证据链（主管静态复核已确认）

1. **探针方法**：`sed s/describe\.skip/describe/g` 生成仓内临时副本跑完即删。
2. **串行全量未跑完**：`vitest run --retry=0 --no-file-parallelism`，timeout 300 退出码 124，日志在第 15 次连接后停在 `Alert System > should trigger critical alert for CLS > 0.25`（等待 `alert` 事件超时）。日志留存 `/tmp/r263a/serial.log`。
3. **串行单跑首例即失败**：`-t "should receive initial data on connection"` → `Error: Test timeout`（测试文件 L129 自设 5s Promise 超时），5108ms。等待连接瞬间已发出的 `metrics:current`，监听器注册晚于 emit。
4. **根因 1 — 数据源错配**：
   - 测试写 `enhancedMetricsCollector.recordMetric/recordCustomMetric`（多处，例 L175/187/199…）。
   - `src/lib/monitoring/realtime-dashboard.ts`：L13 只导入 `performanceCollector`；`getCurrentMetrics()`（L403-404）读 `performanceCollector.getMetrics()`，`getCustomMetrics()`（L452）同源；`startMonitoring` 只订阅 `performanceCollector.onMetric/onAlert`（L276/281）。
   - `enhancedMetricsCollector` 无人转发给 dashboard → Metrics Collection / Score / Custom / Trend 等用例永远等不到正确 payload。
5. **根因 2 — 告警通道断连**：`enhancedMetricsCollector.triggerAlert` 只 console.log + push alerts[]，不 emit/回调客户端；`realtime-dashboard.ts:341 broadcastAlert` 只转发 `performanceCollector` 的告警。故 Alert System 全组必超时（与测试内 L264 TODO 自述一致）。
6. **根因 3 — 事件竞态**：多处用例在 `recordMetric` 之后才注册 `clientSocket.on('metrics:update')`（例 L171/175）；`metrics:current/history` 初始事件同理（L133/146）。服务端连接即发 + 1s 周期推送，事件会错过。

## 是否属测试侧可修范围

否。需设计级改动，超出「只改测试文件、断言不弱化」授权：
- 实现侧二选一接线：(a) `enhanced-metrics-collector` 的 `triggerAlert` 经回调转发 `realTimeDashboard.broadcastAlert`，且 `recordMetric` 同步写入 `performanceCollector`；或 (b) dashboard 改读 `enhancedMetricsCollector.getAggregatedMetrics()` 并订阅其 `onSnapshot`。
- 测试侧统一「先注册监听、再触发指标」，并在连接事件里捕获初始三事件。

## 状态

- 原文件默认命令：`32 tests | 21 skipped`，与改动前一致；`git diff` 对该文件为零。
- 回归范围 `src/lib/monitoring tests/integration/monitoring` 因零改动未跑（实现修复完再跑）。
- 建议后续单：**R263 realtime 实现接线修复**（数据源统一 + 告警转发）与测试竞态改造分开立项，先实现后测试，不混提。
