import { describe, it, expect, vi } from 'vitest'
import { render, fireEvent, screen } from '@testing-library/react'
import React from 'react'
import { NodeContextMenu, DEFAULT_MENU_ITEMS, useNodeContextMenu, ContextMenuItem } from '../NodeContextMenu'

// 真实渲染/点击回调/外部点击与 ESC（事件触发为外部层，定位派生真断言）。
const setup = (props: any = {}) => {
  const onItemClick = vi.fn(); const onClose = vi.fn()
  const utils = render(<NodeContextMenu x={10} y={20} nodeId="n1" onItemClick={onItemClick} onClose={onClose} {...props} />)
  return { onItemClick, onClose, ...utils }
}
const btn = (t: string) => screen.getByText(t).closest('button')!

describe('NodeContextMenu 默认项与渲染', () => {
  it('DEFAULT_MENU_ITEMS 常量结构正确', () => {
    expect(DEFAULT_MENU_ITEMS.map(i => i.id)).toEqual(['set-as-start', 'copy', 'divider-1', 'delete'])
    expect(DEFAULT_MENU_ITEMS.find(i => i.danger)?.label).toBe('删除节点')
    expect(DEFAULT_MENU_ITEMS.find(i => i.divider)).toBeTruthy()
  })
  it('默认渲染图标+标签、divider 为分隔线', () => {
    const { container } = setup()
    expect(screen.getByText('设为开始节点')).toBeTruthy()
    expect(screen.getByText('复制节点')).toBeTruthy()
    expect(screen.getByText('删除节点')).toBeTruthy()
    expect(screen.getByText('🏁')).toBeTruthy()
    expect(container.querySelector('.h-px')).toBeTruthy()
    expect(document.querySelectorAll('button')).toHaveLength(3)
  })
  it('普通位置不调整，left/top 等于 x/y', () => {
    const { container } = setup({ x: 50, y: 60 })
    const menu = container.firstChild as HTMLElement
    expect(menu.style.left).toBe('50px'); expect(menu.style.top).toBe('60px')
  })
  it('className 透传', () => {
    const { container } = setup({ className: 'ctx-x' })
    expect(container.querySelector('.ctx-x')).toBeTruthy()
  })
})

describe('NodeContextMenu 点击回调', () => {
  it('点击复制 -> onItemClick(item 全对象) 且 onClose 各一次', () => {
    const { onItemClick, onClose } = setup()
    fireEvent.click(btn('复制节点'))
    expect(onItemClick).toHaveBeenCalledTimes(1)
    expect(onItemClick.mock.calls[0][0]).toMatchObject({ id: 'copy', label: '复制节点', icon: '📋' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('danger 项删除同样回调完整 item', () => {
    const { onItemClick } = setup()
    fireEvent.click(btn('删除节点'))
    expect(onItemClick.mock.calls[0][0]).toMatchObject({ id: 'delete', danger: true })
  })
  it('自定义 items 使用调用方数组（无 icon 可无图标，divider 不成按钮）', () => {
    const items: ContextMenuItem[] = [{ id: 'a', label: '仅文本' }, { id: 'd', divider: true }, { id: 'b', label: '第二' }]
    setup({ items })
    expect(screen.getByText('仅文本')).toBeTruthy(); expect(screen.getByText('第二')).toBeTruthy()
    expect(document.querySelectorAll('button')).toHaveLength(2)
  })
  it('disabled 项点击不执行任何回调（原生按钮 disabled 已阻止 click，JS 层亦守卫）', () => {
    const { onItemClick, onClose } = setup({ items: [{ id: 'x', label: '禁用项', disabled: true }] })
    const b = btn('禁用项') as HTMLButtonElement
    expect(b.disabled).toBe(true)
    fireEvent.click(b)
    expect(onItemClick).not.toHaveBeenCalled(); expect(onClose).not.toHaveBeenCalled()
    expect(b.className).toContain('cursor-not-allowed')
  })
})

describe('NodeContextMenu 过滤与定位派生', () => {
  it('isStartNode 过滤 delete 与 set-as-start，保留 copy', () => {
    setup({ isStartNode: true })
    expect(screen.queryByText('设为开始节点')).toBeNull()
    expect(screen.queryByText('删除节点')).toBeNull()
    expect(screen.getByText('复制节点')).toBeTruthy()
  })
  it('isEndNode 只过滤 delete', () => {
    setup({ isEndNode: true })
    expect(screen.getByText('设为开始节点')).toBeTruthy()
    expect(screen.queryByText('删除节点')).toBeNull()
  })
  it('靠右下角时定位钳制防止溢出 (innerWidth-210 / innerHeight-height-10)', () => {
    const origW = window.innerWidth, origH = window.innerHeight
    Object.defineProperty(window, 'innerWidth', { value: 800, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true })
    try {
      const { container } = setup({ x: 750, y: 590 })
      const menu = container.firstChild as HTMLElement
      // menuHeight = 4*40+16=176 -> y=600-176-10=414; x=800-200-10=590
      expect(menu.style.left).toBe('590px'); expect(menu.style.top).toBe('414px')
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: origW, configurable: true })
      Object.defineProperty(window, 'innerHeight', { value: origH, configurable: true })
    }
  })
  it('仅靠右越界时 Y 不变', () => {
    const origW = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { value: 300, configurable: true })
    try {
      const { container } = setup({ x: 250, y: 30 })
      const menu = container.firstChild as HTMLElement
      expect(menu.style.left).toBe('90px'); expect(menu.style.top).toBe('30px')
    } finally { Object.defineProperty(window, 'innerWidth', { value: origW, configurable: true }) }
  })
})

describe('NodeContextMenu 关闭（外部点击/ESC）', () => {
  it('外部 mousedown 关闭，内部 mousedown 不关闭', () => {
    const { onClose, container } = setup()
    fireEvent.mouseDown(container.firstChild as HTMLElement)
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.mouseDown(document.body)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('ESC 关闭，其他键不关闭', () => {
    const { onClose } = setup()
    fireEvent.keyDown(document, { key: 'Enter' })
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('卸载后外部事件不再触发 onClose', () => {
    const { onClose, unmount } = setup()
    unmount()
    fireEvent.mouseDown(document.body); fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('useNodeContextMenu hook', () => {
  const Harness = () => {
    const { menuState, openMenu, closeMenu } = useNodeContextMenu()
    return (<div>
      <span data-testid="state">{`${menuState.isOpen}|${menuState.x},${menuState.y}|${menuState.nodeId}|${menuState.isStartNode}|${menuState.isEndNode}`}</span>
      <button onClick={(e) => openMenu(e as any, 'node9', true, false)}>open</button>
      <button onClick={closeMenu}>close</button>
      {menuState.isOpen && <NodeContextMenu x={menuState.x} y={menuState.y} nodeId={menuState.nodeId} isStartNode={menuState.isStartNode} isEndNode={menuState.isEndNode} onItemClick={() => {}} onClose={closeMenu} />}
    </div>)
  }
  it('初始关闭，openMenu 写入坐标/nodeId/start/end 并阻止冒泡默认，closeMenu 仅关打开', () => {
    render(<Harness />)
    const state = () => screen.getByTestId('state').textContent
    expect(state()).toContain('false|0,0||undefined|undefined')
    fireEvent.click(screen.getByText('open'))
    expect(state()).toBe('true|0,0|node9|true|false') // jsdom click clientX/Y=0
    expect(screen.queryByText('删除节点')).toBeNull() // start 过滤后结合组件
    fireEvent.click(screen.getByText('close'))
    expect(state()).toContain('false|0,0|node9')
  })
})
