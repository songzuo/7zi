/**
 * @fileoverview SSE frame contract tests for /api/stream/**
 * @description
 * R304-B：SSE 路由里的 `formatSSEEvent` 本地副本已统一到 `@/lib/sse/utils`。
 * 本文件锁定「帧结构契约」：
 *  1. 多行裸字符串 data 必须被拆成逐行 `data:` 字段，产出**合法单帧**
 *     （`data:` 前缀 + 空行结尾，帧内不出现裸换行破帧）；
 *  2. 路由不得再自带 `formatSSEEvent` 副本（防止副本复活、再次分叉）；
 *  3. 路由实际下发的字节流必须是可被 `parseSSEMessage` 解析的合法帧。
 *
 * mock 边界与被测路由保持一致（`@/lib/sse/stream` / `@/lib/logger` /
 * `@/lib/monitoring/*` / `@/lib/auth/middleware-rbac`），**不 mock 被测实现本身**。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { formatSSEEvent, parseSSEMessage } from '@/lib/sse/utils'

// ---------------------------------------------------------------------------
// 路由模块依赖的边界 mock（与各路由既有测试保持一致）
// ---------------------------------------------------------------------------

vi.mock('@/lib/logger', () => ({
  logger: {
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    auth: vi.fn(),
  },
}))

vi.mock('@/lib/sse/stream', () => ({
  getGlobalStreamManager: vi.fn(() => ({
    addClient: vi.fn(() => ({})),
    removeClient: vi.fn(),
  })),
}))

vi.mock('@/lib/monitoring/performance.monitor', () => ({
  performanceCollector: {
    getMetrics: vi.fn(() => new Map()),
  },
}))

vi.mock('@/lib/monitoring/health', () => ({
  detailedHealthCheck: vi.fn(async () => ({
    status: 'ok',
    checks: {},
    uptime: 1,
  })),
}))

vi.mock('@/lib/auth/middleware-rbac', () => ({
  withUserAuth: vi.fn(async (req: NextRequest, handler: any) => {
    if (!req.headers.get('authorization')) {
      return Response.json({ error: 'unauthorized' }, { status: 401 })
    }
    return handler(req, { userId: 'u1' })
  }),
}))

const STREAM_DIR = join(process.cwd(), 'src/app/api/stream')

function readStreamSource(relativePath: string): string {
  return readFileSync(join(STREAM_DIR, relativePath), 'utf8')
}

/**
 * 把一段 SSE 字节流按「空行」切成帧。
 * 合法帧：每帧内部不允许出现裸换行（换行只能用来分隔字段行），
 * 每帧以空行结尾。
 */
function splitFrames(raw: string): string[] {
  const frames: string[] = []
  let current = ''

  for (const line of raw.split('\n')) {
    if (line === '') {
      if (current !== '') {
        frames.push(current)
        current = ''
      }
      continue
    }
    current += (current === '' ? '' : '\n') + line
  }

  if (current !== '') {
    // 没有以空行结尾 —— 说明帧结构被破坏（裸露的未终止帧）
    frames.push(current + '\u0000UNTERMINATED')
  }

  return frames
}

describe('SSE frame contract — shared formatSSEEvent', () => {
  it('multi-line bare string data is emitted as a single legal frame', () => {
    const payload = 'first line\nsecond line\nthird line'
    const frame = formatSSEEvent(payload, 'metrics', 'client-1')

    // 帧必须以空行结尾
    expect(frame.endsWith('\n\n')).toBe(true)

    // 只有一帧：帧内不得出现「空行提前截断」产生的第二帧
    const frames = splitFrames(frame)
    expect(frames).toHaveLength(1)
    expect(frames[0]).not.toContain('UNTERMINATED')

    // 每一行都必须是合法的 SSE 字段行，且 data 字段带前缀
    const lines = frame.replace(/\n+$/, '').split('\n')
    expect(lines).toEqual([
      'id: client-1',
      'event: metrics',
      'data: first line',
      'data: second line',
      'data: third line',
    ])

    // 不存在没有 `data: ` 前缀的裸 payload 行
    for (const line of lines) {
      expect(line).toMatch(/^(id|event|data): /)
    }
  })

  it('multi-line bare string data round-trips through parseSSEMessage', () => {
    const payload = 'alpha\nbeta'
    const frame = formatSSEEvent(payload, 'metrics')

    const parsed = parseSSEMessage(frame)
    expect(parsed).not.toBeNull()
    expect(parsed!.event).toBe('metrics')
    // 多行 data 依 spec 以 \n 拼接回原 payload
    expect(parsed!.data).toBe(payload)
  })

  it('CRLF inside bare string data does not break the frame', () => {
    const frame = formatSSEEvent('line1\r\nline2', 'metrics')

    expect(frame.endsWith('\n\n')).toBe(true)
    const frames = splitFrames(frame)
    expect(frames).toHaveLength(1)
    expect(frames[0]).not.toContain('UNTERMINATED')
    expect(frame).toContain('data: line1')
    expect(frame).toContain('data: line2')
  })

  it('object payloads stay single-line JSON frames', () => {
    const frame = formatSSEEvent({ a: 1, b: 'x' }, 'metrics')
    expect(frame).toBe('event: metrics\ndata: {"a":1,"b":"x"}\n\n')
  })
})

describe('SSE frame contract — no duplicated formatSSEEvent in routes', () => {
  const routeFiles = ['health/route.ts', 'analytics/route.ts']

  it.each(routeFiles)('%s has no local formatSSEEvent copy', file => {
    const source = readStreamSource(file)

    expect(source).not.toMatch(/function\s+formatSSEEvent\s*\(/)
    expect(source).not.toMatch(/const\s+formatSSEEvent\s*=/)
    expect(source).toMatch(/import\s*{[^}]*formatSSEEvent[^}]*}\s*from\s*'@\/lib\/sse\/utils'/)
  })

  it('no other route under src/app/api/stream re-implements SSE framing', () => {
    const files = ['health/route.ts', 'analytics/route.ts']

    for (const file of files) {
      const source = readStreamSource(file)
      // 除了统一的 formatSSEEvent 调用点，不允许出现手工拼 `data: ` 帧的行
      const manualData = source.match(/`data: \$\{/g) ?? []
      expect(manualData).toHaveLength(0)
    }
  })
})

describe('SSE frame contract — routes emit parseable frames', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function readFirstChunk(res: Response): Promise<string> {
    const reader = res.body!.getReader()
    const decoder = new TextDecoder()
    const { value } = await reader.read()
    const text = decoder.decode(value)
    await reader.cancel().catch(() => {})
    return text
  }

  it('health route first chunk is a legal single frame', async () => {
    const { GET } = await import('../health/route')
    const request = new NextRequest('http://localhost:3000/api/stream/health', {
      headers: { accept: 'text/event-stream' },
    })

    const response = await GET(request)
    expect(response.status).toBe(200)

    const text = await readFirstChunk(response)

    const frames = splitFrames(text)
    expect(frames.length).toBeGreaterThanOrEqual(1)
    for (const frame of frames) {
      expect(frame).not.toContain('UNTERMINATED')
      for (const line of frame.split('\n')) {
        expect(line).toMatch(/^(id|event|data): /)
      }
    }

    const parsed = parseSSEMessage(frames[0])
    expect(parsed).not.toBeNull()
    expect(parsed!.event).toBe('connected')
    expect(parsed!.id).toBeTruthy()
  })

  it('analytics route first chunk is a legal single frame', async () => {
    const { GET } = await import('../analytics/route')
    const request = new NextRequest('http://localhost:3000/api/stream/analytics', {
      headers: { accept: 'text/event-stream', authorization: 'Bearer token' },
    })

    const response = await GET(request)
    expect(response.status).toBe(200)

    const text = await readFirstChunk(response)

    const frames = splitFrames(text)
    expect(frames.length).toBeGreaterThanOrEqual(1)
    for (const frame of frames) {
      expect(frame).not.toContain('UNTERMINATED')
      for (const line of frame.split('\n')) {
        expect(line).toMatch(/^(id|event|data): /)
      }
    }

    const parsed = parseSSEMessage(frames[0])
    expect(parsed).not.toBeNull()
    expect(parsed!.event).toBe('connected')
  })
})
