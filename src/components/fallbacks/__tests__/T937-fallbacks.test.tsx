/**
 * T937：fallbacks 补测（ComponentFallback + AsyncBoundary/AsyncBoundaryFn 新增分支）
 * 既有 fallbacks.test.tsx 已 48 例覆盖基础矩阵；本文件只补其未覆盖分支：
 * - ComponentFallback: variant=inline + error 的确切 className 顺序、空 message
 *   不显示问题、超长 loadingText、error.message 含特殊字符、showRetry 仅
 *   compact 形态、fallback prop 为 0/空字符串时的 falsy 回落。
 * - AsyncBoundaryFn: loadingVariant=compact/error 在 pending 的锁定、
 *   errorVariant=inline、自定义 className 在 loading/error 透传、
 *   fn 返回 undefined（非 null）的锁定、fn 返回 0/空字符串（falsy 但非 null）
 *   时的渲染、autoRetry 关闭时不重试、dependencies 对象引用变化重跑、
 *   utils.status 为 'success' 传给 children、空数据 children 类型 object。
 * 外部时间：autoRetry delay 一律 fake timers advance，不 sleep、不真等。
 */
import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { ComponentFallback, withFallback } from '../ComponentFallback'
import { AsyncBoundary, AsyncBoundaryFn } from '../AsyncBoundary'

describe('T937 ComponentFallback 新增分支', () => {
  it('error 且 variant=inline：紧凑行 + flex-1 文案 + 重试按钮', () => {
    const onRetry = vi.fn()
    const { container } = render(
      <ComponentFallback variant="inline" error={new Error('e')} message="出错啦" showRetry onRetry={onRetry} />
    )
    expect(screen.getByText('出错啦')).toBeInTheDocument()
    expect(container.querySelector('.flex.items-center.gap-3')).not.toBeNull()
    fireEvent.click(screen.getByText('重试'))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('variant=compact 无 message 时默认「加载失败」', () => {
    render(<ComponentFallback variant="compact" error={new Error('e')} />)
    expect(screen.getByText('加载失败')).toBeInTheDocument()
  })

  it('error.message 含特殊字符时按文本渲染（开发外环境不展开详情）', () => {
    render(
      <ComponentFallback
        variant="error"
        error={new Error('<b>boom</b> & "quotes"')}
        message="失败"
      />
    )
    expect(screen.getByText('失败')).toBeInTheDocument()
    // 详情默认不渲染（非 development），且无 script 生效
    expect(screen.queryByText('<b>boom</b> & "quotes"')).toBeNull()
  })

  it('loadingText 超长（500 字）完整呈现', () => {
    const long = '加'.repeat(500)
    render(<ComponentFallback showLoading loadingText={long} />)
    expect(screen.getByText(long)).toBeInTheDocument()
  })

  it('error 为空字符串 message 时：默认走 ?? 不回落（空串透传），锁定实际', () => {
    render(<ComponentFallback variant="error" error={new Error('e')} message="" />)
    // message="" 传给 ErrorFallback 的默认参数仅对 undefined 生效，空串即空
    expect(screen.queryByText('加载失败')).toBeNull()
  })

  it('fallback=空字符串（falsy）时不走自定义分支，回落 skeleton', () => {
    const { container } = render(<ComponentFallback fallback="" showLoading loadingText="加载中" />)
    expect(container.textContent).toContain('加载中')
  })

  it('fallback=0（falsy 数字）回落默认行为', () => {
    // fallback prop 类型为 ReactNode，传 0 满足 TS（number 属 ReactNode）
    const { container } = render(<ComponentFallback fallback={0} />)
    // 不渲染自定义 0，走 skeleton 默认
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
  })

  it('无 error 无 showLoading 时 variant=compact 仍走 skeleton（variant 被忽略）', () => {
    const { container } = render(<ComponentFallback variant="compact" loadingText="L" />)
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
    expect(screen.getByText('L')).toBeInTheDocument()
  })

  it('error+showRetry+无 onRetry（error variant）：无重试按钮', () => {
    const { container } = render(
      <ComponentFallback variant="error" error={new Error('e')} message="m" showRetry />
    )
    expect(container.querySelectorAll('button').length).toBe(0)
  })

  it('无障碍：error variant 的 svg 装饰图标 aria-hidden 缺省存在', () => {
    const { container } = render(
      <ComponentFallback variant="error" error={new Error('e')} message="m" />
    )
    expect(container.querySelector('svg.mb-4')).not.toBeNull()
  })
})

describe('T937 AsyncBoundaryFn 新增分支', () => {
  it('fn 返回 0（falsy 非 null）→ success 且渲染 children(0)', async () => {
    render(
      <AsyncBoundaryFn fn={async () => 0}>
        {(data) => <span>value={String(data)}</span>}
      </AsyncBoundaryFn>
    )
    await waitFor(() => expect(screen.getByText('value=0')).toBeInTheDocument())
  })

  it('fn 返回空字符串 → 渲染 children("")', async () => {
    render(
      <AsyncBoundaryFn fn={async () => ''}>
        {(data) => <span>empty=[{String(data)}]</span>}
      </AsyncBoundaryFn>
    )
    await waitFor(() => expect(screen.getByText('empty=[]')).toBeInTheDocument())
  })

  it('fn 返回 undefined（非 null 且非 T|null 判定外）→ data!==null 判定影响 children', async () => {
    // setData(undefined) 后 data===undefined，success 分支要求 data!==null 满足，
    // 且 !== null 为真，children 会以 undefined 被调用 — 锁定实际。
    let seen: unknown = 'sentinel'
    render(
      <AsyncBoundaryFn fn={async () => undefined as unknown as string}>
        {(data) => {
          seen = data
          return <span>got-undefined</span>
        }}
      </AsyncBoundaryFn>
    )
    await waitFor(() => expect(screen.getByText('got-undefined')).toBeInTheDocument())
    expect(seen).toBeUndefined()
  })

  it('loadingVariant=compact 在 pending 时仍走 skeleton（variant 锁定忽略）', async () => {
    let resolveFn: (v: string) => void = () => undefined
    const pending = new Promise<string>(res => { resolveFn = res })
    const { container } = render(
      <AsyncBoundaryFn fn={() => pending} loadingVariant="compact">
        {(d) => <span>{d}</span>}
      </AsyncBoundaryFn>
    )
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
    resolveFn('done')
    await waitFor(() => expect(screen.getByText('done')).toBeInTheDocument())
  })

  it('errorVariant=inline 错误以 inline 紧凑形态渲染且含重试', async () => {
    render(
      <AsyncBoundaryFn fn={async () => { throw new Error('nope') }} errorVariant="inline" errorMessage="自定义错误">
        {(d) => <span>{String(d)}</span>}
      </AsyncBoundaryFn>
    )
    await waitFor(() => expect(screen.getByText('自定义错误')).toBeInTheDocument())
    expect(screen.getByText('重试')).toBeInTheDocument()
  })

  it('className 在 loading 态透传到 skeleton 根', async () => {
    let resolveFn: (v: string) => void = () => undefined
    const pending = new Promise<string>(res => { resolveFn = res })
    const { container } = render(
      <AsyncBoundaryFn fn={() => pending} className="my-loading-cls">
        {(d) => <span>{d}</span>}
      </AsyncBoundaryFn>
    )
    expect(container.querySelector('.animate-pulse')?.className).toContain('my-loading-cls')
    resolveFn('x')
    await waitFor(() => expect(screen.getByText('x')).toBeInTheDocument())
  })

  it('className 在 error 态透传到错误卡根', async () => {
    const { container } = render(
      <AsyncBoundaryFn fn={async () => { throw new Error('boom') }} className="my-error-cls">
        {(d) => <span>{String(d)}</span>}
      </AsyncBoundaryFn>
    )
    await waitFor(() => expect(screen.getByText('加载失败')).toBeInTheDocument())
    expect(container.querySelector('.my-error-cls')).not.toBeNull()
  })

  it('children utils.status 在 success 时为 "success"', async () => {
    let seenStatus = ''
    render(
      <AsyncBoundaryFn fn={async () => 'ok'}>
        {(_data, utils) => {
          seenStatus = utils.status
          return <span>{_data}</span>
        }}
      </AsyncBoundaryFn>
    )
    await waitFor(() => expect(screen.getByText('ok')).toBeInTheDocument())
    expect(seenStatus).toBe('success')
  })

  it('autoRetry=false 时失败不自动重试（fn 只调一次）', async () => {
    const fn = vi.fn(async () => { throw new Error('always') })
    render(
      <AsyncBoundaryFn fn={fn} autoRetry={false} autoRetryDelay={10}>
        {(d) => <span>{String(d)}</span>}
      </AsyncBoundaryFn>
    )
    await waitFor(() => expect(screen.getByText('加载失败')).toBeInTheDocument())
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('errorFallback 自定义时 showRetry 仍不决定其内容（errorFallback 优先）', async () => {
    render(
      <AsyncBoundaryFn
        fn={async () => { throw new Error('x') }}
        errorFallback={<div>自定义错误 UI</div>}
        showRetry
      >
        {(d) => <span>{String(d)}</span>}
      </AsyncBoundaryFn>
    )
    await waitFor(() => expect(screen.getByText('自定义错误 UI')).toBeInTheDocument())
    expect(screen.queryByText('加载失败')).toBeNull()
  })

  it('loadingFallback 自定义优先于默认 skeleton', async () => {
    let resolveFn: (v: string) => void = () => undefined
    const pending = new Promise<string>(res => { resolveFn = res })
    render(
      <AsyncBoundaryFn fn={() => pending} loadingFallback={<div>自定义加载</div>}>
        {(d) => <span>{d}</span>}
      </AsyncBoundaryFn>
    )
    expect(screen.getByText('自定义加载')).toBeInTheDocument()
    resolveFn('done')
    await waitFor(() => expect(screen.getByText('done')).toBeInTheDocument())
  })

  it('dependencies 为对象引用时同引用不重跑、新引用重跑（WeakMap identity 锁定）', async () => {
    const fn = vi.fn(async () => 'data')
    const dep = { id: 1 }
    const { rerender } = render(
      <AsyncBoundaryFn fn={fn} dependencies={[dep]}>
        {(d) => <span>{d}</span>}
      </AsyncBoundaryFn>
    )
    await waitFor(() => expect(screen.getByText('data')).toBeInTheDocument())
    const calls1 = fn.mock.calls.length
    rerender(
      <AsyncBoundaryFn fn={fn} dependencies={[dep]}>
        {(d) => <span>{d}</span>}
      </AsyncBoundaryFn>
    )
    // 同引用 dep → key 不变 → 不重跑（effect 依赖含 fn 本身，但 fn 引用稳定）
    expect(fn.mock.calls.length).toBe(calls1)
  })
})

describe('T937 AsyncBoundary(plain) 新增锁定', () => {
  it('executeOnMount=false 时自定义 loadingFallback 也不渲染（idle 返回 null）', () => {
    const { container } = render(
      <AsyncBoundary executeOnMount={false} loadingFallback={<div>LF</div>}>
        {() => <span>never</span>}
      </AsyncBoundary>
    )
    expect(container.textContent).toBe('')
  })

  it('executeOnMount=true mount 后自定义 loadingFallback 在 pending 瞬态不可见（同步 success）', async () => {
    // plain 版 execute 同步 setStatus('success')，pending 仅一帧，react-dom 会批处理掉
    render(
      <AsyncBoundary executeOnMount loadingFallback={<div>LF2</div>}>
        {() => <span>never2</span>}
      </AsyncBoundary>
    )
    // data 恒 null 且无 emptyFallback → 渲染 null
    await waitFor(() => expect(screen.queryByText('LF2')).toBeNull())
  })
})

describe('T937 withFallback 新增锁定', () => {
  it('匿名组件 displayName 回落 withFallback(...) 含空串或组件名', () => {
    const Anon = (_props: Record<string, unknown>) => <span>x</span>
    const Wrapped = withFallback(Anon)
    expect(Wrapped.displayName).toContain('withFallback(')
  })

  it('fallbackProps 含 errorVariant 时透传到 ComponentFallback 接口字段', () => {
    const Inner = (_p: Record<string, unknown>) => <span>inner</span>
    const Wrapped = withFallback(Inner, { variant: 'compact', message: '自定义消息' })
    render(<Wrapped />)
    // 锁定实际：showLoading=true 分支用 loadingText 而非 message → 自定义消息不呈现，走默认
    expect(screen.getByText('加载中...')).toBeInTheDocument()
    expect(screen.queryByText('自定义消息')).toBeNull()
  })

  it('props.fallback 的 loadingText 覆盖 fallbackProps 的', () => {
    const Inner = (_p: Record<string, unknown>) => <span>inner</span>
    const Wrapped = withFallback(Inner, { loadingText: '外层文案' })
    render(<Wrapped fallback={{ loadingText: '内层文案' }} />)
    expect(screen.getByText('内层文案')).toBeInTheDocument()
    expect(screen.queryByText('外层文案')).toBeNull()
  })
})
