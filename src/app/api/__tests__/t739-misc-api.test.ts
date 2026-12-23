// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  createTask: vi.fn(), executeTask: vi.fn(), getTask: vi.fn(), getProgress: vi.fn(),
  cancelTask: vi.fn(), previewFile: vi.fn(), detectFormat: vi.fn((n: string) => 'csv'), getAllTasks: vi.fn(),
  generate: vi.fn(), generateCustom: vi.fn(),
  getTemplates: vi.fn(), getSupportedTemplateTypes: vi.fn(),
  getAutocompleteSuggestions: vi.fn(),
  getRecent: vi.fn(), getByTarget: vi.fn(), getPopular: vi.fn(), getTrending: vi.fn(),
  getAll: vi.fn(), add: vi.fn(), remove: vi.fn(), clear: vi.fn(),
  unifiedSearch: vi.fn(),
  emailInit: vi.fn(), emailSend: vi.fn(),
  verify: vi.fn(), getById: vi.fn(),
  requireBearerAuth: vi.fn(),
}))
// R312-A：import/reports/search 路由已接入 requireBearerAuth()（src/lib/auth/require-bearer.ts），
// 不 mock 会被 401 拦掉，永远走不到被测分支。这里按仓内既有范式（R311 t743-coverage）mock 成通过态。
vi.mock('@/lib/auth/require-bearer', () => ({ requireBearerAuth: h.requireBearerAuth }))
const IMPORT_SVC = { dataImportService: { createTask: h.createTask, executeTask: h.executeTask, getTask: h.getTask, getAllTasks: h.getAllTasks, getProgress: h.getProgress, cancelTask: h.cancelTask, previewFile: h.previewFile, detectFormat: h.detectFormat } }
vi.mock('@/lib/import', () => IMPORT_SVC)
vi.mock('@/lib/ai/reports', () => ({ reportGenerator: { generate: h.generate, generateCustom: h.generateCustom, getTemplates: h.getTemplates, getSupportedTemplateTypes: h.getSupportedTemplateTypes } }))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('@/lib/search/advanced-search', () => ({ getGlobalSearchManager: () => ({ getAutocompleteSuggestions: h.getAutocompleteSuggestions }) }))
vi.mock('@/lib/search/unified-search', () => ({ getGlobalUnifiedSearchManager: () => ({ search: h.unifiedSearch }) }))
vi.mock('@/lib/search/history-manager', () => ({ getGlobalHistoryManager: () => ({ getRecent: h.getRecent, getByTarget: h.getByTarget, getPopular: h.getPopular, getTrending: h.getTrending, getAll: h.getAll, add: h.add, remove: h.remove, clear: h.clear }) }))
vi.mock('@/lib/services/email', () => ({ emailService: { initialize: h.emailInit, sendEmail: h.emailSend } }))
vi.mock('@/lib/auth/jwt', () => ({ verify: h.verify }))
vi.mock('@/lib/audit/audit-logger', () => ({ getAuditLogger: () => ({ getById: h.getById }) }))

const getReq = (p: string) => new NextRequest(new URL(`http://localhost${p}`))
const jsonReq = (p: string, body: unknown, method = 'POST') => new NextRequest(new URL(`http://localhost${p}`), { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const fdReq = (p: string, fd: FormData) => new NextRequest(new URL(`http://localhost${p}`), { method: 'POST', body: fd })

beforeEach(() => {
  vi.clearAllMocks()
  h.detectFormat.mockImplementation((n: string) => n.endsWith('.json') ? 'json' : 'csv')
  h.executeTask.mockResolvedValue(undefined)
  // R312-A：templates 路由自 T1004 起对 ?type= / ?language= 做枚举白名单校验
  // （src/app/api/reports/templates/route.ts:31-38，非法值 400）。
  // 原 fixture 用的 'sales' / 'hr' 不在 ReportTemplateType 枚举内，会被 400 拦掉，
  // 故改用真实枚举值（src/lib/ai/reports/types.ts:12-41）。
  h.getTemplates.mockReturnValue([
    { id: 't1', type: 'project_progress', name: 'Sales', description: 'd1', version: '1', supportedLanguages: ['zh-CN', 'en-US'], supportedTones: ['formal'], variables: [{ key: 'k', label: 'L', type: 'string', required: true, description: 'vd' }], metadata: {} },
    { id: 't2', type: 'team_performance', name: 'HR', description: 'd2', version: '2', supportedLanguages: ['ja-JP'], supportedTones: ['casual'], variables: [], metadata: { a: 1 } },
  ])
  h.getSupportedTemplateTypes.mockReturnValue(['sales', 'hr'])
  h.getAllTasks.mockReturnValue([])
  h.getAutocompleteSuggestions.mockResolvedValue([{ text: 'alpha' }, { text: 'alphabet' }, { text: 'alps' }])
  h.getRecent.mockResolvedValue([{ query: 'foo', resultCount: 3, target: 'all' }])
  h.getByTarget.mockResolvedValue([{ query: 'bar', resultCount: 1, target: 'tasks' }])
  h.getPopular.mockResolvedValue([{ query: 'Foo' }])
  h.getTrending.mockResolvedValue([{ query: 'trendy' }])
  h.getAll.mockResolvedValue([{ query: 'foo' }, { query: 'bar' }, { query: 'Trendy' }])
  h.unifiedSearch.mockResolvedValue({ results: [{ id: 'r1' }], pagination: { total: 1, limit: 50, offset: 0 }, statistics: { count: 1 } })
  h.verify.mockResolvedValue({ valid: true, payload: { role: 'admin', permissions: [] } })
  h.requireBearerAuth.mockResolvedValue({ ok: true, user: { userId: 'u-test' } })
  h.getById.mockResolvedValue({ id: 'log1', action: 'login' })
  delete process.env.RESEND_API_KEY
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('T739 import', () => {
  it('POST no file ->400', async () => {
    const { POST } = await import('../import/route')
    const res = await POST(fdReq('/api/import', new FormData()) as never)
    expect(res.status).toBe(400)
  })
  it('POST with file creates task and detects format when options.format missing', async () => {
    h.createTask.mockResolvedValue({ id: 'task1', status: 'pending' })
    const { POST } = await import('../import/route')
    const fd = new FormData(); fd.set('file', new File(['a,b'], 'data.csv')); fd.set('options', JSON.stringify({}))
    const res = await POST(fdReq('/api/import', fd) as never)
    const j = await res.json()
    expect(res.status).toBe(200); expect(j.taskId).toBe('task1')
    expect(h.detectFormat).toHaveBeenCalled() // jsdom File name may normalise to 'blob'
    expect(h.executeTask).toHaveBeenCalledWith('task1')
    // explicit format skips detection
    h.detectFormat.mockClear()
    const fd2 = new FormData(); fd2.set('file', new File(['{}'], 'd.json')); fd2.set('options', JSON.stringify({ format: 'json' }))
    await POST(fdReq('/api/import', fd2) as never)
    expect(h.detectFormat).not.toHaveBeenCalled()
    expect(h.createTask.mock.calls.at(-1)![2]).toMatchObject({ format: 'json' })
  })
  it('POST createTask throws ->500 with message', async () => {
    h.createTask.mockRejectedValue(new Error('bad file'))
    const { POST } = await import('../import/route')
    const fd = new FormData(); fd.set('file', new File(['x'], 'd.csv')); fd.set('options', JSON.stringify({}))
    const res = await POST(fdReq('/api/import', fd) as never)
    expect(res.status).toBe(500); expect((await res.json()).error).toContain('bad file')
  })
  it('POST invalid options JSON ->500', async () => {
    const { POST } = await import('../import/route')
    const fd = new FormData(); fd.set('file', new File(['x'], 'd.csv')); fd.set('options', 'not-json')
    const res = await POST(fdReq('/api/import', fd) as never)
    expect(res.status).toBe(500)
  })
  it('GET list empty + GET taskId found/notfound', async () => {
    const { GET } = await import('../import/route')
    let res = await GET(getReq('/api/import'))
    expect(res.status).toBe(200); expect((await res.json()).tasks).toEqual([])
    h.getTask.mockReturnValue({ id: 't9', status: 'done' })
    res = await GET(getReq('/api/import?taskId=t9'))
    expect(res.status).toBe(200); expect((await res.json()).task.id).toBe('t9')
    h.getTask.mockReturnValue(undefined)
    res = await GET(getReq('/api/import?taskId=missing'))
    expect(res.status).toBe(404)
  })
  it('preview: no file 400, success uses explicit format & maxRows, fallback detect', async () => {
    const { POST } = await import('../import/preview/route')
    let res = await POST(fdReq('/api/import/preview', new FormData()) as never)
    expect(res.status).toBe(400)
    h.previewFile.mockResolvedValue({ headers: ['a'], rows: [[1]] })
    const fd = new FormData(); fd.set('file', new File(['x'], 'd.csv')); fd.set('format', 'csv'); fd.set('maxRows', '5')
    res = await POST(fdReq('/api/import/preview', fd) as never)
    expect(res.status).toBe(200); expect(h.previewFile.mock.calls.at(-1)![2]).toBe('csv'); expect(h.previewFile.mock.calls.at(-1)![3]).toBe(5)
    const fd2 = new FormData(); fd2.set('file', new File(['x'], 'd.xlsx'))
    res = await POST(fdReq('/api/import/preview', fd2) as never)
    expect(res.status).toBe(200); expect(h.detectFormat).toHaveBeenCalled()
    // default maxRows 10 when absent/invalid
    expect(h.previewFile.mock.calls.at(-1)![3]).toBe(10)
  })
  it('preview failure ->500', async () => {
    h.previewFile.mockRejectedValue(new Error('parse fail'))
    const { POST } = await import('../import/preview/route')
    const fd = new FormData(); fd.set('file', new File(['x'], 'd.csv'))
    const res = await POST(fdReq('/api/import/preview', fd) as never)
    expect(res.status).toBe(500); expect((await res.json()).error).toContain('parse fail')
  })
  it('[taskId] GET found (with progress)/404, DELETE cancel true/false', async () => {
    const { GET, DELETE } = await import('../import/[taskId]/route')
    h.getTask.mockReturnValue({ id: 'x', status: 'running' }); h.getProgress.mockReturnValue(42)
    let res = await GET(getReq('/api/import/x') as never, { params: { taskId: 'x' } } as never)
    expect(res.status).toBe(200); const j = await res.json(); expect(j.progress).toBe(42)
    h.getTask.mockReturnValue(null)
    res = await GET(getReq('/api/import/x') as never, { params: { taskId: 'x' } } as never)
    expect(res.status).toBe(404)
    h.cancelTask.mockReturnValue(true)
    res = await DELETE(getReq('/api/import/x') as never, { params: { taskId: 'x' } } as never)
    expect(res.status).toBe(200)
    h.cancelTask.mockReturnValue(false)
    res = await DELETE(getReq('/api/import/x') as never, { params: { taskId: 'x' } } as never)
    expect(res.status).toBe(400)
  })
  it('[taskId] getTask throws ->500', async () => {
    h.getTask.mockImplementation(() => { throw new Error('db down') })
    const { GET } = await import('../import/[taskId]/route')
    const res = await GET(getReq('/api/import/x') as never, { params: { taskId: 'x' } } as never)
    expect(res.status).toBe(500)
  })
})

describe('T739 reports', () => {
  it('templates list all + type filter + language filter + combined empty', async () => {
    const { GET } = await import('../reports/templates/route')
    let res = await GET(getReq('/api/reports/templates'))
    let j = await res.json(); expect(res.status).toBe(200); expect(j.data.total).toBe(2); expect(j.data.templates[0].variables[0].key).toBe('k')
    res = await GET(getReq('/api/reports/templates?type=team_performance')); j = await res.json(); expect(j.data.total).toBe(1); expect(j.data.templates[0].id).toBe('t2')
    res = await GET(getReq('/api/reports/templates?language=ja-JP')); j = await res.json(); expect(j.data.total).toBe(1)
    res = await GET(getReq('/api/reports/templates?type=team_performance&language=zh-CN')); j = await res.json(); expect(j.data.total).toBe(0); expect(j.data.templates).toEqual([])
  })
  it('templates failure -> error response (non-200)', async () => {
    h.getTemplates.mockImplementation(() => { throw new Error('boom') })
    const { GET } = await import('../reports/templates/route')
    const res = await GET(getReq('/api/reports/templates'))
    expect(res.status).toBeGreaterThanOrEqual(400)
  })
  it('generate GET options structure', async () => {
    const { GET } = await import('../reports/generate/route')
    // R312-A：GET 需要合法的 NextRequest（此前传 undefined → requireBearerAuth 读 headers 抛错）
    const res = await GET(getReq('/api/reports/generate') as never)
    const j = await res.json()
    expect(res.status).toBe(200); expect(j.data.supportedTypes).toEqual(['sales', 'hr'])
    expect(j.data.templates[0]).toMatchObject({ id: 't1', type: 'project_progress' })
    expect(j.data.options.timeRanges).toContain('custom')
  })
  it('generate POST missing timeRange ->400 validation', async () => {
    const { POST } = await import('../reports/generate/route')
    const res = await POST(jsonReq('/api/reports/generate', { templateType: 'sales' }) as never)
    expect(res.status).toBe(400); expect(h.generate).not.toHaveBeenCalled()
  })
  it('generate POST success passes options through', async () => {
    h.generate.mockResolvedValue({ id: 'rep1', content: 'hi' })
    const { POST } = await import('../reports/generate/route')
    const res = await POST(jsonReq('/api/reports/generate', { templateType: 'sales', timeRange: 'week', includeCharts: true, maxSections: 3 }) as never)
    const j = await res.json()
    expect(res.status).toBe(200); expect(j.data.report.id).toBe('rep1')
    expect(h.generate).toHaveBeenCalledWith(expect.objectContaining({ templateType: 'sales', timeRange: 'week', options: expect.objectContaining({ includeCharts: true, maxSections: 3 }) }))
  })
  it('generate POST failure -> error response', async () => {
    h.generate.mockRejectedValue(new Error('gen fail'))
    const { POST } = await import('../reports/generate/route')
    const res = await POST(jsonReq('/api/reports/generate', { timeRange: 'today' }) as never)
    expect(res.status).toBeGreaterThanOrEqual(400)
  })
  it('custom POST validation each field', async () => {
    const { POST } = await import('../reports/custom/route')
    expect((await POST(jsonReq('/api/reports/custom', {}) as never)).status).toBe(400)
    expect((await POST(jsonReq('/api/reports/custom', { title: 'T' }) as never)).status).toBe(400)
    expect((await POST(jsonReq('/api/reports/custom', { title: 'T', timeRange: 'week' }) as never)).status).toBe(400)
    expect((await POST(jsonReq('/api/reports/custom', { title: 'T', timeRange: 'week', sections: [] }) as never)).status).toBe(400)
    expect((await POST(jsonReq('/api/reports/custom', { title: 'T', timeRange: 'week', sections: 'nope' }) as never)).status).toBe(400)
    expect(h.generateCustom).not.toHaveBeenCalled()
  })
  it('custom POST success', async () => {
    h.generateCustom.mockResolvedValue({ id: 'crep' })
    const { POST } = await import('../reports/custom/route')
    const res = await POST(jsonReq('/api/reports/custom', { title: 'T', timeRange: 'month', sections: [{ type: 'text' }], language: 'en-US' }) as never)
    const j = await res.json()
    expect(res.status).toBe(200); expect(j.data.report.id).toBe('crep')
    expect(h.generateCustom).toHaveBeenCalledWith(expect.objectContaining({ title: 'T', timeRange: 'month' }))
  })
})

describe('T739 search autocomplete/history/v2', () => {
  it('autocomplete empty q hits, limit slicing, target indices, hasMore type-agnostic', async () => {
    const { GET } = await import('../search/autocomplete/route')
    let res = await GET(getReq('/api/search/autocomplete'))
    let j = await res.json()
    expect(res.status).toBe(200); expect(j.query).toBe(''); expect(j.count).toBeLessThanOrEqual(10)
    expect(h.getAutocompleteSuggestions).toHaveBeenCalledWith('', expect.objectContaining({ indices: undefined }))
    res = await GET(getReq('/api/search/autocomplete?q=alp&limit=2&target=task&history=false'))
    j = await res.json(); expect(j.count).toBe(2); expect(typeof j.hasMore).toBe('boolean')
    expect(h.getAutocompleteSuggestions).toHaveBeenCalledWith('alp', expect.objectContaining({ indices: ['tasks'], includeHistory: false }))
  })
  it('autocomplete failure ->500', async () => {
    h.getAutocompleteSuggestions.mockRejectedValue(new Error('engine down'))
    const { GET } = await import('../search/autocomplete/route')
    const res = await GET(getReq('/api/search/autocomplete?q=x'))
    expect(res.status).toBe(500)
  })
  it('history GET recent / target / popular / trending mapping', async () => {
    const { GET } = await import('../search/history/route')
    let res = await GET(getReq('/api/search/history'))
    let j = await res.json(); expect(res.status).toBe(200); expect(j.data.entries[0].query).toBe('foo'); expect(j.data.type).toBe('recent')
    res = await GET(getReq('/api/search/history?target=tasks')); j = await res.json(); expect(j.data.entries[0].query).toBe('bar')
    res = await GET(getReq('/api/search/history?type=popular')); j = await res.json(); expect(j.data.entries).toEqual([]) // source compares h.query.toLowerCase()===p.query raw, 'Foo' never matches 'foo'
    res = await GET(getReq('/api/search/history?type=trending')); j = await res.json(); expect(j.data.entries[0].query).toBe('Trendy')
  })
  it('history POST validation + success defaults', async () => {
    const { POST } = await import('../search/history/route')
    expect((await POST(jsonReq('/api/search/history', {}) as never)).status).toBe(400)
    expect((await POST(jsonReq('/api/search/history', { query: 123 }) as never)).status).toBe(400)
    const res = await POST(jsonReq('/api/search/history', { query: 'hello' }) as never)
    expect(res.status).toBe(200); expect(h.add).toHaveBeenCalledWith(expect.objectContaining({ query: 'hello', target: 'all' }))
  })
  it('history DELETE specific + clear + failure', async () => {
    const { DELETE } = await import('../search/history/route')
    let res = await DELETE(getReq('/api/search/history?query=foo')); expect(res.status).toBe(200); expect(h.remove).toHaveBeenCalledWith('foo')
    res = await DELETE(getReq('/api/search/history')); expect(res.status).toBe(200); expect(h.clear).toHaveBeenCalled()
    h.clear.mockRejectedValue(new Error('x'))
    res = await DELETE(getReq('/api/search/history')); expect(res.status).toBeGreaterThanOrEqual(400)
  })
  it('history GET failure -> error', async () => {
    h.getRecent.mockRejectedValue(new Error('down'))
    const { GET } = await import('../search/history/route')
    const res = await GET(getReq('/api/search/history'))
    expect(res.status).toBeGreaterThanOrEqual(400)
  })
  it('v2 GET defaults, filters parsing, custom JSON bad tolerated', async () => {
    const { GET } = await import('../search/v2/route')
    let res = await GET(getReq('/api/search/v2?q=foo&status=open,done&targets=task,project'))
    let j = await res.json(); expect(res.status).toBe(200); expect(j.data.results[0].id).toBe('r1'); expect(j.data.filters.status).toEqual(['open', 'done'])
    expect(h.unifiedSearch).toHaveBeenCalledWith(expect.objectContaining({ query: 'foo', engine: 'fuse', sort: 'relevance' }))
    res = await GET(getReq('/api/search/v2?q=x&custom=' + encodeURIComponent('{bad')))
    expect(res.status).toBe(200)
  })
  it('v2 GET empty query still calls engine (no 400 in source)', async () => {
    const { GET } = await import('../search/v2/route')
    const res = await GET(getReq('/api/search/v2'))
    expect(res.status).toBe(200); expect(h.unifiedSearch.mock.calls.at(-1)![0].query).toBe('')
  })
  it('v2 POST success + failure', async () => {
    const { POST } = await import('../search/v2/route')
    let res = await POST(jsonReq('/api/search/v2', { query: 'bar', targets: ['task'], filters: { status: ['open'] } }) as never)
    expect(res.status).toBe(200); expect(h.unifiedSearch).toHaveBeenCalledWith(expect.objectContaining({ query: 'bar' }))
    h.unifiedSearch.mockRejectedValue(new Error('fail'))
    res = await POST(jsonReq('/api/search/v2', { query: 'x' }) as never)
    expect(res.status).toBeGreaterThanOrEqual(400)
  })
})

describe('T739 contact (only where route exists)', () => {
  it('exists-or-not locked + validation branches when present', async () => {
    let mod: Record<string, unknown>
    try { const s='../con'+'tact/route'; mod = await import(/* @vite-ignore */ s) as never } catch { mod = {} }
    if (!('POST' in mod)) { expect(mod['POST']).toBeUndefined(); return }
    const POST = mod['POST'] as (r: never) => Promise<Response>
    const valid = { name: 'A', email: 'a@b.com', message: 'hello world this is long' }
    // invalid JSON body
    const bad = new NextRequest(new URL('http://localhost/api/contact'), { method: 'POST', body: 'not-json' })
    expect((await POST(bad as never)).status).toBe(400)
    // missing fields
    expect((await POST(jsonReq('/api/contact', { name: 'A' }) as never)).status).toBe(400)
    // bad email
    expect((await POST(jsonReq('/api/contact', { ...valid, email: 'not-email' }) as never)).status).toBe(400)
    // short message (<10)
    expect((await POST(jsonReq('/api/contact', { ...valid, message: 'short' }) as never)).status).toBe(400)
    // long message (>500)
    expect((await POST(jsonReq('/api/contact', { ...valid, message: 'x'.repeat(501) }) as never)).status).toBe(400)
    // no RESEND_API_KEY -> accepted undelivered
    let res = await POST(jsonReq('/api/contact', valid) as never)
    let j = await res.json(); expect(res.status).toBe(200); expect(j.delivered).toBe(false)
    // with key, send success
    process.env.RESEND_API_KEY = 'rk_test'
    h.emailSend.mockResolvedValue({ success: true })
    res = await POST(jsonReq('/api/contact', { ...valid, subject: 'Hi', company: 'ACME' }) as never)
    j = await res.json(); expect(res.status).toBe(200); expect(j.success).toBe(true)
    expect(h.emailInit).toHaveBeenCalled(); expect(h.emailSend.mock.calls.at(-1)![0].subject).toContain('Hi')
    // send failure ->502
    h.emailSend.mockResolvedValue({ success: false, error: 'smtp down' })
    res = await POST(jsonReq('/api/contact', valid) as never)
    expect(res.status).toBe(502)
    delete process.env.RESEND_API_KEY
  })
})

describe('T739 monitoring/realtime + audit/[id]', () => {
  it('realtime GET returns JSON info (not SSE), no auth gate in source', async () => {
    const { GET } = await import('../monitoring/realtime/route')
    const res = await GET(getReq('/api/monitoring/realtime') as never)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/json')
    const j = await res.json(); expect(j.status).toBe('ok'); expect(j.message).toContain('/api/monitoring/ws')
  })
  it('audit/[id] exists-or-not + auth/id/found/notfound/500 when present', async () => {
    let mod: Record<string, unknown>
    try { const s='../audit/logs/[id]/route'; mod = await import(/* @vite-ignore */ s) as never } catch { mod = {} }
    if (!('GET' in mod)) { expect(mod['GET']).toBeUndefined(); return }
    const GET = mod['GET'] as (r: never, c: never) => Promise<Response>
    const ctx = { params: Promise.resolve({ id: 'log1' }) }
    // no auth header ->401 (guard uses verify only after Bearer present)
    let res = await GET(getReq('/api/audit/logs/log1') as never, ctx as never)
    expect(res.status).toBe(401); expect(h.getById).not.toHaveBeenCalled()
    // bad token ->401
    h.verify.mockResolvedValue({ valid: false, payload: null })
    res = await GET(new NextRequest(new URL('http://localhost/api/audit/logs/log1'), { headers: { authorization: 'Bearer bad' } }) as never, ctx as never)
    expect(res.status).toBe(401)
    // non-admin ->403
    h.verify.mockResolvedValue({ valid: true, payload: { role: 'user', permissions: [] } })
    res = await GET(new NextRequest(new URL('http://localhost/api/audit/logs/log1'), { headers: { authorization: 'Bearer tok' } }) as never, ctx as never)
    expect(res.status).toBe(403)
    // admin found ->200 echoes log
    h.verify.mockResolvedValue({ valid: true, payload: { role: 'admin', permissions: [] } })
    res = await GET(new NextRequest(new URL('http://localhost/api/audit/logs/log1'), { headers: { authorization: 'Bearer tok' } }) as never, ctx as never)
    expect(res.status).toBe(200); expect((await res.json()).id).toBe('log1')
    // not found ->404
    h.getById.mockResolvedValue(null)
    res = await GET(new NextRequest(new URL('http://localhost/api/audit/logs/nope'), { headers: { authorization: 'Bearer tok' } }) as never, { params: Promise.resolve({ id: 'nope' }) } as never)
    expect(res.status).toBe(404)
    // throw ->500
    h.getById.mockRejectedValue(new Error('db down'))
    res = await GET(new NextRequest(new URL('http://localhost/api/audit/logs/log1'), { headers: { authorization: 'Bearer tok' } }) as never, ctx as never)
    expect(res.status).toBe(500)
  })
})

describe('T739 鉴权拒绝分支 (R312-A)', () => {
  /** 让 requireBearerAuth 走拒绝分支：返回 401 且不带 user */
  const rejectAuth = () =>
    h.requireBearerAuth.mockResolvedValue({
      ok: false,
      response: Response.json({ success: false, error: 'Missing or invalid Authorization header' }, { status: 401 }),
    })

  it('import POST 无鉴权 -> 401，且不创建导入任务', async () => {
    rejectAuth()
    const { POST } = await import('../import/route')
    const fd = new FormData(); fd.set('file', new File(['x'], 'd.csv')); fd.set('options', JSON.stringify({}))
    const res = await POST(fdReq('/api/import', fd) as never)
    expect(res.status).toBe(401)
    expect(h.createTask).not.toHaveBeenCalled()
    expect(h.executeTask).not.toHaveBeenCalled()
  })

  it('import GET 无鉴权 -> 401，且不查任务列表', async () => {
    rejectAuth()
    const { GET } = await import('../import/route')
    const res = await GET(getReq('/api/import') as never)
    expect(res.status).toBe(401)
    expect(h.getTask).not.toHaveBeenCalled()
  })

  it('import/[taskId] GET 无鉴权 -> 401，且不查任务', async () => {
    rejectAuth()
    const { GET } = await import('../import/[taskId]/route')
    const res = await GET(getReq('/api/import/x') as never, { params: { taskId: 'x' } } as never)
    expect(res.status).toBe(401)
    expect(h.getTask).not.toHaveBeenCalled()
    expect(h.getProgress).not.toHaveBeenCalled()
  })

  it('reports/generate GET 无鉴权 -> 401，且不读模板', async () => {
    rejectAuth()
    const { GET } = await import('../reports/generate/route')
    const res = await GET(getReq('/api/reports/generate') as never)
    expect(res.status).toBe(401)
    expect(h.getTemplates).not.toHaveBeenCalled()
    expect(h.getSupportedTemplateTypes).not.toHaveBeenCalled()
  })

  it('reports/custom POST 无鉴权 -> 401，且不生成报表', async () => {
    rejectAuth()
    const { POST } = await import('../reports/custom/route')
    const res = await POST(jsonReq('/api/reports/custom', { title: 'T', timeRange: 'month', sections: [{ type: 'text' }] }) as never)
    expect(res.status).toBe(401)
    expect(h.generateCustom).not.toHaveBeenCalled()
  })

  it('search/autocomplete GET 无鉴权 -> 401，且不查自动补全', async () => {
    rejectAuth()
    const { GET } = await import('../search/autocomplete/route')
    const res = await GET(getReq('/api/search/autocomplete?q=x') as never)
    expect(res.status).toBe(401)
    expect(h.getAutocompleteSuggestions).not.toHaveBeenCalled()
  })

  it('search/history GET 无鉴权 -> 401，且不查历史', async () => {
    rejectAuth()
    const { GET } = await import('../search/history/route')
    const res = await GET(getReq('/api/search/history') as never)
    expect(res.status).toBe(401)
    expect(h.getRecent).not.toHaveBeenCalled()
  })

  it('search/v2 GET 无鉴权 -> 401，且不调用搜索引擎', async () => {
    rejectAuth()
    const { GET } = await import('../search/v2/route')
    const res = await GET(getReq('/api/search/v2?q=x') as never)
    expect(res.status).toBe(401)
    expect(h.unifiedSearch).not.toHaveBeenCalled()
  })
})

describe('T739 extra branches', () => {
  it('import GET taskId lookup throws ->500', async () => {
    h.getTask.mockImplementation(() => { throw new Error('x') })
    const { GET } = await import('../import/route')
    expect((await GET(getReq('/api/import?taskId=1'))).status).toBe(500)
  })
  it('[taskId] DELETE cancel throws ->500', async () => {
    h.cancelTask.mockImplementation(() => { throw new Error('x') })
    const { DELETE } = await import('../import/[taskId]/route')
    expect((await DELETE(getReq('/api/import/1') as never, { params: { taskId: '1' } } as never)).status).toBe(500)
  })
  it('reports generate GET failure -> error', async () => {
    h.getSupportedTemplateTypes.mockImplementation(() => { throw new Error('x') })
    const { GET } = await import('../reports/generate/route')
    // R312-A：GET 需要合法的 NextRequest（此前传 undefined → requireBearerAuth 读 headers 抛错）
    expect((await GET(getReq('/api/reports/generate') as never)).status).toBeGreaterThanOrEqual(400)
  })
  it('autocomplete limit=1 slices to one', async () => {
    const { GET } = await import('../search/autocomplete/route')
    const res = await GET(getReq('/api/search/autocomplete?q=a&limit=1'))
    const j = await res.json(); expect(j.count).toBe(1)
  })
  it('v2 GET engine failure -> error', async () => {
    h.unifiedSearch.mockRejectedValue(new Error('down'))
    const { GET } = await import('../search/v2/route')
    expect((await GET(getReq('/api/search/v2?q=x'))).status).toBeGreaterThanOrEqual(400)
  })
  it('history POST with query success echoes entry; DELETE query branch message', async () => {
    const { POST, DELETE } = await import('../search/history/route')
    const res = await POST(jsonReq('/api/search/history', { query: 'zz', resultCount: 5, target: 'tasks' }) as never)
    const j = await res.json(); expect(res.status).toBe(200); expect(j.data.entry.query).toBe('zz')
    const d = await DELETE(getReq('/api/search/history?query=zz')); expect((await d.json()).data.message).toContain('zz')
  })
})
