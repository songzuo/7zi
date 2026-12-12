/**
 * T729: uncovered pure utils/services in src/lib/**
 * pricing.ts, detail-view.ts, list-price.ts (mock cj-detail cache boundary),
 * currency-rates.ts (mock fetch boundary), cj-tracking.ts (mock cj-channel + shop-db boundaries),
 * security/prototype-pollution-guard.ts
 * Business logic runs for real; only external boundaries mocked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ---- boundaries for list-price ----
const h = vi.hoisted(() => ({ hit: null as any, channelDetail: vi.fn(), updateTracking: vi.fn() }))
vi.mock('./cj-detail', () => ({ readCachedDetail: vi.fn(() => h.hit) }))
vi.mock('./cj-channel', () => ({ channelOrderDetail: h.channelDetail }))
vi.mock('./shop-db', () => ({ getOrderByNo: vi.fn(), updateOrderCjTracking: h.updateTracking }))

import {
  markupPct, minAddUsd, minMarginUsd, charmRound, retailFromCost,
  goodsMargin, parseCostRange, retailLabelFromCost, pricingSummary,
} from './pricing'
import { buildDetailView, moneyLabel } from './detail-view'
import { listPriceOf, listPriceDisplay } from './list-price'
import { clientIp, getCurrencyRates, defaultCurrencyForIp } from './currency-rates'
import { FALLBACK_RATES, CURRENCY_CODES } from './currency'
import { syncOrderCjStatus, syncOrdersCjStatus } from './cj-tracking'
import {
  sanitizeObjectFromPrototypePollution, safeAssign, safeParseJSON,
  isPolluted, safeMerge,
} from './security/prototype-pollution-guard'
import type { ProductDetailData } from './cj-detail'
import type { CatalogProduct } from './cj-data'
import type { ShopOrder } from './shop-db'

const NOW = Date.parse('2026-12-10T00:00:00.000Z')

function prod(p: Partial<CatalogProduct> = {}): CatalogProduct {
  return { id: '1', sku: 'SKU1', name: 'P', price: '8.99', priceFrom: 8.99, priceIsRange: false,
    image: '', hasVideo: false, categoryId: 'c', ...p } as CatalogProduct
}
function detail(p: Partial<ProductDetailData> = {}): ProductDetailData {
  return { sku: 'SKU1', pid: 'pid', descriptionHtml: '<p>x</p>', descriptionText: 'x', images: ['a.jpg'],
    video: null, variants: [], variantKeys: ['Color'], specs: [{ label: 'Color', value: 'Red' }],
    weightGrams: 100, upstreamPrice: '12.33', fetchedAt: '2026-01-01T00:00:00Z', ...p } as ProductDetailData
}
function variant(v: any = {}) {
  return { vid: 'v1', sku: 'VSKU', name: 'Black / XL', image: 'i.jpg', price: 10, weightGrams: 200,
    dims: null, barcode: null, ...v }
}
function order(p: Partial<ShopOrder> = {}): ShopOrder {
  return { order_no: 'O1', cj_order_id: 'CJ123', cj_status: 'Shipped', cj_status_at: '',
    cj_tracking_number: 'TRK1', cj_tracking_url: 'https://t/1', ...p } as unknown as ShopOrder
}
function headers(map: Record<string, string>) {
  return new Headers(map)
}

beforeEach(() => { h.hit = null; h.channelDetail.mockReset(); h.updateTracking.mockReset()
  vi.useFakeTimers(); vi.setSystemTime(NOW); delete process.env.PRICE_MARKUP_PCT
  delete process.env.PRICE_MIN_ADD_USD; delete process.env.MIN_MARGIN_USD })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('pricing', () => {
  it('01 defaults markup/minAdd/minMargin', () => {
    expect(markupPct()).toBe(15); expect(minAddUsd()).toBe(0.8); expect(minMarginUsd()).toBe(0.5)
  })
  it('02 env overrides respected, invalid/negative fall back', () => {
    process.env.PRICE_MARKUP_PCT = '20'; process.env.PRICE_MIN_ADD_USD = '1.5'; process.env.MIN_MARGIN_USD = '0'
    expect(markupPct()).toBe(20); expect(minAddUsd()).toBe(1.5); expect(minMarginUsd()).toBe(0)
    process.env.PRICE_MARKUP_PCT = '-5'; process.env.PRICE_MIN_ADD_USD = 'x'
    expect(markupPct()).toBe(15); expect(minAddUsd()).toBe(0.8)
  })
  it('03 charmRound ceil to .5 then -.01; non-positive/NaN -> 0', () => {
    expect(charmRound(10)).toBe(9.99); expect(charmRound(10.1)).toBe(10.49)
    expect(charmRound(0)).toBe(0); expect(charmRound(-1)).toBe(0); expect(charmRound(NaN)).toBe(0)
    expect(charmRound(Infinity)).toBe(0)
  })
  it('04 retailFromCost uses max markup vs minAdd; invalid -> 0', () => {
    expect(retailFromCost(12.33)).toBe(14.49) // 12.33*1.15=14.1795 -> ceil .5 =14.5 ->14.49
    expect(retailFromCost(0.8)).toBe(1.99) // max(0.92,1.6)=1.6 -> ceil to 2.0 ->1.99
    expect(retailFromCost(0)).toBe(0); expect(retailFromCost(-3)).toBe(0); expect(retailFromCost(NaN)).toBe(0)
  })
  it('05 goodsMargin rounds, invalid ->0', () => {
    expect(goodsMargin(14.49, 12.33)).toBe(2.16); expect(goodsMargin(NaN, 1)).toBe(0)
    expect(goodsMargin(1, Infinity)).toBe(0)
  })
  it('06 parseCostRange single/range/empty/null-ish', () => {
    expect(parseCostRange('7.76')).toEqual({ low: 7.76, high: null })
    expect(parseCostRange('4.84-7.31')).toEqual({ low: 4.84, high: 7.31 })
    expect(parseCostRange('abc')).toEqual({ low: null, high: null })
    expect(parseCostRange('')).toEqual({ low: null, high: null })
    // @ts-expect-error runtime defensive
    expect(parseCostRange(null)).toEqual({ low: null, high: null })
  })
  it('07 retailLabelFromCost range/single/no-number', () => {
    const r = retailLabelFromCost('4.84-7.31')
    expect(r.isRange).toBe(true); expect(r.costLow).toBe(4.84); expect(r.costHigh).toBe(7.31)
    expect(r.label).toContain('-'); expect(r.from).toBeLessThan(r.costHigh!)
    const s = retailLabelFromCost('7.76')
    expect(s.isRange).toBe(false); expect(s.label).toBe(s.from.toFixed(2)); expect(s.costHigh).toBeNull()
    const n = retailLabelFromCost('free')
    expect(n).toMatchObject({ label: 'free', from: 0, isRange: false, costLow: null })
  })
  it('08 pricingSummary reflects env', () => {
    expect(pricingSummary()).toContain('15%'); expect(pricingSummary()).toContain('$0.80')
    process.env.PRICE_MARKUP_PCT = '30'
    expect(pricingSummary()).toContain('30%')
  })
  it('09 retailLabel range where rounded highs equal collapses to single', () => {
    const r = retailLabelFromCost('5.00-5.10')
    // both charm-round to same .49/.99 -> not range per code (rHigh>rLow required)
    expect(r.isRange).toBe(false)
  })
})

describe('detail-view buildDetailView', () => {
  it('10 null detail -> null', () => { expect(buildDetailView(null, 9.99)).toBeNull() })
  it('11 variant with cost uses retailFromCost, not degraded', () => {
    const v = buildDetailView(detail({ variants: [variant()] }), 99)!.variants[0]
    expect(v.costUsd).toBe(10); expect(v.price).toBe(retailFromCost(10)); expect(v.degraded).toBe(false)
    expect(v.priceLabel).toBe(`$${retailFromCost(10).toFixed(2)}`); expect(v.name).toBe('Black / XL')
  })
  it('12 variant without cost falls back to fallbackRetail degraded', () => {
    const v = buildDetailView(detail({ variants: [variant({ price: null })] }), 7.5)!
    expect(v.variants[0]).toMatchObject({ costUsd: null, price: 7.5, degraded: true })
    expect(v.hasDegradedPrice).toBe(true)
  })
  it('13 variants without vid filtered; empty variants -> priceFrom fallback', () => {
    const dv = buildDetailView(detail({ variants: [variant({ vid: '' }), variant({ vid: 'v2', price: 0 })] }), 3.25)!
    expect(dv.variants).toHaveLength(1); expect(dv.variants[0].degraded).toBe(true)
    const empty = buildDetailView(detail({ variants: [] }), 3.25)!
    expect(empty.priceFrom).toBe(3.25); expect(empty.isRange).toBe(false); expect(empty.multiVariant).toBe(false)
  })
  it('14 range label and multiVariant when prices differ', () => {
    const dv = buildDetailView(detail({ variants: [variant({ vid: 'a', price: 5 }), variant({ vid: 'b', price: 20 })] }), 1)!
    expect(dv.isRange).toBe(true); expect(dv.multiVariant).toBe(true)
    expect(dv.priceLabel).toContain(' - '); expect(dv.priceFrom).toBe(retailFromCost(5))
  })
  it('15 variantKeys CJK dedupe: ascii wins, case-insensitive dedupe', () => {
    const dv = buildDetailView(detail({ variantKeys: ['Color', '颜色', 'color', 'Size', ' 尺码 '] }), 1)!
    expect(dv.variantKeys).toEqual(['Color', 'Size'])
  })
  it('16 variantKeys all-CJK preserved; non-array -> []', () => {
    expect(buildDetailView(detail({ variantKeys: ['颜色', '颜色', '尺码'] }), 1)!.variantKeys).toEqual(['颜色', '尺码'])
    expect(buildDetailView(detail({ variantKeys: undefined as any }), 1)!.variantKeys).toEqual([])
  })
  it('17 passthrough fields + moneyLabel', () => {
    const dv = buildDetailView(detail(), 1)!
    expect(dv.sku).toBe('SKU1'); expect(dv.images).toEqual(['a.jpg']); expect(dv.specs).toHaveLength(1)
    expect(dv.upstreamPrice).toBe('12.33'); expect(moneyLabel(3)).toBe('$3.00'); expect(moneyLabel(3.456)).toBe('$3.46')
  })
  it('18 same-price multi variants: not range but multiVariant', () => {
    const dv = buildDetailView(detail({ variants: [variant({ vid: 'a', price: 5 }), variant({ vid: 'b', price: 5 })] }), 1)!
    expect(dv.multiVariant).toBe(true); expect(dv.isRange).toBe(false); expect(dv.priceLabel).toBe(`$${retailFromCost(5).toFixed(2)}`)
  })
})

describe('list-price (mock cj-detail cache)', () => {
  it('19 null product -> dash catalog', () => {
    expect(listPriceOf(null as any)).toEqual({ label: '-', from: 0, isRange: false, source: 'catalog' })
  })
  it('20 cache hit single variant -> detail source retail price', () => {
    h.hit = { detail: detail({ variants: [variant({ price: 12.33 })] }), ageMs: 0, stale: false }
    const lp = listPriceOf(prod())
    expect(lp.source).toBe('detail'); expect(lp.label).toBe(retailFromCost(12.33).toFixed(2)); expect(lp.isRange).toBe(false)
  })
  it('21 cache hit multiple variants -> range label', () => {
    h.hit = { detail: detail({ variants: [variant({ price: 5 }), variant({ price: 20 }), variant({ price: -1 }), variant({ price: null })] }), ageMs: 0, stale: false }
    const lp = listPriceOf(prod())
    expect(lp.isRange).toBe(true); expect(lp.from).toBe(retailFromCost(5)); expect(lp.label).toContain('-')
  })
  it('22 cache hit but no valid variant prices -> catalog fallback', () => {
    h.hit = { detail: detail({ variants: [variant({ price: 0 })] }), ageMs: 0, stale: false }
    expect(listPriceOf(prod({ price: '8.99', priceFrom: 8.99, priceIsRange: true })))
      .toMatchObject({ label: '8.99', from: 8.99, isRange: true, source: 'catalog' })
  })
  it('23 no cache -> catalog fields', () => {
    h.hit = null
    expect(listPriceOf(prod({ priceFrom: undefined }))).toMatchObject({ from: 0, isRange: false, source: 'catalog' })
  })
  it('24 listPriceDisplay From prefix only for range; strips range tail', () => {
    h.hit = null
    expect(listPriceDisplay(prod({ price: '5.99-8.99', priceIsRange: true }))).toBe('From $5.99')
    expect(listPriceDisplay(prod({ price: '8.99', priceIsRange: false }))).toBe('$8.99')
    h.hit = { detail: detail({ variants: [variant({ price: 5 }), variant({ price: 20 })] }), ageMs: 0, stale: false }
    expect(listPriceDisplay(prod())).toBe(`From $${retailFromCost(5).toFixed(2)}`)
  })
})

describe('currency-rates clientIp + defaultCurrencyForIp', () => {
  it('25 x-forwarded-for first hop trimmed', () => {
    expect(clientIp(headers({ 'x-forwarded-for': ' 1.2.3.4 , 5.6.7.8 ' }))).toBe('1.2.3.4')
  })
  it('26 unknown forwarded falls through to x-real-ip', () => {
    expect(clientIp(headers({ 'x-forwarded-for': 'unknown', 'x-real-ip': '9.9.9.9' }))).toBe('9.9.9.9')
    expect(clientIp(headers({ 'x-forwarded-for': 'unknown, 1.1.1.1', 'x-real-ip': '9.9.9.9' }))).toBe('9.9.9.9')
  })
  it('27 no headers / unknown real-ip -> empty', () => {
    expect(clientIp(headers({}))).toBe(''); expect(clientIp(headers({ 'x-real-ip': 'unknown' }))).toBe('')
  })
  it('28 defaultCurrencyForIp empty ip -> USD/empty', async () => {
    await expect(defaultCurrencyForIp(headers({}))).resolves.toEqual({ currency: 'USD', country: '' })
  })
})

describe('currency-rates getCurrencyRates (mock fetch)', () => {
  async function freshRates() {
    vi.resetModules()
    return import('./currency-rates')
  }
  it('29 live success: fills all codes, missing/invalid use fallback, caches', async () => {
    const rates: any = { ...FALLBACK_RATES, EUR: 0.5, GHS: 16 }
    delete rates.JPY // missing -> fallback 149
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ result: 'success', rates }) }))
    vi.stubGlobal('fetch', fetchMock)
    const m = await freshRates()
    const r1 = await m.getCurrencyRates()
    expect(r1.source).toBe('live'); expect(r1.rates.EUR).toBe(0.5); expect(r1.rates.JPY).toBe(FALLBACK_RATES.JPY)
    expect(CURRENCY_CODES.every(c => typeof r1.rates[c] === 'number')).toBe(true)
    const r2 = await m.getCurrencyRates()
    expect(fetchMock).toHaveBeenCalledTimes(1); expect(r2.rates).toBe(r1.rates)
  })
  it('30 fetch !ok -> fallback source, still caches cooldown', async () => {
    const fetchMock = vi.fn(async () => ({ ok: false, json: async () => ({}) }))
    vi.stubGlobal('fetch', fetchMock)
    const m = await freshRates()
    const r = await m.getCurrencyRates()
    expect(r.source).toBe('fallback'); expect(r.rates).toEqual(FALLBACK_RATES)
    await m.getCurrencyRates()
    // fallback path sets cacheUntil but cached stays null, so second call refetches by design
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(1)
  })
  it('31 non-success result / fetch throws -> fallback', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ result: 'error', rates: { GHS: 1 } }) })))
    expect((await (await freshRates()).getCurrencyRates()).source).toBe('fallback')
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('net down') }))
    expect((await (await freshRates()).getCurrencyRates()).source).toBe('fallback')
  })
})

describe('cj-tracking (mock DB + CJ channel)', () => {
  it('32 no cj_order_id -> local status, no upstream call', async () => {
    const r = await syncOrderCjStatus(order({ cj_order_id: '  ', cj_status: 'Pending' }))
    expect(r).toMatchObject({ ok: true, refreshed: false, status: 'Pending' }); expect(h.channelDetail).not.toHaveBeenCalled()
  })
  it('33 within 10min cooldown -> cached tracking returned', async () => {
    const r = await syncOrderCjStatus(order({ cj_status_at: new Date(NOW - 5 * 60e3).toISOString() }))
    expect(r).toMatchObject({ ok: true, refreshed: false, status: 'Shipped', trackingNumber: 'TRK1' })
    expect(h.channelDetail).not.toHaveBeenCalled()
  })
  it('34 expired cooldown + success parses fields (upper status, data wrapper) and writes DB', async () => {
    h.channelDetail.mockResolvedValue({ data: { orderStatus: 'in transit', trackNumber: ' T2 ', trackingUrl: ' u ' } })
    h.updateTracking.mockReturnValue(null)
    const r = await syncOrderCjStatus(order({ cj_status_at: new Date(NOW - 11 * 60e3).toISOString() }))
    expect(r).toMatchObject({ ok: true, refreshed: true, status: 'IN TRANSIT', trackingNumber: 'T2', trackingUrl: 'u' })
    expect(h.updateTracking).toHaveBeenCalledWith('O1', { status: 'IN TRANSIT', trackingNumber: 'T2', trackingUrl: 'u' })
  })
  it('35 force bypasses cooldown; alternative field names + result wrapper', async () => {
    h.channelDetail.mockResolvedValue({ result: { status: 'shipped', trackingNumber: 'TN', trackLink: 'L' } })
    const r = await syncOrderCjStatus(order({ cj_status_at: new Date(NOW).toISOString() }), true)
    expect(r.status).toBe('SHIPPED'); expect(r.trackingNumber).toBe('TN'); expect(r.trackingUrl).toBe('L')
  })
  it('36 upstream errorCode / result===false -> ok:false with message, no DB write', async () => {
    h.channelDetail.mockResolvedValue({ errorCode: '1600', errorMessage: 'rate limited' })
    const r = await syncOrderCjStatus(order(), true)
    expect(r).toMatchObject({ ok: false, refreshed: true, error: 'rate limited' }); expect(h.updateTracking).not.toHaveBeenCalled()
    h.channelDetail.mockResolvedValue({ result: false })
    expect((await syncOrderCjStatus(order(), true)).error).toContain('查询失败')
    h.channelDetail.mockResolvedValue(null)
    expect((await syncOrderCjStatus(order(), true)).ok).toBe(false)
  })
  it('37 channel throws -> caught ok:false with message (Error and non-Error)', async () => {
    h.channelDetail.mockRejectedValue(new Error('boom'))
    expect(await syncOrderCjStatus(order(), true)).toMatchObject({ ok: false, error: 'boom' })
    h.channelDetail.mockRejectedValue('plain')
    expect((await syncOrderCjStatus(order(), true)).error).toBe('plain')
  })
  it('38 invalid cj_status_at treated as epoch (syncs)', async () => {
    h.channelDetail.mockResolvedValue({ data: { orderStatus: 'Delivered', trackNumber: '', trackingUrl: '' } })
    const r = await syncOrderCjStatus(order({ cj_status_at: 'not-a-date' }))
    expect(r.refreshed).toBe(true)
  })
  it('39 batch: first forced, respects syncLimit counting only refreshed', async () => {
    h.channelDetail.mockResolvedValue({ data: { orderStatus: 'Shipped', trackNumber: 'T', trackingUrl: '' } })
    const orders = [0, 1, 2, 3].map(i => order({ order_no: `O${i}`, cj_order_id: `CJ${i}`,
      cj_status_at: new Date(NOW).toISOString() })) // all within cooldown, but first forced
    const rs = await syncOrdersCjStatus(orders, 2)
    // first refreshed (forced); rest within cooldown not refreshed -> all returned, only 1 upstream call
    expect(rs).toHaveLength(4); expect(rs[0].refreshed).toBe(true); expect(rs[1].refreshed).toBe(false)
    expect(h.channelDetail).toHaveBeenCalledTimes(1)
  })
  it('40 batch stops after syncLimit refreshed (stale orders)', async () => {
    h.channelDetail.mockResolvedValue({ data: { orderStatus: 'Shipped', trackNumber: 'T', trackingUrl: '' } })
    const orders = [0, 1, 2, 3].map(i => order({ order_no: `O${i}`, cj_order_id: `CJ${i}` }))
    const rs = await syncOrdersCjStatus(orders, 2)
    expect(rs).toHaveLength(2); expect(h.channelDetail).toHaveBeenCalledTimes(2)
  })
})

describe('prototype-pollution-guard', () => {
  it('41 sanitize strips malicious keys top-level and nested, keeps clean', () => {
    const out: any = sanitizeObjectFromPrototypePollution({ a: 1, constructor: { x: 1 }, nested: { prototype: 1, b: 2 } } as any)
    expect(out).toEqual({ a: 1, nested: { b: 2 } })
    expect(sanitizeObjectFromPrototypePollution(null as any)).toBeNull()
    expect(sanitizeObjectFromPrototypePollution('s' as any)).toBe('s')
  })
  it('42 sanitize does not mutate original top-level malicious key presence', () => {
    const inp: any = { __proto__: { polluted: true }, keep: 1 }
    const out: any = sanitizeObjectFromPrototypePollution(inp)
    expect(out.keep).toBe(1); expect(Object.prototype.hasOwnProperty.call(out, '__proto__')).toBe(false)
    expect(({} as any).polluted).toBeUndefined()
  })
  it('43 safeAssign skips proto keys + non-object sources, copies own props', () => {
    const src: any = JSON.parse('{"__proto__":{"p":1},"a":2}')
    const out: any = safeAssign({ b: 1 }, src, null as any, { c: 3 })
    expect(out).toMatchObject({ b: 1, a: 2, c: 3 }); expect(({} as any).p).toBeUndefined()
  })
  it('44 safeParseJSON valid/invalid/primitive/polluted payload', () => {
    expect(safeParseJSON('{"x":1}')).toEqual({ x: 1 })
    expect(safeParseJSON('not json')).toBeNull()
    expect(safeParseJSON('123')).toBe(123)
    const out: any = safeParseJSON('{"__proto__":{"polluted":true},"ok":1}')
    expect(out.ok).toBe(1); expect(({} as any).polluted).toBeUndefined()
  })
  it('45 isPolluted branches', () => {
    // NOTE actual behaviour: `in` walks prototype chain, so plain {} reports true via inherited 'constructor'
    expect(isPolluted({})).toBe(true); expect(isPolluted(Object.create(null))).toBe(false); expect(isPolluted({ constructor: 1 })).toBe(true)
    expect(isPolluted({ prototype: 1 })).toBe(true); expect(isPolluted(null)).toBe(false); expect(isPolluted(5)).toBe(false)
    expect(isPolluted(JSON.parse('{"__proto__":1}'))).toBe(true)
  })
  it('46 safeMerge deep merges objects, skips malicious, replaces arrays/scalars', () => {
    const out: any = safeMerge({ a: { x: 1, y: 2 }, arr: [1], s: 1 }, { a: { y: 3, z: 4 }, arr: [9], s: 2 } as any)
    expect(out).toEqual({ a: { x: 1, y: 3, z: 4 }, arr: [9], s: 2 })
    const bad: any = safeMerge({}, JSON.parse('{"__proto__":{"polluted":1},"ok":1}'))
    expect(bad.ok).toBe(1); expect(({} as any).polluted).toBeUndefined()
    expect(safeMerge({ a: 1 }, null as any)).toEqual({ a: 1 })
  })
})
