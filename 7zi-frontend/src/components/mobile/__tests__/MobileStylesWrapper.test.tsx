/**
 * 移动端样式包装器组件单元测试
 *
 * MobileStylesWrapper 与 MobileTouchStylesClient 都只是 MobileTouchStyles 的
 * 薄封装（客户端组件，用于在客户端注入触摸优化样式）。
 */

import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { MobileStylesWrapper } from '../MobileStylesWrapper'
import { MobileTouchStylesClient } from '../MobileTouchStylesClient'

describe('MobileStylesWrapper', () => {
  it('渲染触摸样式', () => {
    const { container } = render(<MobileStylesWrapper />)
    expect(container.querySelector('style')).not.toBeNull()
    expect(container.querySelector('style')?.textContent).toContain('.touchable')
  })
})

describe('MobileTouchStylesClient', () => {
  it('渲染触摸样式', () => {
    const { container } = render(<MobileTouchStylesClient />)
    expect(container.querySelector('style')).not.toBeNull()
    expect(container.querySelector('style')?.textContent).toContain('.touchable')
  })

  it('与 MobileStylesWrapper 输出一致的样式', () => {
    const { container: a } = render(<MobileStylesWrapper />)
    const { container: b } = render(<MobileTouchStylesClient />)
    expect(a.querySelector('style')?.textContent).toBe(b.querySelector('style')?.textContent)
  })
})
