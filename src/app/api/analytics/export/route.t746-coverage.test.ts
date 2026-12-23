/**
 * T746 — analytics/export 增量覆盖（文件内容真断言：CSV 转义/无表头、JSON、文件名拼接、GET 信封）。
 * 既有 route.test 已覆盖基础路径，此处补分支细节，不重复。
 * 两树共同分支：非法 JSON / 非对象 body 在 7zi 旧版走外层 catch→500、workspace 显式 400 —— 差异分支不纳入断言，
 * 仅锁定两树一致的行为（格式校验、无数据校验、CSV/JSON 内容）。
 */
import { describe, it, expect, vi } from 'vitest'
import { NextRequest } from 'next/server'
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), debug: vi.fn(), warn: vi.fn() } }))
// R312-A：export 路由已接入 requireBearerAuth()（src/app/api/analytics/export/route.ts:153,252），
// 不 mock 会被 401 拦掉，永远走不到被测分支。按仓内既有范式
// （src/app/api/analytics/export/route.test.ts:17）mock 成通过态。
vi.mock('@/lib/auth/require-bearer', () => ({ requireBearerAuth: vi.fn(async () => ({ ok: true, user: { userId: 'u-test' } })) }))
import { POST, GET } from './route'

const post = (b: any) => POST(new NextRequest('http://localhost/api/analytics/export', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b),
} as any))
const text = async (r: any) => r.text()

describe('T746 analytics/export content branches', () => {
  it('CSV without headers omits header row', async () => {
    const t = await text(await post({ format: 'csv', includeHeaders: false, data: [{ a: 1, b: 2 }, { a: 3, b: 4 }] }))
    expect(t).toBe('1,2\n3,4')
  })

  it('CSV quotes commas/quotes/newlines and doubles inner quotes; null -> empty', async () => {
    const t = await text(await post({ format: 'csv', data: [{ v: 'a,b', q: 'say "hi"', n: null, nl: 'x\ny' }] }))
    expect(t).toBe('v,q,n,nl\n"a,b","say ""hi""",,"x\ny"')
  })

  it('CSV single-column rows and default filename analytics-export_<today>.csv', async () => {
    const res = await post({ format: 'csv', data: [{ only: 'x' }] })
    const today = new Date().toISOString().split('T')[0]
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="analytics-export_${today}.csv"`)
    expect(res.headers.get('content-type')).toBe('text/csv')
    expect(await text(res)).toBe('only\nx')
  })

  it('JSON pretty format parses back equal and content-type json', async () => {
    const data = [{ ts: 1, v: 2.5 }, { ts: 2, v: null }]
    const res = await post({ format: 'json', data })
    expect(res.headers.get('content-type')).toBe('application/json')
    const t = await text(res)
    expect(JSON.parse(t)).toEqual(data)
    expect(t).toContain('\n  ') // pretty indent 2
  })

  it('dateRange filename uses start_to_end and ignores base timestamp', async () => {
    const res = await post({ format: 'json', filename: 'rep', data: [{ a: 1 }], dateRange: { start: '2026-01-02T10:00:00Z', end: '2026-01-03T10:00:00Z' } })
    expect(res.headers.get('content-disposition')).toContain('filename="rep_2026-01-02_to_2026-01-03.json"')
  })

  it('unsupported format pdf on workspace -> 400 validation (7zi accepts pdf content-type only in helper; POST switch rejects) - locked if 400', async () => {
    const res = await post({ format: 'pdf', data: [{ a: 1 }] })
    // workspace: ['csv','xlsx','json'] check -> 400. 7zi same POST check exists (helper pdf entry unused).
    expect(res.status).toBe(400)
  })

  it('missing data / non-array data / empty array all 400', async () => {
    expect((await post({ format: 'csv' })).status).toBe(400)
    expect((await post({ format: 'csv', data: 'nope' })).status).toBe(400)
    expect((await post({ format: 'csv', data: [] })).status).toBe(400)
  })

  it('format omitted defaults to csv', async () => {
    const res = await post({ data: [{ a: 1 }] })
    expect(res.headers.get('content-type')).toBe('text/csv')
    expect(await text(res)).toBe('a\n1')
  })

  it('GET returns formats/maxRecords/options envelope', async () => {
    // R312-A：GET 需要合法的 NextRequest（此前传 undefined → requireBearerAuth 读 headers 抛错）
    const j = await (await GET(new NextRequest('http://localhost/api/analytics/export') as any)).json()
    expect(j.success).toBe(true)
    expect(j.data.formats).toEqual(['csv', 'xlsx', 'json'])
    expect(j.data.maxRecords).toBe(10000)
    expect(j.data.options.includeHeaders).toEqual(['true', 'false'])
    expect(j.data.options.timeRange).toContain('custom')
    expect(typeof j.timestamp).toBe('string')
  })

  it('CSV rows with heterogeneous keys: later-row extra keys dropped (headers from first row)', async () => {
    const t = await text(await post({ format: 'csv', data: [{ a: 1 }, { a: 2, b: 99 }] }))
    expect(t).toBe('a\n1\n2')
  })

  it('CSV undefined values render empty', async () => {
    const t = await text(await post({ format: 'csv', data: [{ a: 1, b: 2 }, { a: 3 }] }))
    expect(t).toBe('a,b\n1,2\n3,')
  })

  // R312-A：鉴权拒绝分支（requireBearerAuth 返回 401）——原先不可达，现在有机器校验。
  it('鉴权拒绝 → POST 401，不产出任何导出内容', async () => {
    const { requireBearerAuth } = await import('@/lib/auth/require-bearer')
    vi.mocked(requireBearerAuth).mockResolvedValueOnce({
      ok: false,
      response: Response.json({ success: false, error: 'Missing or invalid Authorization header' }, { status: 401 }),
    })
    const res = await post({ format: 'csv', data: [{ a: 1 }] })
    expect(res.status).toBe(401)
    expect(res.headers.get('content-disposition')).toBeNull()
    expect(res.headers.get('content-type')).toContain('application/json')
  })

  it('鉴权拒绝 → GET 401，不返回导出选项信封', async () => {
    const { requireBearerAuth } = await import('@/lib/auth/require-bearer')
    vi.mocked(requireBearerAuth).mockResolvedValueOnce({
      ok: false,
      response: Response.json({ success: false, error: 'Missing or invalid Authorization header' }, { status: 401 }),
    })
    const res = await GET(new NextRequest('http://localhost/api/analytics/export') as any)
    expect(res.status).toBe(401)
    const j = await res.json()
    expect(j.success).toBe(false)
    expect(j.data).toBeUndefined()
  })
})
