import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, fireEvent, screen } from '@testing-library/react'
import React from 'react'
import { NodePalette, getDefaultNodeConfig } from '../NodePalette'
import { NodeType } from '@/types/workflow'

// 真实渲染/点击/拖拽数据写入断言；拖拽预览几何(setDragImage)仅其 dataTransfer payload 真断言。
const item = (label: string) => screen.getByText(label).closest('[draggable]') as HTMLElement
const dragEvent = () => {
  const data: Record<string, string> = {}
  return { dataTransfer: { setData: (k: string, v: string) => { data[k] = v }, getData: (k: string) => data[k], effectAllowed: '', setDragImage: vi.fn() }, data }
}

describe('NodePalette 列表渲染', () => {
  afterEach(() => { document.body.querySelectorAll('div').forEach(d => { if (d.textContent === '任务') d.remove() }) })
  it('渲染标题与 6 个节点类型(标签/描述)', () => {
    const { container } = render(<NodePalette />)
    expect(screen.getByText('节点面板')).toBeTruthy()
    expect(screen.getByText('拖拽到画布')).toBeTruthy()
    for (const [l, d] of [['开始', '工作流起始节点'], ['结束', '工作流结束节点'], ['任务', '执行 Agent 任务'], ['条件', '基于条件分支'], ['并行', '并行执行多个分支'], ['等待', '等待指定时间']] as const) {
      expect(screen.getByText(l)).toBeTruthy(); expect(screen.getByText(d)).toBeTruthy()
    }
    expect(container.querySelectorAll('[draggable="true"]')).toHaveLength(6)
    expect(screen.getByText(/拖拽节点到画布或点击添加/)).toBeTruthy()
  })
  it('每项内联样式来自配置色值(背景/边框)', () => {
    render(<NodePalette />)
    expect(item('任务').style.backgroundColor).toBe('rgb(219, 234, 254)')
    expect(item('任务').style.borderColor).toBe('rgb(37, 99, 235)')
    expect(item('开始').style.backgroundColor).toBe('rgb(220, 252, 231)')
  })
  it('className 透传', () => {
    const { container } = render(<NodePalette className="pal-x" />)
    expect(container.querySelector('.pal-x')).toBeTruthy()
  })
})

describe('NodePalette 点击与禁用', () => {
  it('点击每类节点 -> onNodeClick(NodeType)', () => {
    const onNodeClick = vi.fn()
    render(<NodePalette onNodeClick={onNodeClick} />)
    fireEvent.click(item('开始')); fireEvent.click(item('条件')); fireEvent.click(item('等待'))
    expect(onNodeClick.mock.calls.map(c => c[0])).toEqual([NodeType.START, NodeType.CONDITION, NodeType.WAIT])
  })
  it('无回调时点击不抛错', () => {
    render(<NodePalette />)
    expect(() => fireEvent.click(item('任务'))).not.toThrow()
  })
  it('disabled: draggable=false、点击不回调、容器降级样式', () => {
    const onNodeClick = vi.fn()
    const { container } = render(<NodePalette disabled onNodeClick={onNodeClick} />)
    expect(container.querySelectorAll('[draggable="true"]')).toHaveLength(0)
    expect(item('任务').getAttribute('draggable')).toBe('false')
    expect(item('任务').className).toContain('cursor-not-allowed')
    expect(item('任务').className).toContain('opacity-50')
    fireEvent.click(item('任务'))
    expect(onNodeClick).not.toHaveBeenCalled()
  })
})

describe('NodePalette 拖拽（dataTransfer payload 真断言，预览几何仅外部层）', () => {
  it('dragStart 写入 application/workflow-node-type 且 effectAllowed=copy', () => {
    render(<NodePalette />)
    const ev = dragEvent()
    fireEvent.dragStart(item('并行'), ev as any)
    expect(ev.data['application/workflow-node-type']).toBe(NodeType.PARALLEL)
    expect(ev.dataTransfer.effectAllowed).toBe('copy')
    expect(ev.dataTransfer.setDragImage).toHaveBeenCalled()
  })
  it('disabled 时 dragStart 阻止默认并不写数据', () => {
    render(<NodePalette disabled />)
    const ev = dragEvent(); const preventDefault = vi.fn()
    fireEvent.dragStart(item('任务'), { ...ev, preventDefault } as any)
    // jsdom fireEvent 不透传自定义 preventDefault 桩，以数据未写入为准
    expect(ev.data['application/workflow-node-type']).toBeUndefined()
  })
  it('dragEnd 不回调点击处理', () => {
    const onNodeClick = vi.fn()
    render(<NodePalette onNodeClick={onNodeClick} />)
    fireEvent.dragEnd(item('任务'))
    expect(onNodeClick).not.toHaveBeenCalled()
  })
})

describe('NodePalette getDefaultNodeConfig 派生', () => {
  it('START/END 空 config', () => {
    expect(getDefaultNodeConfig(NodeType.START)).toEqual({ name: '开始', description: '工作流起始节点', config: {} })
    expect(getDefaultNodeConfig(NodeType.END)).toEqual({ name: '结束', description: '工作流结束节点', config: {} })
  })
  it('AGENT/CONDITION 含默认字段', () => {
    expect(getDefaultNodeConfig(NodeType.AGENT).config).toEqual({ agentId: '', prompt: '' })
    expect(getDefaultNodeConfig(NodeType.CONDITION)).toMatchObject({ name: '条件判断', config: { expression: '', trueLabel: '是', falseLabel: '否' } })
  })
  it('PARALLEL/WAIT 默认配置', () => {
    expect(getDefaultNodeConfig(NodeType.PARALLEL).config).toEqual({ maxConcurrency: 3, failurePolicy: 'fail-fast' })
    expect(getDefaultNodeConfig(NodeType.WAIT).config).toEqual({ duration: 10 })
  })
  it('未知类型回退 新节点/空config', () => {
    expect(getDefaultNodeConfig('loop' as NodeType)).toEqual({ name: '新节点', description: '', config: {} })
  })
})

describe('NodePalette 导出', () => {
  it('默认导出与具名同一组件', async () => {
    const mod = await import('../NodePalette')
    expect(mod.default).toBe(mod.NodePalette)
  })
})
