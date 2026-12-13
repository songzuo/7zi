// @vitest-environment node
/**
 * T993 — POST /api/multimodal/image 的 maxSize/quality 解析迁移单测。
 *
 * 路由真实 POST handler 直调，mock 方式照抄同目录 route.auth.test.ts：
 *  - @/lib/auth/jwt（鉴权边界，默认合法 admin token）
 *  - @/lib/multimodal/multimodal-service（getMultimodalService）
 *  - @/lib/multimodal/image-utils（validateImage/compressImage）
 *  - @/lib/logger
 * error-handler 不 mock，走真实 createValidationError（断言其 success:false 外形）。
 *
 * 语义：判定顺序（先 maxSize 后 quality）、错误文案（'Invalid maxSize value' /
 * 'Invalid quality value (must be between 0 and 1)'）、非法 → success:false 均保留；
 * 仅数值解析由 parseInt/parseFloat 前缀语义收紧为 Number() 整串语义。
 * 详见 reports/t993-remaining-numeric-parse-migration-20261213.md。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { TokenVerifyResult } from '@/lib/auth/jwt'

vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(),
}))

const h = vi.hoisted(() => ({
  processImage: vi.fn(),
  getMultimodalService: vi.fn(),
  validateImage: vi.fn(),
  compressImage: vi.fn(),
  logger: { info: vi.fn(), error: vi.fn(), debug: vi.fn(), warn: vi.fn() },
}))

vi.mock('@/lib/multimodal/multimodal-service', () => ({
  getMultimodalService: h.getMultimodalService,
}))

vi.mock('@/lib/multimodal/image-utils', () => ({
  validateImage: h.validateImage,
  compressImage: h.compressImage,
}))

vi.mock('@/lib/logger', () => ({
  logger: h.logger,
}))

import { POST } from '../route'
import { verify } from '@/lib/auth/jwt'

const mockedVerify = vi.mocked(verify)
const IMAGE_URL = 'http://localhost/api/multimodal/image'

function upload(fields: Record<string, string> = {}): NextRequest {
  const fd = new FormData()
  fd.set('image', new File(['image data'], 'test.jpg', { type: 'image/jpeg' }))
  for (const [k, v] of Object.entries(fields)) fd.set(k, v)
  return new NextRequest(IMAGE_URL, {
    method: 'POST',
    headers: { authorization: 'Bearer valid.admin.token' },
    body: fd,
  })
}

interface ProcessArg {
  maxSize: number
  compress: boolean
  quality: number
}

function processArg(): ProcessArg {
  expect(h.processImage).toHaveBeenCalledTimes(1)
  return h.processImage.mock.calls[0][1] as ProcessArg
}

async function expectValidationError(res: Response, messagePart: string) {
  const body = await res.json()
  expect(res.status).toBe(400)
  expect(body.success).toBe(false)
  expect(JSON.stringify(body)).toContain(messagePart)
  expect(h.processImage).not.toHaveBeenCalled()
}

beforeEach(() => {
  vi.clearAllMocks()
  mockedVerify.mockResolvedValue({
    valid: true,
    payload: {
      sub: 'multimodal-user-1',
      email: 'multimodal@example.com',
      role: 'admin',
      roles: ['admin'],
      type: 'user',
    } as TokenVerifyResult['payload'],
  })
  h.validateImage.mockResolvedValue({ valid: true })
  h.compressImage.mockImplementation(async (buffer: Buffer) => buffer)
  h.processImage.mockResolvedValue({
    success: true,
    provider: 'test-provider',
    data: { objects: [] },
  })
  h.getMultimodalService.mockReturnValue({ processImage: h.processImage })
})

const TEN_MB = 10 * 1024 * 1024

describe('T993 multimodal/image 数值解析（保留 success:false 错误语义）', () => {
  it('双缺失 → 默认 maxSize=10MB、quality=0.8（与旧一致）', async () => {
    const res = await POST(upload())
    expect(res.status).toBe(200)
    const arg = processArg()
    expect(arg.maxSize).toBe(TEN_MB)
    expect(arg.quality).toBe(0.8)
  })

  it.each([
    // maxSize 合法值（字符串 → parseIntParamStrict）
    [{ maxSize: '1024' }, 'maxSize', 1024, '正常值原样'],
    [{ maxSize: '1' }, 'maxSize', 1, '最小合法原样'],
    [{ maxSize: '999999999' }, 'maxSize', 999999999, '超大但合法不设上限钳制（与旧一致）'],
    [{ maxSize: '1024.9' }, 'maxSize', 1024, '小数 → 向零截断（与旧 parseInt 一致）'],
    // quality 合法值边界
    [{ quality: '0' }, 'quality', 0, '下界 0 合法（与旧一致）'],
    [{ quality: '1' }, 'quality', 1, '上界 1 合法（与旧一致）'],
    [{ quality: '0.5' }, 'quality', 0.5, '正常小数原样'],
    [{ quality: '0.123456' }, 'quality', 0.123456, '长小数不截断（与旧一致）'],
  ])('合法 %j → %s=%s（%s）', async (fields, key, expected) => {
    const res = await POST(upload(fields as Record<string, string>))
    expect(res.status).toBe(200)
    const arg = processArg()
    expect(arg[key as 'maxSize' | 'quality']).toBe(expected)
    // 未传的另一参数走默认
    if (key === 'maxSize') expect(arg.quality).toBe(0.8)
    if (key === 'quality') expect(arg.maxSize).toBe(TEN_MB)
  })

  it.each([
    // [字段, 'Invalid maxSize value', 备注]
    [{ maxSize: 'abc' }, '非数字 → success:false（与旧 isNaN 判定一致）'],
    [{ maxSize: '0' }, '「0」→ 合法性判定 maxSize<=0 → 400（与旧一致）'],
    [{ maxSize: '-5' }, '负数 → 400（与旧一致）'],
    [{ maxSize: '10abc' }, '尾随垃圾 → 400（旧前缀语义 → 10 静默接受，收紧）'],
    [{ maxSize: '1e3' }, '科学计数整串 → 1000 合法通过（旧 parseInt 前缀 → 1，均为合法、值不同）'],
  ])('maxSize 校验失败 %j → %s', async (fields, note) => {
    if ((fields as { maxSize: string }).maxSize === '1e3') {
      // 科学计数在新语义下合法，单独断言值而非失败
      const res = await POST(upload(fields))
      expect(res.status).toBe(200)
      expect(processArg().maxSize).toBe(1000)
      return
    }
    const res = await POST(upload(fields))
    await expectValidationError(res, 'Invalid maxSize value')
  })

  it.each([
    [{ quality: 'abc' }, '非数字 → success:false（与旧一致）'],
    [{ quality: '1.5' }, '超上界 → 400（与旧一致）'],
    [{ quality: '-0.1' }, '负数 → 400（与旧一致）'],
    [{ quality: '2' }, '超上界 → 400（与旧一致）'],
    [{ quality: '0.5abc' }, '尾随垃圾 → 400（旧 parseFloat 前缀 → 0.5 静默接受，收紧）'],
    [{ quality: '1e3' }, '科学计数 → 1000 → 超上界 400（旧 parseFloat 亦 → 1000 → 400，一致）'],
  ])('quality 校验失败 %j → %s', async (fields, note) => {
    const res = await POST(upload(fields))
    await expectValidationError(res, 'Invalid quality value (must be between 0 and 1)')
  })

  it('判定顺序不变：maxSize 与 quality 同时非法时先报 maxSize', async () => {
    const res = await POST(upload({ maxSize: 'abc', quality: 'xyz' }))
    const body = await res.json()
    expect(res.status).toBe(400)
    expect(body.success).toBe(false)
    expect(JSON.stringify(body)).toContain('Invalid maxSize value')
    expect(JSON.stringify(body)).not.toContain('Invalid quality')
    expect(h.processImage).not.toHaveBeenCalled()
  })

  it('空串 → 走默认值（与旧一致：falsy 短路新旧同）', async () => {
    const res = await POST(upload({ maxSize: '', quality: '' }))
    expect(res.status).toBe(200)
    const arg = processArg()
    expect(arg.maxSize).toBe(TEN_MB)
    expect(arg.quality).toBe(0.8)
  })

  it('纯空白串 → 走默认值（parseIntParamStrict/parseFloatParamStrict 空白短路；旧为空串 falsy 等价、纯空白旧为 NaN→400，属收紧点）', async () => {
    const res = await POST(upload({ maxSize: '   ', quality: '  ' }))
    expect(res.status).toBe(200)
    const arg = processArg()
    expect(arg.maxSize).toBe(TEN_MB)
    expect(arg.quality).toBe(0.8)
  })
})
