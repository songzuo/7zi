/**
 * T948 收口回归：生产 Compose 的 env_file 注入不得被 environment 空透传覆盖。
 *
 * 实测结论（docker compose v2.32.4 与 docker-compose v1.29.2 均复现）：
 * `environment: KEY=${KEY:-}` 在宿主机变量未设置时渲染为空字符串，
 * 且 environment 优先级高于 env_file，会把 .env.production 里的真实值覆盖为空，
 * 导致加密密钥、CSRF 密钥等静默失效。
 *
 * 本测试锁定两条不变量：
 *  1. 四个 compose 文件中，凡是经 env_file 提供的变量，都不得再以
 *     `- KEY=${KEY:-}` 形式出现在同一服务的 environment 中；
 *  2. DATABASE_PATH 必须保留默认值透传且指向 /data（容器内持久卷）。
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

const COMPOSE_FILES: Record<string, string> = {
  'docker-compose.yml': '.env.production',
  'docker-compose.zero-downtime.yml': '.env.production',
  'docker-compose.staging.yml': '.env.staging',
  'docker-compose.dev.yml': '.env.development',
}

function readCompose(name: string): Record<string, unknown> {
  const raw = fs.readFileSync(path.join(REPO_ROOT, name), 'utf-8')
  return yaml.load(raw) as Record<string, unknown>
}

function servicesOf(doc: Record<string, unknown>): Record<string, Record<string, unknown>> {
  return (doc.services ?? {}) as Record<string, Record<string, unknown>>
}

function envEntries(service: Record<string, unknown>): string[] {
  const env = service.environment
  if (Array.isArray(env)) return env.map(String)
  if (env && typeof env === 'object') {
    return Object.entries(env as Record<string, unknown>).map(([k, v]) => `${k}=${v ?? ''}`)
  }
  return []
}

function envFiles(service: Record<string, unknown>): string[] {
  const ef = service.env_file
  if (Array.isArray(ef)) return ef.map(String)
  if (typeof ef === 'string') return [ef]
  return []
}

describe('T948 compose env_file 注入不被 environment 空透传覆盖', () => {
  for (const [file] of Object.entries(COMPOSE_FILES)) {
    it(`${file}: env_file 声明存在，且无空透传覆盖`, () => {
      const doc = readCompose(file)
      for (const [name, svc] of Object.entries(servicesOf(doc))) {
        const files = envFiles(svc)
        // 每个应用服务都必须声明 env_file（nginx 服务除外，它不跑应用代码）
        if (name === 'nginx') continue
        expect(files.length, `${file}:${name} 应声明 env_file`).toBeGreaterThan(0)

        const entries = envEntries(svc)
        for (const e of entries) {
          // KEY=${KEY:-} 或 KEY=${KEY:-} 以外的默认值透传（如 DATABASE_PATH 默认 /data）允许
          const m = /^([A-Z0-9_]+)=\$\{\1:-\}$/.exec(e) ?? /^([A-Z0-9_]+)=\$\{\1\}$/.exec(e)
          if (m) {
            throw new Error(
              `${file}:${name} 存在空透传 ${e}，会覆盖 env_file 中的 ${m[1]} 真实值（T948）`,
            )
          }
        }
      }
    })
  }

  it('四个 compose 文件的 DATABASE_PATH 均默认指向容器内 /data', () => {
    for (const file of Object.keys(COMPOSE_FILES)) {
      const doc = readCompose(file)
      for (const [name, svc] of Object.entries(servicesOf(doc))) {
        if (name === 'nginx') continue
        const dp = envEntries(svc).find((e) => e.startsWith('DATABASE_PATH='))
        expect(dp, `${file}:${name} 应有 DATABASE_PATH 默认透传`).toBeDefined()
        expect(dp).toContain('/data/7zi-database.sqlite')
      }
    }
  })

  it('各应用服务均挂载 ./data* 到 /data（与 DATABASE_PATH 默认值一致）', () => {
    for (const file of Object.keys(COMPOSE_FILES)) {
      const doc = readCompose(file)
      for (const [name, svc] of Object.entries(servicesOf(doc))) {
        if (name === 'nginx') continue
        const vols = (svc.volumes ?? []) as string[]
        const hasData = vols.some((v) => /(^|:)(\.\/data[^:]*):\/data$/.test(String(v)) || String(v).endsWith(':/data'))
        expect(hasData, `${file}:${name} 应挂载数据卷到 /data`).toBe(true)
      }
    }
  })
})
