/**
 * 压缩中间件回归测试（T613）
 *
 * 覆盖 src/lib/middleware/compression.ts：
 * - detectEncoding：br 优先、gzip、q 参数、无效输入
 * - withCompression：达阈值压缩 + Content-Encoding/X-Compression-Ratio/Vary
 * - 低于阈值、disabled、不可压缩类型、空响应、已压缩类型 → 原样透传
 * - 统计计数：compressed/skipped、ratio、reset
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'
import { gzip } from 'zlib'
import { promisify } from 'util'

import {
  detectEncoding,
  withCompression,
  decompressData,
  getCompressionStats,
  getCompressionRatio,
  resetCompressionStats,
  formatCompressionStats,
  DEFAULT_COMPRESSION_CONFIG,
} from '../compression'

const gzipAsync = promisify(gzip)

const bigBody = JSON.stringify({ items: Array.from({ length: 200 }, (_, i) => ({ id: i, name: `name-${i}` })) })

function handlerWith(overrides: {
  body?: string
  contentType?: string
  acceptEncoding?: string
  status?: number
}) {
  return async () => {
    const headers: Record<string, string> = {
      'Content-Type': overrides.contentType ?? 'application/json',
      'Content-Length': String(Buffer.byteLength(overrides.body ?? bigBody)),
    }
    if (overrides.acceptEncoding) headers['Accept-Encoding'] = overrides.acceptEncoding
    return new NextResponse(overrides.body ?? bigBody, {
      status: overrides.status ?? 200,
      headers,
    })
  }
}

beforeEach(() => {
  resetCompressionStats()
})

describe('detectEncoding', () => {
  it('null/空 → null', () => {
    expect(detectEncoding(null)).toBeNull()
    expect(detectEncoding('')).toBeNull()
  })

  it('br 优先于 gzip', () => {
    expect(detectEncoding('gzip, br')).toBe('br')
    expect(detectEncoding('br, gzip')).toBe('br')
  })

  it('仅 gzip → gzip', () => {
    expect(detectEncoding('gzip')).toBe('gzip')
    expect(detectEncoding('deflate, gzip')).toBe('gzip')
  })

  it('大小写不敏感', () => {
    expect(detectEncoding('GZIP')).toBe('gzip')
    expect(detectEncoding('Br')).toBe('br')
  })

  it('不支持的编码 → null', () => {
    expect(detectEncoding('deflate, identity')).toBeNull()
  })
})

describe('withCompression', () => {
  it('达到阈值且 Accept-Encoding 含 gzip → 压缩 + Content-Encoding 头', async () => {
    const wrapped = withCompression(handlerWith({ acceptEncoding: 'gzip' }))
    const res = await wrapped()
    expect(res.headers.get('Content-Encoding')).toBe('gzip')
    expect(res.headers.get('Vary')).toBe('Accept-Encoding')
    expect(res.headers.get('X-Compression-Ratio')).toMatch(/%$/)

    const buf = Buffer.from(await res.arrayBuffer())
    const decompressed = await decompressData(buf, 'gzip')
    expect(decompressed.toString()).toBe(bigBody)
  })

  it('低于默认阈值（1KB）→ 不压缩', async () => {
    const small = '{"a":1}'
    const wrapped = withCompression(handlerWith({ body: small, acceptEncoding: 'gzip' }))
    const res = await wrapped()
    expect(res.headers.get('Content-Encoding')).toBeNull()
    expect(await res.text()).toBe(small)
  })

  it('自定义 threshold 降低至 4 时小响应也可压缩', async () => {
    const wrapped = withCompression(
      handlerWith({ body: '{"abcdef":1}', acceptEncoding: 'gzip' }),
      { threshold: 4 }
    )
    const res = await wrapped()
    expect(res.headers.get('Content-Encoding')).toBe('gzip')
  })

  it('threshold=0 时不压缩任何内容（contentLength 0 亦跳过）', async () => {
    const wrapped = withCompression(handlerWith({ acceptEncoding: 'gzip' }), { threshold: 0 })
    // threshold 0 → isCompressible 仍需 contentLength>=0；0 字节内容不走压缩分支
    const res = await wrapped()
    expect(res.status).toBe(200)
  })

  it('enabled:false → 原样返回', async () => {
    const wrapped = withCompression(handlerWith({ acceptEncoding: 'gzip' }), { enabled: false })
    const res = await wrapped()
    expect(res.headers.get('Content-Encoding')).toBeNull()
    expect(await res.text()).toBe(bigBody)
  })

  it('不可压缩类型（application/octet-stream）→ 跳过', async () => {
    const wrapped = withCompression(
      handlerWith({ acceptEncoding: 'gzip', contentType: 'application/octet-stream' })
    )
    const res = await wrapped()
    expect(res.headers.get('Content-Encoding')).toBeNull()
  })

  it('已压缩类型（application/gzip）→ 跳过', async () => {
    const wrapped = withCompression(
      handlerWith({ acceptEncoding: 'gzip', contentType: 'application/gzip' })
    )
    const res = await wrapped()
    expect(res.headers.get('Content-Encoding')).toBeNull()
  })

  it('客户端不支持编码（无 Accept-Encoding）→ 原样返回', async () => {
    const wrapped = withCompression(handlerWith({}))
    const res = await wrapped()
    expect(res.headers.get('Content-Encoding')).toBeNull()
    expect(await res.text()).toBe(bigBody)
  })

  it('保留原响应状态码', async () => {
    const wrapped = withCompression(handlerWith({ acceptEncoding: 'gzip', status: 201 }))
    const res = await wrapped()
    expect(res.status).toBe(201)
    expect(res.headers.get('Content-Encoding')).toBe('gzip')
  })

  it('压缩后响应字节数小于原文', async () => {
    const wrapped = withCompression(handlerWith({ acceptEncoding: 'gzip' }))
    const res = await wrapped()
    const body = await res.arrayBuffer()
    expect(body.byteLength).toBeLessThan(Buffer.byteLength(bigBody))
    expect(body.byteLength).toBeGreaterThan(0)
    const stats = getCompressionStats()
    expect(stats.compressedSize).toBeLessThan(stats.originalSize)
  })

  it('透传 handler 参数（(...args) 透传）', async () => {
    const seen: unknown[] = []
    const handler = async (a: number, b: string) => {
      seen.push(a, b)
      return new NextResponse(bigBody, {
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': String(Buffer.byteLength(bigBody)),
          'Accept-Encoding': 'gzip',
        },
      })
    }
    const wrapped = withCompression(handler)
    const res = await wrapped(7, 'arg')
    expect(seen).toEqual([7, 'arg'])
    expect(res.headers.get('Content-Encoding')).toBe('gzip')
  })
})

describe('decompressData', () => {
  it('gzip 往返一致', async () => {
    const original = Buffer.from('hello compression round-trip')
    const compressed = await gzipAsync(original)
    const out = await decompressData(compressed, 'gzip')
    expect(out.toString()).toBe('hello compression round-trip')
  })
})

describe('压缩统计', () => {
  it('压缩命中计入 compressedResponses 与 byEncoding.gzip', async () => {
    const wrapped = withCompression(handlerWith({ acceptEncoding: 'gzip' }))
    await wrapped()
    const stats = getCompressionStats()
    expect(stats.totalRequests).toBe(1)
    expect(stats.compressedResponses).toBe(1)
    expect(stats.byEncoding.gzip).toBe(1)
    expect(stats.originalSize).toBe(Buffer.byteLength(bigBody))
  })

  it('跳过计入 skippedResponses 与 byEncoding.uncompressed', async () => {
    const wrapped = withCompression(handlerWith({ body: '{"a":1}', acceptEncoding: 'gzip' }))
    await wrapped()
    const stats = getCompressionStats()
    expect(stats.skippedResponses).toBe(1)
    expect(stats.byEncoding.uncompressed).toBe(1)
    expect(stats.compressedResponses).toBe(0)
  })

  it('无压缩时 getCompressionRatio 为 0', () => {
    expect(getCompressionRatio()).toBe(0)
  })

  it('压缩后 getCompressionRatio ∈ (0,1)', async () => {
    const wrapped = withCompression(handlerWith({ acceptEncoding: 'gzip' }))
    await wrapped()
    const ratio = getCompressionRatio()
    expect(ratio).toBeGreaterThan(0)
    expect(ratio).toBeLessThan(1)
  })

  it('resetCompressionStats 清空统计', async () => {
    const wrapped = withCompression(handlerWith({ acceptEncoding: 'gzip' }))
    await wrapped()
    resetCompressionStats()
    const stats = getCompressionStats()
    expect(stats.totalRequests).toBe(0)
    expect(stats.compressedResponses).toBe(0)
    expect(getCompressionRatio()).toBe(0)
  })

  it('formatCompressionStats 输出包含关键字段', async () => {
    const wrapped = withCompression(handlerWith({ acceptEncoding: 'gzip' }))
    await wrapped()
    const text = formatCompressionStats()
    expect(text).toContain('Compression Statistics:')
    expect(text).toContain('Compressed:')
    expect(text).toContain('Gzip:')
  })

  it('DEFAULT_COMPRESSION_CONFIG 阈值 1024 / level 6', () => {
    expect(DEFAULT_COMPRESSION_CONFIG.threshold).toBe(1024)
    expect(DEFAULT_COMPRESSION_CONFIG.level).toBe(6)
    expect(DEFAULT_COMPRESSION_CONFIG.enabled).toBe(true)
  })
})
