# R186-C 依赖卫生清理报告

> 背景：R185-A 审计指出 lodash/lodash-es 双份 prod 依赖且 src 0 命中、html2canvas 疑似未用、
> pdf-exporter.ts jspdf 静态导入、KnowledgeLatticeScene.tsx 仅用 Vector3 却整包引 three。
> 本报告为保守验证后结论；只做有证据、低风险的删除，不冒险重构。

## 1. 全仓引用证据（grep，排除 node_modules / vendor 副本 / lockfile）

范围：`src/ scripts/ tests/ e2e/` + 配置文件（next.config / vitest / eslint / playwright / tsconfig）。

### lodash
- 生产代码真实 import：**0**。
  `grep -rnE "from '(lodash|lodash-es|html2canvas)'|require\('(lodash|...)'\)" src scripts | grep -v __tests__ | grep -v '.test.'` → 无命中（exit 1）。
- 全部命中均为字符串夹具/漏洞库数据，非模块依赖：
  - `src/lib/ai/code/__tests__/code-analyzer.test.ts:246`、`code-analyzer-extended.test.ts:135`、
    `tests/lib/ai/code/code-analyzer.test.ts:262`、`tests/lib/ai/code-analyzer.test.ts:126`：
    均为被测代码字符串内的 `import lodash from 'lodash';`（模板字符串），
    断言 `expect(result.dependencies).toContain('lodash')`，不实际解析该模块。
  - `src/lib/plugins/marketplace/PluginSecurity.ts:37`：`knownVulnerabilities.set('lodash', ['<4.17.21'])`
    为漏洞范围数据表；其测试 `:61-68,:200` 同为字符串 fixture。
- 配置：`next.config.ts` 仅有注释与 splitChunks 的 `/[\\/]node_modules[\\/](lodash|uuid)[\\/]/` 正则
  （正则对不存在的包无害，不构成模块引用）；`scripts/` 0 命中。

### lodash-es
- 全仓（src/scripts/tests/e2e/配置）：仅 `next.config.ts` 一条注释「lodash-es 已移除」。
- 直接依赖已在前置提交 `b336bbf035`（R185-A §3-3 / R185-B R-01）移除，本次复核确认无残留。

### html2canvas
- 唯一命中：`src/components/workflow/designer/canvas.tsx:159` 注释「实际实现需要使用 html2canvas 或类似库」（未实现导出时留的 TODO 注释）。
- 直接依赖同样已于 `b336bbf035` 移除。lockfile 中仍存在的 `html2canvas@1.4.1` 是
  **传递依赖**：`node_modules/jspdf` 的 `optionalDependencies: html2canvas ^1.0.0-rc.5`
  （package-lock 与 pnpm-lock 一致），属 jspdf 自带可选依赖，不应也无法从根 package.json「移除」。

### 传递依赖区分
- `lodash` 仍以传递形式存在于 lockfile（bull `^4.17.21`、workbox-build `^4.17.20` 等），
  移除根直接依赖后传递链不受影响，此为预期状态，并非残留未清理。

## 2. 本次改动（已删除）

从根 `package.json` 移除：
- `dependencies.lodash ^4.18.1`
- `devDependencies.@types/lodash ^4.17.28`（仅服务于已删除的直接依赖；无任何 `.d.ts`/源码引用其类型）

同步 lockfile（仓库现有命令，未改动其他依赖版本）：
- `pnpm install --lockfile-only --ignore-scripts`（packageManager = pnpm@10.32.1）：pnpm-lock.yaml 仅删 11 行
  （importer 中 lodash/@types/lodash 两项 + @types/lodash 包条目）。
- `npm install --package-lock-only --ignore-scripts --no-audit --no-fund`：package-lock.json 仅删 9 行。
两份 lock 均无版本漂移，变动极小，无风险，故执行删除而非仅出报告。

## 3. 未改动项及原因

- **jspdf 静态导入**：复核 `src/lib/export/formats/pdf-exporter.ts` 已是动态导入
  （`loadJsPdf()` 内 `import('jspdf')`，类型用 `typeof import('jspdf')`），
  注释注明 R185-A §3-5。已达标，无需改动。
- **three 整包引用**：复核 `src/components/knowledge-lattice/KnowledgeLatticeScene.tsx:6`
  已为 `import { Vector3 } from 'three/src/math/Vector3.js'` 深路径按需导入，
  并非整包 `from 'three'`。已达标。注意其测试 mock `vi.mock('three', ...)`，
  若未来改导入路径需同步 mock，本次不动。
- **vendor/szspd-ecommerce/**：内含 `lodash`+`lodash-es` 双份及其 next.config 别名，
  但该目录为独立 vendor 副本，不在本次工作副本根依赖范围内，未触碰（建议后续单独审计）。
- **canvas.tsx:159 html2canvas 注释**：仅为注释，无代码引用，保留不改。

## 4. 验证输出

- `npx tsc --noEmit` → exit 0（无错误）。
- 相关测试 `npx vitest run`（code-analyzer ×2 + PluginSecurity）：
  3 test files passed，88 tests passed（exit 0）。
  其中 lodash 命中用例均为字符串解析夹具，移除直接依赖不影响（且传递依赖仍在 lock 中，模块解析亦无 missing）。
- 写报告前 grep 复核：`lodash`/`lodash-es`/`html2canvas` 三者在 package.json 直接依赖中均为 None。

## 5. 提交说明

仅提交本任务文件（package.json 中 lodash 两行删除、pnpm-lock.yaml、package-lock.json、本报告）。
工作区另有并发 worker 未提交改动（build 脚本链、strip-standalone-env、next.config 等），本次未带入提交。
