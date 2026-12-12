/**
 * R186-B — scripts/check-bundle-size.mjs 黑盒直测
 *
 * 脚本无导出、直接 process.exit，因此不 import：用 child_process 在
 * 临时目录里跑 `node <abs>/scripts/check-bundle-size.mjs`（cwd=tmp，
 * 脚本以相对路径 .next 为根），断言 stdout/stderr 与 exit code。
 *
 * 覆盖现行（含 R186-A 已落地的 eager 为空守卫）可观察行为：
 *  1. 急加载 chunk >250KB → exit 1 且输出含 exceeds
 *  2. 懒加载 chunk >250KB 且 ≤2MB → exit 0 且 informational 仅提示
 *     （manifest 另引用一个小 eager 锚点，避免触发 R186-A eager-empty 守卫）
 *  3. 无 .next/static/chunks → exit 0（现行友好退出，提示先 build）
 *  4. 懒加载 chunk >2MB → exit 1（病态膨胀拦截，同理带 eager 锚点）
 *  5. server/app 下 .js >300KB → exit 1
 *
 * ⚠️ R186-A 若再收敛吞错（checkFile catch 不放行等），用例 3 的预期
 *    可能需同步更新——届时只需改用例 3 一处断言。
 */
import { describe, it, expect, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const SCRIPT_PATH = path.join(REPO_ROOT, 'scripts/check-bundle-size.mjs')
const KB = 1024

const tmpDirs: string[] = []

function makeTmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r186b-bundle-'))
  tmpDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

/** 在 tmp 下写 .next/static/chunks/<name>，用真实字节填充到恰好 sizeBytes。 */
function writeChunk(tmp: string, name: string, sizeBytes: number): void {
  const dir = path.join(tmp, '.next/static/chunks')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, name), Buffer.alloc(sizeBytes, 0x61))
}

function writeManifest(tmp: string, rootMainFiles: string[]): void {
  const dir = path.join(tmp, '.next')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'build-manifest.json'),
    JSON.stringify({ rootMainFiles, pages: {} })
  )
}

/** 在 tmp 下写 .next/server/app/<name>（服务端产物检查对象）。 */
function writeServerFile(tmp: string, name: string, sizeBytes: number): void {
  const dir = path.join(tmp, '.next/server/app')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, name), Buffer.alloc(sizeBytes, 0x62))
}

/** 黑盒运行脚本：cwd 隔离到 tmp，捕获合并输出并剥 ANSI 色码。 */
function runChecker(tmp: string) {
  const res = spawnSync(process.execPath, [SCRIPT_PATH], {
    cwd: tmp,
    encoding: 'utf-8',
    timeout: 30000,
  })
  const strip = (s: string | null | undefined) =>
    (s ?? '').replace(/\x1b\[[0-9;]*m/g, '')
  return {
    status: res.status,
    stdout: strip(res.stdout),
    stderr: strip(res.stderr),
    combined: strip(res.stdout) + strip(res.stderr),
    error: res.error,
  }
}

describe('R186-B scripts/check-bundle-size.mjs (black-box)', () => {
  it('case1: eager chunk over 250KB is blocked (exit 1, "exceeds")', { timeout: 30000 }, () => {
    const tmp = makeTmp()
    writeChunk(tmp, 'eager-big.js', 300 * KB)
    writeManifest(tmp, ['static/chunks/eager-big.js'])

    const r = runChecker(tmp)
    expect(r.error).toBeUndefined()
    expect(r.status).toBe(1)
    expect(r.combined).toContain('eager-big.js')
    expect(r.combined).toContain('exceeds')
  })

  it('case2: lazy chunk over 250KB (≤2MB) only informational, exit 0', { timeout: 30000 }, () => {
    const tmp = makeTmp()
    writeChunk(tmp, 'lazy-big.js', 300 * KB)
    // eager 锚点：manifest 只引用小 chunk；>250KB 的目标不被引用 → 懒块。
    // 无任何 eager 引用会触发 R186-A eager-empty 守卫 exit 1（见文件头注释）。
    writeChunk(tmp, 'eager-anchor.js', 10 * KB)
    writeManifest(tmp, ['static/chunks/eager-anchor.js'])

    const r = runChecker(tmp)
    expect(r.error).toBeUndefined()
    expect(r.status).toBe(0)
    expect(r.combined).toContain('informational')
    expect(r.combined).toContain('lazy-big.js')
  })

  // ⚠️ R186-A 若收敛吞错（eager 为空 exit 1），本用例预期需同步更新——只需改此处一处断言。
  it('case3: no .next/static/chunks exits 0 with build hint (current behavior)', { timeout: 30000 }, () => {
    const tmp = makeTmp() // 空目录，无任何构建产物

    const r = runChecker(tmp)
    expect(r.error).toBeUndefined()
    expect(r.status).toBe(0)
    expect(r.combined).toContain('No chunks found')
    expect(r.combined).toContain('npm run build')
  })

  it('case4: lazy chunk over 2MB is blocked (exit 1)', { timeout: 30000 }, () => {
    const tmp = makeTmp()
    writeChunk(tmp, 'huge-lazy.js', 3 * 1024 * KB)
    writeChunk(tmp, 'eager-anchor.js', 10 * KB) // eager 锚点，同 case2
    writeManifest(tmp, ['static/chunks/eager-anchor.js'])

    const r = runChecker(tmp)
    expect(r.error).toBeUndefined()
    expect(r.status).toBe(1)
    expect(r.combined).toContain('huge-lazy.js')
  })

  it('case5: server/app .js over 300KB is blocked (exit 1)', { timeout: 30000 }, () => {
    const tmp = makeTmp()
    writeChunk(tmp, 'small-ok.js', 10 * KB) // 让 hasChunks=true，走完汇总判定
    writeManifest(tmp, ['static/chunks/small-ok.js'])
    writeServerFile(tmp, 'page.js', 400 * KB)

    const r = runChecker(tmp)
    expect(r.error).toBeUndefined()
    expect(r.status).toBe(1)
    expect(r.combined).toContain('page.js')
    expect(r.combined).toContain('exceeds')
  })
})
