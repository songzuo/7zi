/**
 * @fileoverview T644 导出下载路径穿越修复测试（GET /api/export/jobs/[jobId]/download）
 * @description 合法 jobId（export-service.ts 生成的 `export_<时间戳>_<base36>`）可正常下载；
 *              遍历载荷（../、..\、URL 编码、绝对路径、空值、NUL、尾缀伪装）在读取任何
 *              文件前被拒绝（400），且目录外文件不可达。使用真实 fs（/tmp 下植入哨兵
 *              文件与 symlink）验证，不 mock fs，避免假绿。
 */

import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { promises as fs } from 'fs'
import path from 'path'
import { GET } from '../route'

vi.mock('@/middleware/auth.middleware', () => ({
  authMiddleware: vi.fn(async () =>
    NextResponse.json({ userId: 'user-1', email: 'a@b.c' }, { status: 200 })
  ),
}))

const EXPORT_DIR = '/tmp/exports'
const VALID_JOB_ID = 'export_1735689600000_abc123xyz'
const VALID_CONTENT = 'XLSX-CONTENT-OK'
const SENTINEL_NAME = 't644-sentinel-secret'
const SENTINEL_CONTENT = 'TOP-SECRET-DO-NOT-LEAK'

function makeRequest(jobId: string): NextRequest {
  return new NextRequest(
    `http://localhost/api/export/jobs/${encodeURIComponent(jobId)}/download`
  )
}

async function call(jobId: string) {
  return GET(makeRequest(jobId), { params: Promise.resolve({ jobId }) })
}

describe('T644 GET /api/export/jobs/[jobId]/download 路径穿越防护', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await fs.mkdir(EXPORT_DIR, { recursive: true })
    await fs.mkdir(path.dirname(path.join(EXPORT_DIR, `${SENTINEL_NAME}.xlsx`)), {
      recursive: true,
    })
    // 目录内合法导出文件
    await fs.writeFile(path.join(EXPORT_DIR, `${VALID_JOB_ID}.xlsx`), VALID_CONTENT)
    // 目录外哨兵：/tmp/<name>.xlsx（位于导出目录父级，../ 可达）
    await fs.writeFile(`/tmp/${SENTINEL_NAME}.xlsx`, SENTINEL_CONTENT)
  })

  afterAll(async () => {
    await fs.unlink(path.join(EXPORT_DIR, `${VALID_JOB_ID}.xlsx`)).catch(() => {})
    await fs.unlink(`/tmp/${SENTINEL_NAME}.xlsx`).catch(() => {})
  })

  it('合法 jobId 正常下载：200 + 内容 + 响应头与现实现一致', async () => {
    const response = await call(VALID_JOB_ID)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe(VALID_CONTENT)
    expect(response.headers.get('Content-Type')).toContain('spreadsheetml')
    expect(response.headers.get('Content-Length')).toBe(String(VALID_CONTENT.length))
    expect(response.headers.get('Content-Disposition')).toContain(
      `filename="${VALID_JOB_ID}.xlsx"`
    )
    expect(response.headers.get('Cache-Control')).toBe('no-cache')
  })

  it('合法格式但文件不存在：404（保持既有错误形态）', async () => {
    const response = await call('export_1735689600000_zz999999')
    expect(response.status).toBe(404)
    const body = await response.json()
    expect(body.error).toBe('文件不存在或已过期')
  })

  it.each([
    ['空值', ''],
    ['点点斜杠遍历', `../${SENTINEL_NAME}`],
    ['多级遍历', `../../tmp/${SENTINEL_NAME}`],
    ['反斜杠遍历', `..\\${SENTINEL_NAME}`],
    ['URL 编码点斜杠', '..%2f' + SENTINEL_NAME],
    ['URL 编码点', '%2e%2e%2f' + SENTINEL_NAME],
    ['双重 URL 编码', '%252e%252e%252f' + SENTINEL_NAME],
    ['绝对路径', `/tmp/${SENTINEL_NAME}`],
    ['伪造合法前缀后遍历', `${VALID_JOB_ID}/../${SENTINEL_NAME}`],
    ['尾缀伪装 .xlsx', `${VALID_JOB_ID}.xlsx`],
    ['含 NUL 字节', `${VALID_JOB_ID}\0../../etc/passwd`],
    ['纯穿越序列', '..'],
    ['单点', '.'],
    ['缺 export_ 前缀的普通字符串', 'some-random-job'],
    ['含空格', 'export_1735689600000_abc 123'],
  ])('遍历/非法载荷被拒（400 且不泄露哨兵）：%s', async (_label, payload) => {
    const response = await call(payload)
    expect(response.status).toBe(400)
    const text = await response.text()
    expect(text).not.toContain(SENTINEL_CONTENT)
    expect(text).not.toContain('root:')
    const body = JSON.parse(text)
    expect(body.error).toBeTruthy()
  })

  it('../ 载荷直达父级哨兵文件不可达（真实 fs）', async () => {
    const response = await call(`../${SENTINEL_NAME}`)
    expect(response.status).not.toBe(200)
    expect(await response.text()).not.toContain(SENTINEL_CONTENT)
  })

  it('目录内 symlink 指向目录外文件不可达（不跟随越界 symlink）', async () => {
    const linkJobId = 'export_1735689600001_link0001'
    const linkPath = path.join(EXPORT_DIR, `${linkJobId}.xlsx`)
    await fs.symlink(`/tmp/${SENTINEL_NAME}.xlsx`, linkPath)
    try {
      const response = await call(linkJobId)
      expect(response.status).not.toBe(200)
      expect(await response.text()).not.toContain(SENTINEL_CONTENT)
    } finally {
      await fs.unlink(linkPath).catch(() => {})
    }
  })
})
