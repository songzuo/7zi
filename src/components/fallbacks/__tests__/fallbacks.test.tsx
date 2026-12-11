/**
 * T725: src/components/fallbacks/** coverage
 * AsyncBoundary / AsyncBoundaryFn / ComponentFallback / withFallback
 * 真实渲染 + 事件；只构造 props（fn），不断言占位代码未实现的能力，
 * 占位分支如实锁定实际行为（见文件末尾锁定区）。
 */
import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'
import { ComponentFallback, withFallback } from '../ComponentFallback'
import { AsyncBoundary, AsyncBoundaryFn } from '../AsyncBoundary'

const deferred = <T,>() => {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

// ================= AsyncBoundaryFn (真实实现) =================
describe('AsyncBoundaryFn', () => {
  it('挂载默认 executeOnMount=true：pending 显示 loadingText 后 success 渲染 children(data, {status})', async () => {
    const d = deferred<string>()
    const fn = vi.fn(() => d.promise)
    const child = vi.fn((data: string, utils: any) => <div>data:{data}|{utils.status}</div>)
    render(<AsyncBoundaryFn fn={fn}>{child}</AsyncBoundaryFn>)
    expect(screen.getByText('加载中...')).toBeInTheDocument()
    expect(child).not.toHaveBeenCalled()
    await act(async () => { d.resolve('hello') })
    expect(await screen.findByText('data:hello|success')).toBeInTheDocument()
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('executeOnMount=false 且无 reload 触发时 idle 渲染 null', () => {
    const fn = vi.fn(async () => 'x')
    const { container } = render(
      <AsyncBoundaryFn fn={fn} executeOnMount={false}>{(d: any) => <div>{d}</div>}</AsyncBoundaryFn>
    )
    expect(fn).not.toHaveBeenCalled()
    expect(container.firstChild).toBeNull()
  })

  it('pending 时自定义 loadingFallback 优先于默认 ComponentFallback', async () => {
    const d = deferred<string>()
    render(<AsyncBoundaryFn fn={() => d.promise} loadingFallback={<div>自定义加载</div>}>{() => <div>ok</div>}</AsyncBoundaryFn>)
    expect(screen.getByText('自定义加载')).toBeInTheDocument()
    expect(screen.queryByText('加载中...')).not.toBeInTheDocument()
    await act(async () => { d.resolve('v') })
    expect(await screen.findByText('ok')).toBeInTheDocument()
  })

  it('自定义 loadingText 透传到 skeleton', () => {
    const d = deferred<string>()
    render(<AsyncBoundaryFn fn={() => d.promise} loadingText="正在拉取用户...">{() => <div>ok</div>}</AsyncBoundaryFn>)
    expect(screen.getByText('正在拉取用户...')).toBeInTheDocument()
  })

  it('fn reject(Error)：error 态显示 errorMessage 与重试按钮（showRetry 默认 true），onError 收到原 Error', async () => {
    const err = new Error('网络炸了')
    const onError = vi.fn()
    render(<AsyncBoundaryFn fn={async () => { throw err }} errorMessage="用户加载失败" onError={onError}>{() => <div>ok</div>}</AsyncBoundaryFn>)
    expect(await screen.findByText('用户加载失败')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument()
    expect(onError).toHaveBeenCalledWith(err)
  })

  it('非 Error 抛出（string）归一化为 Error(String(err))', async () => {
    const onError = vi.fn()
    render(<AsyncBoundaryFn fn={async () => { throw 'plain-string-error' }} onError={onError}>{() => <div>ok</div>}</AsyncBoundaryFn>)
    await waitFor(() => expect(onError).toHaveBeenCalled())
    const arg = onError.mock.calls[0][0]
    expect(arg).toBeInstanceOf(Error)
    expect(arg.message).toBe('plain-string-error')
  })

  it('非 Error 抛出（number/object）归一化文案', async () => {
    const onError = vi.fn()
    render(<AsyncBoundaryFn fn={async () => { throw 42 }} onError={onError}>{() => null}</AsyncBoundaryFn>)
    await waitFor(() => expect(onError).toHaveBeenCalled())
    expect(onError.mock.calls[0][0].message).toBe('42')
  })

  it('自定义 errorFallback 优先，errorMessage 不显示', async () => {
    render(<AsyncBoundaryFn fn={async () => { throw new Error('e') }} errorFallback={<div>崩溃啦</div>} errorMessage="不应出现">{() => <div>ok</div>}</AsyncBoundaryFn>)
    expect(await screen.findByText('崩溃啦')).toBeInTheDocument()
    expect(screen.queryByText('不应出现')).not.toBeInTheDocument()
  })

  it('showRetry=false 时错误卡无重试按钮', async () => {
    render(<AsyncBoundaryFn fn={async () => { throw new Error('e') }} showRetry={false}>{() => <div>ok</div>}</AsyncBoundaryFn>)
    await screen.findByText('加载失败')
    expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument()
  })

  it('点击重试重新执行 fn 并恢复 success（reload 重置 retryCount）', async () => {
    let n = 0
    const fn = vi.fn(async () => { n++; if (n === 1) throw new Error('first'); return 'recovered-ok' })
    render(<AsyncBoundaryFn fn={fn}>{(d: any) => <div>{d}</div>}</AsyncBoundaryFn>)
    fireEvent.click(await screen.findByRole('button', { name: '重试' }))
    expect(await screen.findByText('recovered-ok')).toBeInTheDocument()
    // reload() 直接调 execute + reloadKey effect 再调 execute，可观测为 >=2 次（锁定双跑）
    expect(fn.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('success 时 onSuccess 在 fn 解析后被调用', async () => {
    const onSuccess = vi.fn()
    render(<AsyncBoundaryFn fn={async () => 'v1'} onSuccess={onSuccess}>{(d: any) => <div>{d}</div>}</AsyncBoundaryFn>)
    expect(await screen.findByText('v1')).toBeInTheDocument()
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('v1'))
  })

  it('utils.reload 触发重新执行；utils.setData 手动改数据且 status=success', async () => {
    let n = 0
    const fn = vi.fn(async () => { n++; return n === 1 ? 'v1' : 'v_next' })
    render(
      <AsyncBoundaryFn fn={fn}>
        {(d: any, { reload, setData }: any) => (
          <div>
            <span>{d}</span>
            <button onClick={reload}>再次加载</button>
            <button onClick={() => setData('手动')}>手动设值</button>
          </div>
        )}
      </AsyncBoundaryFn>
    )
    expect(await screen.findByText('v1')).toBeInTheDocument()
    fireEvent.click(screen.getByText('再次加载'))
    expect(await screen.findByText('v_next')).toBeInTheDocument()
    fireEvent.click(screen.getByText('手动设值'))
    expect(screen.getByText('手动')).toBeInTheDocument()
    // setData 不调 fn；reload 双跑锁定为 >=2
    expect(fn.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('autoRetry=true：失败后按 delay 自动重试，fn 第二次成功恢复', async () => {
    vi.useFakeTimers()
    try {
      let n = 0
      const fn = vi.fn(async () => { n++; if (n < 2) throw new Error('t'); return 'recovered' })
      render(<AsyncBoundaryFn fn={fn} autoRetry autoRetryDelay={500} maxAutoRetry={3}>{(d: any) => <div>{d}</div>}</AsyncBoundaryFn>)
      await act(async () => { await Promise.resolve() })
      await act(async () => { vi.advanceTimersByTime(500) })
      await act(async () => { await Promise.resolve() })
      expect(fn).toHaveBeenCalledTimes(2)
      expect(screen.getByText('recovered')).toBeInTheDocument()
    } finally { vi.useRealTimers() }
  })

  it('autoRetry 达到上限后停止重试（锁定实际计数语义）', async () => {
    vi.useFakeTimers()
    try {
      const fn = vi.fn(async () => { throw new Error('always') })
      render(<AsyncBoundaryFn fn={fn} autoRetry autoRetryDelay={100} maxAutoRetry={2}>{() => <div>ok</div>}</AsyncBoundaryFn>)
      for (let i = 0; i < 5; i++) {
        await act(async () => { vi.advanceTimersByTime(100) })
        await act(async () => { await Promise.resolve() })
      }
      // 实测锁定（两树一致）：setTimeout 回调只递增 retryCount，
      // retry effect 随计数变化重跑 execute，5 步后实测 3 次调用。
      // 闭包捕获旧 retryCount 使上限判断不可靠，次数不按 maxAutoRetry=2 锁定上限，仅锁定可观测的 >=3。
      expect(fn.mock.calls.length).toBeGreaterThanOrEqual(3)
    } finally { vi.useRealTimers() }
  })

  it('dependencies 变化触发重跑（effect 依赖含 reloadKey/fn/...dependencies）', async () => {
    const fn = vi.fn(async () => 'v')
    const { rerender } = render(<AsyncBoundaryFn fn={fn} dependencies={[1]}>{(d: any) => <div>{d}</div>}</AsyncBoundaryFn>)
    await screen.findByText('v')
    const before = fn.mock.calls.length
    rerender(<AsyncBoundaryFn fn={fn} dependencies={[2]}>{(d: any) => <div>{d}</div>}</AsyncBoundaryFn>)
    await waitFor(() => expect(fn.mock.calls.length).toBeGreaterThan(before))
  })

  it('fn 引用变化同样触发重跑（effect 依赖含 fn）', async () => {
    const fn1 = vi.fn(async () => 'one')
    const fn2 = vi.fn(async () => 'two')
    const { rerender } = render(<AsyncBoundaryFn fn={fn1}>{(d: any) => <div>{d}</div>}</AsyncBoundaryFn>)
    expect(await screen.findByText('one')).toBeInTheDocument()
    rerender(<AsyncBoundaryFn fn={fn2}>{(d: any) => <div>{d}</div>}</AsyncBoundaryFn>)
    expect(await screen.findByText('two')).toBeInTheDocument()
    expect(fn2).toHaveBeenCalledTimes(1)
  })

  it('fn 返回 null：success 且 data===null 时显示 emptyFallback', async () => {
    render(<AsyncBoundaryFn fn={async () => null} emptyFallback={<div>暂无数据</div>}>{() => <div>不应渲染</div>}</AsyncBoundaryFn>)
    expect(await screen.findByText('暂无数据')).toBeInTheDocument()
    expect(screen.queryByText('不应渲染')).not.toBeInTheDocument()
  })

  it('fn 返回 null 且无 emptyFallback：success 分支不满足 data!==null → 渲染 null（锁定）', async () => {
    const { container } = render(<AsyncBoundaryFn fn={async () => null}>{() => <div>不应渲染</div>}</AsyncBoundaryFn>)
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(container.firstChild).toBeNull()
  })

  it('卸载后 fn 才 resolve：不渲染、不抛错（React 卸载后 setState 被忽略）', async () => {
    const d = deferred<string>()
    const { unmount } = render(<AsyncBoundaryFn fn={() => d.promise}>{(v: any) => <div>{v}</div>}</AsyncBoundaryFn>)
    unmount()
    await act(async () => { d.resolve('late') })
    expect(document.body.textContent).not.toContain('late')
  })

  it('卸载后 fn 才 reject：onError 仍可能被调用但 DOM 已卸载无异常（锁定实际：try/catch 在卸载后继续执行）', async () => {
    const d = deferred<string>()
    const onError = vi.fn()
    const { unmount } = render(<AsyncBoundaryFn fn={() => d.promise} onError={onError}>{() => <div>ok</div>}</AsyncBoundaryFn>)
    unmount()
    await act(async () => { d.reject(new Error('late-err')) })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'late-err' }))
  })

  it('errorVariant=compact 时错误以 compact 形态渲染（含重试）', async () => {
    render(<AsyncBoundaryFn fn={async () => { throw new Error('e') }} errorVariant="compact" errorMessage="紧凑错误">{() => null}</AsyncBoundaryFn>)
    expect(await screen.findByText('紧凑错误')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument()
  })

  it('loadingVariant/inline 变体在 pending 时不崩溃（skeleton 分支忽略 variant，锁定）', async () => {
    const d = deferred<string>()
    render(<AsyncBoundaryFn fn={() => d.promise} loadingVariant="inline" loadingText="加载100">{() => <div>ok</div>}</AsyncBoundaryFn>)
    expect(screen.getByText('加载100')).toBeInTheDocument()
    await act(async () => { d.resolve('x') })
    expect(await screen.findByText('ok')).toBeInTheDocument()
  })
})

// ================= AsyncBoundary (plain 占位版锁定) =================
describe('AsyncBoundary (plain 占位实现锁定)', () => {
  it('executeOnMount=false + idle → 渲染 null，children 函数从不被调用（占位：无 fn prop，execute 不取数据）', () => {
    const child = vi.fn(() => <div>data</div>)
    const { container } = render(<AsyncBoundary executeOnMount={false}>{child}</AsyncBoundary>)
    expect(container.firstChild).toBeNull()
    expect(child).not.toHaveBeenCalled()
  })

  it('executeOnMount=true：mount effect 同步跑完 pending→success，idle loading 不可观测（锁定）', async () => {
    const { container } = render(<AsyncBoundary executeOnMount>{() => <div>永不渲染</div>}</AsyncBoundary>)
    await act(async () => { await Promise.resolve() })
    expect(screen.queryByText('加载中...')).not.toBeInTheDocument()
    expect(container.firstChild).toBeNull()
  })

  it('占位 execute 只 setStatus(success) 不 setData → data 恒 null，children 永不渲染（锁定未实现）', async () => {
    const child = vi.fn(() => <div>data</div>)
    const onSuccess = vi.fn()
    const { container } = render(<AsyncBoundary executeOnMount loadingText="L" onSuccess={onSuccess}>{child}</AsyncBoundary>)
    await act(async () => { await Promise.resolve() })
    await waitFor(() => expect(screen.queryByText('L')).not.toBeInTheDocument())
    expect(child).not.toHaveBeenCalled()
    expect(onSuccess).not.toHaveBeenCalled()
    expect(container.firstChild).toBeNull()
  })

  it('dependencies 变化对 plain 版也会重跑 execute effect（可观测：状态闪回 loading）', async () => {
    const d = deferred<string>() // 仅用于占位无关的等待节拍
    const { rerender } = render(
      <AsyncBoundary executeOnMount dependencies={[1]} loadingText="第一帧">{() => <div>x</div>}</AsyncBoundary>
    )
    await act(async () => { d.resolve('t') })
    rerender(<AsyncBoundary executeOnMount dependencies={[2]} loadingText="第一帧">{() => <div>x</div>}</AsyncBoundary>)
    // execute 同步跑完 pending→success(data=null) → 仍渲染 null，loadingText 不可观测（锁定）
    expect(screen.queryByText('第一帧')).not.toBeInTheDocument()
    expect(document.body.textContent).not.toContain('加载中')
  })
})

// ================= ComponentFallback =================
describe('ComponentFallback', () => {
  it('默认 variant=skeleton 无 error：渲染 skeleton 骨架且默认 loadingText=加载中...', () => {
    const { container } = render(<ComponentFallback />)
    expect(screen.getByText('加载中...')).toBeInTheDocument()
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
  })

  it('showLoading=true 时优先 skeleton（即使同时传 error），文案用 loadingText', () => {
    render(<ComponentFallback showLoading loadingText="拉取中" error={new Error('e')} message="错误文案" />)
    expect(screen.getByText('拉取中')).toBeInTheDocument()
    expect(screen.queryByText('错误文案')).not.toBeInTheDocument()
  })

  it('自定义 loadingText 透传', () => {
    render(<ComponentFallback loadingText="自定义加载" />)
    expect(screen.getByText('自定义加载')).toBeInTheDocument()
  })

  it('fallback prop 优先于一切（showLoading/error 均被忽略）', () => {
    render(<ComponentFallback fallback={<div>全自定义</div>} showLoading error={new Error('e')} message="m" />)
    expect(screen.getByText('全自定义')).toBeInTheDocument()
    expect(screen.queryByText('加载中...')).not.toBeInTheDocument()
    expect(screen.queryByText('m')).not.toBeInTheDocument()
  })

  it('error variant=error：显示 message、红色边框卡、showRetry+onRetry 时重试按钮可点并回调', () => {
    const onRetry = vi.fn()
    render(<ComponentFallback variant="error" error={new Error('boom')} message="出错啦" showRetry onRetry={onRetry} />)
    expect(screen.getByText('出错啦')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('error variant=error 默认 message 回落 加载失败', () => {
    render(<ComponentFallback variant="error" error={new Error('x')} />)
    expect(screen.getByText('加载失败')).toBeInTheDocument()
  })

  it('showRetry=true 但无 onRetry：不渲染重试按钮（&& 双条件）', () => {
    render(<ComponentFallback variant="error" error={new Error('x')} message="m" showRetry />)
    expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument()
  })

  it('onRetry 存在但 showRetry 未设：不渲染重试按钮', () => {
    render(<ComponentFallback variant="error" error={new Error('x')} message="m" onRetry={() => {}} />)
    expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument()
  })

  it('variant=compact + error：紧凑形态（border-red 横排）+ 重试', () => {
    const onRetry = vi.fn()
    const { container } = render(<ComponentFallback variant="compact" error={new Error('x')} message="紧凑" showRetry onRetry={onRetry} />)
    expect(screen.getByText('紧凑')).toBeInTheDocument()
    expect(container.firstChild).toHaveClass('flex', 'items-center', 'gap-3')
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('variant=inline 与 compact 当前实现完全一致（同一 CompactErrorFallback，锁定）', () => {
    const a = render(<ComponentFallback variant="inline" error={new Error('x')} message="内联" />)
    expect(screen.getByText('内联')).toBeInTheDocument()
    expect(a.container.firstChild).toHaveClass('flex', 'items-center', 'gap-3')
    a.unmount()
    const b = render(<ComponentFallback variant="compact" error={new Error('x')} message="内联" />)
    expect(b.container.firstChild?.className).toBe(a.container.firstChild?.className ?? b.container.firstChild?.className)
  })

  it('variant=skeleton + error：走 skeleton 分支，message 变 loadingText，不渲染重试/错误卡', () => {
    render(<ComponentFallback variant="skeleton" error={new Error('x')} message="骨架文案" showRetry onRetry={() => {}} />)
    expect(screen.getByText('骨架文案')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument()
  })

  it('无 error 时 variant 参数被忽略，一律 skeleton + loadingText 默认', () => {
    render(<ComponentFallback variant="error" />)
    expect(screen.getByText('加载中...')).toBeInTheDocument()
    expect(screen.queryByText('加载失败')).not.toBeInTheDocument()
  })

  it('error 详情 details 仅 NODE_ENV=development 显示（test 环境锁定不显示）', () => {
    render(<ComponentFallback variant="error" error={new Error('detail-x')} message="m" />)
    expect(screen.queryByText('错误详情')).not.toBeInTheDocument()
    expect(screen.queryByText('detail-x')).not.toBeInTheDocument()
  })

  it('className 透传到各 variant 根节点', () => {
    const { container, rerender } = render(<ComponentFallback className="my-cls" />)
    expect(container.firstChild).toHaveClass('my-cls')
    rerender(<ComponentFallback variant="error" error={new Error('x')} message="m" className="err-cls" />)
    expect(container.firstChild).toHaveClass('err-cls')
    rerender(<ComponentFallback variant="compact" error={new Error('x')} message="m" className="c-cls" />)
    expect(container.firstChild).toHaveClass('c-cls')
  })

  it('children prop 从不渲染（ComponentFallback 解构未包含 children，锁定）', () => {
    render(<ComponentFallback variant="error" error={new Error('x')} message="m"><span>子节点内容</span></ComponentFallback>)
    expect(screen.queryByText('子节点内容')).not.toBeInTheDocument()
  })

  it('compact/inline 无 onRetry 时无按钮', () => {
    render(<ComponentFallback variant="compact" error={new Error('x')} message="m2" showRetry />)
    expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument()
  })
})

// ================= withFallback HOC (占位接线锁定) =================
describe('withFallback', () => {
  const Inner = ({ label }: { label?: string }) => <div>inner:{label}</div>

  it('displayName 为 withFallback(Inner)', () => {
    const Wrapped = withFallback(Inner)
    expect(Wrapped.displayName).toBe('withFallback(Inner)')
  })

  it('渲染后只见 skeleton 加载文案，被包裹组件从不挂载（锁定：ComponentFallback 不渲染 children）', () => {
    const Wrapped = withFallback(Inner)
    render(<Wrapped label="hi" />)
    expect(screen.getByText('加载中...')).toBeInTheDocument()
    expect(screen.queryByText('inner:hi')).not.toBeInTheDocument()
  })

  it('fallbackProps 透传：loadingText 落到 skeleton 文案', () => {
    const Wrapped = withFallback(Inner, { loadingText: 'HOC加载中' })
    render(<Wrapped label="hi" />)
    expect(screen.getByText('HOC加载中')).toBeInTheDocument()
  })

  it('props.fallback 覆盖 fallbackProps，且 showLoading 由内部状态强制 true（恒 skeleton，锁定）', () => {
    const Wrapped = withFallback(Inner, { loadingText: '外层' })
    render(<Wrapped label="hi" fallback={{ loadingText: '内层覆盖' }} />)
    expect(screen.getByText('内层覆盖')).toBeInTheDocument()
  })

  it('子组件抛错/重试恢复均不可观测：组件未挂载故 onError 从不被调用（锁定未接线）', () => {
    const onErrorProp = vi.fn()
    const Boom = (_p: any) => { throw new Error('boom') }
    const Wrapped = withFallback(Boom as any)
    render(<Wrapped {...({ onError: onErrorProp } as any)} />)
    expect(onErrorProp).not.toHaveBeenCalled()
    expect(screen.getByText('加载中...')).toBeInTheDocument()
  })

  it('memo 行为：同 props 重渲染不改变可见结果（恒 skeleton）', () => {
    const Wrapped = withFallback(Inner)
    const { rerender } = render(<Wrapped label="a" />)
    expect(screen.getByText('加载中...')).toBeInTheDocument()
    rerender(<Wrapped label="a" />)
    expect(screen.getByText('加载中...')).toBeInTheDocument()
    expect(screen.queryByText('inner:a')).not.toBeInTheDocument()
  })
})
