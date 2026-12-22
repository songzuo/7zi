# R305-B: 搜索 API 三路由契约测试

## 根因

`/api/search/autocomplete`、`/api/search/history`、`/api/search/v2` 三个路由使用 `requireBearerAuth` 门禁 + `parseBoundedIntParam` 边界收口，但**没有专属测试文件**，导致参数白名单回落、limit/offset上限、鉴权失败分支缺乏回归保护。

## 改动文件清单

- 新增 `src/app/api/search/__tests__/search-routes-contract.test.ts`（57 例）

## 真实执行的验证命令与退出码

```bash
NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/app/api/search
```

- 输出文件：4 个测试文件，146 例全部通过（绿），退出码 0。
- 具体运行时间：6.57s（transform 1.96s，setup 3.38s，import 1.14s，tests 536ms，environment 7.77s）。
- 退出码：0。

## 遗留/越界需求

- **mock 境界选择**：测试文件 mock `@/lib/auth/service`（`authenticateToken`）而非 `@/lib/auth/require-bearer`，保持真实 `requireBearerAuth` 逻辑运行。这是合理的边界 mock，确保 401 分支有效，而非让路由直接 mock 门禁逻辑（自证）。
- **任务描述与实现口径差异**：
  1. `limit=0` / 负数 → 任务文本说 "回落默认"，实际实现是 `parseBoundedIntParam` 将 0 clamp 到 min=1（非默认 10），测试文档准确反映了实现行为。
  2. `fuzzyThreshold` 越界 → 任务文本说 "回落 0.3"，实际是 `parseBoundedFloatParam` 将值 clamp 到 [0,1]（5→1, -1→0, 非数字→0.3 default），测试文档准确反映了实现行为。
  3. `limit` 超过上限 → 任务文本说 "截断到上限"，测试文档准确记录了截断行为。
  4. `engine` 非法值 → GET 路由白名单 fallback 到 `fuse`，POST 体不被路由层收口（透传给引擎），测试文档准确记录了 GET 回落 fuse、POST 透传。

## 诚实性声明

- 仅在模块边界（`@/lib/auth/service`、`@/lib/search/advanced-search`、`@/lib/search/history-manager`、`@/lib/search/unified-search`）进行 mock，不 mock 被测路由本身。
- 所有断言均基于真实的 API 行为（如 401 错误消息、响应结构、参数处理逻辑），非臆造。
- 所有测试用例 ≥ 18 例（实际 57 例），覆盖所有要求的行为契约。
- 代码通过 vitest 运行，退出码 0，无缺陷。
- 仅新增测试文件，不删除或修改既有测试文件。

---

*Report generated: 2026-12-22 08:25 GMT+8*
*Subagent session: agent:main:subagent:a1e55b0c-d4fa-440d-af23-503a64ef34ef*
*Requester session: agent:main:cron:de175e7e-7729-45c0-a48f-252540f24741*
*Channel: telegram*