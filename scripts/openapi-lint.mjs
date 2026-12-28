#!/usr/bin/env node
/**
 * scripts/openapi-lint.mjs — OpenAPI 语义 lint（R332-C）
 *
 * 定位：`docs/api/openapi.yaml` 能被 YAML 解析 ≠ 契约正确。
 * 本脚本做**语义层**检查，把「结构损坏 / 元数据漂移」在 CI 里拦住。
 *
 * 用法：
 *   node scripts/openapi-lint.mjs                    # 人类可读报告，有违规 exit 1
 *   node scripts/openapi-lint.mjs path/to/x.yaml     # 指定文件
 *   node scripts/openapi-lint.mjs --json             # 结构化 JSON 输出
 *   node scripts/openapi-lint.mjs --strict           # warning 也升级为失败
 *
 * 规则（R1–R6）：
 *   R1 responses.<code> 必须是合法 Response Object（含 description 或顶层 $ref），
 *      不得出现 { "<code>": {...} } 嵌套重复键。
 *   R2 paths 下同一路径不得重复定义（YAML 重复键 / 重复 path 段）。
 *   R3 operationId 全局唯一（缺失也记为 warning）。
 *   R4 x-source 指向的 route.ts 文件必须真实存在。
 *   R5 路径模板参数 {xxx} 必须有同名 in: path 的 parameter（双向一致）。
 *   R6 每个 operation 必须有非空 tags 与 summary，且 tags 不得退化为 Misc。
 *   R7 paths 中出现的所有 $ref（#/components/responses/*、#/components/schemas/* 等）
 *      目标必须在 components 中真实存在（缺失 = error）。
 *
 * 铁律：本脚本**只读**，绝不写回 docs/api/openapi.yaml。
 */
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname, resolve, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..')
const DEFAULT_FILE = join(REPO_ROOT, 'docs', 'api', 'openapi.yaml')

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options']

export const RULES = {
  R1: 'responses.<code> 必须是合法 Response Object（description 或顶层 $ref），禁止 { "<code>": {...} } 嵌套',
  R2: 'paths 下同一路径不得重复定义',
  R3: 'operationId 全局唯一',
  R4: 'x-source 指向的 route 文件必须真实存在',
  R5: '路径模板参数 {xxx} 与 parameters[in=path] 必须一一对应',
  R6: '每个 operation 必须有非空 tags 与 summary，且 tags 不得退化为 Misc',
  R7: 'paths 中出现的所有 $ref 目标必须在 components 中真实存在',
}

export function parseArgs(argv) {
  const opts = { file: null, json: false, strict: false, root: REPO_ROOT }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--json') opts.json = true
    else if (arg === '--strict') opts.strict = true
    else if (arg === '--root') {
      const next = argv[i + 1]
      if (!next) throw new Error('--root 缺少路径参数')
      opts.root = resolve(next)
      i++
    } else if (arg.startsWith('--root=')) opts.root = resolve(arg.slice('--root='.length))
    else if (arg.startsWith('--')) throw new Error(`未知参数：${arg}`)
    else if (opts.file === null) opts.file = arg
    else throw new Error(`多余的位置参数：${arg}`)
  }
  return opts
}

/** 从 argv 里取出 --root 的值（parseArgs 简化处理） */
function resolveRoot(argv) {
  const i = argv.indexOf('--root')
  if (i !== -1 && argv[i + 1]) return resolve(argv[i + 1])
  const inline = argv.find((a) => a.startsWith('--root='))
  if (inline) return resolve(inline.slice('--root='.length))
  return REPO_ROOT
}

function violation(rule, severity, message, where, extra = {}) {
  return { rule, severity, message, where, ...extra }
}

/**
 * 扫描原文，找出 paths 段内重复的 path 键（R2 的「重复 path 段」口径）。
 * js-yaml 默认会对重复键直接抛错，所以这里先做文本级扫描，
 * 才能把「同一个路径被定义两次」报成 R2 而不是笼统的 YAML 解析失败。
 */
function scanDuplicatePathKeys(text) {
  const lines = text.split(/\r?\n/)
  let inPaths = false
  const seen = new Map()
  const dups = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^paths\s*:/.test(line)) {
      inPaths = true
      continue
    }
    if (inPaths) {
      if (/^\S/.test(line) && line.trim() !== '' && !line.trim().startsWith('#')) {
        // 顶层新段落（如 components:）→ paths 结束
        inPaths = false
        continue
      }
      const m = /^ {2}(\S[^:]*)\s*:\s*$/.exec(line)
      if (m) {
        const key = m[1].trim()
        if (seen.has(key)) {
          dups.push({ path: key, firstLine: seen.get(key), dupLine: i + 1 })
        } else {
          seen.set(key, i + 1)
        }
      }
    }
  }
  return dups
}

function isResponseObjectValid(code, value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, reason: '响应定义不是对象' }
  }
  const keys = Object.keys(value)
  if ('$ref' in value) return { ok: true }
  if (keys.length === 1 && keys[0] === String(code)) {
    return { ok: false, reason: `出现 { "${code}": {...} } 嵌套重复键` }
  }
  if (typeof value.description !== 'string' || value.description.trim() === '') {
    return { ok: false, reason: '缺少 description 字段' }
  }
  return { ok: true }
}

/**
 * 收集对象树中所有 `$ref` 值（连带出现位置），供 R7 使用。
 * @returns {Array<{ ref: string, where: string }>}
 */
export function collectRefs(node, where = '', out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    node.forEach((v, i) => collectRefs(v, `${where}[${i}]`, out))
    return out
  }
  for (const [k, v] of Object.entries(node)) {
    if (k === '$ref' && typeof v === 'string') {
      out.push({ ref: v, where: where || '(root)' })
      continue
    }
    collectRefs(v, where ? `${where}.${k}` : k, out)
  }
  return out
}

/**
 * 解析 JSON Pointer（`#/components/responses/NotFound`）到目标对象。
 * @returns {{ ok: boolean, reason?: string }}
 */
export function resolvePointer(doc, ref) {
  if (typeof ref !== 'string' || !ref.startsWith('#')) {
    return { ok: false, reason: '非本地 JSON Pointer 引用（外部文件引用不在本规则判定范围内）' }
  }
  const pointer = ref.slice(1)
  if (pointer === '' || pointer === '/') return { ok: true }
  const parts = pointer
    .split('/')
    .slice(1)
    .map((p) => decodeURIComponent(p.replace(/~1/g, '/').replace(/~0/g, '~')))
  let cur = doc
  for (const p of parts) {
    if (cur === null || typeof cur !== 'object' || !(p in cur)) {
      return { ok: false, reason: `目标路径不存在（#/components 段下找不到 "${p}"）` }
    }
    cur = cur[p]
  }
  if (cur === undefined) {
    return { ok: false, reason: '目标路径不存在（指向 undefined）' }
  }
  return { ok: true }
}

function extractPathParams(path) {
  const out = []
  const re = /\{([^}]+)\}/g
  let m
  while ((m = re.exec(path)) !== null) out.push(m[1])
  return out
}

/**
 * 核心：跑全部规则。
 * @param {object} doc 已解析的 OpenAPI 文档
 * @param {object} opts { root, text }
 */
export function lintDocument(doc, opts = {}) {
  const root = opts.root || REPO_ROOT
  const violations = []
  const stats = { paths: 0, operations: 0, responses: 0 }

  const paths = (doc && doc.paths) || {}
  stats.paths = Object.keys(paths).length

  // ── R2：重复 path 键 ─────────────────────────────────────────
  for (const dup of opts.duplicatePaths || []) {
    violations.push(
      violation('R2', 'error', `路径 ${dup.path} 被重复定义（第 ${dup.firstLine} 行与第 ${dup.dupLine} 行）`, `paths.${dup.path}`, {
        path: dup.path,
      })
    )
  }

  const operationIds = new Map()

  for (const [pathKey, pathItem] of Object.entries(paths)) {
    if (!pathItem || typeof pathItem !== 'object') continue
    const pathLevelParams = Array.isArray(pathItem.parameters) ? pathItem.parameters : []

    for (const method of HTTP_METHODS) {
      const op = pathItem[method]
      if (!op || typeof op !== 'object') continue
      stats.operations++
      const where = `${method.toUpperCase()} ${pathKey}`

      // ── R1：responses.<code> 必须是 Response Object ──────────
      const responses = op.responses
      if (responses && typeof responses === 'object' && !Array.isArray(responses)) {
        for (const [code, value] of Object.entries(responses)) {
          stats.responses++
          const res = isResponseObjectValid(code, value)
          if (!res.ok) {
            violations.push(
              violation('R1', 'error', `responses."${code}" 非法：${res.reason}`, `${where} → responses.${code}`, {
                method: method.toUpperCase(),
                path: pathKey,
                code,
              })
            )
          }
        }
      }

      // ── R3：operationId 全局唯一 ────────────────────────────
      const opId = op.operationId
      if (typeof opId !== 'string' || opId.trim() === '') {
        violations.push(
          violation('R3', 'warning', 'operation 缺少 operationId', where, { method: method.toUpperCase(), path: pathKey })
        )
      } else if (operationIds.has(opId)) {
        violations.push(
          violation('R3', 'error', `operationId "${opId}" 重复（另一处：${operationIds.get(opId)}）`, where, {
            method: method.toUpperCase(),
            path: pathKey,
            operationId: opId,
          })
        )
      } else {
        operationIds.set(opId, where)
      }

      // ── R4：x-source 指向的 route 文件必须存在 ─────────────
      const source = op['x-source']
      if (typeof source === 'string' && source.trim() !== '') {
        const abs = isAbsolute(source) ? source : join(root, source)
        if (!existsSync(abs)) {
          violations.push(
            violation('R4', 'warning', `x-source 指向的文件不存在：${source}`, where, {
              method: method.toUpperCase(),
              path: pathKey,
              source,
            })
          )
        }
      }

      // ── R5：路径参数 ↔ parameters[in=path] 一一对应 ─────────
      const templateParams = extractPathParams(pathKey)
      const declared = new Set()
      for (const p of [...pathLevelParams, ...(Array.isArray(op.parameters) ? op.parameters : [])]) {
        if (p && p.in === 'path' && typeof p.name === 'string') declared.add(p.name)
      }
      for (const name of templateParams) {
        if (!declared.has(name)) {
          violations.push(
            violation('R5', 'error', `路径参数 {${name}} 缺少对应的 parameters[in=path] 条目`, where, {
              method: method.toUpperCase(),
              path: pathKey,
              param: name,
            })
          )
        }
      }
      for (const name of declared) {
        if (!templateParams.includes(name)) {
          violations.push(
            violation('R5', 'error', `parameters[in=path] 中的 "${name}" 在路径模板中没有对应 {${name}}`, where, {
              method: method.toUpperCase(),
              path: pathKey,
              param: name,
            })
          )
        }
      }

      // ── R6：tags + summary 必须存在且不得退化 ───────────────
      const tags = op.tags
      if (!Array.isArray(tags) || tags.length === 0 || tags.some((t) => typeof t !== 'string' || t.trim() === '')) {
        violations.push(
          violation('R6', 'error', 'operation 缺少非空 tags', where, { method: method.toUpperCase(), path: pathKey })
        )
      } else if (tags.some((t) => t.trim() === 'Misc')) {
        violations.push(
          violation('R6', 'error', 'tags 退化为自动兜底的 Misc（缺少人工条目元数据）', where, {
            method: method.toUpperCase(),
            path: pathKey,
            tags,
          })
        )
      }
      if (typeof op.summary !== 'string' || op.summary.trim() === '') {
        violations.push(
          violation('R6', 'error', 'operation 缺少非空 summary', where, { method: method.toUpperCase(), path: pathKey })
        )
      }
    }
  }

  // ── R7：paths 子树中所有 $ref 的目标必须真实存在 ─────────────
  // 背景：paths 段由生成器产出，components 段由人工维护。人工删掉
  // components.responses.X 之后，paths 里的 $ref 就成了悬空引用 —— 契约
  // 在运行时才炸。这里把悬空引用在 lint 阶段就抓出来（error 级）。
  for (const { ref, where } of collectRefs(paths, 'paths')) {
    // 外部文件引用（http(s):// 等）不在本规则判定范围内
    if (typeof ref !== 'string' || !ref.startsWith('#')) continue
    const res = resolvePointer(doc, ref)
    if (res.ok) continue
    violations.push(
      violation('R7', 'error', `$ref 目标不存在：${ref}（${res.reason}）`, where, {
        ref,
        where,
      })
    )
  }

  return { violations, stats }
}

export function summarize(violations) {
  const byRule = {}
  for (const v of violations) {
    byRule[v.rule] = byRule[v.rule] || { error: 0, warning: 0, total: 0 }
    byRule[v.rule][v.severity]++
    byRule[v.rule].total++
  }
  for (const r of Object.keys(RULES)) {
    if (!byRule[r]) byRule[r] = { error: 0, warning: 0, total: 0 }
  }
  return byRule
}

export function formatHuman(result) {
  const { file, violations, stats, byRule } = result
  const lines = []
  lines.push(`OpenAPI lint：${file}`)
  lines.push(`扫描：${stats.paths} 个路径 / ${stats.operations} 个操作 / ${stats.responses} 个响应定义`)
  lines.push('')
  for (const rule of Object.keys(RULES)) {
    const c = byRule[rule]
    const mark = c.error > 0 ? '❌' : c.warning > 0 ? '⚠️ ' : '✅'
    lines.push(`${mark} ${rule} — ${RULES[rule]}  [error ${c.error} / warning ${c.warning}]`)
  }
  if (violations.length) {
    lines.push('')
    lines.push(`违规明细（${violations.length} 条）：`)
    for (const v of violations) {
      const sev = v.severity === 'error' ? 'ERROR' : 'WARN '
      lines.push(`  [${sev}] ${v.rule} ${v.where} — ${v.message}`)
    }
  } else {
    lines.push('')
    lines.push('✅ 无违规。')
  }
  lines.push('')
  lines.push(`结论：error ${byRule && Object.values(byRule).reduce((a, b) => a + b.error, 0)} / warning ${Object.values(byRule).reduce((a, b) => a + b.warning, 0)}`)
  return lines.join('\n')
}

export function formatJson(result) {
  return JSON.stringify(
    {
      file: result.file,
      stats: result.stats,
      summary: result.byRule,
      rules: RULES,
      violations: result.violations,
      ok: result.violations.filter((v) => v.severity === 'error').length === 0,
    },
    null,
    2
  )
}

export function run(argv = []) {
  const opts = parseArgs(argv)
  const root = resolveRoot(argv)
  const file = opts.file ? resolve(root, opts.file) : DEFAULT_FILE

  if (!existsSync(file)) {
    const msg = `❌ 文件不存在：${file}`
    if (opts.json) {
      process.stdout.write(
        JSON.stringify({ file, error: 'file-not-found', violations: [], ok: false, summary: {}, rules: RULES }, null, 2) + '\n'
      )
    } else {
      process.stderr.write(msg + '\n')
    }
    return 2
  }

  const text = readFileSync(file, 'utf8')
  const duplicatePaths = scanDuplicatePathKeys(text)

  let doc = null
  let parseError = null
  try {
    doc = yaml.load(text)
  } catch (e) {
    parseError = e
  }

  let violations = []
  let stats = { paths: 0, operations: 0, responses: 0 }

  if (parseError) {
    const msg = String(parseError.message || parseError)
    // js-yaml 对重复键直接抛错 → 这本身就是 R2 的证据
    if (/duplicated mapping key/i.test(msg)) {
      violations.push(violation('R2', 'error', `YAML 存在重复键：${msg}`, 'paths'))
    } else {
      violations.push(violation('R1', 'error', `YAML 解析失败：${msg}`, '(document)'))
    }
  } else {
    const r = lintDocument(doc, { root, text, duplicatePaths })
    violations = r.violations
    stats = r.stats
  }

  const byRule = summarize(violations)
  const errors = violations.filter((v) => v.severity === 'error').length
  const warnings = violations.filter((v) => v.severity === 'warning').length
  const result = { file, violations, stats, byRule }

  if (opts.json) {
    process.stdout.write(formatJson(result) + '\n')
  } else {
    process.stdout.write(formatHuman(result) + '\n')
  }

  if (errors > 0) return 1
  if (opts.strict && warnings > 0) return 1
  return 0
}

const isMain = (() => {
  try {
    return process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
})()

if (isMain) {
  try {
    process.exit(run(process.argv.slice(2)))
  } catch (e) {
    process.stderr.write(`❌ 用法错误：${e.message}\n`)
    process.exit(2)
  }
}
