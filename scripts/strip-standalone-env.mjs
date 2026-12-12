#!/usr/bin/env node
/**
 * R187 + R192 — standalone 产物清理（R185-B R-01 / R185-A §3-7 复核）
 *
 * 1) env 副本：Next `output: 'standalone'` 把已加载的 `.env`/`.env.production`
 *    原样拷进 `.next/standalone/`（writeStandaloneDirectory 显式行为），整目录
 *    分发即泄漏生产配置，必须删（运行时配置由部署环境变量注入）。
 *    R186-B 扩宽名单见下方 ENV_NAMES/SENSITIVE_RE（含 .env.secrets、kubeconfig 等）。
 * 2) 工作区污染目录：Turbopack 为 proxy/middleware 生成的 nft 清单把整个
 *    工作区（botmem/、backups/、vendor/、archive/、exports/、docs/ 等）
 *    扫入 standalone——实测 middleware 运行时仅 require 自身 chunk，
 *    这些目录纯属追踪污染。`outputFileTracingExcludes` 对 Turbopack
 *    生成的 middleware nft 不生效（R188 配置保留作 webpack 路径兜底），
 *    故在此按显式名单删除，并逐项打印审计日志。
 *
 * 安全边界：只删 standalone 内的下列顶层目录/文件模式，绝不触碰源目录；
 * 名单外目录（如 node_modules/.next/public/server.js/package.json）不动。
 */
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const standaloneDir = path.join(root, '.next', 'standalone')

// 工作区污染顶层目录（与 .dockerignore 的大目录口径对齐；logs 为运行时可写目录，
// standalone 内副本无意义且曾达 132M）
const JUNK_DIRS = new Set([
  'backups', 'exports', 'data', 'archive', 'botmem', 'vendor', 'logs',
  'tmp',
  'docs', 'reports', 'skills', 'memory', 'tests', 'e2e', 'commander',
  'deploy-scripts', 'bot6', 'monitoring', 'deploy', 'xunshi-inspector',
  'promotion', 'mem9', 'vercel',
])
const ENV_NAMES = new Set(['.env', '.env.production', '.env.secrets'])
// R186-B：真实 env 任意变体 + 密钥类文件（kubeconfig/证书/私钥/凭据）一律不得进产物；
// `.env.example` 等模板例外保留（见 isSensitive 判定内 isExample 豁免）
const SENSITIVE_RE = /^(\.env(\..+)?|kubeconfig|credentials?\.(json|ya?ml)|.*\.(pem|key|p12|pfx|keystore|jks))$/i
const DB_RE = /\.(db|sqlite|sqlite3)(-shm|-wal)?$/i

function isSensitiveFile(name) {
  // 文件名级判定（不读内容）；模板文件不删
  if (/\.example$/i.test(name)) return false
  if (ENV_NAMES.has(name)) return true
  if (SENSITIVE_RE.test(name)) return true
  return DB_RE.test(name)
}

function sizeOf(p) {
  try {
    const st = fs.statSync(p)
    if (st.isFile()) return st.size
    let total = 0
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      total += sizeOf(path.join(p, e.name))
    }
    return total
  } catch { return 0 }
}
const mb = n => `${(n / 1048576).toFixed(1)}MB`

if (!fs.existsSync(standaloneDir)) {
  console.log('[strip-standalone] no .next/standalone (nothing to do)')
  process.exit(0)
}

const removed = []
let freed = 0
for (const ent of fs.readdirSync(standaloneDir, { withFileTypes: true })) {
  const full = path.join(standaloneDir, ent.name)
  const rel = path.relative(root, full)
  if (ent.isDirectory() && JUNK_DIRS.has(ent.name)) {
    freed += sizeOf(full)
    fs.rmSync(full, { recursive: true, force: true })
    removed.push(`dir  ${rel}`)
  } else if (ent.isFile() && isSensitiveFile(ent.name)) {
    freed += sizeOf(full)
    fs.rmSync(full)
    removed.push(`file ${rel}`)
  }
}
// 深层 env/db 副本（历史行为：env 在嵌套层级出现过）。注意：JUNK_DIRS 只在
// standalone 顶层按名整删；嵌套子树里名为 data/logs 等的目录不能跳过，否则
// 7zi-frontend/data/feedback.db 这类嵌套 DB 会漏删（R192 实测）。
const stack = [standaloneDir]
while (stack.length) {
  const cur = stack.pop()
  for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
    const full = path.join(cur, ent.name)
    if (ent.isDirectory()) {
      stack.push(full)
    } else if (ent.isFile() && isSensitiveFile(ent.name)) {
      freed += sizeOf(full)
      fs.rmSync(full)
      removed.push(`file ${path.relative(root, full)}`)
    }
  }
}

if (removed.length === 0) {
  console.log('[strip-standalone] standalone already clean (nothing to do)')
} else {
  console.log(`[strip-standalone] removed ${removed.length} entries, freed ${mb(freed)}:`)
  for (const r of removed) console.log(`  - ${r}`)
}
