// @vitest-environment node
/**
 * T993 — POST /api/import/preview 的 maxRows 解析迁移单测。
 *
 * 路由真实 handler 直调（mock 鉴权与 dataImportService 两个外部边界），
 * 通过 previewFile 的第 4 个参数断言实际传入的 maxRows。
 * 旧实现：Math.max(1, Math.min(parseInt(raw) || 10, 1000))（前缀语义）
 * 新实现：parseBoundedIntParam(raw, { defaultValue: 10, min: 1, max: 1000 }）
 *         （Number() 整串语义；逐点语义变化见
 *         reports/t993-remaining-numeric-parse-migration-20261213.md）
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  requireBearerAuth: vi.fn(),
  previewFile: vi.fn(),
  detectFormat: vi.fn(),
}))

vi.mock('@/lib/auth/require-bearer', () => ({
  requireBearerAuth: h.requireBearerAuth,
}))

vi.mock('@/lib/import', () => ({
  dataImportService: {
    previewFile: h.previewFile,
    detectFormat: h.detectFormat,
  },
}))

import { POST } from '../route'

function postWithMaxRows(value: string | undefined, includeFile = true) {
  const fd = new FormData()
  if (includeFile) {
    fd.set('file', new File(['a,b\n1,2'], 'data.csv', { type: 'text/csv' }))
  }
  if (value !== undefined) fd.set('maxRows', value)
  return new NextRequest('http://localhost/api/import/preview', { method: 'POST', body: fd })
}

async function maxRowsPassed(value: string | undefined): Promise<number> {
  const res = await POST(postWithMaxRows(value))
  expect(res.status).toBe(200)
  expect(h.previewFile).toHaveBeenCalledTimes(1)
  return h.previewFile.mock.calls[0][3] as number
}

beforeEach(() => {
  vi.clearAllMocks()
  h.requireBearerAuth.mockResolvedValue({ ok: true, user: { userId: 'u-1' } })
  h.detectFormat.mockReturnValue('csv')
  h.previewFile.mockResolvedValue({ format: 'csv', data: [], totalRows: 0 })
})

describe('T993 preview maxRows 解析（旧 parseInt 前缀语义 → parseBoundedIntParam）', () => {
  it.each([
    // [输入, 期望传入 previewFile 的 maxRows, 备注]
    [undefined, 10, '缺失 → 默认 10（与旧一致）'],
    ['', 10, '空串 → 默认 10（与旧一致）'],
    ['abc', 10, '非数字 → 默认 10（与旧一致）'],
    ['10', 10, '正常值原样'],
    ['3', 3, '正常值原样'],
    ['1', 1, '下界原样'],
    ['1000', 1000, '上界原样'],
    ['1001', 1000, '超上界 → 钳 1000（与旧一致）'],
    ['999999', 1000, '远超上界 → 钳 1000（与旧一致）'],
    ['-5', 1, '负数 → 钳下界 1（与旧一致）'],
    // 与旧语义不一致的收紧点（旧为 parseInt 前缀接受）：
    ['0', 1, '「0」→ 钳 1（旧：parseInt("0")||10 → 10；实测订正任务单笔误）'],
    ['0.5', 1, '「0.5」→ trunc 0 → 钳 1（旧：parseInt→0||10 → 10）'],
    ['-0', 1, '「-0」→ 钳 1（旧 → 10）'],
    ['20abc', 10, '尾随垃圾 → 默认 10（旧前缀语义 → 20）'],
    ['10abc', 10, '尾随垃圾 → 默认 10（旧前缀语义 → 10，数值巧合一致、路径不同）'],
    ['1e3', 1000, '科学计数 → 1000 钳上界（旧 parseInt 前缀 → 1）'],
    ['0x10', 16, '十六进制 → 16（旧 parseInt 无基数亦 → 16，一致）'],
    ['3.9', 3, '小数 → 向零截断 3（与旧 parseInt 一致）'],
    [' 20 ', 20, '两端空白 → 20（Number() 与 parseInt 均容忍，一致）'],
  ])('maxRows=%j → %i（%s）', async (value, expected) => {
    await expect(maxRowsPassed(value as string | undefined)).resolves.toBe(expected)
  })

  it('鉴权失败时不解析 maxRows、不调用 previewFile', async () => {
    h.requireBearerAuth.mockResolvedValue({
      ok: false,
      response: Response.json({ error: 'unauthorized' }, { status: 401 }),
    })
    const res = await POST(postWithMaxRows('20'))
    expect(res.status).toBe(401)
    expect(h.previewFile).not.toHaveBeenCalled()
  })

  it('缺文件时仍在 maxRows 解析前返回 400（顺序不变）', async () => {
    const res = await POST(postWithMaxRows('20abc', false))
    expect(res.status).toBe(400)
    expect(h.previewFile).not.toHaveBeenCalled()
  })
})
