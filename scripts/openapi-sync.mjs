#!/usr/bin/env node
/**
 * scripts/openapi-sync.mjs
 *
 * 双向校验：docs/api/openapi.yaml 声明的路径/方法  vs  src/app/api/**\/route.ts 实际实现。
 *
 * 用法：
 *   node scripts/openapi-sync.mjs              # 打印报告（退出码 0，除非 --strict 且存在差异）
 *   node scripts/openapi-sync.mjs --strict     # 存在差异时退出码 1（CI 用）
 *   node scripts/openapi-sync.mjs --json       # 输出 JSON
 *
 * 规则：
 *   - 动态段 [id] → OpenAPI {id}
 *   - 只统计 app/api 下的 route.ts / route.tsx / route.js
 *   - 方法取自 route 文件中导出的 HTTP 动词（GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS）
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const ROOT = join(__dirname, '..')
const API_DIR = join(ROOT, 'src', 'app', 'api')
const OPENAPI = join(ROOT, 'docs', 'api', 'openapi.yaml')
const REPORT = join(ROOT, 'reports', 'openapi-sync-report.md')

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
const ROUTE_FILES = ['route.ts', 'route.tsx', 'route.js', 'route.jsx', 'route.mjs']

/** 递归收集 app/api 下的 route 文件 */
function collectRouteFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) {
      if (entry === '__tests__' || entry.startsWith('.')) continue
      collectRouteFiles(full, out)
    } else if (ROUTE_FILES.includes(entry)) {
      out.push(full)
    }
  }
  return out
}

/** 把文件系统路径转成 OpenAPI 路径：/api/x/[id] → /x/{id} */
function toOpenApiPath(absFile) {
  let p = relative(join(ROOT, 'src', 'app'), absFile)
  p = p.split(sep).join('/')
  p = p.replace(/\/route\.(tsx|ts|jsx|js|mjs)$/, '')
  p = p.replace(/\[([^\]]+)\]/g, '{$1}')
  if (p === '/api') return '/'
  return p.replace(/^api/, '') || '/'
}

/** 从 route 文件里解析导出的 HTTP 动词 */
function parseMethods(src) {
  const methods = new Set()
  for (const m of HTTP_METHODS) {
    const re = new RegExp(
      `export\\s+(?:async\\s+)?function\\s+${m}\\b|export\\s+const\\s+${m}\\b|export\\s*\\{[^}]*\\b${m}\\b[^}]*\\}`,
      'm'
    )
    if (re.test(src)) methods.add(m.toLowerCase())
  }
  // 别名路由：export { GET, PATCH } from '...'
  const aliasRe = /export\s*\{([^}]*)\}\s*from\s*['"][^'"]+['"]/g
  let mm
  while ((mm = aliasRe.exec(src)) !== null) {
    for (const part of mm[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0].trim()
      if (HTTP_METHODS.includes(name.toUpperCase())) methods.add(name.toLowerCase())
    }
  }
  return [...methods].sort()
}

function scanRoutes() {
  const map = new Map() // path → { methods:Set, file }
  for (const file of collectRouteFiles(API_DIR)) {
    const p = toOpenApiPath(file)
    const src = readFileSync(file, 'utf8')
    const methods = parseMethods(src)
    const entry = map.get(p) || { methods: new Set(), files: [] }
    methods.forEach((m) => entry.methods.add(m))
    entry.files.push(relative(ROOT, file).split(sep).join('/'))
    map.set(p, entry)
  }
  return map
}

function loadSpec() {
  if (!existsSync(OPENAPI)) throw new Error(`找不到 OpenAPI 文件: ${OPENAPI}`)
  const raw = readFileSync(OPENAPI, 'utf8')
  const doc = yaml.load(raw)
  if (!doc || typeof doc !== 'object') throw new Error('OpenAPI 解析结果不是对象')
  if (!doc.paths || typeof doc.paths !== 'object') throw new Error('OpenAPI 缺少 paths 段')
  return { doc, raw }
}

function main() {
  const args = process.argv.slice(2)
  const strict = args.includes('--strict')
  const asJson = args.includes('--json')

  const routes = scanRoutes()
  const { doc } = loadSpec()

  const specPaths = doc.paths
  const specSet = new Set(Object.keys(specPaths))
  const routeSet = new Set(routes.keys())

  const missingPaths = [...routeSet].filter((p) => !specSet.has(p)).sort()
  const extraPaths = [...specSet].filter((p) => !routeSet.has(p)).sort()

  // 方法级差异
  const methodMismatch = []
  for (const [p, entry] of routes) {
    if (!specPaths[p]) continue
    const specMethods = new Set(
      Object.keys(specPaths[p]).filter((k) => HTTP_METHODS.includes(k.toUpperCase()))
    )
    for (const m of entry.methods) {
      if (!specMethods.has(m)) methodMismatch.push({ path: p, method: m.toUpperCase(), kind: 'missing-in-spec' })
    }
    for (const m of specMethods) {
      if (!entry.methods.has(m)) methodMismatch.push({ path: p, method: m.toUpperCase(), kind: 'extra-in-spec' })
    }
  }

  const totalRoutes = routes.size
  const coveredPaths = [...routeSet].filter((p) => specSet.has(p)).length
  const pathCoverage = totalRoutes ? coveredPaths / totalRoutes : 0
  const totalMethods = [...routes.values()].reduce((a, e) => a + e.methods.size, 0)
  let coveredMethods = 0
  for (const [p, entry] of routes) {
    if (!specPaths[p]) continue
    const specMethods = new Set(
      Object.keys(specPaths[p]).filter((k) => HTTP_METHODS.includes(k.toUpperCase()))
    )
    coveredMethods += [...entry.methods].filter((m) => specMethods.has(m)).length
  }
  const methodCoverage = totalMethods ? coveredMethods / totalMethods : 0

  const result = {
    generatedAt: new Date().toISOString(),
    openapiFile: relative(ROOT, OPENAPI),
    totalRouteFiles: [...routes.values()].reduce((a, e) => a + e.files.length, 0),
    totalPaths: totalRoutes,
    totalMethods,
    specPathCount: specPaths && Object.keys(specPaths).length,
    coveredPaths,
    pathCoverage: +(pathCoverage * 100).toFixed(2),
    coveredMethods,
    methodCoverage: +(methodCoverage * 100).toFixed(2),
    missingPaths,
    extraPaths,
    methodMismatch,
  }

  if (asJson) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    printReport(result, routes)
  }

  const clean = missingPaths.length === 0 && extraPaths.length === 0 && methodMismatch.length === 0
  if (strict && !clean) process.exit(1)
  process.exit(0)
}

function printReport(r, routes) {
  const line = '─'.repeat(72)
  console.log(line)
  console.log('OpenAPI ↔ 实际路由 双向 diff 校验')
  console.log(line)
  console.log(`OpenAPI 文件      : ${r.openapiFile}`)
  console.log(`实际 route 文件数 : ${r.totalRouteFiles}`)
  console.log(`实际端点路径数   : ${r.totalPaths}   (方法总数 ${r.totalMethods})`)
  console.log(`OpenAPI 路径数   : ${r.specPathCount}`)
  console.log(`路径覆盖率       : ${r.coveredPaths}/${r.totalPaths} = ${r.pathCoverage}%`)
  console.log(`方法覆盖率       : ${r.coveredMethods}/${r.totalMethods} = ${r.methodCoverage}%`)
  console.log(line)
  if (r.missingPaths.length) {
    console.log(`❌ OpenAPI 缺失的路径 (${r.missingPaths.length}):`)
    for (const p of r.missingPaths) {
      const ms = [...routes.get(p).methods].map((m) => m.toUpperCase()).join(',')
      console.log(`   - ${p}   [${ms}]  (${routes.get(p).files.join(', ')})`)
    }
    console.log(line)
  } else {
    console.log('✅ 无缺失路径：所有实际路由均已在 OpenAPI 中声明')
  }
  if (r.extraPaths.length) {
    console.log(`❌ OpenAPI 中的虚构路径 (${r.extraPaths.length}) —— 仓库无对应 route 文件:`)
    for (const p of r.extraPaths) console.log(`   - ${p}`)
    console.log(line)
  } else {
    console.log('✅ 无虚构路径：OpenAPI 中所有路径均有对应 route 文件')
  }
  if (r.methodMismatch.length) {
    console.log(`❌ 方法级差异 (${r.methodMismatch.length}):`)
    for (const m of r.methodMismatch) console.log(`   - ${m.method} ${m.path}  [${m.kind}]`)
    console.log(line)
  } else {
    console.log('✅ 方法级完全一致')
  }
}

main()
