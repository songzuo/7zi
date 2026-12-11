/**
 * T509 测试辅助：构造最小 Response / ReadableStream 替身
 *
 * 说明：这里只替换「外部边界」（HTTP 响应载体），provider 自身的
 * 请求构造（buildMessages / buildContents）与响应解析（parseFinishReason /
 * usage 提取）全部走生产实现，未做任何 mock。
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface FakeResponseInit {
  status?: number
  statusText?: string
  json?: any
  text?: string
  body?: any
}

export function makeResponse(init: FakeResponseInit = {}): any {
  const status = init.status ?? 200
  const jsonBody = init.json
  const text = init.text
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: init.statusText ?? '',
    json: async () => {
      if (jsonBody === undefined) {
        throw new Error('no json body')
      }
      return jsonBody
    },
    text: async () => text ?? JSON.stringify(jsonBody ?? {}),
    body: init.body,
  }
}

/**
 * 构造一个按 chunk 顺序吐数据的 reader
 */
export function makeStream(chunks: string[]): any {
  let i = 0
  const encoder = new TextEncoder()
  return {
    getReader: () => ({
      read: async () => {
        if (i < chunks.length) {
          const value = encoder.encode(chunks[i])
          i++
          return { done: false, value }
        }
        return { done: true, value: undefined }
      },
      releaseLock: () => {},
    }),
  }
}
