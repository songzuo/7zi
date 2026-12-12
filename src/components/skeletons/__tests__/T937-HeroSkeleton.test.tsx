/**
 * T937：skeletons/HeroSkeleton.tsx 补测
 * 既有 HeroSkeleton.test.tsx 已覆盖各区块骨架块数量与关键类。
 * 本文件补：无障碍（不应出现可交互元素/图片的 alt 需求）、结构顺序、
 * FullPageSkeleton 组合顺序、SimpleLoader 旋转类、重复渲染稳定性、
 * 空 children 与纯静态（无 props 组件）的 props 边界（每次渲染计数恒定）。
 * 纯展示：无外部边界，无 fetch/mock 需求。
 */
import React from 'react'
import { render } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import {
  HeroSkeleton,
  TeamPreviewSkeleton,
  ServicesSkeleton,
  WhyUsSkeleton,
  CTASkeleton,
  NavigationSkeleton,
  FullPageSkeleton,
  SimpleLoader,
} from '../HeroSkeleton'

function skeletonCount(container: HTMLElement) {
  return container.querySelectorAll('.skeleton').length
}

describe('T937 HeroSkeleton 无障碍与结构', () => {
  it('不含 button/a/input 等可交互元素（骨架屏不可聚焦）', () => {
    const { container } = render(<HeroSkeleton />)
    expect(container.querySelectorAll('button, a, input, select, textarea').length).toBe(0)
  })

  it('不含 img（无 alt 需求面）', () => {
    const { container } = render(<HeroSkeleton />)
    expect(container.querySelectorAll('img').length).toBe(0)
  })

  it('骨架块均为 div（无语义元素污染）', () => {
    const { container } = render(<HeroSkeleton />)
    const blocks = container.querySelectorAll('.skeleton')
    blocks.forEach(b => expect(b.tagName).toBe('DIV'))
  })

  it('重复渲染计数恒定（两次 render 骨架块数量一致）', () => {
    const r1 = render(<HeroSkeleton />)
    const c1 = skeletonCount(r1.container)
    r1.unmount()
    const r2 = render(<HeroSkeleton />)
    expect(skeletonCount(r2.container)).toBe(c1)
  })
})

describe('T937 各区块无障碍底线', () => {
  it.each([
    ['TeamPreviewSkeleton', TeamPreviewSkeleton],
    ['ServicesSkeleton', ServicesSkeleton],
    ['WhyUsSkeleton', WhyUsSkeleton],
    ['CTASkeleton', CTASkeleton],
    ['NavigationSkeleton', NavigationSkeleton],
    ['FullPageSkeleton', FullPageSkeleton],
  ] as const)('%s 不含 button/a/input/img', (_name, Comp) => {
    const { container } = render(<Comp />)
    expect(container.querySelectorAll('button, a, input, img').length).toBe(0)
  })

  it('NavigationSkeleton 是 nav 语义标签且 fixed 定位', () => {
    const { container } = render(<NavigationSkeleton />)
    const nav = container.querySelector('nav')
    expect(nav).not.toBeNull()
    expect(nav?.className).toContain('fixed')
    expect(nav?.className).toContain('z-40')
  })

  it('其余区块均为 section/div 容器而非 nav', () => {
    const { container } = render(<TeamPreviewSkeleton />)
    expect(container.querySelector('section')).not.toBeNull()
    expect(container.querySelector('nav')).toBeNull()
  })
})

describe('T937 FullPageSkeleton 组合顺序', () => {
  it('组合顺序：Navigation → Hero → Team → Services → WhyUs → CTA', () => {
    const { container } = render(<FullPageSkeleton />)
    const nav = container.querySelector('nav')
    const sections = Array.from(container.querySelectorAll('section'))
    expect(nav).not.toBeNull()
    expect(sections.length).toBeGreaterThanOrEqual(5)
    // 第一个 section 是 Hero（min-h-screen）
    expect(sections[0].className).toContain('min-h-screen')
    // 最后一个 section 是 CTA（渐变背景）
    expect(sections[sections.length - 1].className).toContain('from-cyan-500')
  })

  it('FullPageSkeleton 骨架块总数 = 各区块之和', () => {
    const hero = skeletonCount(render(<HeroSkeleton />).container)
    const team = skeletonCount(render(<TeamPreviewSkeleton />).container)
    const services = skeletonCount(render(<ServicesSkeleton />).container)
    const why = skeletonCount(render(<WhyUsSkeleton />).container)
    const cta = skeletonCount(render(<CTASkeleton />).container)
    const nav = skeletonCount(render(<NavigationSkeleton />).container)
    const full = skeletonCount(render(<FullPageSkeleton />).container)
    expect(full).toBe(hero + team + services + why + cta + nav)
  })
})

describe('T937 CTASkeleton 背景', () => {
  it('section 带渐变背景，内部骨架为半透明白', () => {
    const { container } = render(<CTASkeleton />)
    const sec = container.querySelector('section')
    expect(sec?.className).toContain('bg-gradient-to-r')
    const blocks = container.querySelectorAll('.skeleton.bg-white\\/20, .skeleton.bg-white\\/30')
    expect(blocks.length).toBe(3)
  })
})

describe('T937 SimpleLoader', () => {
  it('渲染旋转指示器且无文本内容', () => {
    const { container } = render(<SimpleLoader />)
    const spinner = container.querySelector('.animate-spin')
    expect(spinner).not.toBeNull()
    expect(container.textContent?.trim()).toBe('')
  })

  it('不占可交互元素', () => {
    const { container } = render(<SimpleLoader />)
    expect(container.querySelectorAll('button, a, input').length).toBe(0)
  })

  it('圆环边框类齐全（border + border-t-cyan）', () => {
    const { container } = render(<SimpleLoader />)
    const spinner = container.querySelector('.animate-spin') as HTMLElement
    expect(spinner.className).toContain('rounded-full')
    expect(spinner.className).toContain('border-t-cyan-500')
  })
})

describe('T937 NavigationSkeleton 结构', () => {
  it('含 5 个桌面导航项骨架块', () => {
    const { container } = render(<NavigationSkeleton />)
    expect(container.querySelectorAll('.skeleton.h-6.w-20').length).toBe(5)
  })

  it('含 Logo 骨架与 CTA 骨架', () => {
    const { container } = render(<NavigationSkeleton />)
    expect(container.querySelector('.skeleton.h-8.w-32')).not.toBeNull()
    expect(container.querySelector('.skeleton.h-10.w-28.rounded-full')).not.toBeNull()
  })
})
