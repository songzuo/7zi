# R186-B — check-bundle-size 黑盒直测

## 测试文件

`tests/unit/scripts/check-bundle-size.test.ts`（vitest，根 `vitest.config.mts` 的 `tests/**` include 内；风格对齐 T951：文件头注释 + 显式 import from 'vitest'）。

脚本无导出且直接 `process.exit`，故不 import——用 `child_process.spawnSync` 在 `os.tmpdir()` 临时目录中以 `cwd=tmp` 运行 `node <abs>/scripts/check-bundle-size.mjs`，在 tmp 下自建 `.next` 夹具（`Buffer.alloc` 真实字节填充），断言 exit code 与 stdout/stderr 合并输出（剥 ANSI 色码）。每用例 timeout 30s，`afterEach` 清理 tmp 目录。

## 用例清单（5 例，全部针对脚本现行可观察行为）

| # | 场景 | 夹具 | 预期 |
|---|------|------|------|
| 1 | 急加载超限拦截 | chunk 300KB，`build-manifest.json` 的 `rootMainFiles` 引用它 | exit 1，输出含文件名 + `exceeds` |
| 2 | 懒块仅提示放行 | chunk 300KB 不被 manifest/HTML 引用（另放 10KB eager 锚点，见下） | exit 0，输出含 `informational` |
| 3 | 无构建产物友好退出 | tmp 空目录，无 `.next/static/chunks` | exit 0，输出含 `No chunks found` + `npm run build`（现行行为） |
| 4 | 懒块病态膨胀拦截 | chunk 3MB 不被引用（带 eager 锚点） | exit 1，输出含文件名 |
| 5 | 服务端产物超限 | `.next/server/app/page.js` 400KB（上限 300KB） | exit 1，输出含文件名 + `exceeds` |

## 运行命令与结果

```bash
npx vitest run tests/unit/scripts/check-bundle-size.test.ts
# Test Files 1 passed (1) / Tests 5 passed (5)

# 同目录子集回归（含既有 tests/unit/number-i18n.test.ts）：
npx vitest run tests/unit/number-i18n.test.ts tests/unit/scripts/
# Test Files 2 passed (2) / Tests 19 passed (19)
```

## 与 R186-A 的交互（如实记录）

首跑时用例 2、4 失败：R186-A（commit `46f9dc0247`）已落地「chunks 存在但 eager 集合为空 → exit 1」守卫（位于懒块遍历之前）。原夹具 manifest 不引用任何 chunk，恰命中该守卫。处理方式：给用例 2、4 的 manifest 各加一个 10KB 的 eager 锚点 chunk（正常通过急加载检查），被测的 >250KB/>2MB chunk 本身不被引用、仍为懒块——测试意图不变，夹具对齐现行行为。

⚠️ 若 R186-A 再收敛吞错（checkFile 的 catch 不放行等）、或把用例 3 的「无产物 exit 0」改成 exit 1，**只需改用例 3 一处断言**（文件头注释与用例 3 上方均有标注）。

脚本在 tmp cwd 下行为与预期一致：仅用相对路径 `.next`（`BUILD_DIR`），无其他硬编码路径；未修改脚本本体。

## 提交

`test(bundle): R186-B check-bundle-size 黑盒直测（急加载拦截/懒块提示/无产物退出）`——仅本测试文件 + 本报告，无其他文件。
