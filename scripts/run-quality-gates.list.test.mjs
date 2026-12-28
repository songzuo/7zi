#!/usr/bin/env node
/**
 * run-quality-gates.list.test.mjs — 「脚本单测清单 == 磁盘实测分层」回归测试（R338-A）
 *
 * 运行：node --test scripts/run-quality-gates.list.test.mjs
 * 零新增依赖：仅 node:test / node:assert/strict / node 内置模块。
 *
 * 背景（缺陷根因）：
 *   `scripts/run-quality-gates.mjs` 此前维护了一份**手写**的 NODE_TEST_FILES 清单（21 项），
 *   而 `scripts/ci/run-script-tests.cjs` 维护了另一份**磁盘实测**清单 —— 两份事实源必然漂移。
 *   R337-A 新建 `scripts/performance-audit.test.mjs` 后，手写清单没跟上 →
 *   `script-units-node` 门禁**静默漏跑**该用例（门禁绿了，但用例没跑）。
 *
 * 本文件锁定三条不变量（改前必红）：
 *   1. NODE_TEST_FILES == 磁盘实测分层（node:test 层）——不多不少；
 *   2. VITEST_FILES == 磁盘实测分层（Vitest 层）——不多不少；
 *   3. **动态性**：磁盘新增一个 node:test 用例后，门禁命令**自动**纳入它，
 *      无需任何手写登记（这是"漏跑不可能发生"的直接证明）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  GATES,
  NODE_TEST_FILES,
  VITEST_FILES,
  resolveTestLayers,
  renderList,
} from './run-quality-gates.mjs'
import scriptTestLayers from './ci/run-script-tests.cjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

/* ------------------------------------------------------------------ *
 * 0. R341-C：已写但没人跑的检查器 —— 清单补齐
 * ------------------------------------------------------------------ */

test('R341-C：三个已写检查器都被收录为可执行门禁（改前必红）', () => {
  const required = [
    { script: 'scripts/check-numeric-parse.mjs', gateId: 'numeric-parse-guard' },
    { script: 'scripts/check-i18n-keys.mjs', gateId: 'i18n-keys-audit' },
    { script: 'scripts/check-image-loading.mjs', gateId: 'image-loading-guard' },
  ]
  for (const { script, gateId } of required) {
    const gate = GATES.find((g) => g.id === gateId)
    assert.ok(gate, `${script} 未被收录为门禁 ${gateId} —— 缺陷未修复`)
    const argv = typeof gate.argv === 'function' ? gate.argv() : gate.argv
    assert.ok(argv.some((a) => a.endsWith(script)), `${gateId} 命令未指向 ${script}`)
    assert.equal(gate.requires, 'none', `${gateId} 必须 requires=none`)
    assert.equal(gate.default, true, `${gateId} 必须默认纳入`)
  }
})

test('R341-C：--list 文本包含新增门禁 id', () => {
  const text = renderList()
  for (const id of ['numeric-parse-guard', 'i18n-keys-audit', 'image-loading-guard']) {
    assert.ok(text.includes(id), `--list 缺新增门禁 ${id}`)
  }
})

/* ------------------------------------------------------------------ *
 * 1. 清单 == 磁盘实测分层（核心回归断言）
 * ------------------------------------------------------------------ */

test('回归：NODE_TEST_FILES 与磁盘实测的 node:test 层完全一致（不多不少）', () => {
  const layers = resolveTestLayers(ROOT)
  assert.deepEqual(
    layers.errors,
    [],
    `分层自检必须无错误，否则无法断言清单一致性：\n${layers.errors.join('\n')}`,
  )

  const expected = [...layers.nodeTestFiles].sort()
  const actual = [...NODE_TEST_FILES].sort()

  const missing = expected.filter((f) => !actual.includes(f))
  const extra = actual.filter((f) => !expected.includes(f))

  assert.deepEqual(
    missing,
    [],
    `NODE_TEST_FILES 漏登记了磁盘上存在的 node:test 用例（门禁会静默漏跑）：\n${missing.join('\n')}`,
  )
  assert.deepEqual(
    extra,
    [],
    `NODE_TEST_FILES 登记了磁盘上不存在 / 不属于 node:test 层的文件（陈旧登记）：\n${extra.join('\n')}`,
  )
  assert.deepEqual(actual, expected, 'NODE_TEST_FILES != 磁盘实测 node:test 层')
})

test('回归：VITEST_FILES 与磁盘实测的 Vitest 层完全一致（不多不少）', () => {
  const layers = resolveTestLayers(ROOT)
  const expected = [...layers.vitestFiles].sort()
  const actual = [...VITEST_FILES].sort()

  const missing = expected.filter((f) => !actual.includes(f))
  const extra = actual.filter((f) => !expected.includes(f))

  assert.deepEqual(missing, [], `VITEST_FILES 漏登记：\n${missing.join('\n')}`)
  assert.deepEqual(extra, [], `VITEST_FILES 多登记：\n${extra.join('\n')}`)
  assert.deepEqual(actual, expected)
})

test('回归：本次修复的目标用例 performance-audit.test.mjs 已在 node:test 层内', () => {
  // 修复前手写清单缺这一项 → 本断言在修复前必然失败（回归有效性证明）
  assert.ok(
    NODE_TEST_FILES.includes('scripts/performance-audit.test.mjs'),
    'scripts/performance-audit.test.mjs 未纳入 node:test 层 —— 清单漂移未修复',
  )
})

test('回归：node:test 门禁命令包含全部实测 node:test 用例，且不含 Vitest 用例', () => {
  const gate = GATES.find((g) => g.id === 'script-units-node')
  assert.ok(gate, '缺少 script-units-node 门禁')
  const argv = gate.argv()
  const layers = resolveTestLayers(ROOT)

  for (const f of layers.nodeTestFiles) {
    assert.ok(argv.includes(f), `node:test 门禁命令漏了 ${f}`)
  }
  for (const f of layers.vitestFiles) {
    assert.ok(!argv.includes(f), `node:test 门禁误纳 Vitest 用例 ${f}`)
    const base = path.basename(f)
    assert.ok(
      !argv.some((a) => path.basename(a) === base),
      `node:test 门禁误纳 Vitest 用例 ${base}`,
    )
  }
  assert.ok(!argv.some((a) => a.includes('*')), `禁止通配符：${argv.join(' ')}`)
})

test('回归：Vitest 门禁命令包含全部实测 Vitest 用例', () => {
  const gate = GATES.find((g) => g.id === 'script-units-vitest')
  assert.ok(gate, '缺少 script-units-vitest 门禁')
  const argv = gate.argv()
  for (const f of resolveTestLayers(ROOT).vitestFiles) {
    assert.ok(argv.includes(f), `Vitest 门禁命令漏了 ${f}`)
  }
})

/* ------------------------------------------------------------------ *
 * 2. 单一事实源：两份实现不得分叉
 * ------------------------------------------------------------------ */

test('单一事实源：run-quality-gates.mjs 复用的是 run-script-tests.cjs 的实现', () => {
  // 两处对同一文件必须给出相同分层结论
  const sample = 'scripts/performance-audit.test.mjs'
  assert.equal(
    scriptTestLayers.classify(sample, ROOT),
    resolveTestLayers(ROOT).layer[sample],
    '两处分层结论不一致 —— 事实源已分叉',
  )
  assert.equal(typeof scriptTestLayers.selfCheck, 'function')
  assert.equal(typeof scriptTestLayers.discover, 'function')
})

test('单一事实源：discover() 能发现磁盘上全部测试文件', () => {
  const found = scriptTestLayers.discover(ROOT)
  for (const f of found) {
    assert.ok(fs.existsSync(path.join(ROOT, f)), `discover 返回了不存在的文件：${f}`)
  }
  // 已知必须被发现的两类
  assert.ok(found.includes('scripts/performance-audit.test.mjs'))
  assert.ok(found.includes('scripts/gen-env-doc-table.test.mjs'))
  assert.ok(found.includes('scripts/ci/gate-registry-check.test.cjs'))
})

/* ------------------------------------------------------------------ *
 * 3. 动态性证明：新增未登记用例会被自动纳入
 * ------------------------------------------------------------------ */

/**
 * 在一个**临时仓库副本**里造一个"从未被任何清单登记过"的 node:test 用例，
 * 然后验证 resolveTestLayers / 门禁 argv 会自动把它纳入。
 *
 * 用临时目录而不是真实仓库，是为了不动工作区（工作区有其他 worker 的在制品）。
 */
test('动态性：磁盘新增未登记的 node:test 用例 → 门禁自动纳入（无需手写登记）', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'r338a-list-'))
  try {
    // 造最小仓库结构：scripts/ + scripts/ci/
    fs.mkdirSync(path.join(tmpRoot, 'scripts', 'ci'), { recursive: true })

    // 既有 node:test 用例
    fs.writeFileSync(
      path.join(tmpRoot, 'scripts', 'existing.test.mjs'),
      "import test from 'node:test'\nimport assert from 'node:assert/strict'\ntest('ok', () => assert.ok(true))\n",
      'utf8',
    )
    // 既有 Vitest 用例
    fs.writeFileSync(
      path.join(tmpRoot, 'scripts', 'vitest-one.test.mjs'),
      "import { describe, it, expect } from 'vitest'\ndescribe('x', () => { it('y', () => expect(1).toBe(1)) })\n",
      'utf8',
    )
    // ci 层 .cjs 用例
    fs.writeFileSync(
      path.join(tmpRoot, 'scripts', 'ci', 'ci-one.test.cjs'),
      "const test = require('node:test')\nconst assert = require('node:assert/strict')\ntest('ok', () => assert.ok(true))\n",
      'utf8',
    )

    const before = scriptTestLayers.selfCheck(tmpRoot)
    assert.equal(before.ok, true, `临时仓库自检应通过：${before.errors.join('\n')}`)
    assert.deepEqual(before.nodeTestFiles, [
      'scripts/ci/ci-one.test.cjs',
      'scripts/existing.test.mjs',
    ])
    assert.deepEqual(before.vitestFiles, ['scripts/vitest-one.test.mjs'])

    // 👉 关键：新增一个**从未登记过**的 node:test 用例
    fs.writeFileSync(
      path.join(tmpRoot, 'scripts', 'brand-new-unregistered.test.mjs'),
      "import test from 'node:test'\nimport assert from 'node:assert/strict'\ntest('brand new', () => assert.ok(true))\n",
      'utf8',
    )

    const after = scriptTestLayers.selfCheck(tmpRoot)
    assert.equal(after.ok, true, `新增后自检仍应通过：${after.errors.join('\n')}`)
    assert.ok(
      after.nodeTestFiles.includes('scripts/brand-new-unregistered.test.mjs'),
      '新增的未登记用例没有被自动纳入 node:test 层 —— 缺陷未修复',
    )
    assert.equal(after.nodeTestFiles.length, before.nodeTestFiles.length + 1)

    // resolveTestLayers 同样自动纳入（run-quality-gates.mjs 走的就是这条路径）
    const layers = resolveTestLayers(tmpRoot)
    assert.ok(
      layers.nodeTestFiles.includes('scripts/brand-new-unregistered.test.mjs'),
      'resolveTestLayers 未自动纳入新增用例',
    )
    assert.deepEqual(layers.errors, [])
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
})

test('动态性：新增 Vitest 用例不会被 node:test 层误纳', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'r338a-vitest-'))
  try {
    fs.mkdirSync(path.join(tmpRoot, 'scripts', 'ci'), { recursive: true })
    fs.writeFileSync(
      path.join(tmpRoot, 'scripts', 'a.test.mjs'),
      "import test from 'node:test'\ntest('ok', () => {})\n",
      'utf8',
    )
    fs.writeFileSync(
      path.join(tmpRoot, 'scripts', 'new-vitest.test.mjs'),
      "import { describe, it, expect } from 'vitest'\ndescribe('x', () => { it('y', () => expect(1).toBe(1)) })\n",
      'utf8',
    )
    const res = scriptTestLayers.selfCheck(tmpRoot)
    assert.equal(res.ok, true, res.errors.join('\n'))
    assert.deepEqual(res.nodeTestFiles, ['scripts/a.test.mjs'])
    assert.deepEqual(res.vitestFiles, ['scripts/new-vitest.test.mjs'])
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
})

test('动态性：无法判定归属层的文件 → 自检报错（不让漏跑变沉默）', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'r338a-unknown-'))
  try {
    fs.mkdirSync(path.join(tmpRoot, 'scripts', 'ci'), { recursive: true })
    fs.writeFileSync(
      path.join(tmpRoot, 'scripts', 'a.test.mjs'),
      "import test from 'node:test'\ntest('ok', () => {})\n",
      'utf8',
    )
    // 既不 import node:test 也不 import vitest
    fs.writeFileSync(
      path.join(tmpRoot, 'scripts', 'mystery.test.mjs'),
      "export const noop = () => {}\n",
      'utf8',
    )
    const res = scriptTestLayers.selfCheck(tmpRoot)
    assert.equal(res.ok, false, '无法判定的文件必须让自检失败')
    assert.ok(
      res.errors.some((e) => e.includes('mystery.test.mjs')),
      `错误信息应点名 mystery.test.mjs：${res.errors.join('\n')}`,
    )
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
})

test('动态性：mixed（同时用两套 API）的文件 → 自检报错', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'r338a-mixed-'))
  try {
    fs.mkdirSync(path.join(tmpRoot, 'scripts', 'ci'), { recursive: true })
    fs.writeFileSync(
      path.join(tmpRoot, 'scripts', 'a.test.mjs'),
      "import test from 'node:test'\ntest('ok', () => {})\n",
      'utf8',
    )
    fs.writeFileSync(
      path.join(tmpRoot, 'scripts', 'mixed.test.mjs'),
      "import test from 'node:test'\nimport { expect } from 'vitest'\ntest('ok', () => { expect(1).toBe(1) })\n",
      'utf8',
    )
    const res = scriptTestLayers.selfCheck(tmpRoot)
    assert.equal(res.ok, false, 'mixed 文件必须让自检失败')
    assert.ok(res.errors.some((e) => e.includes('mixed.test.mjs')))
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
})
