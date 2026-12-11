/**
 * T856 — src/app/[locale]/error-enhanced.tsx (默认导出 Error)
 *
 * 只桩外部边界：
 *  - next/navigation useRouter → 可编程假 router.push（记录路径）
 *  - next-intl useTranslations → 可编程假翻译：按 key 返回确定性文案，
 *    记录 (key, params) 调用；可切换字典模拟不同 locale
 * 错误上报副作用通道 = console.error（源码唯一的外部输出通道）→ spy 桩。
 * 组件逻辑（状态、回调、渲染分支）真跑。不使用真实 sleep。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'

// ---------------------------------------------------------------- hoisted fakes
const h = vi.hoisted(() => {
  const push = vi.fn()
  const tCalls: Array<{ ns: string; key: string; params?: any }> = []
  let dict: Record<string, string> = {
    title: 'Server Error Title',
    description: 'Something went wrong.',
    solution: 'Please try again later.',
    retry: 'Retry',
    backHome: 'Back Home',
    errorCode: 'Error code: {code}',
  }
  const tFactory = (ns: string) => (key: string, params?: any) => {
    tCalls.push({ ns, key, params })
    const tpl = dict[key] ?? `${ns}.${key}`
    if (params && typeof tpl === 'string') {
      return tpl.replace(/\{(\w+)\}/g, (_m, k) => String(params[k] ?? `{${k}}`))
    }
    return tpl
  }
  return {
    push, tCalls, tFactory,
    setDict(d: Record<string, string>) { dict = d },
    reset() {
      push.mockClear(); tCalls.length = 0
      dict = {
        title: 'Server Error Title', description: 'Something went wrong.',
        solution: 'Please try again later.', retry: 'Retry', backHome: 'Back Home',
        errorCode: 'Error code: {code}',
      }
    },
  }
})

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: h.push, replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}))
vi.mock('next-intl', () => ({
  useTranslations: (ns: string) => h.tFactory(ns),
}))

import ErrorPage from '../error-enhanced'

// ---------------------------------------------------------------- helpers
function makeError(message = 'Boom!', extra: Record<string, any> = {}): Error & { digest?: string } {
  const e = new Error(message) as Error & { digest?: string }
  Object.assign(e, extra)
  return e
}
type ErrCall = [unknown, ...unknown[]]
const errSpy = () => console.error as unknown as { mock: { calls: ErrCall[] } }
beforeEach(() => {
  h.reset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks() })

describe('T856 error-enhanced — 初始渲染（默认错误页）', () => {
  it('渲染 500 大标题（主标题与背景层各一，共 2 处）', () => {
    render(<ErrorPage error={makeError()} reset={vi.fn()} />)
    expect(screen.getAllByText('500')).toHaveLength(2)
  })

  it('渲染翻译后的标题/描述/解决方案（来自 errors.serverError 命名空间）', () => {
    render(<ErrorPage error={makeError()} reset={vi.fn()} />)
    expect(screen.getByText('Server Error Title')).toBeTruthy()
    expect(screen.getByText(/Something went wrong\./)).toBeTruthy()
    expect(screen.getByText(/Please try again later\./)).toBeTruthy()
  })

  it('翻译调用记录：namespace=errors.serverError 且依次含 title/description/solution/retry/backHome', () => {
    render(<ErrorPage error={makeError()} reset={vi.fn()} />)
    const keys = h.tCalls.map(c => `${c.ns}:${c.key}`)
    expect(keys).toContain('errors.serverError:title')
    expect(keys).toContain('errors.serverError:description')
    expect(keys).toContain('errors.serverError:solution')
    expect(keys).toContain('errors.serverError:retry')
    expect(keys).toContain('errors.serverError:backHome')
  })

  it('渲染重试与回首页两个按钮，文案来自翻译', () => {
    render(<ErrorPage error={makeError()} reset={vi.fn()} />)
    expect(screen.getByRole('button', { name: /Retry/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Back Home/ })).toBeTruthy()
  })

  it('含两个装饰性 SVG 图标（错误图标 + 按钮图标 at least）', () => {
    const { container } = render(<ErrorPage error={makeError()} reset={vi.fn()} />)
    expect(container.querySelectorAll('svg').length).toBeGreaterThanOrEqual(3)
  })

  it('初始态不显示"处理中..."、按钮未禁用', () => {
    render(<ErrorPage error={makeError()} reset={vi.fn()} />)
    expect(screen.queryByText(/处理中/)).toBeNull()
    expect((screen.getByRole('button', { name: /Retry/ }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('未恢复时不显示硬编码的恢复成功文案', () => {
    render(<ErrorPage error={makeError()} reset={vi.fn()} />)
    expect(screen.queryByText('恢复成功')).toBeNull()
  })

  it.each([
    ['简体中文', { title: '服务器错误', description: '出错了。', solution: '请稍后重试。', retry: '重试', backHome: '返回首页' },
      ['服务器错误', '重试', '返回首页']],
    ['English', { title: 'SERVER', description: 'desc-x', solution: 'sol-x', retry: 'Try Again', backHome: 'Go Home' },
      ['SERVER', 'Try Again', 'Go Home']],
    ['空字典回退键名', {}, []],
  ])('参数化 locale=%s：翻译字典切换后渲染随之变化', (_label, dict, texts) => {
    h.setDict(dict as Record<string, string>)
    render(<ErrorPage error={makeError()} reset={vi.fn()} />)
    ;(texts as string[]).forEach(t => { if (t) expect(screen.getAllByText(new RegExp(t)).length).toBeGreaterThanOrEqual(1) })
    expect(screen.getAllByText('500').length).toBe(2)
  })
})

describe('T856 error-enhanced — error.digest 渲染分支', () => {
  it('无 digest 时不渲染错误码行、不调用 errorCode 翻译', () => {
    render(<ErrorPage error={makeError()} reset={vi.fn()} />)
    expect(h.tCalls.some(c => c.key === 'errorCode')).toBe(false)
    expect(screen.queryByText(/Error code/)).toBeNull()
  })

  it('有 digest 时渲染，且传给翻译的 code 为 digest 前 8 字符', () => {
    render(<ErrorPage error={makeError('x', { digest: '1234567890abcdef' })} reset={vi.fn()} />)
    const call = h.tCalls.find(c => c.key === 'errorCode')
    expect(call?.params).toEqual({ code: '12345678' })
    expect(screen.getByText(/12345678/)).toBeTruthy()
    expect(screen.queryByText(/123456789/)).toBeNull()
  })

  it.each([
    ['digest 恰好 8 字符', 'abcdefgh', 'abcdefgh'],
    ['digest 短于 8 字符（整体保留）', 'abc', 'abc'],
    ['digest 长 20 字符（截断至 8）', 'ABCDEFGHIJKLMNOPQRST', 'ABCDEFGH'],
    ['digest 含连字符/下划线', 'ab-cd_ef-gh', 'ab-cd_ef'],
    ['digest 为纯数字串', '987654321', '98765432'],
  ])('参数化 %s：slice(0,8) 口径', (_l, digest, expected) => {
    render(<ErrorPage error={makeError('x', { digest })} reset={vi.fn()} />)
    const call = h.tCalls.find(c => c.key === 'errorCode')
    expect(call?.params).toEqual({ code: expected })
    expect(screen.getByText(new RegExp(`Error code: ${expected}`))).toBeTruthy()
  })

  it('digest 为空字符串时等价于无 digest（源码 falsy 分支锁定）', () => {
    render(<ErrorPage error={makeError('x', { digest: '' })} reset={vi.fn()} />)
    expect(h.tCalls.some(c => c.key === 'errorCode')).toBe(false)
  })

  it('digest 渲染文本经 {code} 插值进 errorCode 模板', () => {
    h.setDict({ title: 'T', description: 'D', solution: 'S', retry: 'R', backHome: 'B', errorCode: '[{code}]' })
    render(<ErrorPage error={makeError('x', { digest: 'ZZZZZZZZZZ' })} reset={vi.fn()} />)
    expect(screen.getByText('[ZZZZZZZZ]')).toBeTruthy()
  })
})

describe('T856 error-enhanced — error 不同形态（参数化）', () => {
  it.each([
    ['普通 Error 对象', () => makeError('plain')],
    ['自定义 message 长文本', () => makeError('x'.repeat(500))],
    ['带 stack 的 Error', () => { const e = makeError('with stack'); e.stack = 'Error: with stack\n at foo'; return e }],
    ['message 为空字符串', () => makeError('')],
    ['message 含特殊字符', () => makeError('<script>alert(1)</script>')],
  ])('参数化形态 %s：页面存活且渲染 500 + 标题', (_l, mk) => {
    render(<ErrorPage error={mk()} reset={vi.fn()} />)
    expect(screen.getAllByText('500').length).toBe(2)
    expect(screen.getByText('Server Error Title')).toBeTruthy()
  })

  it('error.message 永不出现在可见 DOM 中（源码仅 dev 日志读取）', () => {
    const { container } = render(<ErrorPage error={makeError('UNIQUE_MSG_42')} reset={vi.fn()} />)
    expect(container.textContent).not.toContain('UNIQUE_MSG_42')
  })

  it('error 对象引用变化时按新 error 重渲染且不崩溃（digest 随之切换）', () => {
    const reset = vi.fn()
    const { rerender } = render(<ErrorPage error={makeError('a')} reset={reset} />)
    expect(screen.queryByText(/Error code/)).toBeNull()
    rerender(<ErrorPage error={makeError('b', { digest: 'deadbeefcafe' })} reset={reset} />)
    expect(screen.getByText(/deadbeef/)).toBeTruthy()
    expect(screen.getAllByText('500').length).toBe(2)
  })
})

describe('T856 error-enhanced — 重试（reset）路径', () => {
  it('点击重试调用 reset 恰一次', async () => {
    const reset = vi.fn().mockResolvedValue(undefined)
    render(<ErrorPage error={makeError()} reset={reset} />)
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }))
    await waitFor(() => expect(reset).toHaveBeenCalledTimes(1))
  })

  it('reset 成功后进入恢复成功态：硬编码文案 + 返回首页按钮（注意：该按钮文案不走翻译）', async () => {
    const reset = vi.fn().mockResolvedValue(undefined)
    render(<ErrorPage error={makeError()} reset={reset} />)
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }))
    await waitFor(() => expect(screen.getByText('恢复成功')).toBeTruthy())
    expect(screen.getByText(/问题已解决，页面正在重新加载/)).toBeTruthy()
    expect(screen.queryByText('500')).toBeNull()
    expect(screen.getByRole('button', { name: '返回首页' })).toBeTruthy()
  })

  it('重试进行中（reset 未 resolve）：按钮禁用且显示"处理中..."', async () => {
    let resolveReset!: () => void
    const reset = vi.fn(() => new Promise<void>(r => { resolveReset = r }))
    render(<ErrorPage error={makeError()} reset={reset} />)
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }))
    await waitFor(() => expect(screen.getByText(/处理中/)).toBeTruthy())
    expect((screen.getByRole('button', { name: /处理中/ }) as HTMLButtonElement).disabled).toBe(true)
    await act(async () => { resolveReset() })
    await waitFor(() => expect(screen.getByText('恢复成功')).toBeTruthy())
  })

  it('重试进行中重复点击不会多次调用 reset（disabled 拦截）', async () => {
    let resolveReset!: () => void
    const reset = vi.fn(() => new Promise<void>(r => { resolveReset = r }))
    render(<ErrorPage error={makeError()} reset={reset} />)
    const btn = screen.getByRole('button', { name: /Retry/ })
    fireEvent.click(btn)
    await waitFor(() => expect(screen.getByText(/处理中/)).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /处理中/ }))
    expect(reset).toHaveBeenCalledTimes(1)
    await act(async () => { resolveReset() })
  })

  it('reset 抛错（同步 throw 的 async fn）：console.error 且停留在错误页、可再次重试', async () => {
    const boom = new Error('reset failed')
    const reset = vi.fn().mockRejectedValue(boom)
    render(<ErrorPage error={makeError()} reset={reset} />)
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }))
    await waitFor(() => expect(errSpy().mock.calls.some(c => String(c[0]).includes('重试失败') && c[1] === boom)).toBe(true))
    expect(screen.getAllByText('500').length).toBe(2)
    expect(screen.queryByText('恢复成功')).toBeNull()
    const btn = screen.getByRole('button', { name: /Retry/ }) as HTMLButtonElement
    expect(btn.disabled).toBe(false) // finally 复位 isRetrying
  })

  it('reset 失败后可再次点击重试并成功恢复', async () => {
    const reset = vi.fn().mockRejectedValueOnce(new Error('first')).mockResolvedValueOnce(undefined)
    render(<ErrorPage error={makeError()} reset={reset} />)
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }))
    await waitFor(() => expect(reset).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }))
    await waitFor(() => expect(screen.getByText('恢复成功')).toBeTruthy())
    expect(reset).toHaveBeenCalledTimes(2)
  })

  it('reset 为同步返回 void 的函数时同样进入恢复态（await 非 Promise）', async () => {
    const reset = vi.fn() // 返回 undefined
    render(<ErrorPage error={makeError()} reset={reset} />)
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }))
    await waitFor(() => expect(screen.getByText('恢复成功')).toBeTruthy())
    expect(reset).toHaveBeenCalledTimes(1)
  })
})

describe('T856 error-enhanced — 回首页导航', () => {
  it('错误页点击"回首页"→ router.push("/") 恰一次', () => {
    render(<ErrorPage error={makeError()} reset={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /Back Home/ }))
    expect(h.push).toHaveBeenCalledTimes(1)
    expect(h.push).toHaveBeenCalledWith('/')
  })

  it('参数化：连续点击两次回首页 → push 调用两次、参数恒为 "/"', () => {
    render(<ErrorPage error={makeError()} reset={vi.fn()} />)
    const btn = screen.getByRole('button', { name: /Back Home/ })
    fireEvent.click(btn); fireEvent.click(btn)
    expect(h.push).toHaveBeenCalledTimes(2)
    expect(h.push.mock.calls.every((c: unknown[]) => c[0] === '/')).toBe(true)
  })

  it('恢复成功页点击硬编码"返回首页"→ router.push("/")', async () => {
    const reset = vi.fn().mockResolvedValue(undefined)
    render(<ErrorPage error={makeError()} reset={reset} />)
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }))
    await waitFor(() => expect(screen.getByText('恢复成功')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '返回首页' }))
    expect(h.push).toHaveBeenCalledWith('/')
    expect(h.push).toHaveBeenCalledTimes(1)
  })

  it('参数化：未点击任何按钮时不发生导航', () => {
    render(<ErrorPage error={makeError()} reset={vi.fn()} />)
    expect(h.push).not.toHaveBeenCalled()
  })

  it('重试失败路径不触发导航', async () => {
    const reset = vi.fn().mockRejectedValue(new Error('no'))
    render(<ErrorPage error={makeError()} reset={reset} />)
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }))
    await waitFor(() => expect(reset).toHaveBeenCalled())
    // 等待 finally 复位后断言
    await waitFor(() => expect((screen.getByRole('button', { name: /Retry/ }) as HTMLButtonElement).disabled).toBe(false))
    expect(h.push).not.toHaveBeenCalled()
  })
})

describe('T856 error-enhanced — useEffect 错误上报通道（console.error，仅 dev）', () => {
  const ORIG_ENV = process.env.NODE_ENV
  const setEnv = (v: string) => { ;(process.env as Record<string, string | undefined>).NODE_ENV = v }
  afterEach(() => { setEnv(ORIG_ENV) })

  it('NODE_ENV=development：输出捕获横幅 + 错误信息 + 堆栈', () => {
    setEnv('development')
    const e = makeError('DEV_MSG')
    render(<ErrorPage error={e} reset={vi.fn()} />)
    const calls = errSpy().mock.calls
    expect(calls.some(c => String(c[0]).includes('Error Page 捕获到错误'))).toBe(true)
    expect(calls.some(c => c[0] === '错误信息:' && c[1] === 'DEV_MSG')).toBe(true)
    expect(calls.some(c => c[0] === '错误堆栈:' && c[1] === e.stack)).toBe(true)
    expect(calls.some(c => c[0] === '错误摘要:')).toBe(false) // 无 digest
  })

  it('NODE_ENV=development 且有 digest：额外输出错误摘要', () => {
    setEnv('development')
    const e = makeError('m', { digest: 'cafef00d1234' })
    render(<ErrorPage error={e} reset={vi.fn()} />)
    expect(errSpy().mock.calls.some(c => c[0] === '错误摘要:' && c[1] === 'cafef00d1234')).toBe(true)
  })

  it.each([['production'], ['test'], ['']])('NODE_ENV=%s：不输出任何捕获日志（以源码条件为准锁定）', (env) => {
    setEnv(env as string)
    render(<ErrorPage error={makeError('quiet', { digest: 'abc12345' })} reset={vi.fn()} />)
    expect(errSpy().mock.calls.some(c => String(c[0]).includes('捕获到错误'))).toBe(false)
    expect(errSpy().mock.calls.some(c => c[0] === '错误信息:')).toBe(false)
  })

  it('dev 日志参数顺序逐项锁定（横幅→信息→堆栈→摘要）', () => {
    setEnv('development')
    const e = makeError('ORDER_MSG', { digest: 'd1d1d1d1' })
    render(<ErrorPage error={e} reset={vi.fn()} />)
    const firstArgs = errSpy().mock.calls.map(c => c[0])
    const idx = (s: string) => firstArgs.findIndex(v => String(v).includes(s))
    expect(idx('捕获到错误')).toBeGreaterThanOrEqual(0)
    expect(idx('捕获到错误')).toBeLessThan(idx('错误信息:'))
    expect(idx('错误信息:')).toBeLessThan(idx('错误堆栈:'))
    expect(idx('错误堆栈:')).toBeLessThan(idx('错误摘要:'))
  })

  it('rerender 换新 error 对象后 effect 重新触发（依赖 [error]）', () => {
    setEnv('development')
    const { rerender } = render(<ErrorPage error={makeError('FIRST')} reset={vi.fn()} />)
    const n1 = errSpy().mock.calls.filter(c => c[0] === '错误信息:').length
    rerender(<ErrorPage error={makeError('SECOND')} reset={vi.fn()} />)
    const n2 = errSpy().mock.calls.filter(c => c[0] === '错误信息:').length
    expect(n2).toBeGreaterThan(n1)
    expect(errSpy().mock.calls.some(c => c[1] === 'SECOND')).toBe(true)
  })
})

describe('T856 error-enhanced — 结构/稳定性', () => {
  it('重复渲染稳定性：同 props 两次 render 结构与文案一致', () => {
    const a = render(<ErrorPage error={makeError()} reset={vi.fn()} />)
    const textA = a.container.textContent
    a.unmount()
    const b = render(<ErrorPage error={makeError()} reset={vi.fn()} />)
    expect(b.container.textContent).toBe(textA)
  })

  it.each([1, 2, 3])('参数化：同实例连续 rerender %s 次文案不变', (n) => {
    const err = makeError('stable', { digest: 'feedface99' })
    const reset = vi.fn()
    const { rerender, container } = render(<ErrorPage error={err} reset={reset} />)
    const before = container.textContent
    for (let i = 0; i < n; i++) rerender(<ErrorPage error={err} reset={reset} />)
    expect(container.textContent).toBe(before)
  })

  it('根容器存在（flex min-h-screen 布局类）', () => {
    const { container } = render(<ErrorPage error={makeError()} reset={vi.fn()} />)
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain('min-h-screen')
    expect(root.className).toContain('items-center')
  })

  it('恢复成功态同样使用 min-h-screen 根布局', async () => {
    const reset = vi.fn().mockResolvedValue(undefined)
    const { container } = render(<ErrorPage error={makeError()} reset={reset} />)
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }))
    await waitFor(() => expect(screen.getByText('恢复成功')).toBeTruthy())
    expect((container.firstElementChild as HTMLElement).className).toContain('min-h-screen')
  })

  it('卸载后点击已移除按钮不报错（组件已卸载引用面，仅断言无残留 DOM）', () => {
    const { container, unmount } = render(<ErrorPage error={makeError()} reset={vi.fn()} />)
    expect(container.querySelectorAll('button').length).toBe(2)
    unmount()
    expect(container.innerHTML).toBe('')
  })

  it('quirk 锁定：恢复成功页文案为硬编码中文，不在此状态调用翻译（title/retry 等不再出现）', async () => {
    const reset = vi.fn().mockResolvedValue(undefined)
    render(<ErrorPage error={makeError()} reset={reset} />)
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }))
    await waitFor(() => expect(screen.getByText('恢复成功')).toBeTruthy())
    expect(screen.queryByText('Server Error Title')).toBeNull()
    expect(screen.queryByText('500')).toBeNull()
  })
})
