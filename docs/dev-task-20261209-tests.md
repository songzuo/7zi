# 开发任务 20261209 — 测试编写报告（子代理 B）

## 选定模块
`src/lib/cache/lru-cache.ts`：纯逻辑、无外部依赖（仅 `Date.now()`，可用 fake timers 控制），自带 `LRUCache` 类与 `createCache` 工厂。

选择理由：虽已有 `src/lib/cache/__tests__/lru-cache.test.ts`、`t555-coverage.test.ts`、`edge-cases.test.ts`，但经检索仍有未覆盖缺口（小数容量归一、`getCacheSize()` 同步、falsy 值往返、过期占位语义、`createCache` 全局共享细节），故仍选此模块补测，未改选其他模块。

## 新建文件（仅新建，未修改任何既有文件/源码）
- `src/lib/__tests__/lru-cache-20261209.test.ts`（15 个用例）

## 用例清单
1. 容量归一：`2.9` floor 为 2，第三个 key 触发淘汰且被淘汰的是最久未用者
2. 容量归一：`0.5` floor 为 0，禁用写入（get=null、has=false）
3. 默认容量 100：写满 100 不淘汰，第 101 条淘汰最旧（且刚被 get 的不淘汰）
4. `getCacheSize()` 与 `size` getter 在 set/delete/clear 后一致
5. falsy 值 `0` / `false` / `''` 往返且 `has` 为 true（不被误判未命中）
6. 存储对象返回同一引用（不克隆）
7. 过期占位：过期后 get/has 返回 miss，但条目仍占名额（size 不变）
8. 满容量写入先清扫过期条目，不误伤有效 LRU 条目
9. 过期条目被反复 get 不复活
10. TTL 边界：`now == expiresAt` 仍可读，`now > expiresAt` 才过期
11. 覆盖写已过期 key：重置 TTL 且 size 不增长
12. `createCache`：不同 wrapper 共享全局底层（A 写 B 读、size 一致）
13. `createCache`：每个 wrapper 用自身 TTL 写入，短 TTL 先过期
14. `createCache`：任一 wrapper `clear()` 后全局清空
15. `createCache`：wrapper `delete` 只删指定 key

## 运行结果
命令（`package.json` 的 `test:run` 为 `vitest run`，此处跑单个文件）：
```
npx vitest run src/lib/__tests__/lru-cache-20261209.test.ts --reporter=verbose
```
结果：**1 个测试文件通过，15/15 用例全部通过**（输出含一条 Vite configLoader 的既有警告，与本次测试无关）。

## 合规说明
- 仅新建上述测试文件与本报告，未修改源码，未修改任何已有未提交文件。
- 未执行 git reset/clean/force push 等操作。
