/**
 * File Download Utilities
 * Helper functions for downloading files in the browser
 * 
 * 注意：此模块的 downloadFile 用于将内容保存为文件
 * 如需从 URL 下载文件，请使用 @/lib/utils/browser 中的 downloadFile
 */

import { logger } from '../logger'

/**
 * Download a file with the given content and filename
 * 用于将文本内容保存为文件下载
 * 
 * @param content - File content to save
 * @param filename - Name of the downloaded file
 * @param mimeType - MIME type of the file (default: 'text/plain')
 * @example
 * downloadFile('Hello, world!', 'hello.txt');
 */
export function downloadFile(
  content: string | Blob,
  filename: string,
  mimeType: string = 'text/plain'
): void {
  // Create a blob with the content
  // 传入 Blob 时直接复用（不二次包装），保证二进制内容不被转成字符串
  if (isBlob(content)) {
    downloadBlob(content, filename, mimeType)
    return
  }

  downloadBlob(new Blob([content], { type: mimeType }), filename)
}

/** 运行时判断是否为 Blob（跨 realm 安全兜底） */
function isBlob(value: unknown): value is Blob {
  return typeof Blob !== 'undefined' && value instanceof Blob
}

/**
 * Download a Blob directly as a file
 * 直接以 Blob 自身创建 object URL 并在点击后 revoke，避免二次包装导致内容损坏
 *
 * @param blob - The blob to save
 * @param filename - Name of the downloaded file
 * @param mimeType - Optional MIME type; only applied when the blob has no type
 * @example
 * downloadBlob(new Blob([bytes]), 'data.bin', 'application/octet-stream');
 */
export function downloadBlob(blob: Blob, filename: string, mimeType?: string): void {
  const finalBlob = withMimeType(blob, mimeType)

  // Create a temporary URL for the blob
  const url = window.URL.createObjectURL(finalBlob)

  // Create a temporary link element
  const link = document.createElement('a')
  link.href = url
  link.download = filename

  // Append to document, click, and remove
  document.body.appendChild(link)
  link.click()

  // Clean up
  document.body.removeChild(link)
  window.URL.revokeObjectURL(url)
}

/**
 * Return a blob carrying the given MIME type.
 * Blob 已有类型时保持原样（不覆盖），避免破坏调用方意图。
 */
function withMimeType(blob: Blob, mimeType?: string): Blob {
  if (!mimeType) return blob
  if (blob.type === mimeType) return blob
  if (blob.type) return blob
  return new Blob([blob], { type: mimeType })
}

/**
 * Download a file from a URL
 */
export async function downloadFromUrl(url: string, filename?: string): Promise<void> {
  try {
    const response = await fetch(url)
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`)
    }

    const content = await response.text()
    const actualFilename = filename || getFilenameFromUrl(url)
    const mimeType = response.headers.get('content-type') || 'text/plain'

    downloadFile(content, actualFilename, mimeType)
  } catch (error) {
    logger.error('Failed to download file:', error)
    throw error
  }
}

/**
 * Extract filename from URL
 */
function getFilenameFromUrl(url: string): string {
  try {
    const urlObj = new URL(url)
    const pathname = urlObj.pathname
    const filename = pathname.split('/').pop()

    return filename || 'download'
  } catch {
    return 'download'
  }
}

/**
 * Download JSON data as a file
 */
export function downloadJson(data: unknown, filename: string): void {
  const content = JSON.stringify(data, null, 2)
  downloadFile(content, filename, 'application/json')
}

/**
 * Download CSV data as a file
 */
export function downloadCsv(content: string, filename: string): void {
  downloadFile(content, filename, 'text/csv; charset=utf-8')
}

/**
 * Create a download link for large files
 * This is useful for chunked downloads
 */
export function createDownloadLink(
  url: string,
  filename: string,
  target: '_blank' | '_self' = '_self'
): HTMLAnchorElement {
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.target = target

  return link
}

/**
 * Trigger a chunked download for large files
 */
export async function downloadInChunks(
  url: string,
  filename: string,
  chunkSize: number = 1024 * 1024 // 1MB chunks
): Promise<void> {
  try {
    const response = await fetch(url)
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`)
    }

    const reader = response.body?.getReader()
    if (!reader) {
      throw new Error('Response body is not readable')
    }

    // 按 chunkSize 归一化分片，限制单次拷贝体积（最终内容与顺序保持不变）
    const effectiveChunkSize = chunkSize > 0 ? chunkSize : 1024 * 1024
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let pending: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(0))

    while (true) {
      const { done, value } = await reader.read()

      if (done) {
        break
      }

      let offset = 0
      while (offset < value.length) {
        const room = effectiveChunkSize - pending.length
        const take = Math.min(room, value.length - offset)
        const merged = new Uint8Array<ArrayBuffer>(new ArrayBuffer(pending.length + take))
        merged.set(pending, 0)
        merged.set(value.subarray(offset, offset + take), pending.length)
        pending = merged
        offset += take

        if (pending.length === effectiveChunkSize) {
          chunks.push(pending)
          pending = new Uint8Array<ArrayBuffer>(new ArrayBuffer(0))
        }
      }
    }

    if (pending.length > 0) {
      chunks.push(pending)
    }

    // Create blob and download
    // 注意：必须把 Blob 本身交给下载逻辑，不能传 object URL 字符串
    // （否则最终文件内容会变成 "blob:..." 字符串，且 object URL 泄漏）
    const blob = new Blob(chunks, { type: 'application/octet-stream' })
    downloadBlob(blob, filename, 'application/octet-stream')
  } catch (error) {
    logger.error('Failed to download in chunks:', error)
    throw error
  }
}
