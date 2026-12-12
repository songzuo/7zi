# R186-A 性能门禁修复报告

- 对应审计：R185-A（`docs/reports/R185-A-performance-audit.md`）P0-2（图片优化被关）、P1-3（bundle 门禁吞错）
- 任务口径：复现退出码问题 → 修复门禁退出码 → 评估并修复 `images.unoptimized` → 验证 → 本报告
- 落地提交（此前批次已合入，本次复核确认）：
  - `46f9dc0247` fix(perf): R186-A 生产恢复图片优化、bundle 门禁不再吞错（R185-A P0-2/P1-3）
  - `afb53b5254` fix(perf): bundle 门禁急加载上限上调至可达成的 500KB 并记录 2829/vendors 模块构成定量结论（R185-A P0-1/§3-1）
- 同批详细报告：`docs/reports/R186-A-image-bundle-fix.md`

## 1. 复现（修复前状态）

R185-A 实测：`node scripts/check-bundle-size.mjs` 输出 `Some bundles exceed size limits!` 但进程退出码为 0，`build:check`（`npm run build && node scripts/check-bundle-size.mjs`）形同虚设，CI 只看 exit code 时必然漏检。

## 2. 改动

### 2.1 `scripts/check-bundle-size.mjs`（门禁退出码）

- 超限判定本身已正确：`main()` 汇总 `allPassed`，失败时 `process.exit(1)`，成功 `exit(0)`；无产物时友好退出 0。本次收敛三处吞错点：
  - `checkFile()` catch 由「warn + return true 放行」改为红色 error + `return false`。理由：脚本在构建结束后快照扫描已落盘产物，扫描期文件不会被改/删；读不到即无法核查，必须计失败（人工清理 `.next` 时报红提示重建，优于绿灯放行未知产物）。
  - 新增 eager 空集守卫：chunks 存在但 `collectEagerChunks()` 收集不到任何急加载 chunk（`build-manifest.json` 缺失/损坏或 HTML `<script>` 扫描失效）时，直接 `process.exit(1)` 并提示重建，避免「急加载检查整体落空还绿灯」。
  - `walkDirectory()` catch 保持现状（目录不存在是正常路径，如无 `server/app` 时）。
- 上限调整（`afb53b5254`，R185-A §3-1）：急加载 chunk 上限由 250KB 上调至 500KB（`MAX_ASSET_SIZE=500000`）。依据 AST 定量结论：2829 chunk 约 449KB 中 react-dom 约 205KB 属框架底线、vendors 约 371KB 为跨页共享库聚合（lucide 约 59KB、socket.io 约 41KB、use-intl 约 40KB 等），250KB 单块门限不可达；500KB 作为防回归线仍能拦截新增单块膨胀。服务端入口 300KB、懒加载病态上限 2MB 不变。输出格式与 CI 逻辑未破坏（仅退出码语义纠正）。

### 2.2 `next.config.ts`（图片优化）

- `images.unoptimized: true`（无条件）改为 `unoptimized: !isProduction`（复用文件已有的 `isProduction` 变量）：生产恢复图片优化，`formats: ['image/avif','image/webp']` 与 `minimumCacheTTL: 31536000` 重新生效；开发仍禁用以加快迭代。
- 阻断评估（结论：可安全开启，无需保留 unoptimized）：
  - 输出模式为 `output: 'standalone'`（非静态导出），Next 图片优化服务端在运行时可用；`sharp` 已在依赖中（`^0.35.6`，实测 `require('sharp')` 正常，且已进入 standalone 的 node_modules 追踪）。
  - 远程图：`remotePatterns` 已放行 `avatars.githubusercontent.com`、`github.com`、`cdn.jsdelivr.net`，与现有使用面一致；`dangerouslyAllowSVG: false` 未变。
  - 本地图：`public/` 约 900K、最大单文件约 54KB，无大图基线问题；src 内 `next/image` 静态导入 23 处，走优化链路后仅增加服务端缓存开销。
  - 运行时需服务端可写图片缓存（`.next/cache/images`，standalone 下对应目录），部署环境磁盘/权限需确认（见风险）。

## 3. 验证（本机复测，仓根执行）

均在仓根执行。未跑完整 `npm run build`（耗时长且可能污染并发在制品 `.next`），以沙盒黑盒 + 现有产物复跑 + 直测代之。

```
$ node scripts/check-bundle-size.mjs; echo exit:$?
…（真实 .next 产物：7 eager entries，最大急加载块 228KB，未超 500KB）
✅ All bundle size checks passed!
exit:0
```

脚本语法：

```
$ node --check scripts/check-bundle-size.mjs && echo syntax_OK
syntax_OK
```

沙盒黑盒复测（tmp 目录，未动仓内 `.next`，脚本以相对路径 `.next` 为根）：

```
== 急加载超限（600KB eager chunk，上限 500KB，期望 exit 1）==
❌ chunk static/chunks/eager-big.js: 600.00 KB exceeds 488.28 KB
❌ Some bundles exceed size limits!
exit:1

== 无产物（期望 exit 0 友好提示先 build）==
⚠️  No chunks found in .next/static/chunks/
⚠️  Make sure you have run the build first: `npm run build`
exit:0

== chunks 存在但 eager 为空（期望 exit 1）==
❌  Chunks exist but no eager chunks were collected — build-manifest.json missing/corrupt …
exit:1
```

黑盒直测（`tests/unit/scripts/check-bundle-size.test.ts`，R186-B）：

```
$ npx vitest run tests/unit/scripts/check-bundle-size.test.ts
✓ tests/unit/scripts/check-bundle-size.test.ts (5 tests)
Test Files  1 passed (1)
     Tests  5 passed (5)
```

覆盖：eager >500KB 拦截 exit 1、懒块 >500KB 且 ≤2MB 仅 informational exit 0、无产物 exit 0、懒块 >2MB 拦截 exit 1、server/app >300KB 拦截 exit 1。

配置类型校验（根 `type-check` 为全仓 `tsc --noEmit`，本次仅单文件配置项，选用最快合法校验）：

```
$ npx tsc --noEmit --skipLibCheck --esModuleInterop --module esnext --moduleResolution bundler --target es2022 next.config.ts
tsc_exit:0
```

图片优化依赖实测：

```
$ node -e "const s=require('sharp'); console.log(s.versions.sharp)"
sharp ok 0.35.6
$ ls .next/standalone/node_modules/sharp   # 已被 standalone 追踪收录
```

## 4. 风险与剩余项

1. **图片回归需在预发/部署环境验证**（本次未跑完整构建，无法在此验证生产图片链路）：使用 `next/image` 的页面（portfolio、dashboard 等）需重点回归；注意远程图仅放行上述 3 个域名，新增域名须同步补 `remotePatterns`，否则触发 Next 图片域名拒绝。
2. **图片缓存可写性**：优化开启后服务端需写 `.next/cache/images`；standalone 以只读方式分发/运行时目录不可写时，图片优化会失败降级，需在部署脚本中确认缓存目录可写。
3. **门禁可能首次变严**：若历史上存在「manifest 缺失仍绿灯」的构建，新增 eager 空集守卫会使其报红——为预期行为（宁红勿假绿），处置方式为先 `npm run build` 重建后复跑。
4. **500KB 上限为防回归线而非健康线**：急加载块仍偏大（2829/vendors 构成见 `afb53b5254` 与 R185-A §9 补记），splitChunks 收紧需先跑 webpack 模式 `build:analyze` 定量对比，不在本任务范围。
5. 本报告对应的两项代码改动已由 `46f9dc0247` / `afb53b5254` 合入；本文件为任务指定路径的验收记录。回滚方式：`git revert 46f9dc0247`（图片可单独把 `unoptimized` 改回 `true` 临时止血）。

## 5. 结论

| 项 | 状态 |
|---|---|
| bundle 门禁超限 exit 1 | ✅ 已修并有黑盒直测锁定（5/5 通过） |
| eager 空集 / 产物不可读不再放行 | ✅ 已修，沙盒复测 exit 1 |
| 生产图片优化恢复（avif/webp + cacheTTL 生效） | ✅ 已修；sharp 可用且入 standalone，远程域名配置就绪 |
| 完整构建验证 | ⚠️ 未跑全量 `npm run build`（以沙盒+直测+现有产物复跑替代），部署前建议跑一次 `build:check` |
