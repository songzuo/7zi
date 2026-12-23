/**
 * T647b — pagination param guards for search endpoints.
 *
 * Assertions are against the args actually captured by the mocked
 * engine / repository (防假绿), plus response-shape checks.
 * Endpoints: /api/search/v2 (GET+POST), /api/search/history (GET),
 *            /api/search/autocomplete (GET)
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { parseBoundedFloatParam, parseBoundedIntParam } from '../params'

const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  getRecent: vi.fn(),
  getPopular: vi.fn(),
  getTrending: vi.fn(),
  getByTarget: vi.fn(),
  getAll: vi.fn(),
  getAutocompleteSuggestions: vi.fn(),
}))

vi.mock('@/lib/auth/require-bearer', () => ({ requireBearerAuth: vi.fn(async () => ({ ok: true, user: { userId: 'u-test' } })) }))

vi.mock('@/lib/search/unified-search', () => ({
  getGlobalUnifiedSearchManager: () => ({ search: mocks.search }),
}))

vi.mock('@/lib/search/history-manager', () => ({
  getGlobalHistoryManager: () => ({
    getRecent: mocks.getRecent,
    getPopular: mocks.getPopular,
    getTrending: mocks.getTrending,
    getByTarget: mocks.getByTarget,
    getAll: mocks.getAll,
  }),
}))

vi.mock('@/lib/search/advanced-search', () => ({
  getGlobalSearchManager: () => ({
    getAutocompleteSuggestions: mocks.getAutocompleteSuggestions,
  }),
}))

vi.mock('@/lib/api/error-handler', async () => {
  const { NextResponse } = await import('next/server')
  return {
    createSuccessResponse: (data: unknown) =>
      NextResponse.json({ success: true, data }),
    createErrorResponse: (error: unknown) =>
      NextResponse.json(
        {
          success: false,
          error: error instanceof Error ? error.message : String(error),
        },
        { status: 500 }
      ),
    createValidationError: (message: string) =>
      NextResponse.json({ success: false, error: message }, { status: 400 }),
  }
})

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}))

// Imported after mocks (vi.mock is hoisted, but keep ordering explicit).
import { GET as v2GET, POST as v2POST } from '../v2/route'
import { GET as historyGET } from '../history/route'
import { GET as autocompleteGET } from '../autocomplete/route'

type AnyObj = Record<string, any>

async function body(res: Response): Promise<AnyObj> {
  return res.json()
}

function entry(i: number): AnyObj {
  return {
    query: `q${i}`,
    resultCount: 1,
    timestamp: Date.now() - i * 1000,
    target: 'tasks',
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.search.mockResolvedValue({
    results: [{ item: { id: '1', type: 'task', title: 'alpha' }, score: 0.9 }],
    pagination: { total: 1, page: 1, pageSize: 50, hasMore: false },
    statistics: { totalResults: 1 },
  })
  mocks.getRecent.mockImplementation(async (limit: number) =>
    Array.from({ length: 5 }, (_, i) => entry(i)).slice(0, Math.max(0, limit))
  )
  mocks.getByTarget.mockResolvedValue(Array.from({ length: 5 }, (_, i) => entry(i)))
  mocks.getPopular.mockResolvedValue([{ query: 'q0', count: 3 }])
  mocks.getTrending.mockResolvedValue([{ query: 'q1', score: 0.5 }])
  mocks.getAll.mockResolvedValue(Array.from({ length: 5 }, (_, i) => entry(i)))
  mocks.getAutocompleteSuggestions.mockResolvedValue(
    Array.from({ length: 15 }, (_, i) => ({
      text: `suggestion-${i}`,
      type: 'entity',
      score: 1 - i / 100,
    }))
  )
})

describe('params helpers', () => {
  const opts = { defaultValue: 50, min: 1, max: 1000 }
  it('empty / whitespace / null / partial-junk fall back to default (not 0)', () => {
    expect(parseBoundedIntParam('', opts)).toBe(50)
    expect(parseBoundedIntParam('   ', opts)).toBe(50)
    expect(parseBoundedIntParam(null, opts)).toBe(50)
    expect(parseBoundedIntParam(undefined, opts)).toBe(50)
    expect(parseBoundedIntParam('10abc', opts)).toBe(50)
    expect(parseBoundedIntParam('abc', opts)).toBe(50)
    expect(parseBoundedIntParam('Infinity', opts)).toBe(50)
    expect(parseBoundedIntParam(Infinity, opts)).toBe(50)
  })
  it('finite values are truncated + clamped', () => {
    expect(parseBoundedIntParam('10.9', opts)).toBe(10)
    expect(parseBoundedIntParam('-3', opts)).toBe(1)
    expect(parseBoundedIntParam('0', opts)).toBe(1)
    expect(parseBoundedIntParam('999999', opts)).toBe(1000)
    expect(parseBoundedIntParam('25', opts)).toBe(25)
  })
  it('float helper clamps without truncating', () => {
    const f = { defaultValue: 0.3, min: 0, max: 1 }
    expect(parseBoundedFloatParam('', f)).toBe(0.3)
    expect(parseBoundedFloatParam('abc', f)).toBe(0.3)
    expect(parseBoundedFloatParam('0.55', f)).toBe(0.55)
    expect(parseBoundedFloatParam('5', f)).toBe(1)
    expect(parseBoundedFloatParam('-1', f)).toBe(0)
    expect(parseBoundedFloatParam(0, f)).toBe(0)
  })
})

describe('v2 GET pagination guards', () => {
  const cases: Array<{
    name: string
    qs: string
    limit: number
    offset: number
    fuzzyThreshold: number
  }> = [
    { name: 'defaults when absent', qs: 'q=test', limit: 50, offset: 0, fuzzyThreshold: 0.3 },
    { name: 'valid values pass through', qs: 'q=test&limit=25&offset=5&fuzzyThreshold=0.7', limit: 25, offset: 5, fuzzyThreshold: 0.7 },
    { name: 'NaN / non-numeric -> defaults', qs: 'q=test&limit=abc&offset=xyz&fuzzyThreshold=abc', limit: 50, offset: 0, fuzzyThreshold: 0.3 },
    { name: 'empty string -> defaults (not 0)', qs: 'q=test&limit=&offset=&fuzzyThreshold=', limit: 50, offset: 0, fuzzyThreshold: 0.3 },
    { name: 'negative -> floors', qs: 'q=test&limit=-5&offset=-3', limit: 1, offset: 0, fuzzyThreshold: 0.3 },
    { name: 'zero limit -> 1, zero offset -> 0', qs: 'q=test&limit=0&offset=0', limit: 1, offset: 0, fuzzyThreshold: 0.3 },
    { name: 'decimals truncated (threshold kept)', qs: 'q=test&limit=10.9&offset=2.7&fuzzyThreshold=0.55', limit: 10, offset: 2, fuzzyThreshold: 0.55 },
    { name: 'Infinity -> defaults', qs: 'q=test&limit=Infinity&offset=-Infinity&fuzzyThreshold=Infinity', limit: 50, offset: 0, fuzzyThreshold: 0.3 },
    { name: 'over-limit truncated to 1000', qs: 'q=test&limit=999999&offset=999999', limit: 1000, offset: 1000, fuzzyThreshold: 0.3 },
    { name: 'threshold over 1 -> 1', qs: 'q=test&fuzzyThreshold=5', limit: 50, offset: 0, fuzzyThreshold: 1 },
    { name: 'threshold negative -> 0', qs: 'q=test&fuzzyThreshold=-1', limit: 50, offset: 0, fuzzyThreshold: 0 },
    { name: 'partial junk -> default', qs: 'q=test&limit=10abc', limit: 50, offset: 0, fuzzyThreshold: 0.3 },
  ]

  it.each(cases)('$name', async ({ qs, limit, offset, fuzzyThreshold }) => {
    const res = await v2GET(new NextRequest(`http://localhost/api/search/v2?${qs}`))
    expect(res.status).toBe(200)

    const captured = mocks.search.mock.calls[0][0]
    expect(captured.limit).toBe(limit)
    expect(captured.offset).toBe(offset)
    expect(captured.fuzzyThreshold).toBe(fuzzyThreshold)

    const data = await body(res)
    expect(data.success).toBe(true)
    expect(Object.keys(data.data).sort()).toEqual(
      ['engine', 'filters', 'query', 'results', 'pagination', 'sort', 'statistics'].sort()
    )
    expect(data.data.query).toBe('test')
  })
})

describe('v2 POST body guards', () => {
  async function post(payload: AnyObj) {
    return v2POST(
      new NextRequest('http://localhost/api/search/v2', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
    )
  }

  const cases: Array<{
    name: string
    payload: AnyObj
    limit: number
    offset: number
    fuzzyThreshold: number
  }> = [
    { name: 'defaults when absent', payload: { query: 'x' }, limit: 50, offset: 0, fuzzyThreshold: 0.3 },
    { name: 'valid values pass through', payload: { query: 'x', limit: 7, offset: 3, fuzzyThreshold: 0.9 }, limit: 7, offset: 3, fuzzyThreshold: 0.9 },
    { name: 'explicit 0 limit -> 1 (not default 50)', payload: { query: 'x', limit: 0, offset: 0 }, limit: 1, offset: 0, fuzzyThreshold: 0.3 },
    { name: 'negative -> floors', payload: { query: 'x', limit: -2, offset: -9 }, limit: 1, offset: 0, fuzzyThreshold: 0.3 },
    { name: 'non-numeric strings -> defaults', payload: { query: 'x', limit: 'abc', offset: 'zz', fuzzyThreshold: 'abc' }, limit: 50, offset: 0, fuzzyThreshold: 0.3 },
    { name: 'decimals truncated', payload: { query: 'x', limit: 12.8, offset: 1.9 }, limit: 12, offset: 1, fuzzyThreshold: 0.3 },
    { name: 'over-limit -> 1000', payload: { query: 'x', limit: 99999, offset: 88888, fuzzyThreshold: 2 }, limit: 1000, offset: 1000, fuzzyThreshold: 1 },
    { name: 'threshold 0 preserved (not default)', payload: { query: 'x', fuzzyThreshold: 0 }, limit: 50, offset: 0, fuzzyThreshold: 0 },
    { name: 'null -> defaults', payload: { query: 'x', limit: null, offset: null, fuzzyThreshold: null }, limit: 50, offset: 0, fuzzyThreshold: 0.3 },
  ]

  it.each(cases)('$name', async ({ payload, limit, offset, fuzzyThreshold }) => {
    const res = await post(payload)
    expect(res.status).toBe(200)
    const captured = mocks.search.mock.calls[0][0]
    expect(captured.limit).toBe(limit)
    expect(captured.offset).toBe(offset)
    expect(captured.fuzzyThreshold).toBe(fuzzyThreshold)
  })
})

describe('history GET limit guard', () => {
  const cases: Array<{ name: string; qs: string; limit: number }> = [
    { name: 'default when absent', qs: '', limit: 20 },
    { name: 'valid passes through', qs: 'limit=7', limit: 7 },
    { name: 'NaN/non-numeric -> default', qs: 'limit=abc', limit: 20 },
    { name: 'empty -> default (not 0)', qs: 'limit=', limit: 20 },
    { name: 'negative -> 1', qs: 'limit=-4', limit: 1 },
    { name: 'zero -> 1', qs: 'limit=0', limit: 1 },
    { name: 'decimal truncated', qs: 'limit=5.9', limit: 5 },
    { name: 'Infinity -> default', qs: 'limit=Infinity', limit: 20 },
    { name: 'over-limit -> 1000', qs: 'limit=999999', limit: 1000 },
  ]

  it.each(cases)('$name', async ({ qs, limit }) => {
    const res = await historyGET(
      new NextRequest(`http://localhost/api/search/history?${qs}`)
    )
    expect(res.status).toBe(200)
    expect(mocks.getRecent).toHaveBeenCalledWith(limit)

    const data = await body(res)
    expect(data.success).toBe(true)
    expect(Object.keys(data.data).sort()).toEqual(['entries', 'limit', 'total', 'type'].sort())
    expect(data.data.limit).toBe(limit)
    expect(data.data.type).toBe('recent')
  })

  it('popular branch receives guarded limit', async () => {
    const res = await historyGET(
      new NextRequest('http://localhost/api/search/history?type=popular&limit=999999')
    )
    expect(res.status).toBe(200)
    expect(mocks.getPopular).toHaveBeenCalledWith(1000)
    const data = await body(res)
    expect(data.data.limit).toBe(1000)
    expect(data.data.type).toBe('popular')
  })

  it('trending branch receives guarded limit', async () => {
    const res = await historyGET(
      new NextRequest('http://localhost/api/search/history?type=trending&limit=-1')
    )
    expect(res.status).toBe(200)
    expect(mocks.getTrending).toHaveBeenCalledWith(1)
  })

  it('target branch slices with guarded limit', async () => {
    const res = await historyGET(
      new NextRequest('http://localhost/api/search/history?type=recent&target=tasks&limit=3')
    )
    expect(res.status).toBe(200)
    expect(mocks.getByTarget).toHaveBeenCalledWith('tasks')
    const data = await body(res)
    expect(data.data.entries).toHaveLength(3)
    expect(data.data.limit).toBe(3)
  })
})

describe('autocomplete GET limit guard', () => {
  const cases: Array<{
    name: string
    qs: string
    count: number
    hasMore: boolean
  }> = [
    { name: 'default 10 when absent', qs: 'q=a', count: 10, hasMore: true },
    { name: 'valid passes through', qs: 'q=a&limit=3', count: 3, hasMore: true },
    { name: 'NaN/non-numeric -> default 10', qs: 'q=a&limit=abc', count: 10, hasMore: true },
    { name: 'empty -> default 10 (not 0)', qs: 'q=a&limit=', count: 10, hasMore: true },
    { name: 'negative -> 1', qs: 'q=a&limit=-2', count: 1, hasMore: true },
    { name: 'zero -> 1', qs: 'q=a&limit=0', count: 1, hasMore: true },
    { name: 'decimal truncated', qs: 'q=a&limit=4.9', count: 4, hasMore: true },
    { name: 'Infinity -> default 10', qs: 'q=a&limit=Infinity', count: 10, hasMore: true },
    { name: 'over autocomplete cap 100 -> all 15, hasMore false', qs: 'q=a&limit=999999', count: 15, hasMore: false },
    // R318-B (D5)：hasMore 口径改为「引擎原始长度 >= limit」（满页即可能还有）。
    { name: 'exact fit -> hasMore true (pre-slice length >= limit)', qs: 'q=a&limit=15', count: 15, hasMore: true },
  ]

  it.each(cases)('$name', async ({ qs, count, hasMore }) => {
    const res = await autocompleteGET(
      new NextRequest(`http://localhost/api/search/autocomplete?${qs}`)
    )
    expect(res.status).toBe(200)

    const data = await body(res)
    expect(Object.keys(data).sort()).toEqual(['count', 'hasMore', 'query', 'suggestions'].sort())
    expect(data.query).toBe('a')
    expect(data.suggestions).toHaveLength(count)
    expect(data.count).toBe(count)
    expect(data.hasMore).toBe(hasMore)
  })

  it('target mapping unchanged (indices arg)', async () => {
    await autocompleteGET(
      new NextRequest('http://localhost/api/search/autocomplete?q=a&target=task&limit=2')
    )
    expect(mocks.getAutocompleteSuggestions).toHaveBeenCalledWith('a', {
      indices: ['tasks'],
      includeHistory: true,
    })

    vi.clearAllMocks()
    mocks.getAutocompleteSuggestions.mockResolvedValue([])
    await autocompleteGET(
      new NextRequest('http://localhost/api/search/autocomplete?q=a&target=all&history=false')
    )
    expect(mocks.getAutocompleteSuggestions).toHaveBeenCalledWith('a', {
      indices: undefined,
      includeHistory: false,
    })
  })
})
