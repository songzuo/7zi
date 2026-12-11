/**
 * T865 — src/components/StarRating.tsx（components 根目录那个；与 src/components/rating/StarRating.tsx 无关）
 *
 * 只桩外部边界：该组件是纯受控展示组件 + 内部 hover state，**无任何外部边界**
 * （无 fetch / 无 router / 无 i18n / 无 next/image），因此本文件 **不包含任何 vi.mock**，
 * 组件本体 100% 真跑（@testing-library/react + @testing-library/user-event）。
 *
 * 断言一律以源码现状为准；发现源码 quirk 时锁定断言并在报告中标注，不改源码。
 */

import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StarRating } from '@/components/StarRating'

/* ------------------------------------------------------------------ helpers */

const FILLED = 'fill-yellow-400 text-yellow-400'
const EMPTY = 'text-zinc-300 dark:text-zinc-600'

const getStars = () => screen.getAllByRole('button')
const starAt = (n: number) => getStars()[n - 1]
const svgOf = (n: number) => starAt(n).querySelector('svg') as SVGElement

const isFilled = (n: number) => (svgOf(n).getAttribute('class') ?? '').includes(FILLED)
const isEmpty = (n: number) => (svgOf(n).getAttribute('class') ?? '').includes(EMPTY)

/* ------------------------------------------------------------------- tests */

describe('T865 StarRating（src/components/StarRating.tsx）', () => {
  /* -------------------------------------------------- 1. 基本结构 */

  it('恒渲染 5 个 button', () => {
    render(<StarRating rating={3} />)
    expect(getStars()).toHaveLength(5)
  })

  it.each([1, 2, 3, 4, 5])('第 %i 星的 aria-label 为 "Rate %i stars"', n => {
    render(<StarRating rating={0} />)
    expect(starAt(n)).toHaveAttribute('aria-label', `Rate ${n} stars`)
  })

  it('所有星星按钮的 type 都是 button', () => {
    render(<StarRating rating={3} />)
    for (const btn of getStars()) {
      expect(btn).toHaveAttribute('type', 'button')
    }
  })

  it('外层容器 class 为 flex flex-col items-center gap-2（含 className 透传）', () => {
    const { container } = render(<StarRating rating={3} />)
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain('flex flex-col items-center gap-2')
  })

  /* -------------------------------------------------- 2. aria-pressed */

  it.each([0, 1, 3, 5])(
    'rating=%s 时 aria-pressed === (rating >= starNumber)',
    rating => {
      render(<StarRating rating={rating} />)
      for (let n = 1; n <= 5; n++) {
        expect(starAt(n)).toHaveAttribute('aria-pressed', String(rating >= n))
      }
    }
  )

  it('aria-pressed 由 rating prop 决定，不随 hover 改变（源码现状锁定）', async () => {
    const user = userEvent.setup()
    render(<StarRating rating={2} />)
    const before = getStars().map(b => b.getAttribute('aria-pressed'))
    await user.hover(starAt(5))
    const after = getStars().map(b => b.getAttribute('aria-pressed'))
    expect(after).toEqual(before)
    expect(after).toEqual(['true', 'true', 'false', 'false', 'false'])
  })

  /* -------------------------------------------------- 3. filled / empty 判定 */

  it.each([0, 1, 3, 4.5, 5])(
    'rating=%s 时填充样式按 displayRating >= starNumber 判定',
    rating => {
      render(<StarRating rating={rating} />)
      for (let n = 1; n <= 5; n++) {
        if (rating >= n) {
          expect(isFilled(n)).toBe(true)
          expect(isEmpty(n)).toBe(false)
        } else {
          expect(isEmpty(n)).toBe(true)
          expect(isFilled(n)).toBe(false)
        }
      }
    }
  )

  it('rating=4.5 时第 5 星仍为空心（>= 比较而非四舍五入）', () => {
    render(<StarRating rating={4.5} />)
    expect(isFilled(4)).toBe(true)
    expect(isEmpty(5)).toBe(true)
  })

  it('rating=0 时 5 颗星全为空心', () => {
    render(<StarRating rating={0} />)
    for (let n = 1; n <= 5; n++) expect(isEmpty(n)).toBe(true)
  })

  /* -------------------------------------------------- 4. hover 态 */

  it('mouseEnter 第 3 星 → 前 3 星 filled、第 4/5 星为空', () => {
    render(<StarRating rating={1} />)
    fireEvent.mouseEnter(starAt(3))
    expect(isFilled(1)).toBe(true)
    expect(isFilled(2)).toBe(true)
    expect(isFilled(3)).toBe(true)
    expect(isEmpty(4)).toBe(true)
    expect(isEmpty(5)).toBe(true)
  })

  it('mouseLeave 后恢复为按 rating 显示', () => {
    render(<StarRating rating={2} />)
    fireEvent.mouseEnter(starAt(5))
    expect(isFilled(5)).toBe(true)
    fireEvent.mouseLeave(starAt(5))
    expect(isFilled(1)).toBe(true)
    expect(isFilled(2)).toBe(true)
    expect(isEmpty(3)).toBe(true)
    expect(isEmpty(4)).toBe(true)
    expect(isEmpty(5)).toBe(true)
  })

  it('mouseEnter 第 5 星 → 5 颗星全部 filled', () => {
    render(<StarRating rating={0} />)
    fireEvent.mouseEnter(starAt(5))
    for (let n = 1; n <= 5; n++) expect(isFilled(n)).toBe(true)
  })

  it('userEvent.hover / unhover 同样驱动 hover 态（hover=第4星，unhover 恢复）', async () => {
    const user = userEvent.setup()
    render(<StarRating rating={2} />)
    await user.hover(starAt(4))
    expect(isFilled(4)).toBe(true)
    expect(isEmpty(5)).toBe(true)
    await user.unhover(starAt(4))
    expect(isEmpty(4)).toBe(true)
    expect(isFilled(2)).toBe(true)
  })

  /* -------------------------------------------------- 5. readonly */

  it('readonly 时 5 个按钮全部 disabled', () => {
    render(<StarRating rating={3} readonly />)
    for (const btn of getStars()) {
      expect(btn).toBeDisabled()
    }
  })

  it('readonly 时按钮有 cursor-default 且没有 cursor-pointer', () => {
    render(<StarRating rating={3} readonly />)
    for (const btn of getStars()) {
      expect(btn.className).toContain('cursor-default')
      expect(btn.className).not.toContain('cursor-pointer')
    }
  })

  it('非 readonly 时按钮有 cursor-pointer 且没有 cursor-default', () => {
    render(<StarRating rating={3} />)
    for (const btn of getStars()) {
      expect(btn.className).toContain('cursor-pointer')
      expect(btn.className).not.toContain('cursor-default')
    }
  })

  it('readonly 时点击不触发 onRatingChange', async () => {
    const user = userEvent.setup()
    const onRatingChange = vi.fn()
    render(<StarRating rating={3} readonly onRatingChange={onRatingChange} />)
    await user.click(starAt(4))
    expect(onRatingChange).not.toHaveBeenCalled()
  })

  it('readonly 时 mouseEnter 不改变 hover 态（填充仍按 rating）', () => {
    render(<StarRating rating={2} readonly />)
    fireEvent.mouseEnter(starAt(5))
    expect(isFilled(2)).toBe(true)
    expect(isEmpty(3)).toBe(true)
    expect(isEmpty(4)).toBe(true)
    expect(isEmpty(5)).toBe(true)
  })

  it('readonly 时鼠标移动到别的星也不会新增 filled 星', async () => {
    const user = userEvent.setup()
    render(<StarRating rating={1} readonly />)
    await user.hover(starAt(3))
    expect(isEmpty(2)).toBe(true)
    expect(isEmpty(3)).toBe(true)
  })

  /* -------------------------------------------------- 6. 点击回调 */

  it.each([1, 2, 3, 4, 5])('点击第 %i 星 → onRatingChange 被调用且参数为 %i', async n => {
    const user = userEvent.setup()
    const onRatingChange = vi.fn()
    render(<StarRating rating={0} onRatingChange={onRatingChange} />)
    await user.click(starAt(n))
    expect(onRatingChange).toHaveBeenCalledTimes(1)
    expect(onRatingChange).toHaveBeenCalledWith(n)
  })

  it('未传 onRatingChange 时点击不抛错', async () => {
    const user = userEvent.setup()
    render(<StarRating rating={3} />)
    await expect(user.click(starAt(2))).resolves.not.toThrow()
  })

  it('readonly 且未传 onRatingChange 时点击不抛错', async () => {
    const user = userEvent.setup()
    render(<StarRating rating={3} readonly />)
    await expect(user.click(starAt(2))).resolves.not.toThrow()
  })

  it('点击不会改变内部 hover 填充态之外的 aria-pressed（由父级受控）', async () => {
    const user = userEvent.setup()
    render(<StarRating rating={1} onRatingChange={vi.fn()} />)
    await user.click(starAt(4))
    expect(starAt(4)).toHaveAttribute('aria-pressed', 'false')
  })

  /* -------------------------------------------------- 7. size */

  it.each([
    ['sm', 'w-4 h-4'],
    ['md', 'w-6 h-6'],
    ['lg', 'w-8 h-8'],
  ] as const)('size=%s → svg class 含 %s', (size, expected) => {
    render(<StarRating rating={3} size={size} />)
    for (let n = 1; n <= 5; n++) {
      expect(svgOf(n).getAttribute('class')).toContain(expected)
    }
  })

  it('默认 size 为 md（w-6 h-6）', () => {
    render(<StarRating rating={3} />)
    expect(svgOf(1).getAttribute('class')).toContain('w-6 h-6')
  })

  /* -------------------------------------------------- 8. 标签（showLabels） */

  it.each([
    [1, '非常不满意'],
    [2, '不满意'],
    [3, '一般'],
    [4, '满意'],
    [5, '非常满意'],
  ] as const)('showLabels=true 且 rating=%s → 渲染标签「%s」', (rating, label) => {
    render(<StarRating rating={rating} showLabels />)
    expect(screen.getByText(label)).toBeInTheDocument()
  })

  it('showLabels=true 且 rating=0 → 不渲染任何标签（无兜底文案，源码现状锁定）', () => {
    render(<StarRating rating={0} showLabels />)
    for (const label of ['非常不满意', '不满意', '一般', '满意', '非常满意']) {
      expect(screen.queryByText(label)).not.toBeInTheDocument()
    }
    // showLabels 为 true 时也不渲染数字文本
    expect(screen.queryByText(/\/ 5\.0/)).not.toBeInTheDocument()
  })

  it('showLabels=true 时 hover 到第 N 星 → 标签跟随 hover 分数变化', () => {
    render(<StarRating rating={1} showLabels />)
    expect(screen.getByText('非常不满意')).toBeInTheDocument()
    fireEvent.mouseEnter(starAt(4))
    expect(screen.getByText('满意')).toBeInTheDocument()
    expect(screen.queryByText('非常不满意')).not.toBeInTheDocument()
  })

  it('showLabels=true 时鼠标离开 → 标签回到 rating 对应文案', () => {
    render(<StarRating rating={1} showLabels />)
    fireEvent.mouseEnter(starAt(5))
    expect(screen.getByText('非常满意')).toBeInTheDocument()
    fireEvent.mouseLeave(starAt(5))
    expect(screen.getByText('非常不满意')).toBeInTheDocument()
  })

  /* -------------------------------------------------- 9. 数字显示（showLabels=false） */

  it.each([
    [3, '3.0 / 5.0'],
    [4.5, '4.5 / 5.0'],
    [0, '0.0 / 5.0'],
  ] as const)('showLabels=false 且 rating=%s → 渲染数字文本「%s」', (rating, text) => {
    render(<StarRating rating={rating} />)
    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it('showLabels=true 时不渲染 X.X / 5.0 数字文本', () => {
    render(<StarRating rating={3} showLabels />)
    expect(screen.queryByText('3.0 / 5.0')).not.toBeInTheDocument()
  })

  it('数字文本使用 rating.toFixed(1)，rating=2.35 → "2.4 / 5.0"（JS 浮点四舍五入）', () => {
    render(<StarRating rating={2.35} />)
    expect(screen.getByText('2.4 / 5.0')).toBeInTheDocument()
  })

  /* -------------------------------------------------- 10. className 透传 */

  it('className 透传到外层 div', () => {
    const { container } = render(<StarRating rating={3} className="my-custom-class" />)
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain('my-custom-class')
    expect(root.className).toContain('flex flex-col items-center gap-2')
  })

  it('未传 className 时外层 div 仍保留基础 class（默认值空串）', () => {
    const { container } = render(<StarRating rating={3} />)
    const root = container.firstElementChild as HTMLElement
    expect(root.className.trim()).toBe('flex flex-col items-center gap-2')
  })
})
