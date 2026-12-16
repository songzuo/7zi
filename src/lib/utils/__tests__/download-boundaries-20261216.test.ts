/**
 * @fileoverview 边界用例 —— src/lib/utils/download.ts（R280-B）
 *
 * 覆盖盘点出的缺口分支：
 *   - L53  downloadFromUrl: HTTP !ok → throw `HTTP error! status: N`
 *   - L78  getFilenameFromUrl: URL 解析失败 → 回退 'download'
 *   - L125 downloadInChunks: HTTP !ok → throw
 *   - L130 downloadInChunks: response.body 无 reader → throw 'Response body is not readable'
 *   - L134 downloadInChunks: chunkSize <= 0 → 归一化为 1MB
 *   - L156 downloadInChunks: pending 恰好等于 chunkSize → 立即落盘并重置
 *
 * ✅ 已于 R281-A 修复（原 R280-B 记录的疑似缺陷）：
 *   downloadInChunks 末尾原为 `downloadFile(URL.createObjectURL(blob), filename, ...)`，
 *   把「Blob 的 object URL 字符串」当作文件内容传给 downloadFile，导致最终下载到的
 *   文件内容是 URL 字符串本身，而不是原始字节；同时外层 object URL 从未 revoke。
 *   现改为 `downloadBlob(blob, filename, 'application/octet-stream')`，并新增
 *   `downloadBlob` 导出（Blob 直下 + 下载后 revoke object URL）。
 *
 * Run: npx vitest run src/lib/utils/__tests__/download-boundaries-20261216.test.ts
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  downloadFile,
  downloadJson,
  downloadCsv,
  createDownloadLink,
  downloadFromUrl,
  downloadInChunks,
  downloadBlob,
} from '../download'

/** 捕获 <a> 元素的 click 行为与 download 属性，避免 jsdom 真实导航。 */
function trackLinks() {
  const clicks: HTMLAnchorElement[] = []
  const origCreate = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    const el = origCreate(tag) as HTMLAnchorElement
    if (tag === 'a') {
      el.click = () => {
        clicks.push(el)
      }
    }
    return el
  }) as typeof document.createElement)
  return clicks
}

/** 构造一个可重复读流的 Response mock。 */
function mockStreamResponse(values: Uint8Array[]) {
  let i = 0
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'application/octet-stream' },
    body: {
      getReader: () => ({
        read: vi.fn(async () => {
          if (i < values.length) {
            const value = values[i++]
            return { done: false, value }
          }
          return { done: true, value: undefined }
        }),
      }),
    },
  }
}

describe('download boundaries (lib/utils/download)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  describe('downloadFile — 内容与 MIME', () => {
    it('把内容原样写入 Blob，并使用传入的 MIME', async () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return 'blob:mock-1'
      }) as typeof URL.createObjectURL)
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      trackLinks()

      downloadFile('hello 世界', 'a.txt', 'text/plain')

      expect(blobs).toHaveLength(1)
      expect(blobs[0].type).toBe('text/plain')
      expect(await blobs[0].text()).toBe('hello 世界')
    })

    it('省略 mimeType 时默认 text/plain', async () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return 'blob:mock-2'
      }) as typeof URL.createObjectURL)
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      trackLinks()

      downloadFile('x', 'x.bin')

      expect(blobs[0].type).toBe('text/plain')
    })

    it('空内容生成 size=0 的 Blob，且仍会点击并清理', async () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return 'blob:mock-3'
      }) as typeof URL.createObjectURL)
      const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      const clicks = trackLinks()

      downloadFile('', 'empty.txt')

      expect(blobs[0].size).toBe(0)
      expect(clicks).toHaveLength(1)
      expect(clicks[0].getAttribute('download')).toBe('empty.txt')
      expect(revoke).toHaveBeenCalledWith('blob:mock-3')
      // 临时节点已从 body 移除
      expect(document.body.contains(clicks[0])).toBe(false)
    })

    it('重复调用互相独立：每次生成新的 object URL 并 revoke', async () => {
      const urls: string[] = []
      let n = 0
      vi.spyOn(URL, 'createObjectURL').mockImplementation((() => {
        urls.push(`blob:mock-${++n}`)
        return urls[urls.length - 1]
      }) as typeof URL.createObjectURL)
      const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      trackLinks()

      downloadFile('a', 'a.txt')
      downloadFile('b', 'b.txt')

      expect(urls).toEqual(['blob:mock-1', 'blob:mock-2'])
      expect(revoke).toHaveBeenCalledTimes(2)
      expect(revoke).toHaveBeenNthCalledWith(1, 'blob:mock-1')
      expect(revoke).toHaveBeenNthCalledWith(2, 'blob:mock-2')
    })
  })

  describe('downloadJson / downloadCsv', () => {
    it('downloadJson 使用 2 空格缩进序列化，content-type 为 application/json', async () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return 'blob:json'
      }) as typeof URL.createObjectURL)
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      trackLinks()

      downloadJson({ a: 1, b: [1, 2] }, 'd.json')

      expect(blobs[0].type).toBe('application/json')
      expect(await blobs[0].text()).toBe(JSON.stringify({ a: 1, b: [1, 2] }, null, 2))
    })

    it('downloadJson(undefined) 序列化为字符串 "undefined"（现状锁定）', async () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return 'blob:json-undef'
      }) as typeof URL.createObjectURL)
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      trackLinks()

      downloadJson(undefined, 'd.json')

      expect(await blobs[0].text()).toBe('undefined')
    })

    it('downloadJson 遇到循环引用直接抛 TypeError', () => {
      vi.spyOn(URL, 'createObjectURL').mockImplementation((() => 'blob:json-circ') as typeof URL.createObjectURL)
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      trackLinks()

      const circular: Record<string, unknown> = {}
      circular.self = circular

      expect(() => downloadJson(circular, 'd.json')).toThrow(TypeError)
    })

    it('downloadCsv 使用 text/csv; charset=utf-8 且内容不变', async () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return 'blob:csv'
      }) as typeof URL.createObjectURL)
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      trackLinks()

      downloadCsv('a,b\n中文,2', 'd.csv')

      expect(blobs[0].type).toBe('text/csv; charset=utf-8')
      expect(await blobs[0].text()).toBe('a,b\n中文,2')
    })
  })

  describe('createDownloadLink', () => {
    it('默认 target=_self，返回的元素未插入 DOM', () => {
      const link = createDownloadLink('https://example.com/f.pdf', 'f.pdf')

      expect(link.tagName).toBe('A')
      expect(link.getAttribute('href')).toBe('https://example.com/f.pdf')
      expect(link.getAttribute('download')).toBe('f.pdf')
      expect(link.getAttribute('target')).toBe('_self')
      expect(document.body.contains(link)).toBe(false)
    })

    it('target=_blank 时写入 _blank', () => {
      const link = createDownloadLink('https://example.com/f.pdf', 'f.pdf', '_blank')
      expect(link.getAttribute('target')).toBe('_blank')
    })
  })

  describe('downloadFromUrl', () => {
    it('HTTP 非 2xx 时抛出 `HTTP error! status: 404`', async () => {
      global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 404 } as unknown as Response)

      await expect(downloadFromUrl('https://example.com/missing.txt')).rejects.toThrow(
        'HTTP error! status: 404'
      )
      expect(global.fetch).toHaveBeenCalledWith('https://example.com/missing.txt')
    })

    it('HTTP 500 时错误信息带状态码', async () => {
      global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 } as unknown as Response)

      await expect(downloadFromUrl('https://example.com/x.txt')).rejects.toThrow(
        'HTTP error! status: 500'
      )
    })

    it('响应头缺少 content-type 时回退 text/plain', async () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return 'blob:from-url'
      }) as typeof URL.createObjectURL)
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      trackLinks()
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => 'body',
      } as unknown as Response)

      await downloadFromUrl('https://example.com/f.txt')

      expect(blobs[0].type).toBe('text/plain')
    })

    it('沿用响应头中的 content-type', async () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return 'blob:from-url-2'
      }) as typeof URL.createObjectURL)
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      trackLinks()
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: (h: string) => (h === 'content-type' ? 'application/json' : null) },
        text: async () => '{"a":1}',
      } as unknown as Response)

      await downloadFromUrl('https://example.com/f.json')

      expect(blobs[0].type).toBe('application/json')
    })

    it('URL 无法解析时文件名回退为 "download"', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => 'body',
      } as unknown as Response)

      const clicks = trackLinks()
      await downloadFromUrl('not-a-valid-url')

      expect(clicks[0].getAttribute('download')).toBe('download')
    })

    it('路径以斜杠结尾时文件名回退为 "download"', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => 'body',
      } as unknown as Response)

      const clicks = trackLinks()
      await downloadFromUrl('https://example.com/files/')

      expect(clicks[0].getAttribute('download')).toBe('download')
    })

    it('百分号编码的文件名不做解码（现状锁定）', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => 'body',
      } as unknown as Response)

      const clicks = trackLinks()
      await downloadFromUrl('https://example.com/files/%E4%B8%AD%E6%96%87.txt')

      expect(clicks[0].getAttribute('download')).toBe('%E4%B8%AD%E6%96%87.txt')
    })

    it('显式 filename 优先于 URL 推导', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => 'body',
      } as unknown as Response)

      const clicks = trackLinks()
      await downloadFromUrl('https://example.com/files/data.txt', 'explicit.txt')

      expect(clicks[0].getAttribute('download')).toBe('explicit.txt')
    })

    it('网络异常时原样抛出 fetch 的错误', async () => {
      global.fetch = vi.fn().mockRejectedValue(new Error('Network down'))

      await expect(downloadFromUrl('https://example.com/f.txt')).rejects.toThrow('Network down')
    })
  })

  describe('downloadInChunks — 分片装配', () => {
    it('分片按 chunkSize 精确切分，字节顺序不变', async () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return `blob:${blobs.length}`
      }) as typeof URL.createObjectURL)
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      trackLinks()

      global.fetch = vi.fn().mockResolvedValue(
        mockStreamResponse([new Uint8Array([1, 2, 3, 4, 5])]) as unknown as Response
      )

      await downloadInChunks('https://example.com/f.bin', 'f.bin', 3)

      // 第一次 createObjectURL 是分片装配出来的 Blob：3 字节 + 2 字节
      expect(blobs[0].size).toBe(5)
      expect(await blobs[0].text()).toBe('\u0001\u0002\u0003\u0004\u0005')
    })

    it('数据长度恰好等于 chunkSize 时立即落盘，不再产生尾部分片', async () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return `blob:${blobs.length}`
      }) as typeof URL.createObjectURL)
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      trackLinks()

      global.fetch = vi.fn().mockResolvedValue(
        mockStreamResponse([new Uint8Array([9, 9, 9])]) as unknown as Response
      )

      await downloadInChunks('https://example.com/f.bin', 'f.bin', 3)

      // 分片 Blob 仅 1 个（大小 3），末尾没有多余的空分片
      expect(blobs[0].size).toBe(3)
      expect(blobs).toHaveLength(1) // 修复后不再二次包装 Blob
      expect(await blobs[0].text()).toBe('\u0009\u0009\u0009')
    })

    it('chunkSize <= 0 时归一化为 1MB，数据完整保留', async () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return `blob:${blobs.length}`
      }) as typeof URL.createObjectURL)
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      trackLinks()

      global.fetch = vi.fn().mockResolvedValue(
        mockStreamResponse([new Uint8Array([1, 2, 3])]) as unknown as Response
      )

      await downloadInChunks('https://example.com/f.bin', 'f.bin', 0)

      expect(blobs[0].size).toBe(3)
      expect(await blobs[0].text()).toBe('\u0001\u0002\u0003')
    })

    it('空流（立即 done）产生 size=0 的分片 Blob', async () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return `blob:${blobs.length}`
      }) as typeof URL.createObjectURL)
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      trackLinks()

      global.fetch = vi.fn().mockResolvedValue(mockStreamResponse([]) as unknown as Response)

      await downloadInChunks('https://example.com/f.bin', 'f.bin', 1024)

      expect(blobs[0].size).toBe(0)
    })

    it('多段流跨分片边界时内容连续无缺口', async () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return `blob:${blobs.length}`
      }) as typeof URL.createObjectURL)
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      trackLinks()

      global.fetch = vi.fn().mockResolvedValue(
        mockStreamResponse([
          new Uint8Array([1, 2]),
          new Uint8Array([3, 4, 5]),
          new Uint8Array([6]),
        ]) as unknown as Response
      )

      await downloadInChunks('https://example.com/f.bin', 'f.bin', 2)

      expect(blobs[0].size).toBe(6)
      expect(await blobs[0].text()).toBe('\u0001\u0002\u0003\u0004\u0005\u0006')
    })
  })

  describe('downloadInChunks — 错误分支', () => {
    it('HTTP 非 2xx 时抛出 `HTTP error! status: 500`', async () => {
      global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 } as unknown as Response)

      await expect(downloadInChunks('https://example.com/f.bin', 'f.bin')).rejects.toThrow(
        'HTTP error! status: 500'
      )
    })

    it('response.body 缺少 reader 时抛出 "Response body is not readable"', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        body: null,
      } as unknown as Response)

      await expect(downloadInChunks('https://example.com/f.bin', 'f.bin')).rejects.toThrow(
        'Response body is not readable'
      )
    })

    it('fetch 抛错时原样抛出', async () => {
      global.fetch = vi.fn().mockRejectedValue(new Error('socket hang up'))

      await expect(downloadInChunks('https://example.com/f.bin', 'f.bin')).rejects.toThrow(
        'socket hang up'
      )
    })
  })

  describe('downloadInChunks — 已修复缺陷回归（R281-A）', () => {
    it('FIXED: 最终下载到的文件内容是原始字节，而非 object URL 字符串', async () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return `blob:generated-${blobs.length}`
      }) as typeof URL.createObjectURL)
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      const clicks = trackLinks()

      global.fetch = vi.fn().mockResolvedValue(
        mockStreamResponse([new Uint8Array([1, 2, 3])]) as unknown as Response
      )

      await downloadInChunks('https://example.com/f.bin', 'f.bin', 1024)

      // 只应创建 1 个 object URL：分片 Blob 自身
      expect(blobs).toHaveLength(1)
      // 内容必须是原始字节，而不是 "blob:..." 字符串
      expect(await blobs[0].text()).toBe('\u0001\u0002\u0003')
      // 最终 <a href> 指向的就是分片 Blob 的 object URL
      expect(clicks[0].getAttribute('href')).toBe('blob:generated-1')
    })

    it('FIXED: 分片 Blob 的 object URL 在下载后被 revoke（无泄漏）', async () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return `blob:leak-${blobs.length}`
      }) as typeof URL.createObjectURL)
      const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      trackLinks()

      global.fetch = vi.fn().mockResolvedValue(
        mockStreamResponse([new Uint8Array([1, 2, 3])]) as unknown as Response
      )

      await downloadInChunks('https://example.com/f.bin', 'f.bin', 1024)

      expect(revoke).toHaveBeenCalledTimes(1)
      expect(revoke).toHaveBeenCalledWith('blob:leak-1')
    })

    it('FIXED: 下载的 MIME 类型为 application/octet-stream', async () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return `blob:mime-${blobs.length}`
      }) as typeof URL.createObjectURL)
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      trackLinks()

      global.fetch = vi.fn().mockResolvedValue(
        mockStreamResponse([new Uint8Array([1, 2, 3])]) as unknown as Response
      )

      await downloadInChunks('https://example.com/f.bin', 'f.bin', 1024)

      expect(blobs[0].type).toBe('application/octet-stream')
    })
  })

  describe('downloadBlob — 直接下载 Blob（R281-A 新增）', () => {
    it('以 Blob 自身创建 object URL，内容不被字符串化', async () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return 'blob:direct-1'
      }) as typeof URL.createObjectURL)
      const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      const clicks = trackLinks()

      downloadBlob(new Blob([new Uint8Array([7, 8, 9])]), 'd.bin')

      expect(blobs).toHaveLength(1)
      expect(await blobs[0].text()).toBe('\u0007\u0008\u0009')
      expect(clicks[0].getAttribute('href')).toBe('blob:direct-1')
      expect(clicks[0].getAttribute('download')).toBe('d.bin')
      expect(revoke).toHaveBeenCalledWith('blob:direct-1')
    })

    it('无类型的 Blob 会被赋予传入的 MIME 类型', () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return 'blob:direct-2'
      }) as typeof URL.createObjectURL)
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      trackLinks()

      downloadBlob(new Blob(['x']), 'x.txt', 'text/plain')

      expect(blobs[0].type).toBe('text/plain')
    })

    it('downloadFile 传入 Blob 时同样不损坏二进制内容', async () => {
      const blobs: Blob[] = []
      vi.spyOn(URL, 'createObjectURL').mockImplementation(((blob: Blob) => {
        blobs.push(blob)
        return 'blob:direct-3'
      }) as typeof URL.createObjectURL)
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      trackLinks()

      downloadFile(new Blob([new Uint8Array([1, 2])]), 'b.bin')

      expect(blobs).toHaveLength(1)
      expect(await blobs[0].text()).toBe('\u0001\u0002')
    })
  })
})
