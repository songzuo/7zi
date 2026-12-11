/**
 * T654 — feedback/storage 覆盖补齐（新文件）
 * 扩展名按 MIME 类型推导（修复回归）、大小/类型校验边界。
 */
import { describe, it, expect } from 'vitest'
import { isAllowedFileType, isAllowedFileSize, uploadFile, getUploadConfig } from './storage'

describe('T654 storage 校验', () => {
  it('允许的图片 MIME（大小写不敏感）', () => {
    expect(isAllowedFileType('image/png')).toBe(true)
    expect(isAllowedFileType('IMAGE/JPEG')).toBe(true)
  })

  it('拒绝非图片 MIME', () => {
    expect(isAllowedFileType('text/html')).toBe(false)
    expect(isAllowedFileType('application/x-php')).toBe(false)
    expect(isAllowedFileType('')).toBe(false)
  })

  it('文件大小边界：0 与上限内通过，负数/NaN/超限拒绝', () => {
    const max = getUploadConfig().maxFileSize
    expect(isAllowedFileSize(0)).toBe(true)
    expect(isAllowedFileSize(max)).toBe(true)
    expect(isAllowedFileSize(max + 1)).toBe(false)
    expect(isAllowedFileSize(-1)).toBe(false)
    expect(isAllowedFileSize(NaN)).toBe(false)
  })

  it('getUploadConfig 返回 10MB 与允许类型清单', () => {
    const cfg = getUploadConfig()
    expect(cfg.maxFileSize).toBe(10 * 1024 * 1024)
    expect(cfg.maxFileSizeMB).toBe(10)
    expect(cfg.allowedTypes).toContain('image/png')
  })

  it('uploadFile 按 MIME 而非用户文件名决定扩展名（修复回归：x.html 不落 html）', async () => {
    const file = new File(['hello'], 'evil.html', { type: 'image/png' })
    const uploaded = await uploadFile(file)
    expect(uploaded.url).toMatch(/\.png$/)
    expect(uploaded.url).not.toMatch(/\.html$/)
  })

  it('uploadFile 拒绝非图片 MIME', async () => {
    const file = new File(['x'], 'x.txt', { type: 'text/plain' })
    await expect(uploadFile(file)).rejects.toThrow(/Unsupported file type/)
  })
})
