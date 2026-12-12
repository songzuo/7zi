/**
 * R187 — scripts/strip-standalone-env.mjs 黑盒直测（R185-B R-01）
 *
 * 脚本以 cwd 为根扫描 `.next/standalone`，删除 `.env` / `.env.production` 副本。
 * 用临时目录验证：嵌套 env 被删、源目录外文件与非 env 文件不受影响、
 * 无 standalone 时友好退出 0。
 */
import { describe, it, expect, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const SCRIPT_PATH = path.join(REPO_ROOT, 'scripts/strip-standalone-env.mjs')
const tmpDirs: string[] = []

function makeTmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r187-strip-'))
  tmpDirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})
function write(tmp: string, rel: string, content = 'SECRET=1') {
  const full = path.join(tmp, rel)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, content)
}
function run(tmp: string) {
  const res = spawnSync(process.execPath, [SCRIPT_PATH], { cwd: tmp, encoding: 'utf-8', timeout: 30000 })
  return { status: res.status, out: `${res.stdout ?? ''}${res.stderr ?? ''}`, error: res.error }
}

describe('R187 strip-standalone-env (black-box)', () => {
  it('removes nested .env/.env.production copies inside standalone only', () => {
    const tmp = makeTmp()
    write(tmp, '.next/standalone/.env.production')
    write(tmp, '.next/standalone/app/.env')
    write(tmp, '.next/standalone/server.js', 'console.log(1)')
    write(tmp, '.next/standalone/.env.example', 'EXAMPLE=1')
    write(tmp, '.env.production') // 源文件（不在 standalone 内）必须保留

    const r = run(tmp)
    expect(r.error).toBeUndefined()
    expect(r.status).toBe(0)
    expect(r.out).toContain('removed')
    expect(fs.existsSync(path.join(tmp, '.next/standalone/.env.production'))).toBe(false)
    expect(fs.existsSync(path.join(tmp, '.next/standalone/app/.env'))).toBe(false)
    expect(fs.existsSync(path.join(tmp, '.next/standalone/server.js'))).toBe(true)
    expect(fs.existsSync(path.join(tmp, '.next/standalone/.env.example'))).toBe(true)
    expect(fs.existsSync(path.join(tmp, '.env.production'))).toBe(true)
  })

  it('exits 0 with a friendly message when there is no standalone output', () => {
    const tmp = makeTmp()
    const r = run(tmp)
    expect(r.error).toBeUndefined()
    expect(r.status).toBe(0)
    expect(r.out).toContain('nothing to do')
  })

  it('removes widened sensitive names (R186-B): .env.secrets/kubeconfig/*.pem/*.key/*.db', () => {
    const tmp = makeTmp()
    write(tmp, '.next/standalone/.env.secrets')
    write(tmp, '.next/standalone/.env.test')
    write(tmp, '.next/standalone/kubeconfig')
    write(tmp, '.next/standalone/cert.pem')
    write(tmp, '.next/standalone/private.key')
    write(tmp, '.next/standalone/app.db')
    write(tmp, '.next/standalone/.env.local.example', 'EXAMPLE=1')
    write(tmp, '.next/standalone/server.js', 'console.log(1)')

    const r = run(tmp)
    expect(r.status).toBe(0)
    for (const f of ['.env.secrets', '.env.test', 'kubeconfig', 'cert.pem', 'private.key', 'app.db']) {
      expect(fs.existsSync(path.join(tmp, '.next/standalone', f)), f).toBe(false)
    }
    expect(fs.existsSync(path.join(tmp, '.next/standalone/.env.local.example'))).toBe(true)
    expect(fs.existsSync(path.join(tmp, '.next/standalone/server.js'))).toBe(true)
  })

  it('removes nested DB under a junk-named subdir (7zi-frontend/data/*.db, R192 regression)', () => {
    const tmp = makeTmp()
    write(tmp, '.next/standalone/7zi-frontend/data/feedback.db')
    write(tmp, '.next/standalone/7zi-frontend/logs/app.log', 'log')
    write(tmp, '.next/standalone/server.js', 'console.log(1)')

    const r = run(tmp)
    expect(r.status).toBe(0)
    expect(fs.existsSync(path.join(tmp, '.next/standalone/7zi-frontend/data/feedback.db'))).toBe(false)
    expect(fs.existsSync(path.join(tmp, '.next/standalone/server.js'))).toBe(true)
  })

  it('second run is a no-op (idempotent)', () => {
    const tmp = makeTmp()
    write(tmp, '.next/standalone/.env')
    expect(run(tmp).status).toBe(0)
    const second = run(tmp)
    expect(second.status).toBe(0)
    expect(second.out).toContain('nothing to do')
  })
})
