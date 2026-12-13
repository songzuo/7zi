/**
 * GA4Init / GoogleAnalytics 组件单元测试
 *
 * 覆盖：GA ID 存在时渲染 @next/third-parties/google 的 GoogleAnalytics；
 *       GA ID 缺失时不渲染任何内容；显式 gaId prop 优先于环境变量。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render } from '@testing-library/react'

const thirdParties = vi.hoisted(() => ({
  renderedGaId: null as string | null,
}))

vi.mock('@next/third-parties/google', () => ({
  GoogleAnalytics: ({ gaId }: { gaId: string }) => {
    thirdParties.renderedGaId = gaId
    return <div data-testid="next-ga">{gaId}</div>
  },
}))

import { GA4Init } from '../GA4Init'
import { GoogleAnalytics } from '../GoogleAnalytics'

describe('GA4Init', () => {
  beforeEach(() => {
    thirdParties.renderedGaId = null
    vi.stubEnv('NEXT_PUBLIC_GA_ID', '')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('环境变量存在时渲染 GA4 组件并透传 gaId', () => {
    vi.stubEnv('NEXT_PUBLIC_GA_ID', 'G-TEST123')
    const { getByTestId } = render(<GA4Init />)

    expect(getByTestId('next-ga')).toBeInTheDocument()
    expect(thirdParties.renderedGaId).toBe('G-TEST123')
  })

  it('环境变量缺失时渲染为空', () => {
    vi.stubEnv('NEXT_PUBLIC_GA_ID', '')
    const { container } = render(<GA4Init />)

    expect(container.innerHTML).toBe('')
    expect(thirdParties.renderedGaId).toBeNull()
  })
})

describe('GoogleAnalytics', () => {
  beforeEach(() => {
    thirdParties.renderedGaId = null
    vi.stubEnv('NEXT_PUBLIC_GA_ID', '')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('显式传入 gaId 时渲染（即使环境变量为空）', () => {
    vi.stubEnv('NEXT_PUBLIC_GA_ID', '')
    const { getByTestId } = render(<GoogleAnalytics gaId="G-EXPLICIT" />)

    expect(getByTestId('next-ga')).toBeInTheDocument()
    expect(thirdParties.renderedGaId).toBe('G-EXPLICIT')
  })

  it('显式 gaId 优先于环境变量', () => {
    vi.stubEnv('NEXT_PUBLIC_GA_ID', 'G-FROM-ENV')
    render(<GoogleAnalytics gaId="G-EXPLICIT" />)
    expect(thirdParties.renderedGaId).toBe('G-EXPLICIT')
  })

  it('未传 gaId 且环境变量为空时渲染为空', () => {
    vi.stubEnv('NEXT_PUBLIC_GA_ID', '')
    const { container } = render(<GoogleAnalytics />)

    expect(container.innerHTML).toBe('')
    expect(thirdParties.renderedGaId).toBeNull()
  })

  it('未传 gaId 时使用环境变量中的 GA ID', () => {
    vi.stubEnv('NEXT_PUBLIC_GA_ID', 'G-FROM-ENV')
    const { getByTestId } = render(<GoogleAnalytics />)

    expect(getByTestId('next-ga')).toBeInTheDocument()
    expect(thirdParties.renderedGaId).toBe('G-FROM-ENV')
  })
})
