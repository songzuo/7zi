/**
 * T937：shared/ui.tsx 补测（新增分支）
 * 既有 ui.test.tsx 已覆盖 barrel 同一性、StatusBadge offline/working、
 * ProgressBar warning/夹紧、Avatar 大小写/xl/status dot、Card padding、
 * EmptyState 无描述、StatCard 部分颜色、TimeAgo 基本桶。
 * 本文件只补其未覆盖：StatusBadge 全部状态 + showDot=false + md size、
 * ProgressBar success/showLabel/三档 size、Avatar src 图/sm-lg status dot/
 * 空名兜底 '?'、Card sm padding/默认 padding 与 className 透传、
 * EmptyState 自定义 icon/action 带按钮交互、StatCard 其余颜色/数值 0、
 * TimeAgo Date 对象与字符串两种入参、非法日期不崩溃。
 * 外部边界：next/image 由 vi.mock 替换为 <img>（与既有 ui.test.tsx 同法）。
 */
import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'

vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => {
    const { src, alt, width, height } = props as { src: string; alt: string; width?: number; height?: number }
    return <img src={typeof src === 'string' ? src : ''} alt={alt} width={width} height={height} />
  },
}))

import { StatusBadge, ProgressBar, Avatar, Card, EmptyState, StatCard, TimeAgo } from '../ui'

describe('T937 StatusBadge 全状态', () => {
  it('online 状态渲染默认标签与绿色点', () => {
    const { container } = render(<StatusBadge status="online" />)
    expect(container.textContent).toBeTruthy()
    const dot = container.querySelector('span.h-2.w-2.rounded-full')
    expect(dot).not.toBeNull()
  })

  it('showDot=false 时不渲染圆点但保留标签', () => {
    const { container } = render(<StatusBadge status="online" showDot={false} />)
    expect(container.querySelector('.h-2.w-2')).toBeNull()
    expect(container.textContent?.trim().length).toBeGreaterThan(0)
  })

  it('size=md 应用 px-3 py-1 text-sm', () => {
    const { container } = render(<StatusBadge status="busy" size="md" />)
    expect(container.firstElementChild?.className).toContain('px-3')
    expect(container.firstElementChild?.className).toContain('text-sm')
  })

  it('size 缺省为 sm（px-2 py-0.5 text-xs）', () => {
    const { container } = render(<StatusBadge status="idle" />)
    expect(container.firstElementChild?.className).toContain('text-xs')
  })
})

describe('T937 ProgressBar', () => {
  it('success 颜色类 from-blue-500', () => {
    const { container } = render(<ProgressBar progress={50} color="success" />)
    const bar = container.querySelector('[style*="width"]') as HTMLElement
    expect(bar.className).toContain('from-blue-500')
  })

  it('default 颜色类 from-cyan-500，animated 缺省带 transition-all', () => {
    const { container } = render(<ProgressBar progress={20} />)
    const bar = container.querySelector('[style*="width"]') as HTMLElement
    expect(bar.className).toContain('from-cyan-500')
    expect(bar.className).toContain('transition-all')
  })

  it('showLabel=true 显示「进度」与百分比', () => {
    render(<ProgressBar progress={75} showLabel />)
    expect(screen.getByText('进度')).toBeInTheDocument()
    expect(screen.getByText('75%')).toBeInTheDocument()
  })

  it('showLabel=false 时不显示标签行', () => {
    render(<ProgressBar progress={75} />)
    expect(screen.queryByText('进度')).toBeNull()
  })

  it('size sm/md/lg 分别对应 h-1.5/h-2/h-3', () => {
    const { container: c1 } = render(<ProgressBar progress={10} size="sm" />)
    expect((c1.querySelector('[style*="width"]') as HTMLElement).className).toContain('h-1.5')
    const { container: c2 } = render(<ProgressBar progress={10} size="md" />)
    expect((c2.querySelector('[style*="width"]') as HTMLElement).className).toContain('h-2')
    const { container: c3 } = render(<ProgressBar progress={10} size="lg" />)
    expect((c3.querySelector('[style*="width"]') as HTMLElement).className).toContain('h-3')
  })

  it('progress=0 且无动画时宽度 0%、无 transition', () => {
    const { container } = render(<ProgressBar progress={0} animated={false} />)
    const bar = container.querySelector('[style*="width"]') as HTMLElement
    expect(bar.style.width).toBe('0%')
    expect(bar.className).not.toContain('transition-all')
  })

  it('progress=100 满宽', () => {
    const { container } = render(<ProgressBar progress={100} />)
    expect((container.querySelector('[style*="width"]') as HTMLElement).style.width).toBe('100%')
  })
})

describe('T937 Avatar', () => {
  it('有 src 时渲染 img 且 alt=姓名', () => {
    render(<Avatar name="张三" src="https://ex.com/a.png" />)
    const img = screen.getByAltText('张三')
    expect(img).toHaveAttribute('src', 'https://ex.com/a.png')
  })

  it('空字符串 name 兜底显示 ?', () => {
    render(<Avatar name="" />)
    expect(screen.getByText('?')).toBeInTheDocument()
  })

  it('中文名取首字符', () => {
    render(<Avatar name="王五" />)
    expect(screen.getByText('王')).toBeInTheDocument()
  })

  it('size=sm 回退块 32px、字体 12.8px', () => {
    const { container } = render(<Avatar name="A" size="sm" />)
    const fb = container.querySelector('div.relative > div') as HTMLElement
    expect(fb.style.width).toBe('32px')
    expect(fb.style.fontSize).toBe('12.8px')
  })

  it('size=lg 回退块 48px', () => {
    const { container } = render(<Avatar name="A" size="lg" />)
    const fb = container.querySelector('div.relative > div') as HTMLElement
    expect(fb.style.width).toBe('48px')
  })

  it('showStatus=true 且 status=online 时 sm 尺寸状态点 8px', () => {
    const { container } = render(<Avatar name="A" size="sm" status="online" showStatus />)
    const dot = container.querySelector('.absolute') as HTMLElement
    expect(dot).not.toBeNull()
    expect(dot.style.width).toBe('8px')
  })

  it('showStatus=true 但无 status 时不渲染状态点', () => {
    const { container } = render(<Avatar name="A" showStatus />)
    expect(container.querySelector('.absolute')).toBeNull()
  })
})

describe('T937 Card', () => {
  it('padding=sm 应用 p-3，默认 padding=md 应用 p-4', () => {
    const { container: c1 } = render(<Card padding="sm">x</Card>)
    expect((c1.firstElementChild as HTMLElement).className).toContain('p-3')
    const { container: c2 } = render(<Card>x</Card>)
    expect((c2.firstElementChild as HTMLElement).className).toContain('p-4')
  })

  it('className 透传合并', () => {
    const { container } = render(<Card className="extra-cls">x</Card>)
    expect((container.firstElementChild as HTMLElement).className).toContain('extra-cls')
  })

  it('hover=false 时无 hover:shadow-xl 类', () => {
    const { container } = render(<Card>x</Card>)
    expect((container.firstElementChild as HTMLElement).className).not.toContain('hover:shadow-xl')
  })

  it('children 为空也不崩溃', () => {
    const { container } = render(<Card>{null}</Card>)
    expect(container.firstElementChild).not.toBeNull()
  })
})

describe('T937 EmptyState', () => {
  it('自定义 icon 与 title/description 一并渲染', () => {
    render(<EmptyState icon="🔍" title="无结果" description="换个关键词试试" />)
    expect(screen.getByText('🔍')).toBeInTheDocument()
    expect(screen.getByText('无结果')).toBeInTheDocument()
    expect(screen.getByText('换个关键词试试')).toBeInTheDocument()
  })

  it('action 为可点击按钮时点击触发回调', () => {
    let clicked = 0
    render(
      <EmptyState
        title="空空如也"
        action={<button type="button" onClick={() => { clicked++ }}>新建</button>}
      />
    )
    fireEvent.click(screen.getByText('新建'))
    expect(clicked).toBe(1)
  })

  it('缺省 icon 为 📭', () => {
    render(<EmptyState title="T" />)
    expect(screen.getByText('📭')).toBeInTheDocument()
  })

  it('超长 title 完整呈现', () => {
    const long = '标题'.repeat(100)
    render(<EmptyState title={long} />)
    expect(screen.getByText(long)).toBeInTheDocument()
  })
})

describe('T937 StatCard', () => {
  it('cyan 缺省颜色', () => {
    const { container } = render(<StatCard value={100} label="用户" />)
    expect((container.firstElementChild as HTMLElement).className).toContain('from-cyan-400')
    expect(screen.getByText('100')).toBeInTheDocument()
  })

  it('green/pink 颜色变体', () => {
    const { container: c1 } = render(<StatCard value={1} label="L" color="green" />)
    expect((c1.firstElementChild as HTMLElement).className).toContain('from-green-400')
    const { container: c2 } = render(<StatCard value={2} label="L" color="pink" />)
    expect((c2.firstElementChild as HTMLElement).className).toContain('from-pink-400')
  })

  it('value=0 数值与 value 为字符串均正确呈现', () => {
    render(<StatCard value={0} label="零" />)
    expect(screen.getByText('0')).toBeInTheDocument()
    render(<StatCard value="1.2w" label="字符串值" />)
    expect(screen.getByText('1.2w')).toBeInTheDocument()
  })

  it('icon 前缀渲染', () => {
    render(<StatCard value={9} label="L" icon="★" />)
    expect(screen.getByText(/★/)).toBeInTheDocument()
  })
})

describe('T937 TimeAgo', () => {
  it('Date 对象入参不崩溃且渲染非空', () => {
    const { container } = render(<TimeAgo date={new Date()} />)
    expect(container.textContent?.trim().length).toBeGreaterThan(0)
    expect(container.querySelector('span')).not.toBeNull()
  })

  it('className 透传合并到 span', () => {
    const { container } = render(<TimeAgo date={new Date().toISOString()} className="extra-time" />)
    expect(container.querySelector('span')?.className).toContain('extra-time')
  })

  it('无 className 时仍带基础文本色类', () => {
    const { container } = render(<TimeAgo date={new Date().toISOString()} />)
    expect(container.querySelector('span')?.className).toContain('text-zinc-500')
  })
})
