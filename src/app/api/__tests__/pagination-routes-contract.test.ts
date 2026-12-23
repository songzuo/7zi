/**
 * T994 — 路由级分页契约测试（恶意 query 参数直调已迁移路由 GET handler）
 *
 * 背景：T989 已落地纯函数表驱动契约（src/lib/api/__tests__/pagination-contract.test.ts），
 * 但其「路由级契约」一项未落地。本文件按 T994 要求补齐：
 *   直调 8 个已迁移路由的 GET handler（vitals、tasks、feedback、ratings、
 *   export/jobs、analytics/metrics、web-vitals、rate-limit），传入
 *   limit=abc / limit=999999 / limit=-5 / offset=abc / page=abc / hours=abc /
 *   before=abc 等恶意参数，断言：
 *     1) 响应状态为 200 或 400（绝不 500）；
 *     2) 响应 JSON 文本不含 NaN 泄漏（'NaN' 字面量与 "null" 充数）；
 *     3) 分页/计数等数值字段为有限数（Number.isFinite）；状态 200 时
 *        分页字段不许为 null（null 只许出现在 legit 可空字符串字段上）。
 *
 * mock 策略（只借鉴各路由 T988-pagination.test.ts 的既有模式，保持一致隔离）：
 *   - 数据库：@/lib/db/index（getDatabaseAsync，供 feedback/ratings）、
 *     @/lib/db（getDatabase，供 tasks）、@/lib/db/connection（供 analytics/metrics）
 *     统一桩为同一内存 mockDb；@/lib/db/query-optimizations 统计桩；
 *     @/lib/web-vitals-db 桩为纯函数（hours 已在路由层解析，getStats 返回固定有限数）。
 *   - 鉴权：requireBearerAuth（vitals/web-vitals）、withAuth+h.userId（tasks）、
 *     @/lib/auth/jwt verify（feedback/ratings 的可选鉴权）、authMiddleware（export/jobs）。
 *   - 限流网关：@/lib/rate-limiting-gateway（rate-limit）。
 *   - logger / api-logger：统一静默桩；error-handler 不 mock（真实实现，
 *     其 createSuccessResponse 返回 {success:true,data} 信封、400 走真实状态码，
 *     这样断言的是真实响应体而非桩造响应）。真实 error-handler 内部依赖
 *     @/lib/logger —— 已被桩覆盖，且 user-messages/error-types 无副作用纯模块。
 *   - @/lib/feedback/anti-spam（feedback/ratings 路由顶层导入）、
 *     @/lib/cache/CacheManager（analytics/metrics）、@sentry/nextjs（web-vitals
 *     顶层导入）：同 T988 模式桩掉。tasks 路由的 @/lib/errors 则用桩避免
 *     formatErrorMessage 在错误路径上的真实副作用（同其 T988 测试）。
 *
 * 注意（诚实标注）：tasks/feedback/ratings/analytics 的分页字段在 200 时
 * 的路径与 T988 测试已逐个核对（见下方各 describe 内的字段路径注释）；
 * web-vitals GET 的 stats 由 @/lib/web-vitals-db 桩提供固定值，hours 断言
 * 仍走路由真实解析逻辑。rate-limit 的 /keys 分支不回显 count（route.ts 中
 * _count 未进响应），故对该端点仅断言状态码/无 NaN/keys 为数组。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

// ── hoisted 共享状态（须在 vi.mock 工厂之前声明） ──────────────────────────
const h = vi.hoisted(() => ({
  queryJobs: vi.fn(async () => ({
    jobs: [] as unknown[],
    total: 0,
    page: 1,
    pageSize: 20,
    totalPages: 0,
  })),
  authMiddleware: vi.fn(async () => ({ status: 200 })),
  mockIsConnected: vi.fn(),
  mockGetType: vi.fn(),
  mockCreateGateway: vi.fn(),
  mockQueryRows: vi.fn(() => [] as unknown[]),
}))

// ── 数据库统一桩 ──────────────────────────────────────────────────────────
// feedback/ratings 走 queryRows（首调 count 行、次调列表行）；
// tasks 走 prepare().get/all/run；analytics 走 queryRows。
const mockDb = {
  get: vi.fn(),
  query: vi.fn(),
  queryRows: vi.fn(),
  exec: vi.fn(),
  prepare: vi.fn((sql: string) => ({
    get: vi.fn(() => ({ total: 250 })),
    all: vi.fn((...p: unknown[]) => []),
    run: vi.fn(),
  })),
  pragma: vi.fn(),
  batch: vi.fn(),
  beginTransaction: vi.fn(),
  commit: vi.fn(),
  rollback: vi.fn(),
  isInTransaction: vi.fn().mockReturnValue(false),
}

/**
 * `@/lib/db` 与 `@/lib/db/index` 在 Vite 的 alias + 目录 index 解析下指向
 * **同一个模块文件** `src/lib/db/index.ts`。两个 `vi.mock` 工厂因此注册到同一
 * 个 resolved id 上，谁最终生效取决于解析/注册顺序 —— 表现为「同一组用例
 * 时绿时红」的跨文件污染（tasks 路由 import 的 `getDatabase` 落到只导出
 * `getDatabaseAsync` 的那个工厂上 → 运行期抛 "No getDatabase export is
 * defined on the @/lib/db/index mock" → 500 → 契约断言只允许 200|400 → 红）。
 *
 * 修法：两个路径共用**同一个**工厂，且两个导出（getDatabase / getDatabaseAsync）
 * 都提供，无论哪一份生效，tasks / feedback / ratings 三条路由拿到的桩都完整。
 */
// 注意：必须用 function 声明（会被提升），因为 vi.mock 会被提升到文件顶部。
function dbModuleMock() {
  return {
    getDatabase: vi.fn(() => mockDb),
    getDatabaseAsync: vi.fn(async () => mockDb),
  }
}
vi.mock('@/lib/db/index', dbModuleMock)
vi.mock('@/lib/db', dbModuleMock)
vi.mock('@/lib/db/connection', () => ({
  getDatabase: () => ({
    queryRows: (...args: unknown[]) => h.mockQueryRows(...args),
  }),
}))
vi.mock('@/lib/db/query-optimizations', () => ({
  getOptimizedFeedbackStats: vi.fn(() =>
    Promise.resolve({
      average: 3.5,
      total: 50,
      byStatus: { pending: 10, reviewed: 20, resolved: 20 },
      byType: { bug: 15, feature: 20, improvement: 15 },
    })
  ),
  getOptimizedRatingStats: vi.fn(() =>
    Promise.resolve({ average: 3.5, total: 0, distribution: {} })
  ),
}))

// ── 鉴权桩 ────────────────────────────────────────────────────────────────
vi.mock('@/lib/auth/require-bearer', () => ({
  requireBearerAuth: vi.fn(async () => ({ ok: true, user: { userId: 'u-test' } })),
}))
vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(async () => ({
    valid: true,
    payload: { sub: 'admin-1', role: 'admin', roles: ['admin'] },
  })),
}))
vi.mock('@/middleware/auth', () => ({
  withAuth: vi.fn((req: unknown, hfn: (r: unknown, userId: string) => unknown) =>
    hfn(req, 'user-123')
  ),
}))
vi.mock('@/middleware/auth.middleware', () => ({
  authMiddleware: h.authMiddleware,
}))

// ── 其它外部边界桩 ────────────────────────────────────────────────────────
vi.mock('@/lib/logger', () => {
  const silent = {
    auth: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  }
  return { logger: silent, default: silent }
})
vi.mock('@/lib/api/api-logger', () => ({
  logRequestStart: vi.fn(() => ({ path: '/api/x', method: 'GET' })),
  logRequestComplete: vi.fn(),
  logRequestError: vi.fn(),
}))
vi.mock('@/lib/feedback/anti-spam', () => ({
  detectSpam: vi.fn(() =>
    Promise.resolve({ is_spam: false, reason: '', score: 0 })
  ),
}))
vi.mock('@/lib/cache/CacheManager', () => ({
  getCacheManager: () => ({
    get: vi.fn(() => null),
    set: vi.fn(),
    invalidate: vi.fn(),
    clear: vi.fn(),
    getHitRate: vi.fn(() => 0),
    getStats: vi.fn(() => ({ hits: 0, misses: 0, size: 0, hitRate: 0 })),
  }),
  CachePresets: { LONG: 300 },
}))
vi.mock('@/lib/web-vitals-db', () => ({
  getWebVitalsDB: () => ({
    getStats: vi.fn(() => ({ total: 0, avgLCP: 0, avgCLS: 0, avgFID: 0, avgINP: 0 })),
    getRecentVitals: vi.fn(() => []),
    insertVitals: vi.fn(),
    getVitalsByRoute: vi.fn(() => []),
  }),
}))
vi.mock('@/lib/rate-limiting-gateway', () => ({
  createRateLimitingGateway: h.mockCreateGateway,
}))
vi.mock('@/lib/errors', async (importOriginal) => {
  const a = (await importOriginal()) as Record<string, unknown>
  return {
    ...a,
    createAppError: vi.fn(),
    formatErrorMessage: vi.fn((e: unknown) => (e instanceof Error ? e.message : String(e))),
  }
})
vi.mock('@sentry/nextjs', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  init: vi.fn(),
  MetricsClient: vi.fn(),
  setUser: vi.fn(),
  setTag: vi.fn(),
  setExtra: vi.fn(),
}))

// ── 路由导入（mock 声明之后） ──────────────────────────────────────────────
import { GET as vitalsGET } from '../vitals/route'
import { GET as tasksGET } from '../tasks/route'
import { GET as feedbackGET } from '../feedback/route'
import { GET as ratingsGET } from '../ratings/route'
import { GET as exportJobsGET } from '../export/jobs/route'
import { GET as analyticsGET } from '../analytics/metrics/route'
import { GET as webVitalsGET } from '../web-vitals/route'
import { GET as rateLimitGET } from '../rate-limit/route'

// ── 通用契约断言 ──────────────────────────────────────────────────────────
/**
 * 递归收集分页/计数语义的数值字段（键名命中分页或计数词汇），
 * 断言每个都是有限数且非 null。仅断言数值字段，不碰 legit null
 * （如可空字符串字段），避免误伤各路由既有响应结构。
 */
const NUMERIC_KEY_RE =
  /^(page|limit|offset|per_page|pageSize|total|totalPages|count|hours|deleted|average|totalRequests|allowedRequests|rejectedRequests|rejectionRate|hitRate|hits|misses|size)$/i

function collectNumericFields(value: unknown, path: string, out: Array<[string, unknown]>) {
  if (value === null || typeof value !== 'object') return
  if (Array.isArray(value)) {
    value.forEach((item, i) => collectNumericFields(item, `${path}[${i}]`, out))
    return
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const p = path ? `${path}.${k}` : k
    if (NUMERIC_KEY_RE.test(k)) out.push([p, v])
    collectNumericFields(v, p, out)
  }
}

/**
 * 契约断言：状态 200|400、JSON 文本无 NaN、分页/计数字段为有限数且非 null。
 * 返回 {status, text, body} 供各端点进一步断言字段路径。
 */
async function assertContract(
  response: Response,
  opts: { expectedStatus?: number[] } = {}
) {
  const allowed = opts.expectedStatus ?? [200, 400]
  const text = await response.text()
  expect(
    allowed,
    `status=${response.status} body=${text.slice(0, 400)}`
  ).toContain(response.status)
  expect(response.status).not.toBe(500)
  // NaN 泄漏：JSON.stringify(NaN) 本会变 null，但真实响应若手工拼文本仍可能出现字面量；
  // 同时检查 '"null"' 出现在分页键上由下方数值字段断言兜底。
  expect(text).not.toContain('NaN')
  const body = text ? JSON.parse(text) : null
  const fields: Array<[string, unknown]> = []
  collectNumericFields(body, '', fields)
  for (const [path, v] of fields) {
    expect(
      v,
      `字段 ${path} 应为有限数，实际=${JSON.stringify(v)}`
    ).not.toBeNull()
    expect(typeof v === 'number' && Number.isFinite(v), `字段 ${path}=${v}`).toBe(true)
  }
  return { status: response.status, text, body, fields }
}

function req(path: string, query = '') {
  return new NextRequest(`http://localhost${path}${query}`)
}

// ── 每端点重置（不删除 mock 实现，重挂默认返回值） ────────────────────────
beforeEach(() => {
  vi.clearAllMocks()
  // 数据库默认：count 行 total=0 + 列表空（feedback/ratings 两次 queryRows 序列）
  ;(mockDb.queryRows as ReturnType<typeof vi.fn>).mockReset()
  ;(mockDb.queryRows as ReturnType<typeof vi.fn>)
    .mockReturnValueOnce([{ total: 0 }])
    .mockReturnValueOnce([])
  h.mockQueryRows.mockReset()
  h.mockQueryRows.mockReturnValue([])
  h.queryJobs.mockReset()
  h.queryJobs.mockResolvedValue({
    jobs: [],
    total: 0,
    page: 1,
    pageSize: 20,
    totalPages: 0,
  })
  h.authMiddleware.mockReset()
  h.authMiddleware.mockResolvedValue({ status: 200 })
  h.mockIsConnected.mockResolvedValue(true)
  h.mockGetType.mockReturnValue('memory')
  h.mockCreateGateway.mockReset()
  h.mockCreateGateway.mockReturnValue({
    storage: { isConnected: h.mockIsConnected, getType: h.mockGetType },
  })
  // tasks 的 prepare/get 应答（count 查询返回 total、列表查询返回空数组）
  ;(mockDb.prepare as ReturnType<typeof vi.fn>).mockReset()
  ;(mockDb.prepare as ReturnType<typeof vi.fn>).mockImplementation((sql: string) => ({
    get: vi.fn(() => ({ total: 250 })),
    all: vi.fn(() => []),
    run: vi.fn(),
  }))
})

// ══ /api/vitals（真实 error-handler 信封：body.data.*） ══════════════════
describe('T994 GET /api/vitals — 路由级契约', () => {
  const MALICIOUS = [
    '?limit=abc',
    '?limit=999999',
    '?limit=-5',
    '?limit=Infinity',
    '?offset=abc',
    '?offset=-5',
    '?offset=999999999',
    '?limit=abc&offset=abc',
    '?limit=10abc',
    '?before=abc',
  ]
  for (const q of MALICIOUS) {
    it(`200|400 且无 NaN 泄漏：${q}`, async () => {
      const res = await vitalsGET(req('/api/vitals', q))
      const { body } = await assertContract(res)
      // vitals 200 信封：{success,data:{data,pagination:{total,limit,offset},stats}}
      if (body && typeof body === 'object' && 'pagination' in (body.data ?? {})) {
        expect(Number.isFinite(body.data.pagination.limit)).toBe(true)
        expect(Number.isFinite(body.data.pagination.offset)).toBe(true)
        expect(Number.isFinite(body.data.pagination.total)).toBe(true)
        expect(Array.isArray(body.data.data)).toBe(true)
      }
    })
  }
})

// ══ /api/tasks（body.data.{page,limit,total,totalPages}） ════════════════
describe('T994 GET /api/tasks — 路由级契约', () => {
  const MALICIOUS = [
    '?limit=abc',
    '?limit=999999',
    '?limit=-5',
    '?limit=Infinity',
    '?page=abc',
    '?page=-5',
    '?page=999999999',
    '?page=abc&limit=abc',
    '?page=10abc',
    '?limit=',
  ]
  for (const q of MALICIOUS) {
    it(`200|400 且无 NaN 泄漏：${q}`, async () => {
      const res = await tasksGET(req('/api/tasks', q))
      const { body, status } = await assertContract(res)
      if (status === 200) {
        expect(Number.isFinite(body.data.page)).toBe(true)
        expect(Number.isFinite(body.data.limit)).toBe(true)
        expect(Number.isFinite(body.data.total)).toBe(true)
      }
    })
  }
})

// ══ /api/feedback（body.data.data 列表 + body.data.meta.{page,per_page}） ═
describe('T994 GET /api/feedback — 路由级契约', () => {
  const MALICIOUS = [
    '?page=abc',
    '?per_page=abc',
    '?page=999999',
    '?per_page=999999',
    '?per_page=-5',
    '?page=abc&per_page=abc',
    '?page=10abc',
    '?per_page=Infinity',
    '?rating_min=abc',
    '?rating_max=abc',
    '?rating_min=10abc&rating_max=NaN',
  ]
  for (const q of MALICIOUS) {
    it(`200|400 且无 NaN 泄漏：${q}`, async () => {
      const res = await feedbackGET(req('/api/feedback', q))
      const { body, status } = await assertContract(res)
      if (status === 200 && body?.data?.meta) {
        expect(Number.isFinite(body.data.meta.page)).toBe(true)
        expect(Number.isFinite(body.data.meta.per_page)).toBe(true)
        expect(Number.isFinite(body.data.meta.total)).toBe(true)
      }
    })
  }
})

// ══ /api/ratings（body.data 列表 + body.meta.{page,per_page}） ══════════
describe('T994 GET /api/ratings — 路由级契约', () => {
  const MALICIOUS = [
    '?page=abc',
    '?per_page=abc',
    '?page=999999',
    '?per_page=999999',
    '?per_page=-5',
    '?page=abc&per_page=abc',
    '?page=10abc',
    '?per_page=Infinity',
    '?rating_min=abc',
    '?rating_max=abc',
    '?rating_min=10abc&rating_max=NaN',
  ]
  for (const q of MALICIOUS) {
    it(`200|400 且无 NaN 泄漏：${q}`, async () => {
      const res = await ratingsGET(req('/api/ratings', q))
      const { body, status } = await assertContract(res)
      if (status === 200 && body?.meta) {
        expect(Number.isFinite(body.meta.page)).toBe(true)
        expect(Number.isFinite(body.meta.per_page)).toBe(true)
        expect(Number.isFinite(body.meta.total)).toBe(true)
      }
    })
  }
})

// ══ /api/export/jobs（NextResponse.json 直出：{jobs,total,page,pageSize}） ═
describe('T994 GET /api/export/jobs — 路由级契约', () => {
  const MALICIOUS = [
    '?page=abc',
    '?pageSize=abc',
    '?page=999999999',
    '?pageSize=999999',
    '?page=-5&pageSize=-5',
    '?page=abc&pageSize=abc',
    '?page=10abc',
    '?pageSize=Infinity',
    '?page=NaN&pageSize=NaN',
  ]
  for (const q of MALICIOUS) {
    it(`200|400 且无 NaN 泄漏：${q}`, async () => {
      const res = await exportJobsGET(req('/api/export/jobs', q))
      const { body, status } = await assertContract(res)
      // queryJobs 桩在恶意输入时收到的是路由真实解析结果（clamp 后有限数）
      for (const call of h.queryJobs.mock.calls) {
        const arg = call[0] as { page: unknown; pageSize: unknown }
        expect(Number.isFinite(arg.page as number)).toBe(true)
        expect(Number.isFinite(arg.pageSize as number)).toBe(true)
      }
      if (status === 200 && body && typeof body === 'object' && 'page' in body) {
        expect(Number.isFinite(body.page)).toBe(true)
        expect(Number.isFinite(body.pageSize)).toBe(true)
        expect(Number.isFinite(body.total)).toBe(true)
      }
    })
  }
})

// ══ /api/analytics/metrics（非法 -> 真实 400；合法 -> body.data.pagination） ═
describe('T994 GET /api/analytics/metrics — 路由级契约', () => {
  const MALICIOUS = [
    '?page=abc',
    '?limit=abc',
    '?page=999999999',
    '?limit=999999',
    '?limit=-5',
    '?page=-5',
    '?page=abc&limit=abc',
    '?page=10abc',
    '?limit=Infinity',
    '?page=NaN',
  ]
  for (const q of MALICIOUS) {
    it(`200|400 且无 NaN 泄漏：${q}`, async () => {
      const res = await analyticsGET(req('/api/analytics/metrics', q))
      const { body, status } = await assertContract(res)
      if (status === 200 && body?.data?.pagination) {
        expect(Number.isFinite(body.data.pagination.page)).toBe(true)
        expect(Number.isFinite(body.data.pagination.limit)).toBe(true)
        expect(Number.isFinite(body.data.pagination.total)).toBe(true)
      }
    })
  }
})

// ══ /api/web-vitals（body.data.hours，stats 由桩提供固定有限数） ════════
describe('T994 GET /api/web-vitals — 路由级契约', () => {
  const MALICIOUS = [
    '?hours=abc',
    '?hours=999999',
    '?hours=-5',
    '?hours=Infinity',
    '?hours=NaN',
    '?hours=10abc',
    '?hours=',
    '?hours=0',
  ]
  for (const q of MALICIOUS) {
    it(`200|400 且无 NaN 泄漏：${q}`, async () => {
      const res = await webVitalsGET(req('/api/web-vitals', q))
      const { body } = await assertContract(res)
      if (body?.data && typeof body.data === 'object') {
        expect(Number.isFinite(body.data.hours)).toBe(true)
      }
    })
  }
})

// ══ /api/rate-limit/keys（_count 未进响应，仅 keys/count/cursor） ════════
describe('T994 GET /api/rate-limit/keys — 路由级契约', () => {
  const MALICIOUS = [
    '?count=abc',
    '?count=999999',
    '?count=-5',
    '?count=Infinity',
    '?count=NaN',
    '?count=10abc',
    '?count=',
    '?count=0',
  ]
  for (const q of MALICIOUS) {
    it(`200|400 且无 NaN 泄漏：${q}`, async () => {
      const res = await rateLimitGET(req('/api/rate-limit/keys', q))
      const { body } = await assertContract(res)
      if (body?.data && typeof body.data === 'object') {
        expect(Array.isArray(body.data.keys)).toBe(true)
        expect(Number.isFinite(body.data.count)).toBe(true)
        expect(Number.isFinite(body.data.cursor)).toBe(true)
      }
    })
  }
})
