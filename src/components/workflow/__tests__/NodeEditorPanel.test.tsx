import { describe, it, expect, vi } from 'vitest'
import { render, fireEvent, screen } from '@testing-library/react'
import React from 'react'
import { NodeEditorPanel } from '../NodeEditorPanel'
import { WorkflowNode, NodeType } from '@/types/workflow'

// 真实渲染/输入/回调 payload；仅浏览器事件(ESC)为外部触发层。
const agentNode = (over: Partial<WorkflowNode> = {}): WorkflowNode => ({
  id: 'n-agent', type: NodeType.AGENT, name: 'Agent任务', description: 'desc',
  position: { x: 100.4, y: 200.6 },
  agentConfig: { agentId: 'a1', agentType: 'default', prompt: 'p', model: 'gpt-4', timeout: 30, retryCount: 2 },
  ...over,
})
const setup = (node: WorkflowNode | null = agentNode(), extra: any = {}) => {
  const onUpdate = vi.fn(); const onClose = vi.fn(); const onDelete = vi.fn()
  const utils = render(<NodeEditorPanel node={node} isOpen onClose={onClose} onUpdate={onUpdate} onDelete={onDelete} {...extra} />)
  return { onUpdate, onClose, onDelete, ...utils }
}
const btn = (t: string, last=false) => { const els = screen.getAllByText(t).map(e=>e.closest('button')!); return last?els[els.length-1]:els[0] }
const inputByPlaceholder = (p: string) => screen.getByPlaceholderText(p)

describe('NodeEditorPanel 渲染与派生', () => {
  it('未打开或节点为空 -> 不渲染', async () => {
    const a = render(<NodeEditorPanel node={agentNode()} isOpen={false} onClose={() => {}} onUpdate={() => {}} />)
    expect(a.container.textContent).toBe('')
    const b = render(<NodeEditorPanel node={null} isOpen onClose={() => {}} onUpdate={() => {}} />)
    expect(b.container.textContent).toBe('')
  })
  it('Agent 节点渲染类型徽章、全部配置字段与既有值', async () => {
    setup()
    await screen.findByText('编辑节点')
    expect(screen.getByText('编辑节点')).toBeTruthy()
    expect(screen.getByText('Agent 节点')).toBeTruthy()
    expect(inputByPlaceholder('输入节点名称')).toHaveProperty('value', 'Agent任务')
    expect(screen.getByPlaceholderText('输入节点描述（可选）')).toHaveProperty('value', 'desc')
    // agentId text, prompt textarea, model select, timeout/retry number
    expect(screen.getByDisplayValue('a1')).toBeTruthy()
    expect(screen.getByDisplayValue('p')).toBeTruthy()
    expect(screen.getByDisplayValue('gpt-4')).toBeTruthy()
    expect(screen.getByDisplayValue('30')).toBeTruthy()
    expect(screen.getByDisplayValue('2')).toBeTruthy()
    expect(screen.getByText('Agent 类型')).toBeTruthy()
  })
  it('位置为只读派生文本且 Math.round 取整', async () => {
    setup()
    await screen.findByText('编辑节点')
    expect(screen.getByText('X: 100')).toBeTruthy()
    expect(screen.getByText('Y: 201')).toBeTruthy()
  })
  it('className 透传到根容器', async () => {
    const { container } = setup(agentNode(), { className: 'my-panel' })
    await screen.findByText('编辑节点')
    expect(container.querySelector('.my-panel')).toBeTruthy()
  })
  it('START/END 节点无配置字段且无删除按钮', async () => {
    for (const [type, label] of [[NodeType.START, '开始节点'], [NodeType.END, '结束节点']] as const) {
      const { unmount } = setup({ id: 's', type, name: label, position: { x: 0, y: 0 } })
      await screen.findByText('编辑节点')
      expect(screen.getByText(label)).toBeTruthy()
      expect(screen.queryByText('节点配置')).toBeTruthy() // 标题恒渲染，内部字段为空
      expect(screen.queryByText('删除节点')).toBeNull()
      expect(screen.queryByText('Agent ID')).toBeNull()
      unmount()
    }
  })
  it('未知类型回退到 Agent 配置渲染', async () => {
    setup({ id: 'u', type: 'mystery' as NodeType, name: 'U', position: { x: 0, y: 0 } })
    await screen.findByText('编辑节点')
    expect(screen.getByText('Agent 节点')).toBeTruthy()
    expect(screen.getByText('Agent ID')).toBeTruthy()
  })
})

describe('NodeEditorPanel 表单修改与保存 payload', () => {
  it('修改名称/描述后保存 -> onUpdate(id, 完整编辑后节点) 且 onClose', async () => {
    const { onUpdate, onClose } = setup()
    await screen.findByText('编辑节点')
    fireEvent.change(inputByPlaceholder('输入节点名称'), { target: { value: '新名' } })
    fireEvent.change(screen.getByPlaceholderText('输入节点描述（可选）'), { target: { value: '新描述' } })
    fireEvent.click(btn('保存'))
    expect(onUpdate).toHaveBeenCalledTimes(1)
    const [id, payload] = onUpdate.mock.calls[0]
    expect(id).toBe('n-agent')
    expect(payload.name).toBe('新名'); expect(payload.description).toBe('新描述')
    expect(payload.agentConfig.agentId).toBe('a1')
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('修改 agentConfig 文本/select/number 字段写入对应 config，number 非法值回退默认值', async () => {
    const { onUpdate } = setup()
    await screen.findByText('编辑节点')
    fireEvent.change(screen.getByDisplayValue('a1'), { target: { value: 'a2' } })
    fireEvent.change(screen.getByDisplayValue('p'), { target: { value: '新提示' } })
    fireEvent.change(screen.getByDisplayValue('gpt-4'), { target: { value: 'claude-3' } })
    fireEvent.change(screen.getByDisplayValue('30'), { target: { value: '90' } })
    fireEvent.change(screen.getByDisplayValue('2'), { target: { value: '' } }) // parseInt NaN -> default 3
    fireEvent.click(btn('保存'))
    const payload = onUpdate.mock.calls[0][1]
    expect(payload.agentConfig).toMatchObject({ agentId: 'a2', prompt: '新提示', model: 'claude-3', timeout: 90, retryCount: 3 })
  })
  it('条件节点改 expression/标签 -> conditionConfig payload', async () => {
    const node: WorkflowNode = { id: 'c1', type: NodeType.CONDITION, name: 'C', position: { x: 0, y: 0 },
      conditionConfig: { expression: 'old', trueLabel: '是', falseLabel: '否' } }
    const { onUpdate } = setup(node)
    await screen.findByText('编辑节点')
    fireEvent.change(screen.getByDisplayValue('old'), { target: { value: '{{input.status}} === "success"' } })
    fireEvent.change(screen.getByDisplayValue('是'), { target: { value: '成功' } })
    fireEvent.click(btn('保存'))
    expect(onUpdate.mock.calls[0][1].conditionConfig).toMatchObject({ expression: '{{input.status}} === "success"', trueLabel: '成功', falseLabel: '否' })
  })
  it('WAIT 节点字段写入 waitConfig（duration 数字、waitForEvent 文本）', async () => {
    const node: WorkflowNode = { id: 'w1', type: NodeType.WAIT, name: 'W', position: { x: 0, y: 0 },
      waitConfig: { duration: 10, waitForEvent: 'evt' } }
    const { onUpdate } = setup(node)
    await screen.findByText('编辑节点')
    expect(screen.getByText('等待节点')).toBeTruthy()
    fireEvent.change(screen.getByDisplayValue('10'), { target: { value: '45' } })
    fireEvent.change(screen.getByDisplayValue('evt'), { target: { value: 'go' } })
    fireEvent.click(btn('保存'))
    expect(onUpdate.mock.calls[0][1].waitConfig).toMatchObject({ duration: 45, waitForEvent: 'go' })
  })
  it('HUMAN_INPUT 改 requiredApprovals -> humanInputConfig payload（number 分支更新该 config）', async () => {
    const node = { id: 'h1', type: NodeType.HUMAN_INPUT, name: 'H', position: { x: 0, y: 0 },
      humanInputConfig: { formSchema: { fields: [] }, requiredApprovals: 1 } } as unknown as WorkflowNode
    const { onUpdate } = setup(node)
    await screen.findByText('编辑节点')
    expect(screen.getByText('人工输入节点')).toBeTruthy()
    // number 字段值读取 agent/wait 均为空 -> 回退 default 1
    fireEvent.change(screen.getByDisplayValue('1'), { target: { value: '3' } })
    fireEvent.click(btn('保存'))
    expect(onUpdate.mock.calls[0][1].humanInputConfig.requiredApprovals).toBe(3)
  })
})

describe('NodeEditorPanel 校验与边界', () => {
  it('名称清空保存 -> 节点名称不能为空，不触发 onUpdate/onClose', async () => {
    const { onUpdate, onClose } = setup()
    await screen.findByText('编辑节点')
    fireEvent.change(inputByPlaceholder('输入节点名称'), { target: { value: '   ' } })
    fireEvent.click(btn('保存'))
    expect(screen.getByText('节点名称不能为空')).toBeTruthy()
    expect(onUpdate).not.toHaveBeenCalled(); expect(onClose).not.toHaveBeenCalled()
  })
  it('Agent ID 为空（必填 text）-> Agent ID 不能为空', async () => {
    const { onUpdate } = setup(agentNode({ agentConfig: { agentId: '', agentType: 'default' } }))
    await screen.findByText('编辑节点')
    fireEvent.click(btn('保存'))
    expect(screen.getByText('Agent ID 不能为空')).toBeTruthy()
    expect(onUpdate).not.toHaveBeenCalled()
  })
  it('必填 textarea 分支不校验：条件 expression 为空仍可保存（源码 field.type=text 才校验）', async () => {
    const node: WorkflowNode = { id: 'c1', type: NodeType.CONDITION, name: 'C', position: { x: 0, y: 0 },
      conditionConfig: { expression: '', trueLabel: 't', falseLabel: 'f' } }
    const { onUpdate } = setup(node)
    await screen.findByText('编辑节点')
    fireEvent.click(btn('保存'))
    expect(onUpdate).toHaveBeenCalledTimes(1)
  })
  it('取消按钮 -> 仅 onClose，不 onUpdate', async () => {
    const { onUpdate, onClose } = setup()
    await screen.findByText('编辑节点')
    fireEvent.click(btn('取消'))
    expect(onClose).toHaveBeenCalledTimes(1); expect(onUpdate).not.toHaveBeenCalled()
  })
  it('ESC 关闭面板，其他按键不关闭', async () => {
    const { onClose } = setup()
    await screen.findByText('编辑节点')
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('NodeEditorPanel 删除流程', () => {
  it('点删除 -> 确认框含节点名；取消关闭确认框且不删', async () => {
    const { onDelete, onClose } = setup()
    await screen.findByText('编辑节点')
    fireEvent.click(btn('删除节点'))
    expect(screen.getByText('确认删除节点')).toBeTruthy()
    expect(screen.getByText(/确定要删除节点/)).toBeTruthy()
    expect(screen.getByText(/Agent任务/)).toBeTruthy()
    fireEvent.click(btn('取消', true))
    expect(onDelete).not.toHaveBeenCalled(); expect(onClose).not.toHaveBeenCalled()
    expect(screen.queryByText('确认删除节点')).toBeNull()
  })
  it('确认删除 -> onDelete(id) 且 onClose', async () => {
    const { onDelete, onClose } = setup()
    await screen.findByText('编辑节点')
    fireEvent.click(btn('删除节点'))
    fireEvent.click(btn('删除'))
    expect(onDelete).toHaveBeenCalledWith('n-agent')
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('无 onDelete 时不渲染删除按钮', async () => {
    const onUpdate = vi.fn()
    render(<NodeEditorPanel node={agentNode()} isOpen onClose={() => {}} onUpdate={onUpdate} />)
    expect(screen.queryByText('删除节点')).toBeNull()
  })
})
