/**
 * T737：HeroSkeleton 等骨架区块 + index barrel 测试
 * 纯展示组件：断言区块数量、skeleton 类、barrel 再导出同一性。无外部边界桩需求。
 */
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
} from './HeroSkeleton'
import * as barrel from './index'

function skeletonCount(container: HTMLElement) {
  return container.querySelectorAll('.skeleton').length
}

describe('HeroSkeleton', () => {
  it('首屏区块：badge 1 + 标题 2 + 描述 2 + CTA 2 + 统计 3×2 = 13 个骨架块', () => {
    const { container } = render(<HeroSkeleton />)
    expect(container.querySelector('section')).not.toBeNull()
    expect(skeletonCount(container)).toBe(13)
  })

  it('标题骨架 heights/widths 逐项存在（响应式类）', () => {
    const { container } = render(<HeroSkeleton />)
    expect(container.querySelector('.skeleton.h-16.w-3\\/4')).not.toBeNull()
    expect(container.querySelector('.skeleton.h-16.w-2\\/3')).not.toBeNull()
    expect(container.querySelector('.skeleton.h-40, .skeleton.w-40.h-10')).not.toBeNull()
  })
})

describe('其余骨架区块', () => {
  it('TeamPreviewSkeleton：标题 2 + 11 名成员×2 = 24 个骨架块，成员数为 11', () => {
    const { container } = render(<TeamPreviewSkeleton />)
    expect(skeletonCount(container)).toBe(24)
    expect(container.querySelectorAll('.skeleton.h-16.w-16')).toHaveLength(11)
  })

  it('ServicesSkeleton：3 张服务卡，每卡特性列表 4 项', () => {
    const { container } = render(<ServicesSkeleton />)
    expect(container.querySelectorAll('.skeleton.h-1\\.5')).toHaveLength(12)
    // 每卡图标 + 标题 + 2 行描述 = 4，头部 2，共 3*4+2 + 特性点 12 + 特性条 12
    expect(skeletonCount(container)).toBeGreaterThanOrEqual(14)
  })

  it('WhyUsSkeleton：标题 1 + 4 张优势卡×3 = 13 个骨架块', () => {
    const { container } = render(<WhyUsSkeleton />)
    expect(skeletonCount(container)).toBe(13)
    expect(container.querySelectorAll('.skeleton.h-12.w-12')).toHaveLength(4)
  })

  it('CTASkeleton：3 个骨架块且 section 带渐变背景类', () => {
    const { container } = render(<CTASkeleton />)
    expect(skeletonCount(container)).toBe(3)
    expect(container.querySelector('section')).toHaveClass('from-cyan-500')
  })

  it('NavigationSkeleton：nav 固定顶栏，含 5 个菜单骨架与 3 个右侧骨架', () => {
    const { container } = render(<NavigationSkeleton />)
    expect(container.querySelector('nav')).toHaveClass('fixed')
    expect(container.querySelectorAll('.skeleton.h-6.w-20')).toHaveLength(5)
    expect(container.querySelectorAll('.skeleton.h-10')).toHaveLength(3)
  })

  it('SimpleLoader：渲染 animate-spin 圆环加载指示', () => {
    const { container } = render(<SimpleLoader />)
    expect(container.querySelector('.animate-spin')).not.toBeNull()
    expect(container.querySelector('.border-t-cyan-500')).not.toBeNull()
  })
})

describe('FullPageSkeleton 组合', () => {
  it('组合渲染导航+Hero+Team+Services+WhyUs+CTA 六大区块', () => {
    const { container } = render(<FullPageSkeleton />)
    expect(container.querySelector('nav')).not.toBeNull()
    expect(container.querySelectorAll('section').length).toBeGreaterThanOrEqual(5)
    // 各子区块骨架数量相加的下限（Hero 13 + Team 24 + WhyUs 13 + CTA 3 + Nav 10 = 63）
    expect(skeletonCount(container)).toBeGreaterThanOrEqual(63)
  })
})

describe('index barrel 再导出（不计数主用例，仅同一性锁定）', () => {
  it('barrel 导出的 8 个组件与源模块为同一引用', () => {
    expect(barrel.HeroSkeleton).toBe(HeroSkeleton)
    expect(barrel.TeamPreviewSkeleton).toBe(TeamPreviewSkeleton)
    expect(barrel.ServicesSkeleton).toBe(ServicesSkeleton)
    expect(barrel.WhyUsSkeleton).toBe(WhyUsSkeleton)
    expect(barrel.CTASkeleton).toBe(CTASkeleton)
    expect(barrel.NavigationSkeleton).toBe(NavigationSkeleton)
    expect(barrel.FullPageSkeleton).toBe(FullPageSkeleton)
    expect(barrel.SimpleLoader).toBe(SimpleLoader)
  })
})
