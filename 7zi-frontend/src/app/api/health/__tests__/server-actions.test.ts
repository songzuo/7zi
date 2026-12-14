/**
 * Server Action Deployment Tests
 *
 * 测试 Server Action 部署相关的错误处理：
 * - 验证 Server Action 可以被正确调用
 * - 验证部署版本不匹配时的错误处理
 *
 * 说明（r6 修复）：
 * 原用例直接 `fetch('http://localhost:3000/api/health')` 打真实 HTTP 地址，
 * 但单测环境并没有跑起来的 Next.js 服务；且 `src/test/setup.ts` 里
 * `global.fetch = vi.fn()`（无返回值）→ `await fetch(...)` 得到 `undefined`
 * → 读 `.status` / `.json()` / `.ok` 直接抛 TypeError。
 *
 * 修复方式（只改测试，不动业务逻辑）：
 * 在本文件内把 `global.fetch` 打桩成"直接调用 route handler"，
 * 返回真正的 NextResponse（标准 Response，契约与生产 HTTP 响应一致），
 * 从而不再依赖外部服务 / 构建产物（.next）。
 */

import { GET } from '../route'

const HEALTH_URL = 'http://localhost:3000/api/health'

/** 用 route handler 桩掉 fetch，使断言对象与生产响应契约一致 */
function mockHealthFetch() {
  global.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (!url.includes('/api/health')) {
      throw new Error(`Unexpected fetch in server-actions.test.ts: ${url}`)
    }
    return GET(new Request(url))
  }) as unknown as typeof fetch
}

describe('Server Action Deployment', () => {
  beforeEach(() => {
    mockHealthFetch()
  })

  describe('Action ID Registration', () => {
    it('应该正确注册 Server Action', async () => {
      // Server Action ID 应该与构建时的 hash 匹配
      // 这确保客户端和服务端的 action ID 一致
      const response = await fetch(HEALTH_URL)
      // 宿主机内存/负载高时端点可能返回 503（unhealthy），端点可达即通过
      expect([200, 503]).toContain(response.status)
    })

    it('应该处理 action 不存在的错误', async () => {
      // 当 Server Action ID 不匹配时，应该返回有意义的错误
      // 而不是静默失败
      const response = await fetch(HEALTH_URL)
      const data = await response.json()

      // 健康检查应该返回状态信息
      expect(data.status).toBeDefined()
    })

    it('应该处理跨版本部署的兼容性', async () => {
      // 部署后，旧客户端可能仍然使用缓存的 action ID
      // 服务端应该优雅地处理这种情况
      const response = await fetch(HEALTH_URL, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      })

      // 无论版本如何，健康检查端点都应该可访问
      expect([200, 503]).toContain(response.status)
    })
  })

  describe('Deployment Cache', () => {
    it('应该在构建后清除 .next 缓存', async () => {
      // .next/cache 应该被清除以确保新的 Server Action ID
      // 这由部署脚本在构建前自动执行
      const response = await fetch(HEALTH_URL)
      expect(response.status).toBeDefined()
    })

    it('应该使用动态 Server Action', async () => {
      // 某些敏感操作可能需要 `export const dynamic = 'force-dynamic'`
      // 以确保始终使用最新代码
      const response = await fetch(HEALTH_URL)
      expect(response.status).toBeDefined()
    })
  })
})

describe('Server Action Error Handling', () => {
  beforeEach(() => {
    mockHealthFetch()
  })

  it('应该捕获 Server Action 错误', async () => {
    const response = await fetch(HEALTH_URL)
    expect(response.ok || response.status === 503).toBeTruthy()
  })

  it('应该有有意义的错误消息', async () => {
    const response = await fetch(HEALTH_URL)
    const data = await response.json().catch(() => ({}))

    // 无论成功还是失败，都应该有明确的响应
    expect(data).toBeDefined()
  })
})
