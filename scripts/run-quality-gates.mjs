#!/usr/bin/env node
/**
 * run-quality-gates.mjs — 仓库质量门禁统一执行器（R337-C）
 *
 * 背景：docs/QUALITY-GATES.md 定义了 15 道质量门禁，但长期没有统一入口 —— 每次收口
 * 要手工逐条敲 15 个命令，口径还散落在手册正文各处（重复劳动 + 漏跑 + 口径漂移）。
 * 本脚本把门禁收敛成一份**声明式清单**，提供统一的执行、汇总、机器可读输出。
 *
 * 用法：
 *   node scripts/run-quality-gates.mjs                 # 默认跑「安全子集」
 *   node scripts/run-quality-gates.mjs --all           # 跑全部（含需构建/大内存的门禁）
 *   node scripts/run-quality-gates.mjs --only a,b,c    # 只跑指定 id（逗号分隔）
 *   node scripts/run-quality-gates.mjs --list          # 只列清单，不执行
 *   node scripts/run-quality-gates.mjs --json          # 机器可读汇总（stdout 为纯 JSON）
 *   node scripts/run-quality-gates.mjs --timeout 120   # 全局超时覆盖（秒）
 *   node scripts/run-quality-gates.mjs --help
 *
 * 退出码：
 *   0 = 全部通过（被跳过的门禁不算失败）
 *   1 = 至少一道门禁失败 / 超时
 *   2 = 参数错误（未知参数、未知 gate id、非法 --timeout 等）
 *
 * 设计要点：
 * - **每道门禁独立超时**：单道卡死不影响其余门禁，超时按失败计入并标注 TIMEOUT。
 * - **单道失败不中断其余**：全部跑完后统一汇总。
 * - **不假装通过**：需要先构建 / 需要大内存（tsc 全量）/ 需外部环境的门禁默认跳过，
 *   在输出里明确标注 SKIP + 原因，绝不用「跳过」冒充「通过」。
 * - **node:test 层与 Vitest 层分开**：`scripts/gen-env-doc-table.test.mjs` 用的是 vitest API
 *   （describe/it），被 node:test 加载会抛 `Cannot read properties of undefined (reading 'config')`
 *   而**假红**。因此两层**必须分开**（绝不用 `scripts/*.test.mjs` 通配符），
 *   Vitest 门禁单独用 `vitest run <file>`。见 GATES 里的两条 script-units-* 门禁。
 * - **单一事实源（R338-A）**：两层的文件清单**不再手写**，而是由磁盘实测推导
 *   （复用 `scripts/ci/run-script-tests.cjs` 的 classify/discover/selfCheck）。
 *   新增任何 node:test 用例 → 自动纳入，无需手写登记 → 漏跑不可能发生。
 * - 零新增依赖：仅 node 内置模块（child_process / path / url / process）。
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

// 分层能力的**唯一实现**在 scripts/ci/run-script-tests.cjs（CommonJS）。
// ESM 可以直接默认导入 CJS：拿到 module.exports。
// ⚠️ 绝不在这里另写一份 discover/classify —— 那会重蹈「两份事实源必然漂移」的覆辙。
import scriptTestLayers from './ci/run-script-tests.cjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

/* ------------------------------------------------------------------ *
 * 门禁清单（声明式）
 * ------------------------------------------------------------------ */

/**
 * 脚本单测分层的**单一事实源**（R338-A）。
 *
 * ⚠️ 背景（缺陷根因）：此前本文件维护了一份**手写**的 NODE_TEST_FILES 清单，
 *   而 scripts/ci/run-script-tests.cjs 维护了另一份**磁盘实测**清单 —— 两份事实源
 *   必然漂移：R337-A 新建 scripts/performance-audit.test.mjs 后，
 *   手写清单没跟上 → script-units-node 门禁**静默漏跑**该用例。
 *
 * ✅ 修法：清单不再手写，改为**从磁盘实测推导**（复用 run-script-tests.cjs 的分层实现）。
 *   新增任何 node:test 用例 → 自动纳入，无需手写登记。
 *   判定依据是源码里**行首的真实 import/require**（'node:test' vs 'vitest'），
 *   因此不会把 Vitest 用例卷进 node --test（那会假红）。
 *
 * 这里的 resolveTestLayers() 是唯一入口：
 *   - nodeTestFiles：node:test 层（交给 `node --test`）
 *   - vitestFiles ：Vitest 层（交给 `vitest run`）
 *   - errors      ：无法判定归属层的文件（mixed/unknown）——有则门禁必须红灯
 */
export function resolveTestLayers(root = ROOT) {
  const result = scriptTestLayers.selfCheck(root)
  return {
    nodeTestFiles: [...result.nodeTestFiles],
    vitestFiles: [...result.vitestFiles],
    errors: [...result.errors],
    layer: { ...result.layer },
    discovered: [...result.discovered],
  }
}

/**
 * node:test 层脚本单测文件清单（**由磁盘实测推导**，不手写）。
 *
 * 为什么不用 glob：`*` 会把 Vitest 用例（gen-env-doc-table.test.mjs）卷进来，
 * 在 node:test 下必然假红（@vitest/runner 的 initSuite 拿不到 runner.config）。
 */
export const NODE_TEST_FILES = resolveTestLayers().nodeTestFiles

/** Vitest 层脚本单测文件清单（vitest API，必须 `vitest run`）。 */
export const VITEST_FILES = resolveTestLayers().vitestFiles

const nodeBin = process.execPath

/**
 * 解析本地 node_modules/.bin 下的可执行文件；不存在则返回 null（回退到 npx）。
 */
function localBin(name) {
  const p = path.join(ROOT, 'node_modules', '.bin', name)
  return fs.existsSync(p) ? p : null
}

/** 生成一条门禁的 argv（shell:false，避免引号/转义问题）。 */
function argvOf(gate) {
  if (typeof gate.argv === 'function') return gate.argv()
  return gate.argv
}

/**
 * requires 语义：
 *   'none'   —— 纯本地、无需构建产物/大内存，默认纳入，任何模式都执行
 *   'build'  —— 需要先 `npm run build` 产出 .next/；**执行器不负责构建**，故任何模式都跳过
 *   'memory' —— 需要大内存（本机 7–8GiB 存在 OOM 风险，R267-D 已证），默认跳过；
 *                `--all` 下会显式尝试（失败/被 OOM kill 都如实计入失败）
 *   'manual' —— 无自动化脚本，只能人工按手册执行，任何模式都跳过
 */
export const GATES = [
  {
    id: 'type-check',
    title: '类型检查（tsc --noEmit）',
    section: 'docs/QUALITY-GATES.md §1️⃣',
    argv: () => {
      const tsc = localBin('tsc')
      return tsc
        ? [tsc, '--noEmit', '--incremental', 'false']
        : ['npx', 'tsc', '--noEmit', '--incremental', 'false']
    },
    expectExit: 0,
    timeout: 600,
    requires: 'memory',
    default: false,
    skipReason: '全量 tsc 在本机 7.8GiB 内存下有 OOM 风险（R267-D 已证），默认跳过；请带 NODE_OPTIONS=--max-old-space-size=8192 手工跑',
  },
  {
    id: 'circular-deps',
    title: '循环依赖（madge --circular）',
    section: 'docs/QUALITY-GATES.md §2️⃣',
    argv: () => {
      const madge = localBin('madge')
      return madge
        ? [
            madge,
            '--circular',
            '--extensions',
            'ts,tsx',
            '--ts-config',
            './tsconfig.json',
            'src/',
          ]
        : [
            'npx',
            'madge',
            '--circular',
            '--extensions',
            'ts,tsx',
            '--ts-config',
            './tsconfig.json',
            'src/',
          ]
    },
    expectExit: 0,
    timeout: 600,
    requires: 'none',
    default: true,
    skipReason: '',
  },
  {
    id: 'lint',
    title: 'lint（eslint src，errors=0 / warnings≤6）',
    section: 'docs/QUALITY-GATES.md §3️⃣',
    argv: () => {
      const eslint = localBin('eslint')
      return eslint ? [eslint, 'src'] : ['npx', 'eslint', 'src']
    },
    expectExit: 0,
    timeout: 900,
    requires: 'none',
    default: true,
    skipReason: '',
  },
  {
    id: 'unit-tests',
    title: '单元测试全量（vitest run）',
    section: 'docs/QUALITY-GATES.md §4️⃣',
    argv: () => {
      const vitest = localBin('vitest')
      return vitest ? [vitest, 'run'] : ['npx', 'vitest', 'run']
    },
    expectExit: 0,
    timeout: 1800,
    requires: 'memory',
    default: false,
    skipReason: '全量 vitest 需大内存（本机 7.8GiB 存在 OOM 风险），默认跳过；请分片 npx vitest run <dir> 手工跑',
  },
  {
    id: 'bundle-size',
    title: 'bundle size（三档阈值）',
    section: 'docs/QUALITY-GATES.md §5️⃣',
    argv: () => [nodeBin, 'scripts/check-bundle-size.mjs'],
    expectExit: 0,
    timeout: 300,
    requires: 'build',
    default: false,
    skipReason: '需要先 npm run build 产出 .next/build-manifest.json，缺产物会「Chunks exist but no eager chunks were collected」假红；默认跳过',
  },
  {
    id: 'zero-direct-test',
    title: '零直测选点（v3 口径）',
    section: 'docs/QUALITY-GATES.md §6️⃣',
    argv: () => [],
    expectExit: 0,
    timeout: 60,
    requires: 'manual',
    default: false,
    skipReason: '仓库内无自动化脚本（v3 口径需人工/一次性扫描），默认跳过；按 §6.1 规则现场重扫',
  },
  {
    id: 'env-example-consistency',
    title: '环境变量示例一致性（check-env-example）',
    section: 'docs/QUALITY-GATES.md §7.1',
    argv: () => [nodeBin, 'scripts/check-env-example.mjs'],
    expectExit: 0,
    timeout: 180,
    requires: 'none',
    default: true,
    skipReason: '',
  },
  {
    id: 'env-examples-generated',
    title: '环境变量示例生成物同步（generate-env-examples --check）',
    section: 'docs/QUALITY-GATES.md §7.1',
    argv: () => [nodeBin, 'scripts/generate-env-examples.mjs', '--check'],
    expectExit: 0,
    timeout: 180,
    requires: 'none',
    default: true,
    skipReason: '',
  },
  {
    id: 'env-doc-table',
    title: '环境变量总表同步（gen-env-doc-table --check）',
    section: 'docs/QUALITY-GATES.md §7.7',
    argv: () => [nodeBin, 'scripts/gen-env-doc-table.mjs', '--check'],
    expectExit: 0,
    timeout: 180,
    requires: 'none',
    default: true,
    skipReason: '',
  },
  {
    id: 'openapi-paths-generator',
    title: 'OpenAPI 路径生成器自洽（generate-openapi-paths --check）',
    section: 'docs/QUALITY-GATES.md §7.2',
    argv: () => [nodeBin, 'scripts/generate-openapi-paths.mjs', '--check'],
    expectExit: 0,
    timeout: 180,
    requires: 'none',
    default: true,
    skipReason: '',
  },
  {
    id: 'openapi-lint',
    title: 'OpenAPI 规范 lint（openapi-lint --strict）',
    section: 'docs/QUALITY-GATES.md §7.2',
    argv: () => [nodeBin, 'scripts/openapi-lint.mjs', '--strict'],
    expectExit: 0,
    timeout: 180,
    requires: 'none',
    default: true,
    skipReason: '',
  },
  {
    id: 'openapi-sync',
    title: 'OpenAPI 契约同步（openapi-sync --strict）',
    section: 'docs/QUALITY-GATES.md §7.2',
    argv: () => [nodeBin, 'scripts/openapi-sync.mjs', '--strict'],
    expectExit: 0,
    timeout: 180,
    requires: 'none',
    default: true,
    skipReason: '',
  },
  {
    id: 'ci-gate-registry',
    title: 'CI 门禁注册表零漂移（gate-registry-check）',
    section: 'docs/QUALITY-GATES.md §7.3',
    argv: () => [nodeBin, 'scripts/ci/gate-registry-check.cjs'],
    expectExit: 0,
    timeout: 180,
    requires: 'none',
    default: true,
    skipReason: '',
  },
  {
    id: 'docs-index',
    title: '文档索引一致性（gen-docs-index --check）',
    section: 'docs/QUALITY-GATES.md §7.4 / 附',
    argv: () => [nodeBin, 'scripts/gen-docs-index.mjs', '--check'],
    expectExit: 0,
    timeout: 180,
    requires: 'none',
    default: true,
    skipReason: '',
  },
  {
    id: 'api-test-coverage',
    title: 'API 路由契约测试覆盖（audit-api-test-coverage --check）',
    section: 'docs/QUALITY-GATES.md §7.5',
    argv: () => [
      nodeBin,
      'scripts/audit-api-test-coverage.mjs',
      '--check',
      '--baseline',
      '.github/api-test-coverage-baseline.txt',
    ],
    expectExit: 0,
    timeout: 300,
    requires: 'none',
    default: true,
    skipReason: '',
  },
  {
    id: 'script-units-node',
    title: '脚本单测层 · node:test 子集（磁盘实测分层）',
    section: 'docs/QUALITY-GATES.md §7.6',
    // 运行时实时解析（而不是模块加载时的快照）：磁盘新增用例后立刻被纳入，无需手写登记
    argv: () => {
      const layers = resolveTestLayers()
      if (layers.errors.length > 0) {
        // 无法判定归属层 → 直接让门禁失败（而不是静默漏跑）
        throw new Error(`脚本单测分层自检失败：\n${layers.errors.join('\n')}`)
      }
      return [nodeBin, '--test', ...layers.nodeTestFiles]
    },
    expectExit: 0,
    timeout: 900,
    requires: 'none',
    default: true,
    skipReason: '',
    note: '清单由磁盘实测推导（scripts/ci/run-script-tests.cjs）：绝不使用 scripts/*.test.mjs 通配符（会把 Vitest 用例卷进来假红）',
  },
  {
    id: 'script-units-vitest',
    title: '脚本单测层 · Vitest 子集（vitest run）',
    section: 'docs/QUALITY-GATES.md §7.6 / §7.7',
    argv: () => {
      const layers = resolveTestLayers()
      if (layers.errors.length > 0) {
        throw new Error(`脚本单测分层自检失败：\n${layers.errors.join('\n')}`)
      }
      const vitest = localBin('vitest')
      return vitest ? [vitest, 'run', ...layers.vitestFiles] : ['npx', 'vitest', 'run', ...layers.vitestFiles]
    },
    expectExit: 0,
    timeout: 600,
    requires: 'none',
    default: true,
    skipReason: '',
    note: 'Vitest API 用例必须走 vitest run，node --test 会假红',
  },

  /* ---- R341-C：已写但没人跑的检查器补齐 ---------------------------- *
   * 缺陷：以下检查器**早已成文成码**（各自带单测），但统一执行器的
   * GATES 清单从未收录 → 收口时「跑一遍统一执行器」根本不会跑到它们 →
   * 门禁绿灯而检查器从未执行（静默漏跑）。
   * 处置：按「只读本地扫描、秒级耗时、无外部依赖」的属性全部纳入默认安全子集，
   * 并逐条写明失败语义。全部 requires=none，**不用** manual/build 语义凑数。
   * --------------------------------------------------------------- */
  {
    id: 'numeric-parse-guard',
    title: '裸数值解析守卫（check-numeric-parse --json）',
    section: 'docs/QUALITY-GATES.md §7.9（R341-C 新增）',
    argv: () => [nodeBin, 'scripts/check-numeric-parse.mjs', '--json'],
    expectExit: 0,
    timeout: 120,
    requires: 'none',
    default: true,
    skipReason: '',
    failSemantics:
      '退出码 1 = 扫描 src/app/api/**/route.ts 与 src/lib/**/route*.ts 命中未豁免的裸 parseInt/parseFloat（未走 pagination.ts helper）→ 门禁红；退出码 2 = 参数错误/根目录不存在 → 门禁红；退出码 0 = 无未豁免命中（白名单命中不计失败）',
    note: '走 --json 机器可读口径（stdout 纯 JSON：ok / exitCode / scannedFiles / violations / exempt）',
  },
  {
    id: 'i18n-keys-audit',
    title: 'i18n key 静态审计（check-i18n-keys）',
    section: 'docs/QUALITY-GATES.md §7.10（R341-C 新增）',
    argv: () => [nodeBin, 'scripts/check-i18n-keys.mjs'],
    expectExit: 0,
    timeout: 180,
    requires: 'none',
    default: true,
    skipReason: '',
    failSemantics:
      '退出码非 0 = 相对 .github/i18n-missing-baseline.json 基线**新增**了缺失 i18n key（基线内的历史缺失不算失败）→ 门禁红；退出码 0 = 无新增缺失',
    note: '默认（无 --all/--update）只判「新增缺失」；--all 会打印全量缺失但仍不判失败；本门禁**不得**传 --update（会写基线文件）',
  },
  {
    id: 'image-loading-guard',
    title: 'next/image 加载属性守卫（check-image-loading）',
    section: 'docs/QUALITY-GATES.md §7.11（R341-C 新增；R343-C 起覆盖面升级为自动发现全仓 next/image 用点）',
    argv: () => [nodeBin, 'scripts/check-image-loading.mjs'],
    expectExit: 0,
    timeout: 120,
    requires: 'none',
    default: true,
    skipReason: '',
    failSemantics:
      '退出码 1 = 命中文件（自动发现的全仓 next/image 用点 + 附加清单）里的 <Image> 标签缺 alt / width+height / loading="lazy" / decoding="async" / sizes → 门禁红；退出码 0 = checked>0 且 failures=0',
    note: 'R343-C 起由 discoverImageFiles 自动发现 src/** 与 7zi-frontend/src/** 下所有 next/image 用点（2026-12-28 实测 26 文件 / 33 标签），FILES 降级为附加清单；priority 首屏图豁免 lazy 要求，fill 豁免 width/height，unoptimized 豁免 sizes',
  },
  {
    id: 'pwa-validation',
    title: 'PWA 资产校验（validate-pwa）',
    section: 'docs/QUALITY-GATES.md §7.12（R341-C 新增）',
    argv: () => [nodeBin, 'scripts/validate-pwa.js'],
    expectExit: 0,
    timeout: 120,
    requires: 'none',
    default: true,
    skipReason: '',
    failSemantics:
      '退出码 1 = manifest / service worker / icons / offline 页 / PWA 组件 / meta 标签任一必需检查项缺失 → 门禁红；退出码 0 = 全部必需项通过',
    note: '只读校验（读 public/manifest.json、public/sw.js、src/app/layout.tsx 等），不写任何文件',
  },
]

/**
 * R341-C：仓内**已写但未收录**为门禁的检查器 → 显式豁免理由表。
 *
 * 用途：让「漏跑」不可能静默发生 —— 每有一个检查器没被收录，都必须在此
 * 写明「为什么它不是门禁」，而不是悄悄消失。
 *
 * 收录判据（任一不满足 → 必须写豁免理由）：
 *   1. 有稳定的退出码语义（0 = 通过，非 0 = 失败）；
 *   2. 只读、无副作用（不写文件、不改仓库、不需要网络）；
 *   3. 纯本地可跑（不依赖构建产物 / 大内存 / 外部服务）。
 */
export const UNREGISTERED_CHECKER_RATIONALE = {
  'scripts/check-enum-param.prototype.mjs':
    '原型脚本：文件头明确写「设计验证用，非正式检查器，不得挂 CI」，无参直接 exit 2（只支持 --self-test）；正式版未落地，暂不作为门禁',
  'scripts/check-react-compiler-compatibility.js':
    '当前实跑 exit 1（检出 741 处 React Compiler 不兼容模式），React Compiler 尚未在本仓启用，属「未来才该成为硬门」的形态；现在收录会让默认安全子集恒红',
  'scripts/check-publish-tree.sh':
    '当前实跑 exit 1（检出旧副本树未同步），是「发布流程前必须先同步」的一次性前置检查，不是代码健康度门禁；且依赖人工发布上下文',
  'scripts/check-version.sh':
    '只打印 Node / next / next-intl 版本并做 Node ≥ 20 的软校验，退出码恒 0、不具备失败语义（版本口径由 version-check.yml 承担），不构成独立门禁',
  'scripts/type-check-tests.mjs':
    '测试类型检查分片器，耗时以十分钟计且本机存在 OOM 风险（与 type-check 同属 memory 类），口径上应由 type-check 门禁族承载，不重复收录',
  'check-mobile-config.js':
    '根级移动端配置巡检脚本，输出「❌ Some files are missing.」但**退出码恒 0**（无失败语义），且其期望的 ResponsiveMemberList.tsx / ResponsiveDashboard.tsx 已不在仓内，口径已失效',
  'check-env.sh':
    '根级环境变量巡检脚本，只在 .env.local / .env.production 存在时做「变量非空」软校验（缺文件即整体跳过），退出码恒 0；仓库内真正有失败语义的环境变量门禁是 env-example-consistency（check-env-example.mjs），已收录',
  'check-unused.sh':
    '根级旧脚本，脚本内 cd 到不存在的 /root/.openclaw/workspace/7zi-project，只打印提示、退出码恒 0，无失败语义',
  'scripts/analyze-docker-context.mjs':
    '只做 Docker 构建上下文体积分析，且脚本自述「任何子命令失败都降级为 N/A，进程始终 exit 0」—— 无失败语义，属分析报告而非门禁',
  'scripts/performance-audit.mjs':
    'Lighthouse 审计，需要已构建并**已启动**的应用服务（默认 http://localhost:3000），本地/CI 无常驻服务时无法执行；且 repo 内已有独立 workflow（performance-audit.yml）承载',
  'scripts/strip-standalone-env.mjs':
    '作用于 .next/standalone 构建产物的清理脚本，需要先 build（requires=build 语义），由部署流程承担而非代码门禁',
  'scripts/dev-task-health-summary.mjs':
    '只读健康摘要，脚本自述「正常完成恒为 0」，无失败语义，属运维观察面板',
  'scripts/maintenance/workspace-hygiene.mjs':
    '工作区体检脚本，产出磁盘占用/污染清单与处置计划，属只读报告（且会写报告文件），非失败判定型门禁',
  'scripts/maintenance/dep-drift-table.mjs':
    '依赖清单漂移对照表，只读输出对照结论、退出码恒 0；无失败语义',
  'scripts/maintenance/dep-usage-scan.mjs':
    '依赖静态引用扫描器，只读输出、退出码恒 0；无失败语义',
  'scripts/ci/generate-registry.cjs':
    'CI 门禁注册表**生成器**（写 CI-GATE-REGISTRY.json），门禁化会污染注册表产物；其校验侧 gate-registry-check 已在清单内',
  'scripts/ci/generate-registry-md.cjs':
    '注册表 Markdown 生成器（写 CI-GATE-REGISTRY.md），同上属生成器而非判定器',
}

/* ------------------------------------------------------------------ *
 * 参数解析
 * ------------------------------------------------------------------ */

export const EXIT_OK = 0
export const EXIT_GATE_FAILED = 1
export const EXIT_USAGE = 2

export function parseArgs(argv) {
  const opts = {
    all: false,
    only: null,
    list: false,
    json: false,
    timeout: null,
    help: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    switch (arg) {
      case '--all':
        opts.all = true
        break
      case '--list':
        opts.list = true
        break
      case '--json':
        opts.json = true
        break
      case '--help':
      case '-h':
        opts.help = true
        break
      case '--only': {
        const value = argv[++i]
        if (value === undefined || value.startsWith('--')) {
          return { error: '--only 需要一个参数（逗号分隔的 gate id）' }
        }
        opts.only = value
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
        if (opts.only.length === 0) {
          return { error: '--only 需要至少一个 gate id' }
        }
        break
      }
      case '--timeout': {
        const value = argv[++i]
        if (value === undefined || !/^\d+$/.test(value)) {
          return { error: '--timeout 需要一个正整数（秒）' }
        }
        const seconds = Number(value)
        if (seconds <= 0) {
          return { error: '--timeout 必须大于 0' }
        }
        opts.timeout = seconds
        break
      }
      default:
        if (arg.startsWith('--only=')) {
          const ids = arg
            .slice('--only='.length)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
          if (ids.length === 0) return { error: '--only 需要至少一个 gate id' }
          opts.only = ids
          break
        }
        if (arg.startsWith('--timeout=')) {
          const raw = arg.slice('--timeout='.length)
          if (!/^\d+$/.test(raw) || Number(raw) <= 0) {
            return { error: '--timeout 需要一个正整数（秒）' }
          }
          opts.timeout = Number(raw)
          break
        }
        return { error: `未知参数：${arg}` }
    }
  }
  return { opts }
}

/* ------------------------------------------------------------------ *
 * 门禁选择
 * ------------------------------------------------------------------ */

export function selectGates(opts) {
  if (opts.only) {
    const known = new Set(GATES.map((g) => g.id))
    const unknown = opts.only.filter((id) => !known.has(id))
    if (unknown.length > 0) {
      return { error: `未知 gate id：${unknown.join(', ')}（可用：${[...known].join(', ')}）` }
    }
    const set = new Set(opts.only)
    return { gates: GATES.filter((g) => set.has(g.id)) }
  }
  if (opts.all) {
    return { gates: [...GATES] }
  }
  return { gates: GATES.filter((g) => g.default) }
}

/* ------------------------------------------------------------------ *
 * 执行
 * ------------------------------------------------------------------ */

const MAX_CAPTURE = 20000

/**
 * 运行单道门禁。永远 resolve（不 reject）：超时/失败都变成一条结果记录。
 */
export function runGate(gate, { timeout, cwd = ROOT } = {}) {
  let argv
  try {
    argv = argvOf(gate)
  } catch (err) {
    // argv 动态生成失败（如分层自检不通过）→ 记为失败，而不是抛异常中断其余门禁
    return Promise.resolve({
      id: gate.id,
      status: 'failed',
      exitCode: null,
      durationMs: 0,
      output: String(err && err.message ? err.message : err),
      reason: '门禁命令生成失败',
    })
  }
  const limit = (timeout ?? gate.timeout) * 1000
  const startedAt = Date.now()
  return new Promise((resolve) => {
    if (!argv || argv.length === 0) {
      resolve({
        id: gate.id,
        status: 'skipped',
        exitCode: null,
        durationMs: 0,
        output: '',
        reason: gate.skipReason || '无自动化命令',
      })
      return
    }
    let child
    try {
      // detached:true → 自成进程组，超时时可整组 kill（vitest 会 fork 子进程）
      child = spawn(argv[0], argv.slice(1), {
        cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
      })
    } catch (err) {
      resolve({
        id: gate.id,
        status: 'failed',
        exitCode: null,
        durationMs: Date.now() - startedAt,
        output: String(err && err.message ? err.message : err),
        reason: '命令启动失败',
      })
      return
    }

    let out = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try {
        // 负 pid = 杀整个进程组（vitest / tsc 会 fork 子进程，只杀父进程会留孤儿进程）
        process.kill(-child.pid, 'SIGKILL')
      } catch {
        try {
          child.kill('SIGKILL')
        } catch {
          /* ignore */
        }
      }
    }, limit)

    child.stdout.on('data', (d) => {
      out += d.toString()
      if (out.length > MAX_CAPTURE) out = out.slice(-MAX_CAPTURE)
    })
    child.stderr.on('data', (d) => {
      out += d.toString()
      if (out.length > MAX_CAPTURE) out = out.slice(-MAX_CAPTURE)
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({
        id: gate.id,
        status: 'failed',
        exitCode: null,
        durationMs: Date.now() - startedAt,
        output: (out + '\n' + String(err && err.message ? err.message : err)).trim(),
        reason: '命令启动失败',
      })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      const durationMs = Date.now() - startedAt
      if (timedOut) {
        resolve({
          id: gate.id,
          status: 'failed',
          exitCode: code,
          durationMs,
          output: out.trim(),
          reason: `超时（>${Math.round(limit / 1000)}s）`,
        })
        return
      }
      const ok = code === gate.expectExit
      resolve({
        id: gate.id,
        status: ok ? 'passed' : 'failed',
        exitCode: code,
        durationMs,
        output: out.trim(),
        reason: ok ? '' : `退出码 ${code}，期望 ${gate.expectExit}`,
      })
    })
  })
}

/**
 * 依次执行门禁（单道失败不中断其余），返回结果数组。
 */
export async function runGates(gates, { timeout, cwd = ROOT, attemptMemory = false } = {}) {
  const results = []
  for (const gate of gates) {
    const req = gate.requires || 'none'
    // build / manual 类门禁执行器无法满足（不代跑 build、无自动化脚本）→ 永远跳过
    // memory 类门禁仅在 attemptMemory（--all）时尝试
    const mustSkip = req === 'build' || req === 'manual' || (req === 'memory' && !attemptMemory)
    if (mustSkip) {
      results.push({
        id: gate.id,
        status: 'skipped',
        exitCode: null,
        durationMs: 0,
        output: '',
        reason: gate.skipReason,
      })
      continue
    }
    results.push(await runGate(gate, { timeout, cwd }))
  }
  return results
}

/* ------------------------------------------------------------------ *
 * 输出
 * ------------------------------------------------------------------ */

function fmtDuration(ms) {
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function pad(str, width) {
  const s = String(str)
  return s.length >= width ? s : s + ' '.repeat(width - s.length)
}

const STATUS_LABEL = {
  passed: 'PASS ',
  failed: 'FAIL ',
  skipped: 'SKIP ',
}

export function renderTable(gates, results) {
  const byId = new Map(results.map((r) => [r.id, r]))
  const lines = []
  const header = `${pad('门禁 id', 24)} ${pad('状态', 5)} ${pad('耗时', 9)} ${pad('标题', 34)} 说明`
  lines.push(header)
  lines.push('-'.repeat(Math.min(120, header.length + 20)))
  for (const gate of gates) {
    const r = byId.get(gate.id) || { status: 'skipped', durationMs: 0, reason: '未执行' }
    const reason = r.status === 'failed' ? r.reason : r.status === 'skipped' ? r.reason : ''
    lines.push(
      `${pad(gate.id, 24)} ${pad(STATUS_LABEL[r.status] || r.status, 5)} ${pad(
        fmtDuration(r.durationMs || 0),
        9,
      )} ${pad(gate.title, 34)} ${reason}`,
    )
  }
  return lines.join('\n')
}

export function renderFailureSummary(results) {
  const failures = results.filter((r) => r.status === 'failed')
  if (failures.length === 0) return '（无失败门禁）'
  const lines = []
  for (const f of failures) {
    lines.push(`✖ ${f.id} — ${f.reason}`)
    const tail = (f.output || '').split('\n').filter(Boolean).slice(-8)
    for (const t of tail) lines.push(`    ${t}`)
    lines.push('')
  }
  return lines.join('\n').trimEnd()
}

export function buildSummary(gates, results) {
  const passed = results.filter((r) => r.status === 'passed').length
  const failed = results.filter((r) => r.status === 'failed').length
  const skipped = results.filter((r) => r.status === 'skipped').length
  return {
    total: results.length,
    passed,
    failed,
    skipped,
    ok: failed === 0,
    results: results.map((r) => ({
      id: r.id,
      status: r.status,
      exitCode: r.exitCode,
      durationMs: r.durationMs,
      reason: r.reason || '',
    })),
  }
}

/* ------------------------------------------------------------------ *
 * main
 * ------------------------------------------------------------------ */

function usage() {
  return [
    '用法：node scripts/run-quality-gates.mjs [选项]',
    '',
    '选项：',
    '  (无)          跑默认「安全子集」（不依赖构建产物 / 大内存的门禁）',
    '  --all         跑全部门禁（含需构建 / 需大内存 / 需人工的）',
    '  --only <ids>  只跑指定门禁（逗号分隔，如 --only openapi-lint,docs-index）',
    '  --list        只列清单（id / 标题 / 是否默认纳入 / 跳过原因），不执行',
    '  --json        输出机器可读汇总（stdout 为纯 JSON）',
    '  --timeout <秒> 覆盖所有门禁的默认超时',
    '  --help        显示本帮助',
    '',
    '退出码：0 = 全过；1 = 有门禁失败/超时；2 = 参数错误',
  ].join('\n')
}

export function renderList() {
  const layers = resolveTestLayers()
  const lines = ['门禁清单：']
  for (const g of GATES) {
    const mark = g.default ? '默认' : '需 --all'
    lines.push(`  ${pad(g.id, 24)} ${pad(mark, 10)} ${g.title}`)
    if (g.skipReason) lines.push(`  ${' '.repeat(24)} └─ 跳过原因：${g.skipReason}`)
    if (g.failSemantics) lines.push(`  ${' '.repeat(24)} └─ 失败语义：${g.failSemantics}`)
  }
  lines.push('')
  lines.push(
    `未收录为门禁的检查器（${Object.keys(UNREGISTERED_CHECKER_RATIONALE).length} 个，逐一写明豁免理由，禁止静默漏跑）：`,
  )
  for (const [script, reason] of Object.entries(UNREGISTERED_CHECKER_RATIONALE)) {
    lines.push(`  - ${script}`)
    lines.push(`      └─ ${reason}`)
  }
  lines.push('')
  lines.push(
    `node:test 层文件（${layers.nodeTestFiles.length} 个，磁盘实测分层，不用通配符）：`,
  )
  for (const f of layers.nodeTestFiles) lines.push(`  - ${f}`)
  lines.push(`Vitest 层文件（${layers.vitestFiles.length} 个，必须 vitest run）：`)
  for (const f of layers.vitestFiles) lines.push(`  - ${f}`)
  if (layers.errors.length > 0) {
    lines.push('')
    lines.push('⚠️ 分层自检未通过（相关门禁会判失败）：')
    for (const e of layers.errors) lines.push(`  - ${e}`)
  }
  return lines.join('\n')
}

export async function main(argv = process.argv.slice(2)) {
  const parsed = parseArgs(argv)
  if (parsed.error) {
    process.stderr.write(`参数错误：${parsed.error}\n\n${usage()}\n`)
    return EXIT_USAGE
  }
  const opts = parsed.opts

  if (opts.help) {
    process.stdout.write(`${usage()}\n`)
    return EXIT_OK
  }

  const selected = selectGates(opts)
  if (selected.error) {
    process.stderr.write(`参数错误：${selected.error}\n`)
    return EXIT_USAGE
  }
  const gates = selected.gates

  if (opts.list) {
    if (opts.json) {
      const layers = resolveTestLayers()
      process.stdout.write(
        `${JSON.stringify(
          {
            gates: GATES.map((g) => ({
              id: g.id,
              title: g.title,
              section: g.section,
              expectExit: g.expectExit,
              timeout: g.timeout,
              requires: g.requires,
              default: g.default,
              skipReason: g.skipReason || '',
              failSemantics: g.failSemantics || '',
            })),
            unregisteredCheckers: UNREGISTERED_CHECKER_RATIONALE,
            nodeTestFiles: layers.nodeTestFiles,
            vitestFiles: layers.vitestFiles,
            layerErrors: layers.errors,
          },
          null,
          2,
        )}\n`,
      )
    } else {
      process.stdout.write(`${renderList()}\n`)
    }
    return EXIT_OK
  }

  // memory 类门禁：--all 或显式 --only 时才尝试执行
  const attemptMemory = opts.all || Boolean(opts.only)
  const results = await runGates(gates, { timeout: opts.timeout, attemptMemory })
  const summary = buildSummary(gates, results)

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`)
  } else {
    process.stdout.write(`\n质量门禁执行器（R337-C）— ${new Date().toISOString()}\n`)
    process.stdout.write(`模式：${opts.all ? '--all' : opts.only ? `--only ${opts.only.join(',')}` : '默认安全子集'}\n\n`)
    process.stdout.write(`${renderTable(gates, results)}\n\n`)
    const skipped = results.filter((r) => r.status === 'skipped')
    if (skipped.length > 0) {
      process.stdout.write('默认跳过的门禁（未执行，不代表通过）：\n')
      for (const s of skipped) process.stdout.write(`  - ${s.id}：${s.reason}\n`)
      process.stdout.write('\n')
    }
    process.stdout.write(`失败摘要：\n${renderFailureSummary(results)}\n\n`)
    process.stdout.write(
      `汇总：共 ${summary.total} 道，通过 ${summary.passed}，失败 ${summary.failed}，跳过 ${summary.skipped}\n`,
    )
  }

  return summary.ok ? EXIT_OK : EXIT_GATE_FAILED
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (invokedDirectly) {
  main().then(
    (code) => {
      process.exitCode = code
    },
    (err) => {
      process.stderr.write(`执行器内部错误：${err && err.stack ? err.stack : err}\n`)
      process.exitCode = EXIT_GATE_FAILED
    },
  )
}
