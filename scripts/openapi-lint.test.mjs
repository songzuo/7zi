/**
 * R332-C 自测：scripts/openapi-lint.mjs（R1–R6 语义 lint）
 *
 * 风格沿用 scripts/audit-api-test-coverage.test.mjs：仅 node:test + node:assert/strict，
 * 零新增依赖；所有样本仓库建在系统临时目录（fs.mkdtempSync），
 * **绝不依赖真实 docs/api/openapi.yaml**（R332-A 正在并行改写该文件）。
 *
 * 运行：node --test scripts/openapi-lint.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import {
  RULES,
  parseArgs,
  lintDocument,
  summarize,
  formatHuman,
  formatJson,
} from './openapi-lint.mjs'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'openapi-lint.mjs')

/** 在系统临时目录造一个最小仓库（openapi.yaml + 可选 route 文件）。 */
function makeRepo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r332c-openapi-lint-'))
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content ?? '', 'utf8')
  }
  return dir
}

function rm(dir) {
  fs.rmSync(dir, { recursive: true, force: true })
}

/** 运行 CLI，返回 { code, stdout, stderr }。 */
function runCli(args, cwd) {
  try {
    const out = execFileSync(process.execPath, [SCRIPT, ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { code: 0, stdout: out, stderr: '' }
  } catch (e) {
    return { code: e.status ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' }
  }
}

/** 规则命中计数：返回 { rule: count }。 */
function counts(violations) {
  const out = {}
  for (const v of violations) out[v.rule] = (out[v.rule] ?? 0) + 1
  return out
}

// ---------------------------------------------------------------------------
// 样本 YAML 片段
// ---------------------------------------------------------------------------

/** 合法基线：一个路径、一个 operation、六项元数据齐备。 */
const VALID_DOC = `openapi: 3.0.3
info:
  title: fixture
  version: '1.0.0'
paths:
  /health:
    get:
      operationId: getHealth
      summary: 健康检查
      tags:
        - Health
      responses:
        '200':
          description: OK
`

/** R1 命中：responses."401" 被写成 { "401": {...} } 嵌套重复键。 */
const R1_BAD_DOC = `openapi: 3.0.3
info:
  title: fixture
  version: '1.0.0'
paths:
  /health:
    get:
      operationId: getHealth
      summary: 健康检查
      tags:
        - Health
      responses:
        '401':
          '401':
            description: Unauthorized
`

/** R2 命中：paths 下同一路径被定义两次。 */
const R2_BAD_DOC = `openapi: 3.0.3
info:
  title: fixture
  version: '1.0.0'
paths:
  /health:
    get:
      operationId: getHealth
      summary: 健康检查
      tags:
        - Health
      responses:
        '200':
          description: OK
  /health:
    post:
      operationId: postHealth
      summary: 健康检查提交
      tags:
        - Health
      responses:
        '200':
          description: OK
`

/** R3 命中：两个 operation 共用同一个 operationId。 */
const R3_BAD_DOC = `openapi: 3.0.3
info:
  title: fixture
  version: '1.0.0'
paths:
  /a:
    get:
      operationId: dupId
      summary: A
      tags:
        - Alpha
      responses:
        '200':
          description: OK
  /b:
    get:
      operationId: dupId
      summary: B
      tags:
        - Alpha
      responses:
        '200':
          description: OK
`

/** R4 命中：x-source 指向不存在的 route 文件。 */
const R4_BAD_DOC = `openapi: 3.0.3
info:
  title: fixture
  version: '1.0.0'
paths:
  /a:
    get:
      operationId: getA
      summary: A
      tags:
        - Alpha
      x-source: src/app/api/does-not-exist/route.ts
      responses:
        '200':
          description: OK
`

/** R5 命中：路径模板 {id} 没有对应的 parameters[in=path]。 */
const R5_BAD_DOC = `openapi: 3.0.3
info:
  title: fixture
  version: '1.0.0'
paths:
  /items/{id}:
    get:
      operationId: getItem
      summary: 获取条目
      tags:
        - Items
      responses:
        '200':
          description: OK
`

/** R6 命中：tags 退化为 Misc / summary 缺失。 */
const R6_BAD_DOC = `openapi: 3.0.3
info:
  title: fixture
  version: '1.0.0'
paths:
  /a:
    get:
      operationId: getA
      tags:
        - Misc
      responses:
        '200':
          description: OK
`

/** R6 命中（缺 tags）。 */
const R6_NO_TAGS_DOC = `openapi: 3.0.3
info:
  title: fixture
  version: '1.0.0'
paths:
  /a:
    get:
      operationId: getA
      summary: A
      responses:
        '200':
          description: OK
`

/** R5 不命中样本：路径参数与 parameters[in=path] 双向一致。 */
const R5_GOOD_DOC = `openapi: 3.0.3
info:
  title: fixture
  version: '1.0.0'
paths:
  /items/{id}:
    get:
      operationId: getItem
      summary: 获取条目
      tags:
        - Items
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
      responses:
        '200':
          description: OK
`

// ---------------------------------------------------------------------------
// 常量与参数解析
// ---------------------------------------------------------------------------

test('R332-C: RULES 常量覆盖 R1–R7 七条规则且各有说明', () => {
  const keys = Object.keys(RULES)
  // R334-A：R7 规则落地后，规则集由 6 条扩为 7 条（断言随之更新，用例本身保留）
  assert.deepEqual(keys, ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'])
  for (const k of keys) {
    assert.equal(typeof RULES[k], 'string')
    assert.ok(RULES[k].length > 5, `${k} 规则说明过短`)
  }
})

test('R332-C: parseArgs 支持 --json / --strict / --root / 位置参数', () => {
  assert.equal(parseArgs([]).json, false)
  assert.equal(parseArgs([]).strict, false)
  assert.equal(parseArgs(['--json']).json, true)
  assert.equal(parseArgs(['--strict']).strict, true)
  assert.ok(parseArgs(['--root', '/tmp/x']).root.endsWith('/tmp/x'))
  assert.ok(parseArgs(['--root=/tmp/y']).root.endsWith('/tmp/y'))
  assert.equal(parseArgs(['docs/api/openapi.yaml']).file, 'docs/api/openapi.yaml')
  assert.throws(() => parseArgs(['--bogus']))
  assert.throws(() => parseArgs(['--root']))
  assert.throws(() => parseArgs(['a.yaml', 'b.yaml']))
})

// ---------------------------------------------------------------------------
// R1
// ---------------------------------------------------------------------------

test('R332-C: R1 命中 —— responses.<code> 出现 { "<code>": {...} } 嵌套', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': R1_BAD_DOC })
  try {
    const r = lintDocument(
      { paths: { '/health': { get: { responses: { '401': { '401': { description: 'Unauthorized' } } } } } } },
      { root }
    )
    const c = counts(r.violations)
    assert.equal(c.R1, 1)
    const v = r.violations.find((x) => x.rule === 'R1')
    assert.equal(v.severity, 'error')
    assert.equal(v.code, '401')
    assert.match(v.message, /嵌套重复键/)
  } finally { rm(root) }
})

test('R332-C: R1 不命中 —— 合法 Response Object（description / 顶层 $ref）均通过', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': VALID_DOC })
  try {
    const r = lintDocument(
      {
        paths: {
          '/a': {
            get: {
              responses: {
                '200': { description: 'OK' },
                '404': { $ref: '#/components/responses/NotFound' },
              },
            },
          },
        },
      },
      { root }
    )
    assert.equal(counts(r.violations).R1, undefined)
    // 缺少 description（非嵌套形态）也必须被 R1 抓到
    const r2 = lintDocument({ paths: { '/a': { get: { responses: { '200': { content: {} } } } } } }, { root })
    assert.equal(counts(r2.violations).R1, 1)
  } finally { rm(root) }
})

// ---------------------------------------------------------------------------
// R2
// ---------------------------------------------------------------------------

test('R332-C: R2 命中 —— paths 下同一路径重复定义', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': R2_BAD_DOC })
  try {
    const r = runCli(['--json', '--root', root, 'docs/api/openapi.yaml'])
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}：${r.stdout}${r.stderr}`)
    const j = JSON.parse(r.stdout)
    assert.ok(j.summary.R2.total > 0, `期望 R2 有判定，实际 ${JSON.stringify(j.summary)}`)
    assert.equal(j.summary.R2.error > 0, true)
  } finally { rm(root) }
})

test('R332-C: R2 不命中 —— 路径唯一时无 R2 违规', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': VALID_DOC })
  try {
    const r = runCli(['--json', '--root', root, 'docs/api/openapi.yaml'])
    const j = JSON.parse(r.stdout)
    assert.equal(j.summary.R2.total, 0)
    assert.equal(j.violations.filter((v) => v.rule === 'R2').length, 0)
  } finally { rm(root) }
})

// ---------------------------------------------------------------------------
// R3
// ---------------------------------------------------------------------------

test('R332-C: R3 命中 —— operationId 重复（error）', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': R3_BAD_DOC })
  try {
    const r = lintDocument(
      {
        paths: {
          '/a': { get: { operationId: 'dup', summary: 'A', tags: ['Alpha'], responses: {} } },
          '/b': { get: { operationId: 'dup', summary: 'B', tags: ['Alpha'], responses: {} } },
        },
      },
      { root }
    )
    const c = counts(r.violations)
    assert.equal(c.R3, 1)
    const v = r.violations.find((x) => x.rule === 'R3')
    assert.equal(v.severity, 'error')
    assert.equal(v.operationId, 'dup')
  } finally { rm(root) }
})

test('R332-C: R3 不命中 —— operationId 唯一；缺失记为 warning（不阻断非 strict 模式）', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': VALID_DOC })
  try {
    const ok = lintDocument(
      { paths: { '/a': { get: { operationId: 'unique', summary: 'A', tags: ['Alpha'], responses: {} } } } },
      { root }
    )
    assert.equal(counts(ok.violations).R3, undefined)

    const missing = lintDocument({ paths: { '/a': { get: { summary: 'A', tags: ['Alpha'], responses: {} } } } }, { root })
    const v = missing.violations.find((x) => x.rule === 'R3')
    assert.ok(v)
    assert.equal(v.severity, 'warning')
  } finally { rm(root) }
})

// ---------------------------------------------------------------------------
// R4
// ---------------------------------------------------------------------------

test('R332-C: R4 命中 —— x-source 指向不存在的 route 文件（warning）', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': R4_BAD_DOC })
  try {
    const r = lintDocument(
      {
        paths: {
          '/a': {
            get: {
              operationId: 'getA',
              summary: 'A',
              tags: ['Alpha'],
              'x-source': 'src/app/api/does-not-exist/route.ts',
              responses: {},
            },
          },
        },
      },
      { root }
    )
    const v = r.violations.find((x) => x.rule === 'R4')
    assert.ok(v, '应报出 R4')
    assert.equal(v.severity, 'warning')
    assert.match(v.message, /does-not-exist/)
  } finally { rm(root) }
})

test('R332-C: R4 不命中 —— x-source 指向真实存在的 route 文件', () => {
  const root = makeRepo({
    'docs/api/openapi.yaml': VALID_DOC,
    'src/app/api/a/route.ts': 'export async function GET() { return Response.json({}); }\n',
  })
  try {
    const r = lintDocument(
      {
        paths: {
          '/a': {
            get: {
              operationId: 'getA',
              summary: 'A',
              tags: ['Alpha'],
              'x-source': 'src/app/api/a/route.ts',
              responses: {},
            },
          },
        },
      },
      { root }
    )
    assert.equal(counts(r.violations).R4, undefined)
  } finally { rm(root) }
})

// ---------------------------------------------------------------------------
// R5
// ---------------------------------------------------------------------------

test('R332-C: R5 命中 —— 路径模板 {id} 缺少 parameters[in=path] 条目', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': R5_BAD_DOC })
  try {
    const r = lintDocument(
      { paths: { '/items/{id}': { get: { operationId: 'g', summary: 's', tags: ['Items'], responses: {} } } } },
      { root }
    )
    const v = r.violations.find((x) => x.rule === 'R5')
    assert.ok(v, '应报出 R5')
    assert.equal(v.severity, 'error')
    assert.equal(v.param, 'id')
  } finally { rm(root) }
})

test('R332-C: R5 命中 —— parameters[in=path] 有多余项（反向不一致）同样报错', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': VALID_DOC })
  try {
    const r = lintDocument(
      {
        paths: {
          '/items': {
            get: {
              operationId: 'g',
              summary: 's',
              tags: ['Items'],
              parameters: [{ name: 'id', in: 'path', required: true }],
              responses: {},
            },
          },
        },
      },
      { root }
    )
    const v = r.violations.find((x) => x.rule === 'R5')
    assert.ok(v, '应报出 R5')
    assert.equal(v.param, 'id')
  } finally { rm(root) }
})

test('R332-C: R5 不命中 —— 路径参数与 parameters[in=path] 双向一致', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': R5_GOOD_DOC })
  try {
    const r = lintDocument(
      {
        paths: {
          '/items/{id}': {
            get: {
              operationId: 'g',
              summary: 's',
              tags: ['Items'],
              parameters: [{ name: 'id', in: 'path', required: true }],
              responses: {},
            },
          },
        },
      },
      { root }
    )
    assert.equal(counts(r.violations).R5, undefined)
  } finally { rm(root) }
})

// ---------------------------------------------------------------------------
// R6
// ---------------------------------------------------------------------------

test('R332-C: R6 命中 —— tags 退化为 Misc 且缺少 summary', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': R6_BAD_DOC })
  try {
    const r = lintDocument(
      { paths: { '/a': { get: { operationId: 'g', tags: ['Misc'], responses: {} } } } },
      { root }
    )
    const c = counts(r.violations)
    assert.equal(c.R6, 2, `期望 R6 两条（Misc + 缺 summary），实际 ${c.R6}`)
    assert.ok(r.violations.some((v) => v.rule === 'R6' && /Misc/.test(v.message)))
    assert.ok(r.violations.some((v) => v.rule === 'R6' && /summary/.test(v.message)))
    assert.ok(r.violations.every((v) => v.rule === 'R6' && v.severity === 'error'))
  } finally { rm(root) }
})

test('R332-C: R6 命中 —— 缺少 tags', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': R6_NO_TAGS_DOC })
  try {
    const r = lintDocument(
      { paths: { '/a': { get: { operationId: 'g', summary: 'A', responses: {} } } } },
      { root }
    )
    const v = r.violations.find((x) => x.rule === 'R6')
    assert.ok(v)
    assert.match(v.message, /tags/)
  } finally { rm(root) }
})

test('R332-C: R6 不命中 —— tags 与 summary 齐备且非 Misc', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': VALID_DOC })
  try {
    const r = lintDocument(
      { paths: { '/a': { get: { operationId: 'g', summary: 'A', tags: ['Alpha'], responses: {} } } } },
      { root }
    )
    assert.equal(counts(r.violations).R6, undefined)
  } finally { rm(root) }
})

// ---------------------------------------------------------------------------
// 汇总与输出格式
// ---------------------------------------------------------------------------

test('R332-C: summarize 对 R1–R7 七条规则都给出判定（零违规也必须有键）', () => {
  const s = summarize([])
  assert.deepEqual(Object.keys(s).sort(), ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'])
  for (const k of Object.keys(s)) {
    assert.deepEqual(s[k], { error: 0, warning: 0, total: 0 })
  }
})

test('R332-C: formatHuman / formatJson 输出含七条规则判定与违规明细', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': R1_BAD_DOC })
  try {
    const res = {
      file: path.join(root, 'docs/api/openapi.yaml'),
      stats: { paths: 1, operations: 1, responses: 1 },
      violations: [
        { rule: 'R1', severity: 'error', message: 'responses."401" 非法：嵌套重复键', where: 'GET /health' },
      ],
      byRule: summarize([
        { rule: 'R1', severity: 'error' },
      ]),
    }
    const h = formatHuman(res)
    for (const k of Object.keys(RULES)) assert.match(h, new RegExp(k))
    assert.match(h, /违规明细/)
    assert.match(h, /responses\."401" 非法/)

    const j = JSON.parse(formatJson(res))
    assert.equal(j.ok, false)
    assert.equal(j.violations.length, 1)
    assert.deepEqual(Object.keys(j.rules).sort(), ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'])
    assert.ok(j.summary.R1)
  } finally { rm(root) }
})

// ---------------------------------------------------------------------------
// CLI 退出码
// ---------------------------------------------------------------------------

test('R332-C: CLI 合法样本 → exit 0，--json 可解析且 R1–R7 均有判定', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': VALID_DOC })
  try {
    const r = runCli(['--json', '--root', root, 'docs/api/openapi.yaml'])
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}：${r.stdout}${r.stderr}`)
    const j = JSON.parse(r.stdout)
    assert.deepEqual(Object.keys(j.summary).sort(), ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'])
    assert.equal(j.ok, true)
    assert.equal(j.stats.paths, 1)
    assert.equal(j.stats.operations, 1)
  } finally { rm(root) }
})

test('R332-C: CLI 违规样本 → exit 1（负向用例：脚本必须报错而不是放行）', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': R1_BAD_DOC })
  try {
    const r = runCli(['--root', root, 'docs/api/openapi.yaml'])
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}：${r.stdout}${r.stderr}`)
    assert.match(r.stdout, /R1/)
  } finally { rm(root) }
})

test('R332-C: CLI --strict 把 warning 升级为失败（无 --strict 时 warning 不阻断）', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': R4_BAD_DOC })
  try {
    const lax = runCli(['--root', root, 'docs/api/openapi.yaml'])
    assert.equal(lax.code, 0, `期望 exit 0，实际 ${lax.code}：${lax.stdout}${lax.stderr}`)
    const strict = runCli(['--strict', '--root', root, 'docs/api/openapi.yaml'])
    assert.equal(strict.code, 1, `期望 exit 1，实际 ${strict.code}：${strict.stdout}${strict.stderr}`)
  } finally { rm(root) }
})

test('R332-C: CLI 文件不存在 → exit 2（负向用例）', () => {
  const root = makeRepo({ 'README.md': 'x' })
  try {
    const r = runCli(['--root', root, 'docs/api/openapi.yaml'])
    assert.equal(r.code, 2, `期望 exit 2，实际 ${r.code}：${r.stdout}${r.stderr}`)
    const j = runCli(['--json', '--root', root, 'docs/api/openapi.yaml'])
    assert.equal(j.code, 2)
    const parsed = JSON.parse(j.stdout)
    assert.equal(parsed.error, 'file-not-found')
  } finally { rm(root) }
})

test('R332-C: CLI 未知参数 → exit 2（负向用例）', () => {
  assert.equal(runCli(['--bogus'], process.cwd()).code, 2)
})

// ---------------------------------------------------------------------------
// R7（R334-A 落地）：paths 子树中所有 $ref 目标必须真实存在
// ---------------------------------------------------------------------------

/** R7 命中：paths 里的 $ref 指向不存在的 components.responses.NotFound。 */
const R7_BAD_DOC = `openapi: 3.0.3
info:
  title: fixture
  version: '1.0.0'
paths:
  /health:
    get:
      operationId: getHealth
      summary: 健康检查
      tags:
        - Health
      responses:
        '200':
          description: OK
        '404':
          $ref: '#/components/responses/NotFound'
components:
  responses:
    BadRequest:
      description: Bad Request
`

/** R7 不命中：所有 $ref 目标都真实存在。 */
const R7_GOOD_DOC = `openapi: 3.0.3
info:
  title: fixture
  version: '1.0.0'
paths:
  /health:
    get:
      operationId: getHealth
      summary: 健康检查
      tags:
        - Health
      responses:
        '200':
          description: OK
        '404':
          $ref: '#/components/responses/NotFound'
components:
  responses:
    NotFound:
      description: Not Found
`

test('R334-A: R7 命中 —— paths 中的 $ref 目标不存在（error 级，含 $ref 与 where）', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': R7_BAD_DOC })
  try {
    const r = runCli(['--root', root, 'docs/api/openapi.yaml'])
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}：${r.stdout}${r.stderr}`)
    assert.match(r.stdout, /R7/)
    // 消息必须同时含 $ref 字符串与 where 定位路径
    assert.match(r.stdout, /#\/components\/responses\/NotFound/)
    assert.match(r.stdout, /paths\.\/health\.get\.responses\.404/)
  } finally { rm(root) }
})

test('R334-A: R7 不命中 —— 所有 $ref 目标真实存在时无 R7 违规', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': R7_GOOD_DOC })
  try {
    const r = runCli(['--root', root, 'docs/api/openapi.yaml'])
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}：${r.stdout}${r.stderr}`)
    assert.match(r.stdout, /✅ R7/)
  } finally { rm(root) }
})

test('R334-A: R7 —— 违规记录含 rule=R7 / severity=error / ref / where 四个字段', () => {
  const root = makeRepo({ 'docs/api/openapi.yaml': R7_BAD_DOC })
  try {
    const j = JSON.parse(runCli(['--json', '--root', root, 'docs/api/openapi.yaml']).stdout)
    assert.equal(j.ok, false)
    const r7 = j.violations.filter((v) => v.rule === 'R7')
    assert.equal(r7.length, 1)
    assert.equal(r7[0].severity, 'error')
    assert.equal(r7[0].ref, '#/components/responses/NotFound')
    assert.equal(r7[0].where, 'paths./health.get.responses.404')
    assert.equal(j.summary.R7.error, 1)
    assert.equal(j.summary.R7.total, 1)
  } finally { rm(root) }
})

test('R334-A: R7 —— 本仓真实 docs/api/openapi.yaml 全绿（error 0 / warning 0）', () => {
  const r = runCli(['--json', '--root', path.join(path.dirname(fileURLToPath(import.meta.url)), '..')])
  assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}：${r.stdout}${r.stderr}`)
  const j = JSON.parse(r.stdout)
  assert.equal(j.summary.R7.error, 0)
  assert.equal(j.summary.R7.warning, 0)
  // 七条规则键齐全
  assert.deepEqual(Object.keys(j.summary).sort(), ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'])
})
