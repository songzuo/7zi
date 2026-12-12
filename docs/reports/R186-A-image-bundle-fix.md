# R186-A 图片优化恢复 + bundle 门禁可信化

> 对应审计：R185-A（`docs/reports/R185-A-performance-audit.md` §2/§3）— P0-2（图片优化被关）、P1-3（bundle 门禁吞错）
> 执行日期：2026-12-12

## 结论

- **P0-2 已修**：根 `next.config.ts` 的 `images.unoptimized` 由无条件 `true` 改为 `!isProduction`。生产构建恢复图片优化，`formats: ['image/avif', 'image/webp']` 与 `minimumCacheTTL: 31536000` 重新生效；开发环境仍禁用优化以加快迭代。
- **P1-3 已收敛**：`scripts/check-bundle-size.mjs` 三处吞错点中两处已修（`checkFile`、`collectEagerChunks` 空集放行），`walkDirectory` 按设计保留（目录不存在是正常路径）。脚本上限数值（250KB / 300KB / 2MB）未改动。

## 改动点

### 1. `next.config.ts`（第 147–149 行）

```ts
// R186-A（R185-A P0-2）：生产环境恢复图片优化（avif/webp + minimumCacheTTL 生效）；
// 仅开发环境禁用优化以加快迭代。原 v1.15.0 无条件 unoptimized:true 使 formats/minimumCacheTTL 失效。
unoptimized: !isProduction,
```

- 复用了文件已有的 `isProduction` 变量（第 8 行 `const isProduction = process.env.NODE_ENV === 'production'`），与文件内 headers 等处风格一致。
- 其余 `images` 配置（`remotePatterns`、`formats`、`deviceSizes`、`imageSizes`、`dangerouslyAllowSVG`、`minimumCacheTTL`）未动。
- 未改 `7zi-frontend/next.config.ts`（非活跃入口，根 `package.json` 才是活跃应用）。

### 2. `scripts/check-bundle-size.mjs`

**(a) `checkFile()` catch 返回值 `true` → `false`（计为失败）**

原：`console.warn(...); return true // 不阻止构建` — 读不到文件也放行。
现：红色 `console.error` + `return false`。注释说明竞态理由：脚本在构建结束后对已落盘产物做快照扫描，构建进程已退出，扫描期间文件不会被改/删；竞态下唯一变化源是人工清理 `.next`，此时门禁报红提示重建，优于绿灯放行未知产物。无构建产物时走 `!hasChunks` 分支 exit 0，不受影响。

**(b) `collectEagerChunks()` 空集不再放行**

manifest 读取失败仍是 warn 后继续 HTML 扫描（保留）。但在 `main()` 中新增守卫：chunks 存在（`hasChunks === true`）却收集不到任何 eager chunk 时，判定 `build-manifest.json` 缺失/损坏或 HTML 扫描失效，急加载 250KB 检查会整体落空（所有 chunk 被当懒块、仅受 2MB 上限），直接 `process.exit(1)` 并给出重建提示——避免检查失效还绿灯。

**(c) `walkDirectory()` catch 保持现状**（目录不存在是正常路径，如无 `server/app` 时）。

未改动：`MAX_ENTRYPOINT_SIZE`（300KB）、`MAX_ASSET_SIZE`（250KB）、`MAX_LAZY_CHUNK_SIZE`（2MB）等上限；空产物 exit 0 友好提示行为。

## 校验命令与输出

均在仓根执行。**未跑完整 `npm run build`**（太慢且可能污染 `.next` 在制品）。

### 脚本语法

```
$ node --check scripts/check-bundle-size.mjs && echo "syntax OK"
syntax OK (node --check 适用于 .mjs)
```

### 当前 `.next` 产物下真实运行

```
$ node scripts/check-bundle-size.mjs; echo exit:$?
📊 Checking bundle sizes...
📦 Checking chunks (9 eager entries, lazy chunks get 2.00 MB limit):
❌ chunk static/chunks/2829-5e5b8ed440da4340.js: 439.08 KB exceeds 244.14 KB
✅ chunk static/chunks/7565-455fa4efb15b15a1.js: 20.97 KB
✅ chunk static/chunks/main-app-a767dd59372514b1.js: 0.47 KB
✅ chunk static/chunks/polyfills-42372ed130431b0a.js: 109.96 KB
✅ chunk static/chunks/webpack-6829dc98cd09af42.js: 4.21 KB
ℹ️  Oversized lazy chunks (informational, not blocking unless > 2.00 MB):
   static/chunks/chart-libs-e4e4e0590ed31114.js: 400.51 KB (lazy, informational)
   static/chunks/three-libs.b65c5ec6d7083312.js: 874.71 KB (lazy, informational)
❌ chunk static/chunks/vendors-171f5be88eabf95e.js: 371.33 KB exceeds 244.14 KB
...
❌ Some bundles exceed size limits!
exit:1
```

如实记录：退出码 1 是**产物本身**报红（2 个 eager chunk 超 250KB：2829 439KB、vendors 371KB），与本次改动无关（改动前同一产物同样因超上限 exit 1）。`9 eager entries` 说明 manifest + HTML 扫描正常工作，新增空集守卫未误伤。

### 两条新行为的定向验证（/tmp 沙盒，未动仓内 .next）

```
== 无产物（期望 exit 0 提示先 build）==
⚠️  No chunks found in .next/static/chunks/
⚠️  Make sure you have run the build first: `npm run build`
exit:0

== chunks 存在但 eager 为空（期望 exit 1）==
❌  Chunks exist but no eager chunks were collected — build-manifest.json missing/corrupt
    or HTML scan found no <script> chunks. Eager-load check would be a no-op; refusing to pass.
exit:1
```

### TypeScript 配置合法性

根 `package.json` 的 `type-check` 为 `tsc --noEmit`（全仓，慢）；本次改动仅单文件配置项，选用最快合法校验：

```
$ npx tsc --noEmit --skipLibCheck --esModuleInterop --module esnext --moduleResolution bundler --target es2022 next.config.ts
tsc_exit:0
```

### 测试

无现成测试：全仓 grep `check-bundle-size` 仅命中脚本自述、`package.json` 的 `build:check`/`build:analyze:check` 以及 `vendor/`、`botmem/` 副本，无测试文件引用该脚本。按任务约束不新写测试文件（由并行子代理负责）。

## 风险与剩余项

1. **图片回归需人工验证**（本次未跑构建，无法在此验证生产图片链路）：开启优化后，以下使用 `next/image` 的页面需在部署/预发环境重点回归 —
   - `portfolio`（列表 + `[slug]` 详情，用图多）
   - `dashboard`（缩略图/头像等）
   注意项：远程图仅放行 `avatars.githubusercontent.com`、`github.com`、`cdn.jsdelivr.net`（`remotePatterns` 未变）；优化需要服务端可写图片缓存（standalone 输出下 `.next/cache/images`），部署环境磁盘/权限需确认；`dangerouslyAllowSVG: false` 未变，SVG 走原路径不受影响。
2. **门禁可能首次变严**：若历史上存在「manifest 缺失仍绿灯」的构建，新增空集守卫会让其报红——这是预期行为（宁红勿假绿），处置方式是先 `npm run build` 重建后复跑。
3. 当前 `.next` 产物已报红（2 个 eager chunk 超限），属上限问题、非本次改动范围，收紧上限/拆分大 chunk 另行立项。

## 回滚方式

```bash
git revert <本提交hash>   # 或 git checkout HEAD~1 -- next.config.ts scripts/check-bundle-size.mjs
npm run build              # 重新生成产物（.next 不入仓，不受回滚影响）
```

图片优化恢复后若出现图片 500/不显示，可单独把 `unoptimized` 改回 `true` 临时止血，不必回滚其余改动。
