/**
 * 任务看板 Issues 写操作端点测试的共享工具
 */

import { vi } from 'vitest'
import { NextRequest } from 'next/server'

/** 有效 Bearer token（长度 >= 10，符合 middleware-rbac 的格式校验） */
export const VALID_TOKEN = 'valid-token-1234567890'

export function makeRequest(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  options: { body?: unknown; auth?: boolean; headers?: Record<string, string> } = {}
): NextRequest {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers ?? {}),
  }
  if (options.auth !== false) {
    headers['Authorization'] = `Bearer ${VALID_TOKEN}`
  }
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
}

export function makeContext(number: string) {
  return { params: Promise.resolve({ number }) }
}

export function okResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: new Headers(),
  } as unknown as Response
}

export function upstreamError(status: number, body = 'upstream error'): Response {
  return {
    ok: false,
    status,
    statusText: 'Error',
    json: async () => ({}),
    text: async () => body,
    headers: new Headers(),
  } as unknown as Response
}

/** 断言 fetch 调用参数 */
export function fetchCall(index: number): { url: string; init: RequestInit } {
  const mock = vi.mocked(global.fetch)
  const [url, init] = mock.mock.calls[index] as [string, RequestInit]
  return { url, init }
}
