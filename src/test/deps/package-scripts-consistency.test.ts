/**
 * R188-C 直测：根 package.json 脚本引用的工具与文件必须真实可用。
 *
 * 背景（修复前）：`7zi-frontend` 的 lint 脚本调用 `eslint`，但其
 * package.json 未直接声明该依赖，仅靠 eslint 插件传递依赖“碰巧”在场；
 * 脚本引用文件/配置也会随重构漂移。此测逐项锁定：脚本引用的本地文件存在、
 * 外部工具已声明、前端 lint 所需 eslint 已显式声明且与锁文件一致。
 */
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'

const root = process.cwd()
const readJson = (rel: string) => JSON.parse(readFileSync(join(root, rel), 'utf8'))

describe('R188-C package scripts consistency', () => {
  it('root scripts reference existing local files', () => {
    const pkg = readJson('package.json')
    const scripts: Record<string, string> = pkg.scripts ?? {}
    const refs = new Set<string>()
    for (const cmd of Object.values(scripts)) {
      for (const m of cmd.matchAll(/(?:scripts\/[\w.\-]+|playwright[^\s]*\.ts|tsconfig[^\s]*\.json)/g)) {
        refs.add(m[0])
      }
    }
    expect(refs.size).toBeGreaterThan(0)
    for (const ref of refs) {
      expect(existsSync(join(root, ref)), ref).toBe(true)
    }
  })

  it('root scripts tools are declared dependencies', () => {
    const pkg = readJson('package.json')
    const declared = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }
    for (const tool of ['madge', '@playwright/test', 'vitest', 'eslint', 'tsx']) {
      expect(declared[tool], tool).toBeTruthy()
    }
  })

  it('frontend lint eslint is explicitly declared and locked', () => {
    const fe = readJson('7zi-frontend/package.json')
    expect(fe.scripts.lint).toMatch(/\beslint\b/)
    const declared = { ...(fe.dependencies ?? {}), ...(fe.devDependencies ?? {}) }
    expect(declared.eslint, 'eslint must be a direct dependency of 7zi-frontend').toBeTruthy()

    const lock = readFileSync(join(root, '7zi-frontend/pnpm-lock.yaml'), 'utf8')
    const direct = new RegExp(`eslint:\\s*\\n\\s*specifier: ${declared.eslint.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
    expect(lock, 'pnpm-lock.yaml importer must contain direct eslint entry').toMatch(direct)
  })
})
