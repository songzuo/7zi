# ESLint 性能诊断（r5）

## 实测结论

命令：`time ./node_modules/.bin/eslint src --cache --cache-location .eslintcache --format json`

| 场景 | 耗时 | 结果 |
| --- | ---: | --- |
| 冷跑（删 `.eslintcache`，无 `--concurrency`） | 205.92s | exit 0：1304 文件，0 errors，1 warning |
| 冷跑 + `--concurrency auto` | 162.61s | exit 0：1304 文件，0 errors，1 warning（RSS 1.64GB，为主要代价） |
| 热 cache（未改配置前） | 43.83s | exit 0：0 errors，1 warning |
| `pnpm run lint`（本次改后，cache 已热） | 10.20s | exit 0：0 errors，1 warning |
| 热 cache 直接复跑 | 4.95s | exit 0：0 errors，1 warning |

此前 180s / 90s 超时无输出属于误判：冷跑本身约 206s，超过此前时限，并非 lint 失败。唯一 warning（存量，未修改）：`src/components/ai-report/export/ReportExporter.tsx:213` `@typescript-eslint/no-unused-vars`（`safeName` 未使用）。

## 为何慢

- `src/` 共 2802 个 TS/TSX 文件；排除测试与 `src/test` 后实际 lint 1304 个。目录体积 `src` 39M、`node_modules` 5.5G、`.next` 1.3G、`7zi-frontend` 5G。
- **不是 type-aware 类型检查**：`eslint-config-next/typescript` 仅设置 `parserOptions.sourceType`，没有 `project` / `projectService`，不重复加载 tsconfig 做类型推断。
- **不是误扫大目录**：命令限定 `src`；且 `eslint.config.mjs` 已覆盖 `.next/**`、`node_modules/**`、`dist/**`、`7zi-frontend/**`、`7zi-backend/**`、`xunshi-inspector/**`、`coverage` 等。`.eslintignore` 在 ESLint 9 flat config 下不生效，但不影响当前结果。
- 主因是默认单线程（`--concurrency off`）+ 插件栈较重（Next/React/React Compiler hooks/import + TypeScript resolver/jsx-a11y/@typescript-eslint/storybook）。冷跑基线 CPU 108%、RSS 924MB；并发后 CPU 146%，但内存升至 1.64GB，故未默认开启以避免低内存 CI 抖动。

## 本次低风险改动（未 commit/push，未改业务源码）

1. `package.json`：`lint` / `lint:fix` 启用 `--cache --cache-location .eslintcache`（`.eslintcache` 已被 `.gitignore` 忽略）。CI 临时环境需另行用 actions/cache 持久化该文件才能得到热跑收益。
2. `eslint.config.mjs`：在既有 ignores 后补 `.local-archive/**`、`.openclaw/**`、`.vercel/**`、`**/.turbo/**`（防未来裸跑 `eslint .` 时误扫；对当前 `eslint src` 无行为变化）。

可选后续（未实施）：CI 中对 `.eslintcache` 做缓存，或在内存充足的 runner 上试 `--concurrency 2`；并保留冷跑预算至少 240s，长任务不要用 90s/180s 超时判定。
