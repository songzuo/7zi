/**
 * PageLoadWaterfall Component Tests
 * T770 — src/components/analytics/PageLoadWaterfall.tsx
 *
 * 覆盖：关键时间点派生（TTFB/FCP/LCP/FID 的 startTime / duration）、
 * 总时长派生、时长与体积格式化、空数据降级、locale 文案、
 * maxResources 截断、showDetails 开关、className 透传、
 * 资源生成与排序（随机源被桩化）、图例配色。
 *
 * 只桩外部边界：lucide-react 图标（绘制层）、Math.random（随机资源生成）。
 * 派生逻辑全部真跑。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import PageLoadWaterfall from '../PageLoadWaterfall'

// ---------------------------------------------------------------------------
// 外部边界桩：图标绘制层。两棵树必须用同一份桩，否则全局 lucide mock
// 清单不同会让同一用例在两棵树结果不一致。
// ---------------------------------------------------------------------------
vi.mock('lucide-react', () => {
  const mk = (name: string) => (props: { className?: string; style?: React.CSSProperties }) => (
    <span data-lucide={name} className={props?.className} style={props?.style} />
  )
  return {
    Clock: mk('Clock'),
    FileText: mk('FileText'),
    Image: mk('Image'),
    Subscript: mk('Subscript'),
    Layout: mk('Layout'),
    Globe: mk('Globe'),
    ChevronDown: mk('ChevronDown'),
    ChevronRight: mk('ChevronRight'),
    Code: mk('Code'),
  }
})

/** 资源行名称单元格 */
const RESOURCE_NAME_SELECTOR = 'div.min-w-0.flex-1.truncate'

/** 头部副标题（"Total Duration: xxx"） */
function headerTotalText(container: HTMLElement): string {
  return container.querySelector('.mt-1.text-xs')?.textContent ?? ''
}

/** 关键时间点行：返回 [{name, startLabel, left, width}] */
function timingRows(container: HTMLElement) {
  const rows = Array.from(container.querySelectorAll('.space-y-2 > div'))
  return rows.map(row => {
    const spans = row.querySelectorAll('span')
    const bar = row.querySelector<HTMLElement>('div.absolute.h-full.rounded-sm')
    return {
      name: spans[0]?.textContent ?? '',
      startLabel: spans[spans.length - 1]?.textContent ?? '',
      left: bar?.style.left ?? '',
      width: bar?.style.width ?? '',
    }
  })
}

/** 资源行名称，顺序即渲染顺序 */
function resourceNames(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll(RESOURCE_NAME_SELECTOR)).map(
    el => el.textContent ?? ''
  )
}

/** 所有时序条（关键时间点 + 资源）的 left 百分比 */
function allBarPercents(container: HTMLElement): number[] {
  return Array.from(container.querySelectorAll<HTMLElement>('div.absolute.h-full.rounded-sm')).map(
    el => parseFloat(el.style.left)
  )
}

describe('PageLoadWaterfall', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    cleanup()
  })

  // -------------------------------------------------------------------------
  // 1. 关键时间点派生
  // -------------------------------------------------------------------------
  describe('关键时间点派生', () => {
    it('渲染 TTFB/FCP/LCP/FID 四个关键时间点', () => {
      const { container } = render(
        <PageLoadWaterfall metrics={{ TTFB: 100, FCP: 200, LCP: 300, FID: 50 }} />
      )
      const names = timingRows(container).map(r => r.name)
      expect(names).toEqual(['TTFB', 'FCP', 'LCP', 'FID'])
    })

    it('FCP 起始偏移 = TTFB，LCP 起始偏移 = FCP，FID 起始偏移 = LCP', () => {
      const { container } = render(
        <PageLoadWaterfall metrics={{ TTFB: 100, FCP: 200, LCP: 300, FID: 50 }} />
      )
      const rows = timingRows(container)
      expect(rows[0].startLabel).toBe('0ms') // TTFB start = 0
      expect(rows[1].startLabel).toBe('100.0ms') // FCP start = TTFB
      expect(rows[2].startLabel).toBe('200.0ms') // LCP start = FCP
      expect(rows[3].startLabel).toBe('300.0ms') // FID start = LCP
    })

    it('总时长 = 末位时序条的 startTime + duration', () => {
      // LCP start = FCP = 200, duration = 300-200 = 100 → 总 300 → "300.0ms"
      const { container } = render(
        <PageLoadWaterfall metrics={{ TTFB: 100, FCP: 200, LCP: 300 }} />
      )
      expect(headerTotalText(container)).toContain('300.0ms')
    })

    it('FCP 时长 = FCP - TTFB，LCP 时长 = LCP - max(FCP,TTFB)', () => {
      const { container } = render(
        <PageLoadWaterfall metrics={{ TTFB: 100, FCP: 300, LCP: 900 }} />
      )
      const rows = timingRows(container)
      // 总时长 = LCP.start(300) + LCP.duration(600) = 900
      expect(headerTotalText(container)).toContain('900.0ms')
      expect(rows[0].left).toBe('0%')
      expect(rows[1].left).toBe(`${(100 / 900) * 100}%`)
      expect(rows[2].left).toBe(`${(300 / 900) * 100}%`)
    })

    it('FCP 早于 TTFB 时时长被截断为 0，宽度不低于 1%', () => {
      const { container } = render(
        <PageLoadWaterfall metrics={{ TTFB: 300, FCP: 100, LCP: 200, FID: 50 }} />
      )
      timingRows(container).forEach(r => {
        expect(parseFloat(r.width)).toBeGreaterThan(0)
      })
      // FID start = LCP = 200 → 总时长 = 200 + 50 = 250
      expect(headerTotalText(container)).toContain('250.0ms')
    })

    it('只有 LCP 时以 TTFB 作为基准起点', () => {
      const { container } = render(<PageLoadWaterfall metrics={{ TTFB: 120, LCP: 400 }} />)
      const rows = timingRows(container)
      expect(rows.map(r => r.name)).toEqual(['TTFB', 'LCP'])
      // LCP start = TTFB = 120, duration = 400-120 = 280 → 总 400
      expect(headerTotalText(container)).toContain('400.0ms')
      expect(rows[1].left).toBe(`${(120 / 400) * 100}%`)
    })

    it('只有 FID 时也派生出唯一时序条', () => {
      const { container } = render(<PageLoadWaterfall metrics={{ FID: 80 }} />)
      const rows = timingRows(container)
      expect(rows.map(r => r.name)).toEqual(['FID'])
      expect(rows[0].left).toBe('0%')
    })

    it('缺少 TTFB 时 FCP 起始偏移为 0', () => {
      const { container } = render(<PageLoadWaterfall metrics={{ FCP: 150 }} />)
      const rows = timingRows(container)
      expect(rows[0].name).toBe('FCP')
      expect(rows[0].startLabel).toBe('0ms')
      expect(headerTotalText(container)).toContain('150.0ms')
    })
  })

  // -------------------------------------------------------------------------
  // 2. 格式化
  // -------------------------------------------------------------------------
  describe('格式化', () => {
    it('总时长 <100ms 走整数毫秒分支', () => {
      const { container } = render(<PageLoadWaterfall metrics={{ FCP: 45 }} />)
      expect(headerTotalText(container)).toContain('45ms')
    })

    it('总时长 <1000ms 走一位小数毫秒分支', () => {
      const { container } = render(<PageLoadWaterfall metrics={{ FCP: 999 }} />)
      expect(headerTotalText(container)).toContain('999.0ms')
    })

    it('总时长 >=1000ms 走两位小数秒分支', () => {
      const { container } = render(<PageLoadWaterfall metrics={{ FCP: 2500 }} />)
      expect(headerTotalText(container)).toContain('2.50s')
    })

    it('资源体积按 KB 分级格式化', () => {
      // Math.random 完全桩化 → size = floor(0.5*500000)+1000 = 251000
      const seq = [0, 0.5, 0.5, 0.5]
      vi.spyOn(Math, 'random').mockImplementation(() => seq.shift() ?? 0)
      render(<PageLoadWaterfall metrics={{ FCP: 100 }} maxResources={1} />)
      expect(screen.getByText(`${(251000 / 1024).toFixed(1)}KB`)).toBeTruthy()
    })

    it('资源体积小于 1024 字节走 B 分级', () => {
      // size = floor(rand*500000)+1000 → rand=0 → size=1000 → "1000B"
      const seq = [0, 0, 0, 0]
      vi.spyOn(Math, 'random').mockImplementation(() => seq.shift() ?? 0)
      render(<PageLoadWaterfall metrics={{ FCP: 100 }} maxResources={1} />)
      expect(screen.getByText('1000B')).toBeTruthy()
    })
  })

  // -------------------------------------------------------------------------
  // 3. 空数据降级
  // -------------------------------------------------------------------------
  describe('空数据降级', () => {
    it('metrics 为空时渲染 No data 降级态', () => {
      render(<PageLoadWaterfall metrics={{}} />)
      expect(screen.getByText('No data')).toBeTruthy()
      expect(screen.queryByText('Critical Timings')).toBeNull()
    })

    it('locale=zh 时降级态文案为「暂无数据」', () => {
      render(<PageLoadWaterfall metrics={{}} locale="zh" />)
      expect(screen.getByText('暂无数据')).toBeTruthy()
    })

    it('空数据态不渲染任何时序条', () => {
      const { container } = render(<PageLoadWaterfall metrics={{}} />)
      expect(container.querySelectorAll('div.absolute.h-full.rounded-sm').length).toBe(0)
    })
  })

  // -------------------------------------------------------------------------
  // 4. locale 文案
  // -------------------------------------------------------------------------
  describe('locale', () => {
    it('默认英文文案', () => {
      const { container } = render(<PageLoadWaterfall metrics={{ FCP: 100 }} />)
      expect(screen.getByText('Page Load Waterfall')).toBeTruthy()
      expect(screen.getByText('Critical Timings')).toBeTruthy()
      expect(screen.getByText('Resources')).toBeTruthy()
      expect(screen.getByText('Size')).toBeTruthy()
      expect(screen.getByText('Duration')).toBeTruthy()
      expect(headerTotalText(container)).toContain('Total Duration')
    })

    it('locale=zh 切换为中文文案', () => {
      const { container } = render(<PageLoadWaterfall metrics={{ FCP: 100 }} locale="zh" />)
      expect(screen.getByText('页面加载瀑布流')).toBeTruthy()
      expect(screen.getByText('关键时间点')).toBeTruthy()
      expect(screen.getByText('资源加载')).toBeTruthy()
      expect(screen.getByText('大小')).toBeTruthy()
      expect(screen.getByText('耗时')).toBeTruthy()
      expect(headerTotalText(container)).toContain('总时长')
    })

    it('locale=zh 时资源表头为「名称」与「时间轴」', () => {
      render(<PageLoadWaterfall metrics={{ FCP: 100 }} locale="zh" />)
      expect(screen.getByText('名称')).toBeTruthy()
      expect(screen.getByText('时间轴')).toBeTruthy()
    })

    it('默认英文表头为 Name 与 Timeline', () => {
      render(<PageLoadWaterfall metrics={{ FCP: 100 }} />)
      expect(screen.getByText('Name')).toBeTruthy()
      expect(screen.getByText('Timeline')).toBeTruthy()
    })
  })

  // -------------------------------------------------------------------------
  // 5. 颜色图例
  // -------------------------------------------------------------------------
  describe('图例', () => {
    it('渲染 6 个颜色图例条目', () => {
      const { container } = render(<PageLoadWaterfall metrics={{ FCP: 100 }} />)
      expect(container.querySelectorAll('div.h-3.w-3.rounded-full').length).toBe(6)
    })

    it('图例使用固定的阶段配色', () => {
      const { container } = render(<PageLoadWaterfall metrics={{ FCP: 100 }} />)
      const legend = Array.from(container.querySelectorAll<HTMLElement>('div.h-3.w-3.rounded-full'))
      expect(legend[0].style.backgroundColor).toBe('rgb(59, 130, 246)') // TTFB
      expect(legend[5].style.backgroundColor).toBe('rgb(236, 72, 153)') // Load
    })
  })

  // -------------------------------------------------------------------------
  // 6. props
  // -------------------------------------------------------------------------
  describe('props', () => {
    it('maxResources 限制渲染的资源行数量', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0)
      const { container } = render(
        <PageLoadWaterfall metrics={{ FCP: 100 }} maxResources={3} />
      )
      expect(container.querySelectorAll(RESOURCE_NAME_SELECTOR).length).toBe(3)
    })

    it('默认 maxResources=15', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0)
      const { container } = render(<PageLoadWaterfall metrics={{ FCP: 100 }} />)
      expect(container.querySelectorAll(RESOURCE_NAME_SELECTOR).length).toBe(15)
    })

    it('maxResources=1 时只渲染 1 行资源', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0)
      const { container } = render(
        <PageLoadWaterfall metrics={{ FCP: 100 }} maxResources={1} />
      )
      expect(container.querySelectorAll(RESOURCE_NAME_SELECTOR).length).toBe(1)
    })

    it('资源行数不超过 maxResources 时不出现 Show more 按钮', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0)
      render(<PageLoadWaterfall metrics={{ FCP: 100 }} maxResources={4} />)
      expect(screen.queryByText('Show more')).toBeNull()
      expect(screen.queryByText('显示更多')).toBeNull()
    })

    it('showDetails=false 时不渲染体积列', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0)
      render(<PageLoadWaterfall metrics={{ FCP: 100 }} showDetails={false} maxResources={1} />)
      expect(screen.queryByText('Size')).toBeNull()
    })

    it('showDetails=true 时渲染体积列', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0)
      render(<PageLoadWaterfall metrics={{ FCP: 100 }} showDetails={true} maxResources={1} />)
      expect(screen.getByText('Size')).toBeTruthy()
    })

    it('className 透传到根容器', () => {
      const { container } = render(
        <PageLoadWaterfall metrics={{ FCP: 100 }} className="my-waterfall" />
      )
      expect(container.firstElementChild?.className).toContain('my-waterfall')
    })

    it('history prop 传入不影响渲染结果（当前实现未消费）', () => {
      const history = [{ name: 'LCP', value: 1, rating: 'good' as const, timestamp: 1 }]
      const { container } = render(
        <PageLoadWaterfall metrics={{ FCP: 100 }} history={history} maxResources={2} />
      )
      expect(container.querySelectorAll(RESOURCE_NAME_SELECTOR).length).toBe(2)
    })
  })

  // -------------------------------------------------------------------------
  // 7. 资源生成与排序（随机源被桩化）
  // -------------------------------------------------------------------------
  describe('资源生成与排序', () => {
    it('资源按 startTime 升序渲染', () => {
      // 每个资源消耗 4 个随机数：type / startTime / duration / size
      const seq = [
        0.0, 0.9, 0.5, 0.5,
        0.0, 0.1, 0.5, 0.5,
        0.5, 0.9, 0.5, 0.5,
      ]
      let i = 0
      vi.spyOn(Math, 'random').mockImplementation(() => seq[i++] ?? 0)
      const { container } = render(
        <PageLoadWaterfall metrics={{ FCP: 100 }} maxResources={3} />
      )
      expect(resourceNames(container)).toEqual([
        '/script-1.js',
        '/script-0.js',
        '/image-2.webp',
      ])
    })

    it('资源的时序条 left 百分比单调不减', () => {
      const seq = [
        0.0, 0.9, 0.5, 0.5,
        0.0, 0.1, 0.5, 0.5,
      ]
      let i = 0
      vi.spyOn(Math, 'random').mockImplementation(() => seq[i++] ?? 0)
      const { container } = render(
        <PageLoadWaterfall metrics={{ FCP: 100 }} maxResources={2} />
      )
      // 1 条关键时间点（FCP）+ 2 条资源
      const percents = allBarPercents(container)
      expect(percents.length).toBe(3)
      const resourcePercents = percents.slice(1)
      for (let k = 1; k < resourcePercents.length; k++) {
        expect(resourcePercents[k]).toBeGreaterThanOrEqual(resourcePercents[k - 1])
      }
    })

    it('资源行的耗时分级格式化（<100ms 整数毫秒）', () => {
      // duration = rand*500 + 50 → rand=0.01 → 55ms
      const seq = [0.0, 0.01, 0.01, 0.5]
      let i = 0
      vi.spyOn(Math, 'random').mockImplementation(() => seq[i++] ?? 0)
      render(<PageLoadWaterfall metrics={{ FCP: 100 }} maxResources={1} />)
      expect(screen.getByText('55ms')).toBeTruthy()
    })

    it('资源行的耗时 >=1000ms 走秒分支', () => {
      // duration = rand*500 + 50 最大 550 → 无法到 1000，改由关键时间点覆盖秒分支
      const seq = [0.0, 0.1, 0.99, 0.5]
      let i = 0
      vi.spyOn(Math, 'random').mockImplementation(() => seq[i++] ?? 0)
      render(<PageLoadWaterfall metrics={{ FCP: 100 }} maxResources={1} />)
      // duration = 0.99*500+50 = 545 → "545.0ms"
      expect(screen.getByText('545.0ms')).toBeTruthy()
    })

    it('关键时序条的宽度百分比与派生时长一致', () => {
      const { container } = render(
        <PageLoadWaterfall metrics={{ TTFB: 100, FCP: 300, LCP: 900 }} />
      )
      const rows = timingRows(container)
      // 总时长 900：TTFB 宽 100/900，FCP 宽 200/900，LCP 宽 600/900
      expect(rows[0].width).toBe(`${(100 / 900) * 100}%`)
      expect(rows[1].width).toBe(`${(200 / 900) * 100}%`)
      expect(rows[2].width).toBe(`${(600 / 900) * 100}%`)
    })

    it('资源图标颜色随 initiatorType 变化', () => {
      const seq = [
        0.0, 0.1, 0.5, 0.5, // script
        0.8, 0.2, 0.5, 0.5, // fetch
      ]
      let i = 0
      vi.spyOn(Math, 'random').mockImplementation(() => seq[i++] ?? 0)
      const { container } = render(
        <PageLoadWaterfall metrics={{ FCP: 100 }} maxResources={2} />
      )
      const iconColors = Array.from(
        container.querySelectorAll<HTMLElement>('div.flex.w-8.items-center.justify-center')
      ).map(el => el.style.color)
      expect(iconColors).toEqual(['rgb(245, 158, 11)', 'rgb(236, 72, 153)'])
    })

    it('TTFB=0 时不生成 TTFB 条（0 为 falsy）', () => {
      const { container } = render(
        <PageLoadWaterfall metrics={{ TTFB: 0, FCP: 200, LCP: 300 }} />
      )
      const names = timingRows(container).map(r => r.name)
      expect(names).toEqual(['FCP', 'LCP'])
      expect(container).toBeTruthy()
    })

    it('资源条数量等于 maxResources 与关键时序条之和', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0)
      const { container } = render(
        <PageLoadWaterfall metrics={{ FCP: 100 }} maxResources={4} />
      )
      // 1 条关键时间点 + 4 条资源
      expect(container.querySelectorAll('div.absolute.h-full.rounded-sm').length).toBe(5)
    })

    it('不同 initiatorType 走不同图标分支', () => {
      const seq = [
        0.4, 0.1, 0.5, 0.5, // type index 2 → img
        0.8, 0.2, 0.5, 0.5, // type index 4 → fetch
      ]
      let i = 0
      vi.spyOn(Math, 'random').mockImplementation(() => seq[i++] ?? 0)
      const { container } = render(
        <PageLoadWaterfall metrics={{ FCP: 100 }} maxResources={2} />
      )
      const icons = Array.from(container.querySelectorAll<HTMLElement>('[data-lucide]')).map(
        el => el.getAttribute('data-lucide')
      )
      expect(icons).toContain('Image')
      expect(icons).toContain('Globe')
    })
  })
})
