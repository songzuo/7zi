# DEV_TASKS R180 C路 / T943 — SEO 未提交改动复核报告

- 日期：2026-12-12；分支：main（只读审查，未改在制品，未 push）
- 范围：`src/app/robots.ts`, `src/app/sitemap.ts`, `src/lib/seo/metadata.ts` 及对应测试
  `src/lib/seo/__tests__/metadata.test.ts`, `src/test/seo/seo-robots.test.ts`, `src/test/seo/seo-sitemap.test.ts`

## 1. 未提交改动内容（git diff HEAD，6 文件，+121/−206）

| 文件 | 改动 |
|---|---|
| `robots.ts` / `sitemap.ts` / `lib/seo/metadata.ts` (siteConfig.url) | `NEXT_PUBLIC_SITE_URL` 统一 `.replace(/\/+$/,'')` 去尾斜杠，防 `//sitemap.xml`、`//images/...` 双斜杠 |
| `lib/seo/metadata.ts` `generatePageMetadata` | OG 图：绝对 URL（`http(s)://`）原样保留；相对路径改为 `${url}/${image去前导斜杠}`，避免与站点域名错误拼接（如旧逻辑对绝对 URL 会拼出 `https://sitehttps://cdn/...`） |
| `metadata.test.ts` | 新增 2 例：绝对 OG 图不拼接、站点 URL 多尾斜杠时 OG 图无双斜杠 |
| `seo-robots.test.ts` / `seo-sitemap.test.ts` | 大幅改写：加 `expect(x).toBeDefined()` + 非空断言适配 TS strict（`robots!`/`sitemap!`）；新增「URL 无双斜杠」用例；sitemap 优先级断言由 `0.7-1.0` 放宽为 `0-1` |

判断：上述在制品改动本身一致、无冲突——三处 baseUrl 处理一致，在制品内部良好。

## 2. 测试运行结果

### 2.1 现有 SEO 套件
命令：`npx vitest run src/test/seo src/lib/seo/__tests__`

```
✓ src/test/seo/seo-sitemap.test.ts        (19 tests)
✓ src/lib/seo/__tests__/metadata.test.ts  (29 tests)
✓ src/test/seo/seo-schema.test.tsx        (20 tests)
✓ src/test/seo/seo-meta-tags.test.ts      (9 tests)
✓ src/test/seo/seo-robots.test.ts         (10 tests)
↓ src/test/seo/seo-integration.test.ts    (13 skipped, 需 CI 环境端点测试)
Test Files  5 passed | 1 skipped (6)
     Tests  87 passed | 13 skipped (100)
```

**87 通过 / 0 失败 / 13 跳过**（跳过为设计内：`seo-integration` 需 CI 起服务访问 /robots.txt 等端点）。

### 2.2 新增补充测试 `src/test/seo/T943-consistency.test.ts`（独立文件，未改任何在制品）
命令：`npx vitest run src/test/seo/T943-consistency.test.ts` → **3 通过 / 2 失败（红，故意记录跨文件冲突，修复后应转绿）**

通过：robots.sitemap 与 sitemap 同源；robots 屏蔽路径（/api/,/admin/）不出现在 sitemap；无双斜杠。
失败（即发现的不一致，详情见 §3）：① 回退域名不一致；② sitemap locale 段 `zh-CN` 与 i18n `zh` 不一致。

## 3. 发现的不一致（title / description / canonical / robots）

### 🔴 高优先
1. **双 SEO 模块、双站点身份（本次改动未触及，但与复核范围直接相关）**
   - `src/lib/seo/metadata.ts`：回退 `https://7zi.com`、站点名 `7zi Frontend`、title 后缀 `| 7zi Frontend`、twitter `@7zi_dev`、默认 OG `/images/og-default.jpg`。**但全仓无生产代码引用它**（仅测试引用）——是「死代码/测试专用」。
   - `src/lib/seo-metadata.ts`（实际被 `src/components/SEO.tsx` 引用）：回退 `https://7zi.studio`、站点名 `7zi Studio`、twitter `@7zistudio`、默认 OG `/og-image.png`，且有真实 canonical。
   - 风险：搜索引擎/分享卡片看到的 title/description/OG 取决于页面走哪套；两套并存易继续漂移。建议二选一收敛（或明确标注前者废弃）。
2. **sitemap locale 段错误**：`sitemap.ts` 生成 `${base}/zh-CN/knowledge-lattice` 与 `/en/...`，而 `src/i18n/config.ts` 的 `locales=['zh','en','ja','ko','es','fr','de']`、`localePrefix='always'`、路由为 `src/app/[locale]/knowledge-lattice`。即 sitemap 里的 `zh-CN` 段**不是有效路由**（应为 `/zh/...`），且 ja/ko/es/fr/de 五语缺席。T943 测试第 2 例红。
3. **sitemap 主页面缺 locale 前缀**：`mainPages` 为 `/image-optimization-demo` 等无前缀路径，与 `localePrefix:'always'` 冲突——可能重定向/404，且与页面真实 canonical（seo-metadata 生成的 `/${locale}${path}`）不一致。（需主代理确认这些 demo 路由是否确有无前缀入口。）

### 🟡 中优先
4. **尾斜杠修复不完整**：本次只修了 `robots/sitemap/lib/seo/metadata` 三处；`src/lib/seo-metadata.ts` 的 `baseUrl` 未去尾斜杠，若 `NEXT_PUBLIC_SITE_URL=https://x/`，其 canonical/OG/hreflang 会产生 `//path` 双斜杠（`ogImage = ${baseUrl}/og-image.png` 等多处）。
5. **canonical 缺失**：`lib/seo/metadata.ts` 在未传 `alternates` 时 `canonical: undefined`（不生成 canonical 标签），且 `openGraph` 无 `url` 字段；`seo-metadata.ts` 则始终生成 canonical+OG url。走前者（若将来被页面引用）的页面会被搜索引擎判为重复内容风险。
6. **title 双来源格式不一致**：前者 `标题 | 7zi Frontend`；后者标题自带完整串（如 `首页 - AI 驱动…`，`locale==='zh'` 判断走 zh 否则全走 en，ja 等语言会拿到英文文案）。`generateHreflangLinks` 只输出 zh/en + x-default，与 sitemap 的 `zh-CN/en`、实际 7 语种三方不一致。

### 🟢 低 / 已确认无冲突
7. robots 指令：`* allow:/, disallow:/api/ /admin/ /.git/ /node_modules/`，且 sitemap URL 由同一 baseUrl 派生，与 sitemap 同源 ✅；`noIndex` 逻辑（`index:false,follow:false`）在两模块默默一致，未发现「sitemap 收录 noIndex 页」冲突（`pageMetadataConfig.feedback.noIndex=false`，且在 sitemap 内）。
8. 本次双斜杠修复方向正确，但 `seo-sitemap.test.ts` 把优先级断言放宽到 `0-1` 属测试弱化，建议恢复 `0.7-1.0`（当前实现 0.7/0.8/1.0 均满足）。

## 4. 风险与建议（不含已执行修改）
- 提交在制品前：建议顺手把 `lib/seo-metadata.ts` 的 baseUrl 同样去尾斜杠（1 行），避免修复一半。
- 决定双模块去留：删/废弃无引用者 `lib/seo/metadata.ts` + 其测试，或让 `components/SEO.tsx` 改走统一模块。
- 修正 sitemap：locale 段 `zh-CN`→`zh`（或按 7 语种全量生成）、主页面补 locale 前缀（或确认无前缀路由存在）、alternates.languages 键名与 hreflang 统一（zh-CN 是 hreflang 语言标签、zh 是路径段，两者不可混用）。
- T943 测试 2 红用例修好上述后应转绿；在此之前整套 SEO 测试会多 2 红，CI 若跑全量 `src/test/seo` 请知悉。

## 5. 约束遵守
未修改任何在制品文件（robots/sitemap/metadata 及原有测试）；仅新建独立测试 `src/test/seo/T943-consistency.test.ts` 与本报告；未 push；未用 force/reset/clean。
