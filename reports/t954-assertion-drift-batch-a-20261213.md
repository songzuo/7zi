# T954：断言漂移批次 A 收口报告（2026-12-13）

范围：R197-B 遗留的 5 个套件。原则：以真实产品行为 / 契约文档 / 类型定义为准；
实现违反契约则修实现，测试预期过时则改测试并注明依据。不删用例、不改成 trivial 断言。

## 结果总览

| # | 套件文件 | 原失败 | 结论 | 本批改动 | 复跑 |
|---|---|---|---|---|---|
| 1 | `tests/app/actions/revalidate.test.ts` | 3 | 实现 bug（已修实现） | `src/app/actions/revalidate.ts` | 9/9 ✓ |
| 2 | `src/lib/workflow/__tests__/dsl.test.ts` | 2 | 测试样本不满足既有校验契约（改测试） | 同文件 | 14/14 ✓ |
| 3 | `tests/workflow/concurrency.test.ts` | 1 | 测试逻辑自相矛盾（改测试） | 同文件 | 32/32 ✓ |
| 4 | `src/lib/cache/__tests__/cache.test.ts`（含 `getOrSet` undefined 用例；另查 `CacheManager.test.ts`） | 1（记录） | HEAD 上已绿，未复现 | 无 | 102/102 ✓（`CacheManager.test.ts` 50/50 ✓） |
| 5 | `src/components/knowledge-lattice/KnowledgeLattice3D.test.tsx` | 2（记录） | 已被并行提交 `8a8a134a9e` 修复并在 HEAD，本会话仅复核 | 无（未重复改动） | 9/9 ✓ |

最终复跑（5 文件）：`5 passed，166 passed (166)`；含同契约关联文件
`src/app/api/revalidate/__tests__/new_cache_api.test.ts` 后：`6 passed，176 passed (176)`。
关联最小集（`KnowledgeLatticeScene.test.tsx` + `lru-cache.test.ts` + `tests/app/actions`）：69/69 ✓。

---

## 1. revalidate —— 实现 bug，修实现

**失败现象**（3 例）：
- `should revalidate posts tag with max cache profile`：
  `expect(revalidateTag).toHaveBeenCalledWith('posts', 'max')`，实际调用只有 `('posts')`。
- `should revalidate projects tag with max cache profile`：同上（`projects`）。
- `should revalidate both posts and projects tags`：两次调用均缺第二个参数。

**契约依据**：仓库锁定 `next@^16.5.1`。其 `revalidateTag(tag, profile)` 实现
（`node_modules/next/dist/esm/server/web/spec-extension/revalidate.js`）明确：
第二个参数为 cacheLife profile（如 `"max"`）；缺省时打印弃用警告
`'"revalidateTag" without the second argument is now deprecated, add second argument of "max" or use "updateTag"'`。
原实现以 `// @ts-expect-error - Next.js 16 requires 2 args but semantically 1 is valid`
压制类型错误并只传一个参数——与框架契约冲突，属实现侧欠账。测试预期（`'max'`）正确。

**改法**：`src/app/actions/revalidate.ts` 四处调用改为
`revalidateTag('posts', 'max')` / `revalidateTag('projects', 'max')`，删除 `@ts-expect-error`，
同步文件头注释为 `revalidateTag(tag: string, profile: string)`。目标测试文件本身未改。

**连带同步**：同契约的 `src/app/api/revalidate/__tests__/new_cache_api.test.ts` 仍断言单参数
`toHaveBeenCalledWith('posts')` 等 8 处，因本次实现修正变红；已同步改为
`('posts', 'max')` / `('projects', 'max')` 及 `[..., 'max']` 调用数组比对（10/10 ✓）。
该文件是本批实现修复的直接受影响面，作为第 6 个测试文件一并提交，特此声明。

**结果**：`tests/app/actions/revalidate.test.ts` 9/9；关联文件 10/10。

## 2. dsl —— 测试样本不满足校验契约，改测试

**失败现象**（2 例，均 `expect(result.success).toBe(true)` 收到 `false`）：
- `YAML 解析 > 应该验证节点类型`
- `工作流定义转换 > 应该正确转换节点配置`

**契约依据**：`WorkflowDSLParser.validateDSL` 的既有契约——节点类型不在
`NodeType` 枚举内只记 warning（不计 error），但工作流必须含
`type === NodeType.START` 的节点与 `type === NodeType.END` 的节点，否则记 error
（同文件已有「应该要求有开始节点 / 有结束节点」两例锁定该契约）。

**根因**：
- 节点类型用例的样本只有一个 `type: invalid_type` 节点顶替 START：未知类型只该产生
  warning，但因不存在合法 START 节点，又触发了无关的「必须包含开始节点」error，
  样本把两个目的混在一起。
- 配置转换用例的样本根本没有 START/END 节点，同样必然被该 error 判失败，
  与「转换 agent/condition/wait 配置」的断言目的无关。

**改法**（保留原断言意图，只修样本）：
- 节点类型用例：保留 `id: start / type: start` 合法开始节点，另加
  `unknown_node（type: invalid_type）`；warning 断言改为
  `节点 unknown_node 使用了未知的类型: invalid_type`；仍断言 `success === true`。
- 配置转换用例：补 `start（NodeType.START）` 与 `end（NodeType.END）` 两个节点，
  原 agent/condition/wait 三节点的 config 断言原样保留。

**结果**：14/14 ✓。

## 3. concurrency —— 测试逻辑自相矛盾，改测试

**失败现象**（1 例）：`并发统计 > 应该正确统计失败的实例` 抛出未捕获的
`Error: Task failed`（`VisualWorkflowOrchestrator.executeNode`），用例中断。

**契约依据**：`VisualWorkflowOrchestrator.execute` 在节点失败时将实例标记
`FAILED`、发出 `workflow_failed` 事件并**向上抛出错误**；`getStatistics` 按
实例 status 计数。四处行为一致，属实现契约。

**根因**：该用例注册的始终是只会失败的 `errorExecutor`，却断言
`completed=1, failed=2`；且第三次 `await orchestrator.execute(workflow)` 未包
try/catch——在恒失败执行器下第三次执行必然抛错中断，`completed=1` 不可达。
用例自身的注释「一些成功，一些失败」与执行器注册矛盾。

**改法**：前两次执行保持错误执行器并捕获异常（产生 2 个 FAILED 实例）；
第三次执行前注册成功执行器 `successExecutor`（`success: true`），再断言
`totalInstances=3, completed=1, failed=2`。统计断言不变，未弱化。

**结果**：单用例 ✓；全文件 32/32 ✓。

## 4. cache-manager（`getOrSet` 返回 undefined 边界）—— HEAD 已绿，仅复核

**任务记录**：1 例失败，`getOrSet` 返回 `undefined` 边界。
目标路径 `src/lib/cache/__tests__/cache-manager.test.ts` 在仓库中不存在；
对应套件实际为 `CacheManager.test.ts` 与 `cache.test.ts`（含
`should handle getOrSet with undefined return`）。

**契约依据**：`CacheManager.get()` 的契约是 `T | null`，`null` 为未命中哨兵；
实现已对 `undefined` 值作专门防御（注释：「undefined 值按未命中处理…
若把 undefined 泄漏出去，消费方 `cached !== null` 会误判命中、永不回源」，
命中时删除僵尸条目并计 miss）。`getOrSet` 以 `cached !== null` 判命中，
故 `fn` 返回 `undefined` 时仍会如实返回 `undefined`（不伪装命中）。

**复核结果**：`cache.test.ts` 102/102 ✓（undefined 用例单跑亦 ✓），
`CacheManager.test.ts` 50/50 ✓。该失败在当前 HEAD 无法复现，判定为既往漂移
已随契约对齐收口；本批对缓存文件零改动，不虚报修复。

## 5. KnowledgeLattice3D —— 已由并行提交修复，本会话仅复核

**任务记录**：2 例失败（渲染断言）。复核发现 HEAD 已包含提交
`8a8a134a9e test(T954): 修复 KnowledgeLattice3D 断言漂移——对齐真实 data 契约并补齐行为断言`：
旧用例按不存在的 `nodes/edges/nodeColor/edgeColor/nodeSize/loading/error` props 断言，
而真实契约是 `data: Array<{id,title,category,connections}>`，且组件经
`next/dynamic({ssr:false})` 包装场景、three mock 的 `Vector3` 需可 `new`、
drei mock 需含 `Text/Line`。该提交已重写为按真实行为断言（容器/控制器/节点数与标题/边数/空数据默认样例/悬空连接忽略）。

**复核结果**：`KnowledgeLattice3D.test.tsx` 9/9 ✓（jsdom 下 R3F 标签的 casing 警告为已知噪音，不影响断言）。
本会话未对此文件做任何改动；如实记录，避免与 `8a8a134a9e` 重复归因。

---

## 验证命令与计数

```bash
NODE_OPTIONS='--max-old-space-size=4096' pnpm vitest run \
  tests/app/actions/revalidate.test.ts \
  src/lib/workflow/__tests__/dsl.test.ts \
  tests/workflow/concurrency.test.ts \
  src/lib/cache/__tests__/cache.test.ts \
  src/components/knowledge-lattice/KnowledgeLattice3D.test.tsx
# → Test Files 5 passed (5) / Tests 166 passed (166)

# 含同契约关联文件：
# + src/app/api/revalidate/__tests__/new_cache_api.test.ts → 6 passed / 176 passed

# 关联最小集（场景层 + LRU + actions 目录）：69 passed (69)
```

## 改动文件清单（本批提交）

- `src/app/actions/revalidate.ts`（实现修复）
- `src/lib/workflow/__tests__/dsl.test.ts`（测试样本修正）
- `tests/workflow/concurrency.test.ts`（测试逻辑修正）
- `src/app/api/revalidate/__tests__/new_cache_api.test.ts`（同契约断言同步，见 §1，连带项）
- `reports/t954-assertion-drift-batch-a-20261213.md`（本报告）
- `.github/KNOWN-TEST-FAILURES.md`（第二节追加 T954 收口条目；第二节多为泛化转写，
  签名无法唯一对应本批失败，故不删泛化行，仅新增精确条目）

未改动：`tests/app/actions/revalidate.test.ts`、`src/lib/cache/**`、
`src/components/knowledge-lattice/**`（见 §4 §5）。
