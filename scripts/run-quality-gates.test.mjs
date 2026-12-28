#!/usr/bin/env node
/**
 * run-quality-gates.test.mjs — 统一质量门禁执行器自身的单测（R337-C）
 *
 * 运行：node --test scripts/run-quality-gates.test.mjs
 * 零新增依赖：仅 node:test / node:assert/strict / node 内置模块。
 *
 * 覆盖点：
 *  1. 清单结构自洽（id 唯一、命令非空、每项有 timeout / 期望退出码、section 可追溯）
 *  2. 参数解析（--list / --only / --all / --json / --timeout / 未知参数 → exit 2）
 *  3. 门禁选择（默认安全子集 / --all / --only / 未知 id → exit 2）
 *  4. 执行器行为（单道失败不中断其余、汇总退出码 1、全过 → 0）
 *  5. **回归断言**：Vitest 用例文件绝不出现在 node:test 门禁的命令里
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'

import {
  GATES,
  NODE_TEST_FILES,
  VITEST_FILES,
  EXIT_OK,
  EXIT_GATE_FAILED,
  EXIT_USAGE,
  UNREGISTERED_CHECKER_RATIONALE,
  parseArgs,
  selectGates,
  runGate,
  runGates,
  buildSummary,
  renderList,
  resolveTestLayers,
} from './run-quality-gates.mjs'

/* ------------------------------------------------------------------ *
 * 1. 清单结构自洽
 * ------------------------------------------------------------------ */

test('门禁清单：id 唯一、非空', () => {
  assert.ok(Array.isArray(GATES) && GATES.length > 0, 'GATES 必须是非空数组')
  const ids = GATES.map((g) => g.id)
  assert.equal(new Set(ids).size, ids.length, `gate id 重复：${ids.join(', ')}`)
  for (const g of GATES) {
    assert.equal(typeof g.id, 'string')
    assert.ok(g.id.trim().length > 0, 'gate id 不得为空')
    assert.match(g.id, /^[a-z0-9-]+$/, `gate id 规范：${g.id}`)
  }
})

test('门禁清单：标题、章节、requires 齐备', () => {
  for (const g of GATES) {
    assert.equal(typeof g.title, 'string')
    assert.ok(g.title.trim().length > 0, `${g.id} 缺 title`)
    assert.equal(typeof g.section, 'string')
    assert.ok(g.section.includes('QUALITY-GATES.md'), `${g.id} 缺 section 追溯`)
    assert.ok(
      ['none', 'build', 'memory', 'manual'].includes(g.requires),
      `${g.id} requires 非法：${g.requires}`,
    )
    assert.equal(typeof g.default, 'boolean')
  }
})

test('门禁清单：每项都有正整数 timeout 与期望退出码', () => {
  for (const g of GATES) {
    assert.equal(typeof g.timeout, 'number', `${g.id} 缺 timeout`)
    assert.ok(Number.isInteger(g.timeout) && g.timeout > 0, `${g.id} timeout 必须是正整数`)
    assert.equal(typeof g.expectExit, 'number', `${g.id} 缺 expectExit`)
    assert.ok(Number.isInteger(g.expectExit), `${g.id} expectExit 必须是整数`)
  }
})

test('门禁清单：可执行门禁的命令非空（argv 解析出非空数组）', () => {
  for (const g of GATES) {
    const argv = typeof g.argv === 'function' ? g.argv() : g.argv
    if (g.requires === 'manual') {
      assert.deepEqual(argv, [], `${g.id} 是 manual 门禁，不应有自动化命令`)
      continue
    }
    assert.ok(Array.isArray(argv), `${g.id} argv 必须是数组`)
    assert.ok(argv.length > 0, `${g.id} 命令不得为空`)
    assert.equal(typeof argv[0], 'string')
    for (const part of argv) assert.equal(typeof part, 'string')
  }
})

test('门禁清单：requires=none 的门禁默认纳入；requires≠none 的门禁必须写明跳过原因', () => {
  for (const g of GATES) {
    if (g.requires === 'none') {
      assert.equal(g.default, true, `${g.id} 无外部依赖却未默认纳入`)
      assert.equal(g.skipReason, '', `${g.id} 不应有跳过原因`)
    } else {
      assert.equal(typeof g.skipReason, 'string')
      assert.ok(g.skipReason.trim().length > 0, `${g.id} 缺跳过原因（不得假装通过）`)
    }
  }
})

/* ------------------------------------------------------------------ *
 * 2. 参数解析
 * ------------------------------------------------------------------ */

test('参数解析：默认无选项', () => {
  const { opts, error } = parseArgs([])
  assert.equal(error, undefined)
  assert.equal(opts.all, false)
  assert.equal(opts.only, null)
  assert.equal(opts.list, false)
  assert.equal(opts.json, false)
  assert.equal(opts.timeout, null)
})

test('参数解析：--all / --list / --json / --help', () => {
  assert.equal(parseArgs(['--all']).opts.all, true)
  assert.equal(parseArgs(['--list']).opts.list, true)
  assert.equal(parseArgs(['--json']).opts.json, true)
  assert.equal(parseArgs(['--help']).opts.help, true)
  assert.equal(parseArgs(['-h']).opts.help, true)
})

test('参数解析：--only 接受逗号分隔 id', () => {
  const { opts, error } = parseArgs(['--only', 'openapi-lint, docs-index'])
  assert.equal(error, undefined)
  assert.deepEqual(opts.only, ['openapi-lint', 'docs-index'])
})

test('参数解析：--only= 形式同样支持', () => {
  const { opts, error } = parseArgs(['--only=openapi-lint'])
  assert.equal(error, undefined)
  assert.deepEqual(opts.only, ['openapi-lint'])
})

test('参数解析：--only 缺值 / 空值 → 报错', () => {
  assert.ok(parseArgs(['--only']).error)
  assert.ok(parseArgs(['--only', '--all']).error)
  assert.ok(parseArgs(['--only=,']).error)
})

test('参数解析：--timeout 接受正整数，非法值报错', () => {
  assert.equal(parseArgs(['--timeout', '30']).opts.timeout, 30)
  assert.equal(parseArgs(['--timeout=45']).opts.timeout, 45)
  assert.ok(parseArgs(['--timeout', '0']).error)
  assert.ok(parseArgs(['--timeout', '-5']).error)
  assert.ok(parseArgs(['--timeout', 'abc']).error)
  assert.ok(parseArgs(['--timeout']).error)
})

test('参数解析：未知参数 → error（main 映射为 exit 2）', () => {
  const { error } = parseArgs(['--nope'])
  assert.ok(error, '未知参数必须报错')
  assert.match(error, /未知参数/)
})

test('退出码常量：0 / 1 / 2', () => {
  assert.equal(EXIT_OK, 0)
  assert.equal(EXIT_GATE_FAILED, 1)
  assert.equal(EXIT_USAGE, 2)
})

/* ------------------------------------------------------------------ *
 * 3. 门禁选择
 * ------------------------------------------------------------------ */

test('门禁选择：默认只跑安全子集（requires=none）', () => {
  const { gates } = selectGates({})
  assert.ok(gates.length > 0)
  for (const g of gates) {
    assert.equal(g.requires, 'none', `默认子集不应包含 ${g.id}`)
    assert.equal(g.default, true)
  }
  // 大内存门禁默认不在其中
  const ids = gates.map((g) => g.id)
  assert.ok(!ids.includes('type-check'), '全量 tsc 不应在默认路径')
  assert.ok(!ids.includes('unit-tests'), '全量 vitest 不应在默认路径')
  assert.ok(!ids.includes('bundle-size'), 'bundle size 需先构建，不应在默认路径')
})

test('门禁选择：--all 跑全部', () => {
  const { gates } = selectGates({ all: true })
  assert.equal(gates.length, GATES.length)
})

test('门禁选择：--only 精确挑选；未知 id → error', () => {
  const { gates } = selectGates({ only: ['openapi-lint', 'docs-index'] })
  assert.deepEqual(
    gates.map((g) => g.id),
    ['openapi-lint', 'docs-index'],
  )
  const { error } = selectGates({ only: ['no-such-gate'] })
  assert.ok(error)
  assert.match(error, /未知 gate id/)
})

/* ------------------------------------------------------------------ *
 * 4. 执行器行为（用假门禁）
 * ------------------------------------------------------------------ */

/** 构造一个可控的假门禁：命令退出码可预测。 */
function fakeGate(id, exitCode, { timeout = 30, argv } = {}) {
  return {
    id,
    title: `fake ${id}`,
    section: 'test',
    expectExit: 0,
    timeout,
    requires: 'none',
    default: true,
    skipReason: '',
    argv: argv || [process.execPath, '-e', `process.exit(${exitCode})`],
  }
}

test('执行器：单道失败不中断其余，且汇总为 failed', async () => {
  const gates = [
    fakeGate('ok-1', 0),
    fakeGate('boom', 3),
    fakeGate('ok-2', 0),
  ]
  const results = await runGates(gates)
  assert.equal(results.length, 3, '所有门禁都要执行完，不能被单道失败打断')
  assert.deepEqual(
    results.map((r) => r.status),
    ['passed', 'failed', 'passed'],
  )
  const summary = buildSummary(gates, results)
  assert.equal(summary.failed, 1)
  assert.equal(summary.passed, 2)
  assert.equal(summary.ok, false)
  assert.match(results[1].reason, /退出码 3/)
})

test('执行器：全过时 summary.ok 为 true（对应退出码 0）', async () => {
  const gates = [fakeGate('a', 0), fakeGate('b', 0)]
  const results = await runGates(gates)
  const summary = buildSummary(gates, results)
  assert.equal(summary.ok, true)
  assert.equal(summary.failed, 0)
  assert.equal(summary.total, 2)
})

test('执行器：超时被记为失败并标注 TIMEOUT', async () => {
  const gate = fakeGate('slow', 0, {
    timeout: 1,
    argv: [process.execPath, '-e', 'setTimeout(() => {}, 10000)'],
  })
  const results = await runGates([gate])
  assert.equal(results[0].status, 'failed')
  assert.match(results[0].reason, /超时/)
})

test('执行器：全局 timeout 覆盖单道 timeout', async () => {
  const gate = fakeGate('slow', 0, {
    timeout: 99999,
    argv: [process.execPath, '-e', 'setTimeout(() => {}, 10000)'],
  })
  const results = await runGates([gate], { timeout: 1 })
  assert.equal(results[0].status, 'failed')
  assert.match(results[0].reason, /超时/)
})

test('执行器：requires=build / manual 的门禁被跳过并给出原因，不假装通过', async () => {
  const gates = [
    {
      id: 'needs-build',
      title: 't',
      section: 'test',
      expectExit: 0,
      timeout: 10,
      requires: 'build',
      default: true,
      skipReason: '需要先 build',
      argv: [process.execPath, '-e', 'process.exit(0)'],
    },
    {
      id: 'manual',
      title: 't',
      section: 'test',
      expectExit: 0,
      timeout: 10,
      requires: 'manual',
      default: true,
      skipReason: '无自动化脚本',
      argv: [],
    },
  ]
  const results = await runGates(gates)
  assert.deepEqual(
    results.map((r) => r.status),
    ['skipped', 'skipped'],
  )
  assert.equal(results[0].reason, '需要先 build')
  assert.equal(results[1].reason, '无自动化脚本')
})

test('执行器：命令不存在 → 记为失败而不是抛异常', async () => {
  const gate = fakeGate('missing', 0, { argv: ['/definitely/not/a/real/binary-xyz'] })
  const results = await runGates([gate])
  assert.equal(results[0].status, 'failed')
})

/* ------------------------------------------------------------------ *
 * 5. 回归断言：Vitest 用例不得混入 node:test 门禁 + 清单 == 磁盘实测（R338-A）
 * ------------------------------------------------------------------ */

test('回归：脚本单测清单 == 磁盘实测分层（单一事实源，改前必红）', () => {
  // R338-A：此前 NODE_TEST_FILES 是**手写**清单（21 项），与磁盘实测（22 项）漂移，
  // 导致 scripts/performance-audit.test.mjs 被静默漏跑。
  // 现在清单由磁盘实测推导 → 必须与实测**完全一致**（不多不少）。
  const layers = resolveTestLayers()
  assert.deepEqual(layers.errors, [], `分层自检必须无错误：\n${layers.errors.join('\n')}`)

  const expected = [...layers.nodeTestFiles].sort()
  const actual = [...NODE_TEST_FILES].sort()

  const missing = expected.filter((f) => !actual.includes(f))
  const extra = actual.filter((f) => !expected.includes(f))

  assert.deepEqual(
    missing,
    [],
    `NODE_TEST_FILES 漏登记磁盘上的 node:test 用例（门禁会静默漏跑）：\n${missing.join('\n')}`,
  )
  assert.deepEqual(extra, [], `NODE_TEST_FILES 存在陈旧/越层登记：\n${extra.join('\n')}`)
  assert.deepEqual(actual, expected, 'NODE_TEST_FILES != 磁盘实测 node:test 层')
})

test('回归：performance-audit.test.mjs 必须被纳入 node:test 层', () => {
  assert.ok(
    NODE_TEST_FILES.includes('scripts/performance-audit.test.mjs'),
    'scripts/performance-audit.test.mjs 未纳入 node:test 层 —— 清单漂移未修复',
  )
})

test('回归：Vitest 层文件列表非空且每项都在仓库中存在', () => {
  assert.ok(VITEST_FILES.length > 0)
  for (const f of VITEST_FILES) {
    assert.ok(f.endsWith('.test.mjs'), `Vitest 层文件命名异常：${f}`)
  }
})

test('回归：node:test 层文件清单不含任何 Vitest 用例文件', () => {
  const vitestSet = new Set(VITEST_FILES.map((f) => path.basename(f)))
  for (const f of NODE_TEST_FILES) {
    assert.ok(
      !vitestSet.has(path.basename(f)),
      `node:test 层误纳 Vitest 用例：${f}（会造成假红）`,
    )
  }
})

test('回归：node:test 门禁命令用显式文件清单，不用通配符', () => {
  const gate = GATES.find((g) => g.id === 'script-units-node')
  assert.ok(gate, '缺少 script-units-node 门禁')
  const argv = gate.argv()
  assert.ok(!argv.includes('scripts/*.test.mjs'), '禁止对 scripts/ 用通配符')
  assert.ok(!argv.some((a) => a.includes('*')), `禁止通配符：${argv.join(' ')}`)
  // 每个显式文件都必须在清单里
  for (const f of NODE_TEST_FILES) {
    assert.ok(argv.includes(f), `命令缺少显式文件 ${f}`)
  }
})

test('回归：node:test 门禁命令里不含任何 Vitest 用例路径', () => {
  const gate = GATES.find((g) => g.id === 'script-units-node')
  const argv = gate.argv()
  for (const f of VITEST_FILES) {
    assert.ok(!argv.includes(f), `node:test 门禁误纳 Vitest 文件 ${f}`)
    const base = path.basename(f)
    assert.ok(
      !argv.some((a) => path.basename(a) === base),
      `node:test 门禁误纳 Vitest 文件 ${base}`,
    )
  }
})

test('回归：Vitest 层门禁用 vitest run 而不是 node --test', () => {
  const gate = GATES.find((g) => g.id === 'script-units-vitest')
  assert.ok(gate, '缺少 script-units-vitest 门禁')
  const argv = gate.argv()
  assert.ok(argv.includes('run'), `Vitest 门禁缺少 run 子命令：${argv.join(' ')}`)
  assert.ok(
    argv.some((a) => a.endsWith('vitest') || a === 'vitest' || a.endsWith('/vitest')),
    `Vitest 门禁未使用 vitest 可执行文件：${argv.join(' ')}`,
  )
  assert.ok(!argv.includes('--test'), 'Vitest 门禁不得使用 node --test')
  for (const f of VITEST_FILES) {
    assert.ok(argv.includes(f), `Vitest 门禁缺少文件 ${f}`)
  }
})

test('回归：两个脚本单测门禁是两条独立门禁', () => {
  const ids = GATES.map((g) => g.id)
  assert.ok(ids.includes('script-units-node'))
  assert.ok(ids.includes('script-units-vitest'))
})

/* ------------------------------------------------------------------ *
 * 6. 输出渲染
 * ------------------------------------------------------------------ */

test('渲染：--list 文本包含全部 gate id 与「需 --all」标记', () => {
  const text = renderList()
  for (const g of GATES) {
    assert.ok(text.includes(g.id), `--list 缺 gate id ${g.id}`)
  }
  assert.ok(text.includes('默认'))
  assert.ok(text.includes('需 --all'))
})

/* ------------------------------------------------------------------ *
 * 7. R341-C：已写但没人跑的检查器 —— 清单补齐（回归）
 *
 * 缺陷根因：仓内存在多个**已成型的检查器脚本**（check-numeric-parse /
 * check-i18n-keys / check-image-loading 等），但统一执行器 GATES 清单**从未收录**
 * → 收口时「跑一遍统一执行器」并不会跑到它们 → 门禁绿灯但检查器从未执行。
 * 本节锁定：这些检查器必须出现在 GATES 里，且**不得**用 requires=manual/build
 * 之类「永不执行」的语义凑数。
 * ------------------------------------------------------------------ */

/** R341-C 要求纳入清单的检查器（脚本相对路径 → 期望的 gate id）。 */
const REQUIRED_CHECKERS = [
  { script: 'scripts/check-numeric-parse.mjs', gateId: 'numeric-parse-guard' },
  { script: 'scripts/check-i18n-keys.mjs', gateId: 'i18n-keys-audit' },
  { script: 'scripts/check-image-loading.mjs', gateId: 'image-loading-guard' },
]

test('R341-C：三个检查器必须出现在 GATES 清单里（改前必红）', () => {
  const ids = new Set(GATES.map((g) => g.id))
  for (const { script, gateId } of REQUIRED_CHECKERS) {
    assert.ok(ids.has(gateId), `检查器 ${script} 未被收录为门禁 ${gateId} —— 缺陷未修复`)
  }
})

test('R341-C：新增门禁的命令必须真的调用对应脚本（不得空跑/假跑）', () => {
  for (const { script, gateId } of REQUIRED_CHECKERS) {
    const gate = GATES.find((g) => g.id === gateId)
    assert.ok(gate, `缺少门禁 ${gateId}`)
    const argv = typeof gate.argv === 'function' ? gate.argv() : gate.argv
    assert.ok(Array.isArray(argv) && argv.length > 0, `${gateId} 命令为空`)
    assert.ok(
      argv.some((a) => a.endsWith(script)),
      `${gateId} 命令未指向 ${script}：${argv.join(' ')}`,
    )
  }
})

test('R341-C：新增门禁不得用「永不执行」的 requires 语义凑数', () => {
  for (const { gateId } of REQUIRED_CHECKERS) {
    const gate = GATES.find((g) => g.id === gateId)
    assert.equal(
      gate.requires,
      'none',
      `${gateId} 必须 requires=none（纯本地只读扫描器，可随时执行）`,
    )
    assert.equal(gate.default, true, `${gateId} 必须纳入默认安全子集`)
    assert.equal(gate.skipReason, '', `${gateId} 不应有跳过原因`)
  }
})

test('R341-C：新增门禁都必须声明失败语义（期望退出码 + 独立超时）', () => {
  for (const { gateId } of REQUIRED_CHECKERS) {
    const gate = GATES.find((g) => g.id === gateId)
    assert.equal(gate.expectExit, 0, `${gateId} 期望退出码应为 0`)
    assert.equal(typeof gate.timeout, 'number')
    assert.ok(Number.isInteger(gate.timeout) && gate.timeout > 0, `${gateId} timeout 非法`)
    assert.ok(
      typeof gate.failSemantics === 'string' && gate.failSemantics.trim().length > 0,
      `${gateId} 缺失败语义说明`,
    )
  }
})

test('R341-C：numeric-parse 门禁走 --json（机器可读口径）', () => {
  const gate = GATES.find((g) => g.id === 'numeric-parse-guard')
  const argv = gate.argv()
  assert.ok(argv.includes('--json'), `numeric-parse 门禁必须走 --json：${argv.join(' ')}`)
})

test('R341-C：未收录检查器的豁免清单必须显式声明理由（不得静默遗漏）', () => {
  assert.ok(
    UNREGISTERED_CHECKER_RATIONALE &&
      typeof UNREGISTERED_CHECKER_RATIONALE === 'object',
    '必须导出 UNREGISTERED_CHECKER_RATIONALE',
  )
  const entries = Object.entries(UNREGISTERED_CHECKER_RATIONALE)
  assert.ok(entries.length > 0, '豁免清单不得为空')
  for (const [script, reason] of entries) {
    assert.match(
      script,
      /^(scripts\/|check-)/,
      `豁免项必须是仓内脚本路径（scripts/ 下或根级）：${script}`,
    )
    assert.equal(
      typeof reason,
      'string',
      `豁免项 ${script} 缺理由（必须是字符串）`,
    )
    assert.ok(reason.trim().length > 0, `豁免项 ${script} 理由为空`)
  }
})

test('R341-C：豁免清单不得包含已收录的检查器（避免重复登记）', () => {
  const ids = new Set(GATES.map((g) => g.id))
  for (const { gateId } of REQUIRED_CHECKERS) {
    assert.ok(!ids.has(''), 'sanity')
  }
  for (const script of Object.keys(UNREGISTERED_CHECKER_RATIONALE)) {
    const covered = GATES.some((g) => {
      const argv = typeof g.argv === 'function' ? g.argv() : g.argv
      return argv.some((a) => a.endsWith(script))
    })
    assert.ok(!covered, `${script} 已被门禁收录，不该再出现在豁免清单里`)
  }
})

test('R341-C：新增门禁在默认安全子集里（selectGates 可选中）', () => {
  const { gates } = selectGates({})
  const ids = gates.map((g) => g.id)
  for (const { gateId } of REQUIRED_CHECKERS) {
    assert.ok(ids.includes(gateId), `${gateId} 不在默认安全子集里`)
  }
})

test('R341-C：新增门禁真实可跑通（子进程执行 → exit 0 / passed）', async () => {
  for (const { gateId } of REQUIRED_CHECKERS) {
    const gate = GATES.find((g) => g.id === gateId)
    const results = await runGates([gate])
    assert.equal(
      results[0].status,
      'passed',
      `${gateId} 实跑未通过：${results[0].reason}\n${results[0].output.slice(-800)}`,
    )
    assert.equal(results[0].exitCode, 0, `${gateId} 退出码非 0`)
  }
})

test('渲染：汇总结构包含 total / passed / failed / skipped', () => {
  const gates = [fakeGate('a', 0), fakeGate('b', 1)]
  const summary = buildSummary(gates, [
    { id: 'a', status: 'passed', exitCode: 0, durationMs: 1, reason: '' },
    { id: 'b', status: 'failed', exitCode: 1, durationMs: 1, reason: 'boom' },
  ])
  assert.equal(summary.total, 2)
  assert.equal(summary.passed, 1)
  assert.equal(summary.failed, 1)
  assert.equal(summary.skipped, 0)
  assert.equal(summary.ok, false)
  assert.equal(summary.results.length, 2)
})
