#!/usr/bin/env node
/**
 * R187 — standalone 产物 env 清理（R185-B R-01）
 *
 * Next.js `output: 'standalone'` 在构建时把已加载的 `.env` / `.env.production`
 * 原样拷进 `.next/standalone/`（next/dist/build 的 writeStandaloneDirectory
 * 显式拷贝 loadedEnvFiles 中这两个文件名）。standalone 目录一旦整体分发/打包，
 * 等于泄漏真实生产配置。本脚本在 build 之后删除 standalone 内的 env 副本；
 * 运行时配置继续由部署环境变量/compose `environment:` 注入，不受影响。
 */
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const standaloneDir = path.join(root, '.next', 'standalone')
const NAMES = new Set(['.env', '.env.production'])

function strip(dir) {
  if (!fs.existsSync(dir)) return []
  const removed = []
  const stack = [dir]
  while (stack.length) {
    const cur = stack.pop()
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name)
      if (ent.isDirectory()) stack.push(full)
      else if (ent.isFile() && NAMES.has(ent.name)) {
        fs.rmSync(full)
        removed.push(path.relative(root, full))
      }
    }
  }
  return removed
}

const removed = strip(standaloneDir)
if (removed.length === 0) {
  console.log('[strip-standalone-env] no env files in .next/standalone (nothing to do)')
} else {
  console.log('[strip-standalone-env] removed env copies from standalone output:')
  for (const f of removed) console.log(`  - ${f}`)
}
