/**
 * T1130 — src/lib/monitoring/errors.ts 直测
 *
 * 被测：src/lib/monitoring/errors.ts（237 行）
 * 导出面：ErrorCategory / ErrorSeverity / TrackedError / captureError /
 *        withErrorTracking / handleApiError / addBreadcrumb
 *
 * 外部边界：只桩 `@sentry/nextjs`（withScope / captureException /
 *        captureMessage / addBreadcrumb）。被测模块内部逻辑全真跑。
 *
 * 本文件断言的是**当前真实行为**，包括若干不理想的怪癖（见每条中文注释）。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'

/** 桩点：记录 scope / Sentry 的全部调用，便于断言 */
const h = vi.hoisted(() => {
  interface ScopeStub {
    setTag: (key: string, value: string) => void
    setLevel: (level: string) => void
    setUser: (user: unknown) => void
    setExtra: (key: string, value: unknown) => void
    setFingerprint: (fp: string[]) => void
  }

  const state = {
    order: [] as string[],
    tags: [] as Array<[string, string]>,
    levels: [] as string[],
    users: [] as unknown[],
    extras: [] as Array<[string, unknown]>,
    fingerprints: [] as string[][],
    exceptions: [] as unknown[],
    messages: [] as unknown[],
    breadcrumbs: [] as unknown[],
    scopeCalls: 0,
  }

  const reset = () => {
    state.order = []
    state.tags = []
    state.levels = []
    state.users = []
    state.extras = []
    state.fingerprints = []
    state.exceptions = []
    state.messages = []
    state.breadcrumbs = []
    state.scopeCalls = 0
  }

  const makeScope = (): ScopeStub => ({
    setTag: (key, value) => {
      state.tags.push([key, value])
      state.order.push(`setTag:${key}`)
    },
    setLevel: level => {
      state.levels.push(level)
      state.order.push(`setLevel:${level}`)
    },
    setUser: user => {
      state.users.push(user)
      state.order.push('setUser')
    },
    setExtra: (key, value) => {
      state.extras.push([key, value])
      state.order.push(`setExtra:${key}`)
    },
    setFingerprint: fp => {
      state.fingerprints.push(fp)
      state.order.push('setFingerprint')
    },
  })

  return { state, reset, makeScope }
})

vi.mock('@sentry/nextjs', () => ({
  withScope: (cb: (scope: ReturnType<typeof h.makeScope>) => void) => {
    h.state.scopeCalls += 1
    h.state.order.push('withScope')
    cb(h.makeScope())
  },
  captureException: (error: unknown) => {
    h.state.exceptions.push(error)
    h.state.order.push('captureException')
  },
  captureMessage: (message: unknown) => {
    h.state.messages.push(message)
    h.state.order.push('captureMessage')
  },
  addBreadcrumb: (crumb: unknown) => {
    h.state.breadcrumbs.push(crumb)
    h.state.order.push('addBreadcrumb')
  },
}))

import {
  ErrorCategory,
  ErrorSeverity,
  TrackedError,
  captureError,
  withErrorTracking,
  handleApiError,
  addBreadcrumb,
} from '../errors'

beforeEach(() => {
  h.reset()
})

/** 取出 scope 上最后一次 setExtra 的值（用于 args 断言） */
function lastExtraValue(key: string): unknown {
  const hits = h.state.extras.filter(([k]) => k === key)
  return hits.length > 0 ? hits[hits.length - 1][1] : undefined
}

describe('T1130 · ErrorCategory / ErrorSeverity 枚举', () => {
  it('ErrorCategory 的 9 个成员值与任务书一致（application/api/network/validation/user_input/permission/infrastructure/external_service/third_party）', () => {
    expect(ErrorCategory.APPLICATION).toBe('application')
    expect(ErrorCategory.API).toBe('api')
    expect(ErrorCategory.NETWORK).toBe('network')
    expect(ErrorCategory.VALIDATION).toBe('validation')
    expect(ErrorCategory.USER_INPUT).toBe('user_input')
    expect(ErrorCategory.PERMISSION).toBe('permission')
    expect(ErrorCategory.INFRASTRUCTURE).toBe('infrastructure')
    expect(ErrorCategory.EXTERNAL_SERVICE).toBe('external_service')
    expect(ErrorCategory.THIRD_PARTY).toBe('third_party')
  })

  it('ErrorCategory 成员值互不重复（9 个不同字符串）', () => {
    const values = Object.values(ErrorCategory)
    expect(values).toHaveLength(9)
    expect(new Set(values).size).toBe(9)
  })

  it('ErrorSeverity 的 5 个成员值与任务书一致（fatal/error/warning/info/debug）', () => {
    expect(ErrorSeverity.FATAL).toBe('fatal')
    expect(ErrorSeverity.ERROR).toBe('error')
    expect(ErrorSeverity.WARNING).toBe('warning')
    expect(ErrorSeverity.INFO).toBe('info')
    expect(ErrorSeverity.DEBUG).toBe('debug')
  })

  it('ErrorSeverity 成员值互不重复（5 个不同字符串）', () => {
    const values = Object.values(ErrorSeverity)
    expect(values).toHaveLength(5)
    expect(new Set(values).size).toBe(5)
  })
})

describe('T1130 · TrackedError 构造与默认值', () => {
  it('缺省 category = application、severity = error、userMessage = "An unexpected error occurred"、metadata = {}', () => {
    const e = new TrackedError({ message: 'boom' })
    expect(e.category).toBe(ErrorCategory.APPLICATION)
    expect(e.severity).toBe(ErrorSeverity.ERROR)
    expect(e.userMessage).toBe('An unexpected error occurred')
    expect(e.metadata).toEqual({})
  })

  it('name 固定为 "TrackedError"（非 "Error"）', () => {
    const e = new TrackedError({ message: 'boom' })
    expect(e.name).toBe('TrackedError')
  })

  it('message 原样写入，并可通过 error.message 读回', () => {
    const e = new TrackedError({ message: '自定义消息' })
    expect(e.message).toBe('自定义消息')
  })

  it('显式传入的 category / severity / userMessage / metadata 覆盖默认值', () => {
    const e = new TrackedError({
      message: 'm',
      category: ErrorCategory.VALIDATION,
      severity: ErrorSeverity.WARNING,
      userMessage: '请检查输入',
      metadata: { field: 'email' },
    })
    expect(e.category).toBe(ErrorCategory.VALIDATION)
    expect(e.severity).toBe(ErrorSeverity.WARNING)
    expect(e.userMessage).toBe('请检查输入')
    expect(e.metadata).toEqual({ field: 'email' })
  })

  it('metadata 缺省时是**每个实例独立的空对象**（不共享引用，避免跨实例互相污染）', () => {
    const a = new TrackedError({ message: 'a' })
    const b = new TrackedError({ message: 'b' })
    expect(a.metadata).not.toBe(b.metadata)
    expect(a.metadata).toEqual({})
    expect(b.metadata).toEqual({})
  })

  it('cause 传入后可读出且为同一引用', () => {
    const cause = new Error('root cause')
    const e = new TrackedError({ message: 'm', cause })
    expect(e.cause).toBe(cause)
  })

  it('cause 未传入时为 undefined，但属性**依然存在**（own property 恒被赋值，非可选语义）', () => {
    const e = new TrackedError({ message: 'm' })
    expect(e.cause).toBeUndefined()
    expect(Object.prototype.hasOwnProperty.call(e, 'cause')).toBe(true)
  })

  it('TrackedError 同时是 Error 与 TrackedError 的实例（instanceof 双继承成立）', () => {
    const e = new TrackedError({ message: 'm' })
    expect(e instanceof Error).toBe(true)
    expect(e instanceof TrackedError).toBe(true)
  })

  it('Error.captureStackTrace 存在时栈被重置：栈首帧指向**构造调用点**（本测试文件），不含 errors.ts 构造帧', () => {
    expect(typeof Error.captureStackTrace).toBe('function')
    const e = new TrackedError({ message: 'm' })
    const stack = e.stack ?? ''
    expect(stack).toContain('T1130-monitoring-errors.test.ts')
    expect(stack).not.toContain('errors.ts:')
  })

  it('栈首行格式为 "<name>: <message>"（name 覆盖生效）', () => {
    const e = new TrackedError({ message: 'msg-head' })
    const firstLine = (e.stack ?? '').split('\n')[0]
    expect(firstLine).toBe('TrackedError: msg-head')
  })
})

describe('T1130 · captureError 的上报通道选择', () => {
  it('传入 Error 实例 → 调用 Sentry.captureException，并透传同一引用', () => {
    const err = new Error('plain')
    captureError(err)
    expect(h.state.exceptions).toHaveLength(1)
    expect(h.state.exceptions[0]).toBe(err)
    expect(h.state.messages).toHaveLength(0)
  })

  it('传入非 Error 的字符串 → 调用 Sentry.captureMessage(String(error))，不走 captureException', () => {
    captureError('纯字符串')
    expect(h.state.messages).toEqual(['纯字符串'])
    expect(h.state.exceptions).toHaveLength(0)
  })

  it('传入非 Error 的普通对象 → captureMessage 收到 "[object Object]"（真实怪癖：对象被 String() 压成字符串，结构丢失）', () => {
    captureError({ code: 42, detail: 'x' })
    expect(h.state.messages).toEqual(['[object Object]'])
    expect(h.state.exceptions).toHaveLength(0)
  })

  it('传入 null → captureMessage 收到字符串 "null"', () => {
    captureError(null)
    expect(h.state.messages).toEqual(['null'])
  })

  it('传入 undefined → captureMessage 收到字符串 "undefined"', () => {
    captureError(undefined)
    expect(h.state.messages).toEqual(['undefined'])
  })

  it('传入数字 0 → captureMessage 收到字符串 "0"（falsy 非 Error 仍走消息通道）', () => {
    captureError(0)
    expect(h.state.messages).toEqual(['0'])
  })

  it('传入 Response → 走 captureMessage 通道（怪癖：Response 不是 Error，被当成普通值）', () => {
    const res = new Response('x', { status: 500 })
    captureError(res)
    expect(h.state.messages).toHaveLength(1)
    expect(h.state.exceptions).toHaveLength(0)
    expect(h.state.messages[0]).toBe('[object Response]')
  })

  it('captureError 对字符串/数字/null/undefined/普通对象均**不抛错**', () => {
    expect(() => captureError('s')).not.toThrow()
    expect(() => captureError(1)).not.toThrow()
    expect(() => captureError(null)).not.toThrow()
    expect(() => captureError(undefined)).not.toThrow()
    expect(() => captureError({ a: 1 })).not.toThrow()
    expect(h.state.messages).toHaveLength(5)
  })

  it('怪癖：若传入值的 toString() 自身抛错，captureError 会**把异常抛出**（并非"绝不抛错"）', () => {
    const evil = {
      toString() {
        throw new Error('toString boom')
      },
    }
    expect(() => captureError(evil)).toThrow('toString boom')
  })

  it('每次 captureError 都恰好开一个 Sentry scope（withScope 调用 1 次）', () => {
    captureError(new Error('a'))
    expect(h.state.scopeCalls).toBe(1)
  })
})

describe('T1130 · captureError 的 scope 上下文', () => {
  it('普通 Error：category tag 落到 application，level 落到 error', () => {
    captureError(new Error('e'))
    expect(h.state.tags).toContainEqual(['category', 'application'])
    expect(h.state.levels).toEqual(['error'])
  })

  it('TrackedError：自动带上自身的 category 与 severity', () => {
    captureError(new TrackedError({ message: 'm', category: ErrorCategory.PERMISSION, severity: ErrorSeverity.FATAL }))
    expect(h.state.tags).toContainEqual(['category', 'permission'])
    expect(h.state.levels).toEqual(['fatal'])
  })

  it('TrackedError 的 metadata 每个 key 单独 setExtra 一次', () => {
    captureError(new TrackedError({ message: 'm', metadata: { userId: 'u1', orderId: 7 } }))
    expect(h.state.extras).toContainEqual(['userId', 'u1'])
    expect(h.state.extras).toContainEqual(['orderId', 7])
    expect(h.state.extras.filter(([k]) => k === 'userId')).toHaveLength(1)
    expect(h.state.extras.filter(([k]) => k === 'orderId')).toHaveLength(1)
  })

  it('TrackedError 的 metadata 为空对象时不产生任何 setExtra', () => {
    captureError(new TrackedError({ message: 'm' }))
    expect(h.state.extras).toHaveLength(0)
  })

  it('TrackedError → setFingerprint([category, message])，category 取**错误自身**的 category', () => {
    captureError(new TrackedError({ message: 'oops', category: ErrorCategory.API }))
    expect(h.state.fingerprints).toEqual([['api', 'oops']])
  })

  it('普通 Error 不设置 fingerprint（只有 TrackedError 才有分组指纹）', () => {
    captureError(new Error('plain'))
    expect(h.state.fingerprints).toHaveLength(0)
  })

  it('options.category 覆盖 TrackedError 自带 category（tag 变成 override 值）', () => {
    captureError(new TrackedError({ message: 'm', category: ErrorCategory.API }), {
      category: ErrorCategory.NETWORK,
    })
    expect(h.state.tags).toContainEqual(['category', 'network'])
  })

  it('options.severity 覆盖 TrackedError 自带 severity（level 变成 override 值）', () => {
    captureError(new TrackedError({ message: 'm', severity: ErrorSeverity.INFO }), {
      severity: ErrorSeverity.FATAL,
    })
    expect(h.state.levels).toEqual(['fatal'])
  })

  it('options.tags 逐项透传为 setTag', () => {
    captureError(new Error('e'), { tags: { endpoint: '/api/x', status: '500' } })
    expect(h.state.tags).toContainEqual(['endpoint', '/api/x'])
    expect(h.state.tags).toContainEqual(['status', '500'])
  })

  it('options.extra 逐项透传为 setExtra', () => {
    captureError(new Error('e'), { extra: { statusText: 'Server Error', attempt: 2 } })
    expect(h.state.extras).toContainEqual(['statusText', 'Server Error'])
    expect(h.state.extras).toContainEqual(['attempt', 2])
  })

  it('options.user 透传给 scope.setUser，且为同一对象引用', () => {
    const user = { id: 'u-1', email: 'a@b.c' }
    captureError(new Error('e'), { user })
    expect(h.state.users).toHaveLength(1)
    expect(h.state.users[0]).toBe(user)
  })

  it('未传 options.user 时不调用 setUser', () => {
    captureError(new Error('e'))
    expect(h.state.users).toHaveLength(0)
  })

  it('options.extra 与 TrackedError.metadata 同时存在时，两组 key 都进 scope（互不覆盖）', () => {
    captureError(new TrackedError({ message: 'm', metadata: { fromMeta: 1 } }), {
      extra: { fromExtra: 2 },
    })
    expect(h.state.extras).toContainEqual(['fromMeta', 1])
    expect(h.state.extras).toContainEqual(['fromExtra', 2])
  })

  it('怪癖：options.tags 里若带 "category" 键，会先 setTag 一次再被内置 category 覆盖（后写胜）', () => {
    captureError(new Error('e'), { tags: { category: 'from-user' } })
    const categoryTags = h.state.tags.filter(([k]) => k === 'category')
    expect(categoryTags).toEqual([
      ['category', 'from-user'],
      ['category', 'application'],
    ])
  })

  it('scope 调用顺序固定：用户 tags → category tag → level → user → extra → metadata → fingerprint → 上报', () => {
    captureError(new TrackedError({ message: 'm', metadata: { k: 1 } }), {
      tags: { t: '1' },
      extra: { e: 2 },
      user: { id: 'x' },
    })
    expect(h.state.order).toEqual([
      'withScope',
      'setTag:t',
      'setTag:category',
      'setLevel:error',
      'setUser',
      'setExtra:e',
      'setExtra:k',
      'setFingerprint',
      'captureException',
    ])
  })
})

describe('T1130 · withErrorTracking 成功路径', () => {
  it('成功时**原样透传返回值**（对象引用不变）', async () => {
    const payload = { ok: true }
    const fn = async (): Promise<unknown> => payload
    const tracked = withErrorTracking(fn)
    await expect(tracked()).resolves.toBe(payload)
  })

  it('成功时透传 falsy 返回值：0 / false / "" / null / undefined 都不被改写', async () => {
    const zero = withErrorTracking(async (): Promise<unknown> => 0)
    const falsy = withErrorTracking(async (): Promise<unknown> => false)
    const empty = withErrorTracking(async (): Promise<unknown> => '')
    const nul = withErrorTracking(async (): Promise<unknown> => null)
    const undef = withErrorTracking(async (): Promise<unknown> => undefined)
    await expect(zero()).resolves.toBe(0)
    await expect(falsy()).resolves.toBe(false)
    await expect(empty()).resolves.toBe('')
    await expect(nul()).resolves.toBeNull()
    await expect(undef()).resolves.toBeUndefined()
  })

  it('成功路径不调用 captureError（scope 完全没开）', async () => {
    const fn = async (): Promise<unknown> => 'fine'
    await withErrorTracking(fn)()
    expect(h.state.scopeCalls).toBe(0)
    expect(h.state.exceptions).toHaveLength(0)
  })

  it('被包装函数收到**原样实参**（顺序与内容不变）', async () => {
    const seen: unknown[][] = []
    const fn = async (...args: unknown[]): Promise<unknown> => {
      seen.push(args)
      return 'ok'
    }
    await withErrorTracking(fn)(1, 'two', { three: true })
    expect(seen).toEqual([[1, 'two', { three: true }]])
  })
})

describe('T1130 · withErrorTracking 失败路径', () => {
  it('抛错时**先 captureError 再原样 rethrow**，且异常对象是同一引用', async () => {
    const err = new Error('async boom')
    const fn = async (..._args: unknown[]): Promise<unknown> => {
      throw err
    }
    const tracked = withErrorTracking(fn)
    await expect(tracked()).rejects.toBe(err)
    expect(h.state.exceptions).toHaveLength(1)
    expect(h.state.exceptions[0]).toBe(err)
    expect(h.state.order.indexOf('captureException')).toBeGreaterThan(-1)
  })

  it('rethrow 发生在上报之后（顺序：scope → captureException 已记录）', async () => {
    const err = new Error('order boom')
    const fn = async (..._args: unknown[]): Promise<unknown> => {
      throw err
    }
    await expect(withErrorTracking(fn)()).rejects.toBe(err)
    expect(h.state.order).toContain('captureException')
    expect(h.state.order[0]).toBe('withScope')
  })

  it('未传 options 时 category 回落到 application（captureError 默认分类）', async () => {
    const fn = async (..._args: unknown[]): Promise<unknown> => {
      throw new Error('x')
    }
    await withErrorTracking(fn)().catch(() => undefined)
    expect(h.state.tags).toContainEqual(['category', 'application'])
  })

  it('options.category 覆盖上报时的 category（用合法枚举值验证）', async () => {
    const fn = async (..._args: unknown[]): Promise<unknown> => {
      throw new Error('x')
    }
    await withErrorTracking(fn, { category: ErrorCategory.VALIDATION })().catch(() => undefined)
    expect(h.state.tags).toContainEqual(['category', 'validation'])
  })

  it('options.tags 透传为 scope.setTag', async () => {
    const fn = async (..._args: unknown[]): Promise<unknown> => {
      throw new Error('x')
    }
    await withErrorTracking(fn, { tags: { endpoint: '/api/y' } })().catch(() => undefined)
    expect(h.state.tags).toContainEqual(['endpoint', '/api/y'])
  })

  it('extra.args：对象参数被 JSON.stringify(...).slice(0,500) 序列化并截断到 500 字符', async () => {
    const big = { blob: 'x'.repeat(2000) }
    const fn = async (..._args: unknown[]): Promise<unknown> => {
      throw new Error('x')
    }
    await withErrorTracking(fn)(big).catch(() => undefined)
    const serialized = lastExtraValue('args')
    expect(Array.isArray(serialized)).toBe(true)
    const first = (serialized as unknown[])[0]
    expect(typeof first).toBe('string')
    expect((first as string).length).toBe(500)
    expect(first).toBe(JSON.stringify(big).slice(0, 500))
  })

  it('extra.args：循环引用对象 → JSON.stringify 抛错 → catch 分支返回字符串 "[Object]"', async () => {
    const cyclic: Record<string, unknown> = { name: 'loop' }
    cyclic.self = cyclic
    const fn = async (..._args: unknown[]): Promise<unknown> => {
      throw new Error('x')
    }
    await withErrorTracking(fn)(cyclic).catch(() => undefined)
    const serialized = lastExtraValue('args')
    expect((serialized as unknown[])[0]).toBe('[Object]')
  })

  it('extra.args：非对象参数原样保留（数字 / 字符串 / 布尔 / undefined / null 都不被序列化）', async () => {
    const fn = async (..._args: unknown[]): Promise<unknown> => {
      throw new Error('x')
    }
    await withErrorTracking(fn)(7, 'str', true, undefined, null).catch(() => undefined)
    const serialized = lastExtraValue('args')
    expect(serialized).toEqual([7, 'str', true, undefined, null])
  })

  it('extra.args：数组参数按对象序列化（JSON 字符串）', async () => {
    const fn = async (..._args: unknown[]): Promise<unknown> => {
      throw new Error('x')
    }
    await withErrorTracking(fn)([1, 2, 3]).catch(() => undefined)
    const serialized = lastExtraValue('args')
    expect((serialized as unknown[])[0]).toBe('[1,2,3]')
  })

  it('extra.args：多参数保持原有顺序', async () => {
    const fn = async (..._args: unknown[]): Promise<unknown> => {
      throw new Error('x')
    }
    await withErrorTracking(fn)('first', { second: 2 }, 3).catch(() => undefined)
    const serialized = lastExtraValue('args')
    expect((serialized as unknown[])[0]).toBe('first')
    expect((serialized as unknown[])[1]).toBe('{"second":2}')
    expect((serialized as unknown[])[2]).toBe(3)
  })

  it('同步抛错的函数也会被捕获并上报（包装器为 async，sync throw 也落在 try 内）', async () => {
    const err = new Error('sync boom')
    const fn = (): Promise<unknown> => {
      throw err
    }
    await expect(withErrorTracking(fn)()).rejects.toBe(err)
    expect(h.state.exceptions[0]).toBe(err)
  })

  it('抛出的非 Error 值（如字符串）也被上报为 captureMessage 并原样 rethrow', async () => {
    const fn = async (..._args: unknown[]): Promise<unknown> => {
      throw 'string throw'
    }
    await expect(withErrorTracking(fn)()).rejects.toBe('string throw')
    expect(h.state.messages).toEqual(['string throw'])
  })
})

describe('T1130 · handleApiError', () => {
  it('error 是 Response 时返回 {message: "API request failed with status <code>", status: <code>}', () => {
    const res = new Response('body', { status: 404, statusText: 'Not Found' })
    const result = handleApiError(res, '/api/foo')
    expect(result).toEqual({ message: 'API request failed with status 404', status: 404 })
  })

  it('error 是 Response 时 tags 含 endpoint 与 status（status 为字符串）', () => {
    const res = new Response('body', { status: 500, statusText: 'Server Error' })
    handleApiError(res, '/api/bar')
    expect(h.state.tags).toContainEqual(['endpoint', '/api/bar'])
    expect(h.state.tags).toContainEqual(['status', '500'])
  })

  it('error 是 Response 时 category tag 为 api，且上报的是包装后的 Error("API Error: <code>")', () => {
    const res = new Response('body', { status: 503 })
    handleApiError(res, '/api/baz')
    expect(h.state.tags).toContainEqual(['category', 'api'])
    expect(h.state.exceptions).toHaveLength(1)
    expect((h.state.exceptions[0] as Error).message).toBe('API Error: 503')
  })

  it('error 是 Response 时 extra 带 statusText 与 url', () => {
    const res = new Response('body', { status: 500, statusText: 'Server Error' })
    handleApiError(res, '/api/x')
    expect(h.state.extras).toContainEqual(['statusText', 'Server Error'])
    expect(h.state.extras.some(([k]) => k === 'url')).toBe(true)
  })

  it('error 是 Response 时**不读取 body**（bodyUsed 仍为 false）', () => {
    const res = new Response('payload', { status: 500 })
    expect(res.bodyUsed).toBe(false)
    handleApiError(res, '/api/nobody')
    expect(res.bodyUsed).toBe(false)
  })

  it('error 是普通 Error 时返回 {message: error.message, status: 0}', () => {
    const result = handleApiError(new Error('网络断了'), '/api/net')
    expect(result).toEqual({ message: '网络断了', status: 0 })
  })

  it('error 是普通 Error 时 category tag 为 network，tags 含 endpoint', () => {
    handleApiError(new Error('net down'), '/api/net')
    expect(h.state.tags).toContainEqual(['category', 'network'])
    expect(h.state.tags).toContainEqual(['endpoint', '/api/net'])
  })

  it('error 是普通 Error 时上报的是**同一引用**的异常', () => {
    const err = new Error('same ref')
    handleApiError(err, '/api/net')
    expect(h.state.exceptions[0]).toBe(err)
  })

  it('error 是非 Error 值（字符串）时返回 {message: "Unknown error occurred", status: 0}', () => {
    const result = handleApiError('奇怪的东西', '/api/weird')
    expect(result).toEqual({ message: 'Unknown error occurred', status: 0 })
  })

  it('error 是非 Error 值时上报走 captureMessage 通道（String(error)）', () => {
    handleApiError('奇怪的东西', '/api/weird')
    expect(h.state.messages).toEqual(['奇怪的东西'])
    expect(h.state.exceptions).toHaveLength(0)
  })

  it('error 是 null 时同样落到 "Unknown error occurred" 分支', () => {
    const result = handleApiError(null, '/api/null')
    expect(result).toEqual({ message: 'Unknown error occurred', status: 0 })
    expect(h.state.messages).toEqual(['null'])
  })

  it('error 是 undefined 时同样落到 "Unknown error occurred" 分支', () => {
    const result = handleApiError(undefined, '/api/undef')
    expect(result).toEqual({ message: 'Unknown error occurred', status: 0 })
    expect(h.state.messages).toEqual(['undefined'])
  })
})

describe('T1130 · addBreadcrumb', () => {
  it('透传 message / category / data 三个字段给 Sentry.addBreadcrumb', () => {
    addBreadcrumb('用户点击提交', 'ui', { button: 'submit' })
    expect(h.state.breadcrumbs).toHaveLength(1)
    expect(h.state.breadcrumbs[0]).toEqual({
      message: '用户点击提交',
      category: 'ui',
      data: { button: 'submit' },
    })
  })

  it('data 缺省时仍然带 data: undefined 键（对象形状固定，不省略字段）', () => {
    addBreadcrumb('无 data 面包屑', 'nav')
    expect(h.state.breadcrumbs[0]).toEqual({ message: '无 data 面包屑', category: 'nav', data: undefined })
    expect(Object.keys(h.state.breadcrumbs[0] as Record<string, unknown>)).toContain('data')
  })

  it('category 是自由字符串，不受 ErrorCategory 枚举约束', () => {
    addBreadcrumb('x', 'my.custom.category')
    expect((h.state.breadcrumbs[0] as { category: string }).category).toBe('my.custom.category')
  })

  it('addBreadcrumb 返回 undefined（无返回值语义）', () => {
    expect(addBreadcrumb('x', 'ui')).toBeUndefined()
  })
})
