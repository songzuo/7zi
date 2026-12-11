# T641：html lang 请求头注入（proxy → layout）报告

- 任务：T632 遗留——`src/app/layout.tsx` 经 `headers()` 读 `x-locale` 渲染 `<html lang>`，但 `src/proxy.ts` 此前仅写响应头，请求头无此值，lang 实效回退 zh-CN。
- 日期：2026-12-09
- 纪律：开工先 `git diff HEAD > /tmp/t641-backup-pre.patch`（63953 行，含他人在制品）；未覆盖/未还原任何他人改动；未 commit/push；不碰 .env.*；未跑全仓 tsc。

## 1. x-locale 全仓读写点清单（grep 实测）

| # | 位置 | 类型 | 说明 |
|---|------|------|------|
| 1 | `src/proxy.ts:242`（改后行号以提交时为准） | 写响应头 | `response.headers.set('x-locale', locale)` —— T641 保留不变 |
| 2 | `src/app/layout.tsx:125` | 读请求头 | `localeToHtmlLang(requestHeaders.get('x-locale'))` → `<html lang>` |
| 3 | `src/app/layout.tsx:122` | 注释 | 注释称「proxy 已在响应头写入」，表述不准（响应头 layout 读不到）；本次未改该注释（非任务范围，仅记录） |

其余结论（实测证据）：

- `grep -rn x-locale src 7zi-frontend/src` 仅命中以上两处代码、其余无。
- 无任何环节以整包请求头做签名/缓存键/透传：`x-locale` 全仓无第二读者（除 layout），`src/lib/**` 内无「请求头整包签名/缓存/透传」逻辑命中该头；RateLimit 的 key 生成（proxy 内 `KeyGenerators.byIP`）只看 IP，与 x-locale 无关。
- 非页面路由无副作用证据：注入只发生在 `handleI18nRouting` 的 `[locale]` 页面分支；`/api`、静态资源、特殊路径走原 `NextResponse.next()` / redirect 分支，根本不进该分支。API 路径的 x-locale 请求头实测为 null（见新测试第 4 例）。
- 客户端不能伪造生效值：服务端用 `new Headers(request.headers)` 后 `set('x-locale', locale)` 覆盖写，locale 取自 URL 第一段（`pathname.split('/')[1]`），且外层已有 `locales.includes` 白名单校验语义保持不变。

## 2. 改动

仅 `src/proxy.ts` 一处函数 `handleI18nRouting`（页面分支）：

```ts
const locale = pathname.split('/')[1] as Locale
const requestHeaders = new Headers(request.headers)
requestHeaders.set('x-locale', locale)
const response = NextResponse.next({ request: { headers: requestHeaders } })
response.headers.set('x-locale', locale)   // 响应头行为不变
return response
```

- Next 16 实测（`require('next/server')` 构造验证）：`NextResponse.next({request:{headers}})` 生成内部覆盖头 `x-middleware-request-x-locale: en` + `x-middleware-override-headers: x-locale`，下游 `headers()` 可读到请求头中的 x-locale；响应头 `x-locale` 仍为 null（覆盖头不外泄到实际响应头，与改前响应头语义一致）。
- 顺带消除文件头对 proxy.ts 的 git status 脏标记噪声疑问：`git diff HEAD -- src/proxy.ts` 改前为空（开工时该文件与 HEAD 一致，status 中的 M 为巡检 worker 的瞬时标记/已自愈）；layout.tsx / html-lang.ts 为 T632 未提交改动，本次未触碰。

## 3. 读取侧一致性复核（layout.tsx ↔ html-lang.ts ↔ config）

- `src/i18n/config.ts`：`locales = ['zh','en','ja','ko','es','fr','de']`，`defaultLocale='zh'`。
- `src/lib/i18n/html-lang.ts`：`isLocale` 白名单即该 `locales`；`localeToHtmlLang` 映射 zh→zh-CN、其余→自身码，未知/空→defaultLocale。
- `layout.tsx`：`localeToHtmlLang(requestHeaders.get('x-locale'))`，与上二者逻辑一致。未发现不一致，无需扩改。
- 安全推论：即便客户端自带伪造 `x-locale` 请求头进 non-locale/API 路径，proxy 不覆盖时 layout 读到伪造值也会被 `isLocale` 白名单收敛为默认 locale——不误标、与改前行为一致。

## 4. matcher 覆盖确认

`config.matcher` 为 `/((?!_next/static|_next/image|favicon.ico|.*\.(?:svg|png|jpg|jpeg|gif|webp)$).*)` —— 匹配全部路径（除静态/图片/favicon）。`[locale]` 页面路由（如 `/en/about`、`/ja/blog`）在 matcher 内，可达 proxy 注入分支。结论：覆盖充分，未改 matcher。

## 5. 验证（实测数据）

| 阶段 | 命令 | 结果 |
|------|------|------|
| 改前基线 | `npx vitest run src/lib/i18n/__tests__/html-lang.test.ts` | 1 文件 / 5 例全绿 |
| 改后 | `npx vitest run src/__tests__/proxy-x-locale.test.ts src/lib/i18n/__tests__/html-lang.test.ts` | 2 文件 / 9 例全绿（html-lang 5 + 新增 4） |
| 新增回归 | `src/__tests__/proxy-x-locale.test.ts`（4 例） | [locale] 路径注入 `x-middleware-request-x-locale`；响应头 `x-locale` 不变；无 locale 路径仍 307 重定向到 `/zh/...`；API 路径不注入 |
| diff 干净 | `git diff --check -- src/proxy.ts src/__tests__/proxy-x-locale.test.ts` | 退出码 0，无输出 |
| API 机制实测 | `node -e require('next/server')` 构造 NextResponse | 覆盖头/override 声明如上，响应头无 x-locale 泄漏 |

未跑全仓 `tsc --noEmit`（按纪律）。

## 6. 残留风险

1. **整包请求头下游**：仓内无以请求头整包签名/缓存/透传的逻辑读 x-locale；若未来新增此类环节，需复核是否把 x-locale 纳入键/签名。本次注入值是确定性 locale 字符串，仅在页面分支出现，影响面小。
2. **layout 注释表述**：`layout.tsx:122` 注释「proxy 已在响应头写入 x-locale」与T641 后实现「同时写请求头+响应头」不完全对应（建议后续把该注释更新为「proxy 注入请求头」；本次未改以遵守只改任务文件原则）。
3. **静态生成假设**：RootLayout 读取 `headers()` 会使根 layout 变动态渲染（Next 16 按请求渲染）。这属 T632 已确定方案，本次不改变该假设；生产构建时若启用静态导出（`output: 'export'`），需另行验证 headers() 可用性（仓内当前为常规 Node 运行时部署推测，未实测构建）。
