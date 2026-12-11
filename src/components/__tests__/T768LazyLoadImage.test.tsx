/**
 * T768 — LazyLoadImage 组件测试
 *
 * 覆盖：
 * - src/alt/className/width/height/fill 等 props 透传
 * - 占位符（shimmer/blur/skeleton/color/none）与加载完成态切换
 * - 加载失败降级（重试、重试按钮、手动重试）
 * - IntersectionObserver 外部 mock 后的懒加载触发路径
 * - priority 禁用懒加载分支
 * - 图片 onLoad / onError 回调
 * - ImageGallery / ResponsiveLazyImage / default export
 *
 * 外部边界 mock：next/image（图片渲染层）、IntersectionObserver。
 * 被测逻辑（状态派生、分支、回调、重试计时）全部真跑。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'
import LazyLoadImageDefault, {
  LazyLoadImage,
  ImageGallery,
  ResponsiveLazyImage,
} from '../LazyLoadImage'

// ---------------------------------------------------------------------------
// next/image 外部渲染层 mock（保留所有透传 props 以便断言）
// ---------------------------------------------------------------------------
vi.mock('next/image', async () => {
  const React = await import('react')
  return {
    __esModule: true,
    default: (props: Record<string, any>) =>
      React.createElement('img', {
        'data-testid': 'next-image',
        src: typeof props.src === 'string' ? props.src : undefined,
        alt: props.alt,
        width: props.width,
        height: props.height,
        className: props.className,
        loading: props.loading,
        decoding: props.decoding,
        'data-fill': props.fill ? 'true' : undefined,
        'data-sizes': props.sizes,
        'data-quality': props.quality,
        'data-placeholder': props.placeholder,
        'data-blurdataurl': props.blurDataURL,
        'data-unoptimized': props.unoptimized ? 'true' : undefined,
        onLoad: props.onLoad,
        onError: props.onError,
      }),
  }
})

// ---------------------------------------------------------------------------
// IntersectionObserver 外部边界 mock
// ---------------------------------------------------------------------------
type MockIOInstance = {
  callback: IntersectionObserverCallback
  rootMargin: string | undefined
  thresholds: ReadonlyArray<number>
  observed: Element[]
  disconnectCount: number
  trigger: (isIntersecting: boolean) => void
}

const ioInstances: MockIOInstance[] = []

class MockIntersectionObserver {
  root: Element | Document | null = null
  rootMargin = ''
  thresholds: ReadonlyArray<number> = []
  private inst: MockIOInstance

  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.rootMargin = (options?.rootMargin as string) ?? ''
    this.thresholds = Array.isArray(options?.threshold)
      ? options.threshold
      : options?.threshold !== undefined
        ? [options.threshold]
        : []
    this.inst = {
      callback,
      rootMargin: options?.rootMargin as string | undefined,
      thresholds: this.thresholds,
      observed: [],
      disconnectCount: 0,
      trigger: (isIntersecting: boolean) => {
        callback(
          [{ isIntersecting } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver
        )
      },
    }
    ioInstances.push(this.inst)
  }

  observe(el: Element) {
    this.inst.observed.push(el)
  }

  unobserve() {}

  disconnect() {
    this.inst.disconnectCount++
  }

  takeRecords(): IntersectionObserverEntry[] {
    return []
  }
}

const originalIO = globalThis.IntersectionObserver

beforeEach(() => {
  ioInstances.length = 0
  ;(globalThis as any).IntersectionObserver = MockIntersectionObserver
})

afterEach(() => {
  ;(globalThis as any).IntersectionObserver = originalIO
  vi.useRealTimers()
})

const lastIO = () => ioInstances[ioInstances.length - 1]

describe('T768 LazyLoadImage', () => {
  describe('基础渲染与 props 透传', () => {
    it('默认导出与命名导出是同一个组件', () => {
      expect(LazyLoadImageDefault).toBe(LazyLoadImage)
    })

    it('priority=true 时立即渲染图片并透传 src/alt', () => {
      render(<LazyLoadImage src="/a.png" alt="图A" priority />)
      const img = screen.getByAltText('图A')
      expect(img).toHaveAttribute('src', '/a.png')
      expect(img).toBeInTheDocument()
    })

    it('透传 width/height 到图片元素', () => {
      render(<LazyLoadImage src="/b.png" alt="图B" width={320} height={240} priority />)
      const img = screen.getByAltText('图B')
      expect(img).toHaveAttribute('width', '320')
      expect(img).toHaveAttribute('height', '240')
    })

    it('未传 width/height 时使用默认 800x600', () => {
      render(<LazyLoadImage src="/c.png" alt="图C" priority />)
      const img = screen.getByAltText('图C')
      expect(img).toHaveAttribute('width', '800')
      expect(img).toHaveAttribute('height', '600')
    })

    it('容器 style 透传 width/height（像素）', () => {
      const { container } = render(
        <LazyLoadImage src="/d.png" alt="图D" width={120} height={90} priority />
      )
      const wrapper = container.firstChild as HTMLElement
      expect(wrapper).toHaveStyle({ width: '120px', height: '90px' })
    })

    it('fill=true 时容器宽高均为 100% 且图片带 fill 标记', () => {
      const { container } = render(
        <LazyLoadImage src="/e.png" alt="图E" fill priority />
      )
      const wrapper = container.firstChild as HTMLElement
      expect(wrapper).toHaveStyle({ width: '100%', height: '100%' })
      expect(screen.getByAltText('图E')).toHaveAttribute('data-fill', 'true')
    })

    it('透传 className 到容器', () => {
      const { container } = render(
        <LazyLoadImage src="/f.png" alt="图F" className="my-custom" priority />
      )
      expect(container.firstChild).toHaveClass('my-custom')
    })

    it('透传 quality 到图片元素', () => {
      render(<LazyLoadImage src="/g.png" alt="图G" quality={42} priority />)
      expect(screen.getByAltText('图G')).toHaveAttribute('data-quality', '42')
    })

    it('priority 时 loading=eager，未 priority 时 loading=lazy', () => {
      const { unmount } = render(<LazyLoadImage src="/h.png" alt="图H" priority />)
      expect(screen.getByAltText('图H')).toHaveAttribute('loading', 'eager')
      unmount()

      render(<LazyLoadImage src="/i.png" alt="图I" />)
      const io = lastIO()
      act(() => io.trigger(true))
      expect(screen.getByAltText('图I')).toHaveAttribute('loading', 'lazy')
    })

    it('未指定 sizes 时使用默认响应式 sizes 表达式', () => {
      render(<LazyLoadImage src="/j.png" alt="图J" priority />)
      const sizes = screen.getByAltText('图J').getAttribute('data-sizes') || ''
      expect(sizes).toContain('(max-width: 480px) 100vw')
    })

    it('自定义 sizes 被原样透传', () => {
      render(<LazyLoadImage src="/k.png" alt="图K" sizes="50vw" priority />)
      expect(screen.getByAltText('图K')).toHaveAttribute('data-sizes', '50vw')
    })
  })

  describe('IntersectionObserver 懒加载路径', () => {
    it('未进入视口前不渲染图片', () => {
      render(<LazyLoadImage src="/l.png" alt="图L" />)
      expect(screen.queryByAltText('图L')).not.toBeInTheDocument()
    })

    it('以 threshold 作为 rootMargin、threshold 0.01 创建 observer', () => {
      render(<LazyLoadImage src="/m.png" alt="图M" threshold="400px" />)
      const io = lastIO()
      expect(io.rootMargin).toBe('400px')
      expect(io.thresholds).toEqual([0.01])
    })

    it('observer 观察容器元素', () => {
      const { container } = render(<LazyLoadImage src="/n.png" alt="图N" />)
      expect(lastIO().observed[0]).toBe(container.firstChild)
    })

    it('进入视口后渲染图片', () => {
      render(<LazyLoadImage src="/o.png" alt="图O" />)
      act(() => lastIO().trigger(true))
      expect(screen.getByAltText('图O')).toBeInTheDocument()
    })

    it('进入视口后断开 observer', () => {
      render(<LazyLoadImage src="/p.png" alt="图P" />)
      act(() => lastIO().trigger(true))
      expect(lastIO().disconnectCount).toBeGreaterThan(0)
    })

    it('未进入视口（isIntersecting=false）不渲染图片', () => {
      render(<LazyLoadImage src="/q.png" alt="图Q" />)
      act(() => lastIO().trigger(false))
      expect(screen.queryByAltText('图Q')).not.toBeInTheDocument()
    })

    it('priority=true 时完全不创建 IntersectionObserver', () => {
      render(<LazyLoadImage src="/r.png" alt="图R" priority />)
      expect(ioInstances.length).toBe(0)
    })

    it('组件卸载时断开 observer', () => {
      const { unmount } = render(<LazyLoadImage src="/s.png" alt="图S" />)
      const io = lastIO()
      unmount()
      expect(io.disconnectCount).toBeGreaterThan(0)
    })

    it('threshold 变化会重建 observer', () => {
      const { rerender } = render(<LazyLoadImage src="/t.png" alt="图T" threshold="100px" />)
      expect(ioInstances.length).toBe(1)
      rerender(<LazyLoadImage src="/t.png" alt="图T" threshold="500px" />)
      expect(ioInstances.length).toBe(2)
      expect(lastIO().rootMargin).toBe('500px')
    })
  })

  describe('占位符与加载完成态', () => {
    it('默认 shimmer 占位符渲染 aria-hidden 容器', () => {
      const { container } = render(<LazyLoadImage src="/u.png" alt="图U" />)
      const hidden = container.querySelectorAll('[aria-hidden="true"]')
      expect(hidden.length).toBeGreaterThan(0)
      expect(container.innerHTML).toContain('animate-[shimmer_2s_infinite]')
    })

    it('placeholderType=none 不渲染任何占位符', () => {
      const { container } = render(
        <LazyLoadImage src="/v.png" alt="图V" placeholderType="none" />
      )
      expect(container.querySelectorAll('[aria-hidden="true"]').length).toBe(0)
    })

    it('placeholderType=color 使用 placeholderColor 作为背景色', () => {
      const { container } = render(
        <LazyLoadImage src="/w.png" alt="图W" placeholderType="color" placeholderColor="#123456" />
      )
      expect(container.innerHTML).toContain('rgb(18, 52, 86)')
    })

    it('placeholderType=skeleton 渲染骨架图标 SVG', () => {
      const { container } = render(
        <LazyLoadImage src="/x.png" alt="图X" placeholderType="skeleton" />
      )
      expect(container.querySelector('svg')).toBeInTheDocument()
    })

    it('skeletonAnimate=false 时骨架不启用 animate-pulse', () => {
      const { container } = render(
        <LazyLoadImage
          src="/x2.png"
          alt="图X2"
          placeholderType="skeleton"
          skeletonAnimate={false}
        />
      )
      expect(container.innerHTML).not.toContain('animate-pulse')
    })

    it('placeholderType=blur 且无 blurDataURL 时渲染脉冲占位块', () => {
      const { container } = render(
        <LazyLoadImage src="/y.png" alt="图Y" placeholderType="blur" />
      )
      expect(container.innerHTML).toContain('animate-pulse')
    })

    it('placeholderType=blur 且提供 blurDataURL 时渲染模糊预览图', () => {
      render(
        <LazyLoadImage
          src="/z.png"
          alt="图Z"
          placeholderType="blur"
          blurDataURL="data:image/png;base64,AAA"
          priority
        />
      )
      const imgs = document.querySelectorAll('img')
      const blurImg = Array.from(imgs).find(i => i.getAttribute('src') === 'data:image/png;base64,AAA')
      expect(blurImg).toBeTruthy()
      expect(blurImg?.getAttribute('alt')).toBe('')
    })

    it('blurDataURL 存在时图片 placeholder 属性为 blur', () => {
      render(
        <LazyLoadImage src="/z2.png" alt="图Z2" blurDataURL="data:image/png;base64,BBB" priority />
      )
      expect(screen.getByAltText('图Z2')).toHaveAttribute('data-placeholder', 'blur')
    })

    it('blurDataURL 不存在时图片 placeholder 属性为 empty', () => {
      render(<LazyLoadImage src="/z3.png" alt="图Z3" priority />)
      expect(screen.getByAltText('图Z3')).toHaveAttribute('data-placeholder', 'empty')
    })

    it('加载完成后占位符消失且图片切换到不透明态', () => {
      render(<LazyLoadImage src="/a1.png" alt="图A1" priority />)
      const img = screen.getByAltText('图A1')
      expect(img.className).toContain('opacity-0')
      fireEvent.load(img)
      expect(screen.getByAltText('图A1').className).toContain('opacity-100')
    })

    it('加载完成后占位符被移除', () => {
      const { container } = render(<LazyLoadImage src="/a2.png" alt="图A2" priority />)
      fireEvent.load(screen.getByAltText('图A2'))
      expect(container.querySelectorAll('[aria-hidden="true"]').length).toBe(0)
    })

    it('onLoad 回调被调用', () => {
      const onLoad = vi.fn()
      render(<LazyLoadImage src="/a3.png" alt="图A3" priority onLoad={onLoad} />)
      fireEvent.load(screen.getByAltText('图A3'))
      expect(onLoad).toHaveBeenCalledTimes(1)
    })

    it('objectFit 映射到对应类名', () => {
      const { rerender } = render(
        <LazyLoadImage src="/a4.png" alt="图A4" priority objectFit="contain" />
      )
      expect(screen.getByAltText('图A4').className).toContain('object-contain')
      rerender(<LazyLoadImage src="/a4.png" alt="图A4" priority objectFit="scale-down" />)
      expect(screen.getByAltText('图A4').className).toContain('object-scale-down')
    })

    it('rounded 映射到对应圆角类名（full）', () => {
      const { container } = render(
        <LazyLoadImage src="/a5.png" alt="图A5" priority rounded="full" />
      )
      expect(container.firstChild).toHaveClass('rounded-full')
    })

    it('rounded=none 实际回退到 rounded-lg（源码 || 兜底行为如实锁定）', () => {
      const { container } = render(
        <LazyLoadImage src="/a6.png" alt="图A6" priority rounded="none" />
      )
      expect(container.firstChild).toHaveClass('rounded-lg')
    })
  })

  describe('加载失败降级与重试', () => {
    it('重试次数耗尽后展示错误占位并调用 onError', async () => {
      vi.useFakeTimers()
      const onError = vi.fn()
      render(
        <LazyLoadImage src="/b1.png" alt="图B1" priority onError={onError} retryCount={1} retryDelay={10} />
      )
      fireEvent.error(screen.getByAltText('图B1'))
      await act(async () => {
        vi.advanceTimersByTime(10)
      })
      fireEvent.error(screen.getByAltText('图B1'))
      expect(screen.getByText('图片加载失败')).toBeInTheDocument()
      expect(onError).toHaveBeenCalledTimes(1)
    })

    it('错误占位带 role=img 与中文 aria-label', () => {
      vi.useFakeTimers()
      render(<LazyLoadImage src="/b2.png" alt="图B2" priority retryCount={0} />)
      fireEvent.error(screen.getByAltText('图B2'))
      const box = screen.getByRole('img', { name: '图片加载失败: 图B2' })
      expect(box).toBeInTheDocument()
    })

    it('retryCount=0 时无重试按钮', () => {
      render(<LazyLoadImage src="/b3.png" alt="图B3" priority retryCount={0} />)
      fireEvent.error(screen.getByAltText('图B3'))
      expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument()
    })

    it('retryCount>0 且重试耗尽后提供重试按钮', async () => {
      vi.useFakeTimers()
      render(<LazyLoadImage src="/b4.png" alt="图B4" priority retryCount={1} retryDelay={10} />)
      fireEvent.error(screen.getByAltText('图B4'))
      await act(async () => {
        vi.advanceTimersByTime(10)
      })
      fireEvent.error(screen.getByAltText('图B4'))
      expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument()
    })

    it('错误时图片被卸载（降级为错误占位）', () => {
      render(<LazyLoadImage src="/b5.png" alt="图B5" priority retryCount={0} />)
      fireEvent.error(screen.getByAltText('图B5'))
      expect(screen.queryByAltText('图B5')).not.toBeInTheDocument()
    })

    it('点击重试按钮后错误态清除并重新渲染图片', async () => {
      vi.useFakeTimers()
      render(<LazyLoadImage src="/b6.png" alt="图B6" priority retryCount={1} retryDelay={10} />)
      fireEvent.error(screen.getByAltText('图B6'))
      await act(async () => {
        vi.advanceTimersByTime(10)
      })
      fireEvent.error(screen.getByAltText('图B6'))
      expect(screen.queryByAltText('图B6')).not.toBeInTheDocument()
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '重试' }))
      })
      expect(screen.getByAltText('图B6')).toBeInTheDocument()
      expect(screen.queryByText('图片加载失败')).not.toBeInTheDocument()
    })

    it('错误后自动重试会重建图片（key 变化）', async () => {
      vi.useFakeTimers()
      render(<LazyLoadImage src="/b7.png" alt="图B7" priority retryCount={2} retryDelay={20} />)
      fireEvent.error(screen.getByAltText('图B7'))
      await act(async () => {
        vi.advanceTimersByTime(20)
      })
      expect(screen.getByAltText('图B7')).toBeInTheDocument()
    })

    it('重试延迟未到时不重建图片', () => {
      vi.useFakeTimers()
      render(<LazyLoadImage src="/b8.png" alt="图B8" priority retryCount={2} retryDelay={5000} />)
      fireEvent.error(screen.getByAltText('图B8'))
      expect(screen.getByAltText('图B8')).toBeInTheDocument()
    })

    it('加载成功会清除错误态', async () => {
      vi.useFakeTimers()
      render(<LazyLoadImage src="/b9.png" alt="图B9" priority retryCount={1} retryDelay={10} />)
      fireEvent.error(screen.getByAltText('图B9'))
      await act(async () => {
        vi.advanceTimersByTime(10)
      })
      fireEvent.error(screen.getByAltText('图B9'))
      expect(screen.queryByAltText('图B9')).not.toBeInTheDocument()
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '重试' }))
      })
      fireEvent.load(screen.getByAltText('图B9'))
      expect(screen.getByAltText('图B9').className).toContain('opacity-100')
    })
  })

  describe('ImageGallery / ResponsiveLazyImage', () => {
    it('ImageGallery 按 images 数量渲染图片', () => {
      render(
        <ImageGallery
          images={[
            { src: '/g1.png', alt: 'G1' },
            { src: '/g2.png', alt: 'G2' },
            { src: '/g3.png', alt: 'G3' },
          ]}
        />
      )
      expect(screen.getAllByRole('img', { hidden: true }).length).toBeGreaterThan(0)
      expect(screen.getByAltText('G1')).toBeInTheDocument()
    })

    it('ImageGallery 网格列数与间距由 columns/gap 派生', () => {
      const { container } = render(
        <ImageGallery
          images={[{ src: '/g4.png', alt: 'G4' }]}
          columns={{ mobile: 2, tablet: 3, desktop: 4 }}
          gap={20}
        />
      )
      const grid = container.firstChild as HTMLElement
      expect(grid.style.gridTemplateColumns).toContain('repeat(2, 1fr)')
      expect(grid.style.gap).toBe('20px')
    })

    it('ImageGallery 前 4 张图片为 priority（直接渲染）', () => {
      render(
        <ImageGallery
          images={[
            { src: '/p1.png', alt: 'P1' },
            { src: '/p2.png', alt: 'P2' },
            { src: '/p3.png', alt: 'P3' },
            { src: '/p4.png', alt: 'P4' },
            { src: '/p5.png', alt: 'P5' },
          ]}
        />
      )
      expect(screen.getByAltText('P1')).toBeInTheDocument()
      expect(screen.queryByAltText('P5')).not.toBeInTheDocument()
    })

    it('ImageGallery 透传 placeholderType', () => {
      const { container } = render(
        <ImageGallery images={[{ src: '/g5.png', alt: 'G5' }]} placeholderType="skeleton" />
      )
      expect(container.querySelector('svg')).toBeInTheDocument()
    })

    it('ImageGallery rounded=none 时图片容器 borderRadius 为 0', () => {
      const { container } = render(
        <ImageGallery images={[{ src: '/g6.png', alt: 'G6' }]} rounded="none" />
      )
      const cell = container.querySelector('.group') as HTMLElement
      expect(cell.style.borderRadius).toBe('0px')
    })

    it('ResponsiveLazyImage 使用 aspectRatio 样式并填充内部图片', () => {
      const { container } = render(
        <ResponsiveLazyImage src="/r1.png" alt="R1" aspectRatio="4/3" priority />
      )
      const wrapper = container.firstChild as HTMLElement
      expect(wrapper.style.aspectRatio).toBe('4/3')
      expect(screen.getByAltText('R1')).toHaveAttribute('data-fill', 'true')
    })

    it('ResponsiveLazyImage 默认 aspectRatio 为 16/9', () => {
      const { container } = render(<ResponsiveLazyImage src="/r2.png" alt="R2" priority />)
      expect((container.firstChild as HTMLElement).style.aspectRatio).toBe('16/9')
    })
  })

  it('渲染过程无未捕获错误', async () => {
    const { container } = render(<LazyLoadImage src="/ok.png" alt="OK" priority />)
    await waitFor(() => expect(container).toBeInTheDocument())
    expect(screen.getByAltText('OK')).toBeInTheDocument()
  })
})
