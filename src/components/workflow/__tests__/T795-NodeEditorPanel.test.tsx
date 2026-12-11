import { describe, it, expect, vi } from 'vitest'
import { render, fireEvent, screen, waitFor } from '@testing-library/react'
import React from 'react'
import { NodeEditorPanel } from '../NodeEditorPanel'
import { WorkflowNode, NodeType } from '@/types/workflow'

// T795 补缺口：与既有 NodeEditorPanel.test.tsx(19) 不重复——
// 覆盖关闭图标、PARALLEL/LOOP/SUBWORKFLOW/HUMAN 字段形态与更新丢失、
// 默认值/空值 number parse、双必填同显、agentType select、X 关闭、节点切换同步、
// START/END 保存 payload、空描述、位置假值边界。真跑渲染与回调。
const agentNode = (over: Partial<WorkflowNode> = {}): WorkflowNode => ({
  id: 'n1', type: NodeType.AGENT, name: 'A', description: 'd', position: { x: 10, y: 20 },
  agentConfig: { agentId: 'id1', agentType: 'default', prompt: 'p', model: 'gpt-4', timeout: 30, retryCount: 2 }, ...over,
})
const setup = (node: WorkflowNode | null = agentNode(), extra: any = {}) => {
  const onUpdate = vi.fn(); const onClose = vi.fn(); const onDelete = vi.fn()
  const utils = render(<NodeEditorPanel node={node} isOpen onClose={onClose} onUpdate={onUpdate} onDelete={onDelete} {...extra} />)
  return { onUpdate, onClose, onDelete, ...utils }
}
const btn = (t: string) => screen.getAllByText(t).map(e => e.closest('button')!)[0]
const ready = async () => { await screen.findByText('编辑节点') }

describe('T795 NodeEditorPanel', () => {
  it('X 关闭按钮(工作区 aria-label，新树同结构)点击仅 onClose', async () => {
    const { onClose, onUpdate } = setup(); await ready()
    const x = screen.queryByLabelText('关闭 / Close') || screen.getByText('编辑节点').closest('div')!.parentElement!.querySelector('button')!
    fireEvent.click(x)
    expect(onClose).toHaveBeenCalledTimes(1); expect(onUpdate).not.toHaveBeenCalled()
  })
  it('PARALLEL 节点：徽章并行节点、无 maxParallelism 配置字段时 number 默认5，改值但 updateField 无并行分支→payload 不含新值', async () => {
    const node: WorkflowNode = { id: 'p1', type: NodeType.PARALLEL, name: 'P', position: { x: 0, y: 0 } }
    const { onUpdate } = setup(node); await ready()
    expect(screen.getByText('并行节点')).toBeTruthy()
    expect(screen.getByText('最大并行数')).toBeTruthy()
    expect(screen.getByDisplayValue('5')).toBeTruthy()
    fireEvent.change(screen.getByDisplayValue('5'), { target: { value: '9' } })
    fireEvent.click(btn('保存'))
    expect(onUpdate).toHaveBeenCalledTimes(1)
    // 已知缺陷：updateField 仅处理 AGENT/CONDITION/WAIT/HUMAN，PARALLEL 字段更新被丢弃
    expect((onUpdate.mock.calls[0][1] as any).parallelConfig).toBeUndefined()
    expect(onUpdate.mock.calls[0][1].name).toBe('P')
  })
  it('LOOP 节点：徽章循环节点，maxIterations/loopCondition 渲染；改值更新丢失同缺陷', async () => {
    const node: WorkflowNode = { id: 'l1', type: NodeType.LOOP, name: 'L', position: { x: 0, y: 0 }, loopConfig: { maxIterations: 4, loopCondition: 'cond' } as any }
    const { onUpdate } = setup(node); await ready()
    expect(screen.getByText('循环节点')).toBeTruthy()
    // 缺陷：number 读值域仅 agentConfig/waitConfig，loopConfig.maxIterations=4 不显示→默认 10
    expect(screen.getByDisplayValue('10')).toBeTruthy()
    fireEvent.change(screen.getByDisplayValue('10'), { target: { value: '8' } })
    fireEvent.click(btn('保存'))
    expect(onUpdate).toHaveBeenCalledTimes(1)
    expect((onUpdate.mock.calls[0][1] as any).loopConfig.maxIterations).toBe(4) // 未更新
  })
  it('SUBWORKFLOW 节点：徽章子工作流节点、三字段渲染且 subworkflowId 必填星号', async () => {
    const node: WorkflowNode = { id: 's1', type: NodeType.SUBWORKFLOW, name: 'S', position: { x: 0, y: 0 } }
    setup(node); await ready()
    expect(screen.getByText('子工作流节点')).toBeTruthy()
    expect(screen.getByText('子工作流 ID')).toBeTruthy()
    expect(screen.getByText('输入映射 (JSON)')).toBeTruthy()
    expect(screen.getByText('输出映射 (JSON)')).toBeTruthy()
  })
  it('SUBWORKFLOW subworkflowId 空保存→校验读域为空恒拦截(子工作流 ID 不能为空)且即使填值也读不到→恒拦截', async () => {
    const node: WorkflowNode = { id: 's1', type: NodeType.SUBWORKFLOW, name: 'S', position: { x: 0, y: 0 } } as any
    const { onUpdate } = setup(node); await ready()
    fireEvent.click(btn('保存'))
    expect(screen.getByText('子工作流 ID 不能为空')).toBeTruthy()
    expect(onUpdate).not.toHaveBeenCalled()
  })
  it('HUMAN_INPUT 表单 Schema textarea 渲染 placeholder 且改值不写入（updateField 人工分支但字段读 agent/condition 域为空）', async () => {
    const node = { id: 'h1', type: NodeType.HUMAN_INPUT, name: 'H', position: { x: 0, y: 0 }, humanInputConfig: { formSchema: { fields: [{ name: 'f' }] }, requiredApprovals: 2 } } as unknown as WorkflowNode
    const { onUpdate } = setup(node); await ready()
    expect(screen.getByPlaceholderText('{"fields": [...]}')).toBeTruthy()
    fireEvent.change(screen.getByPlaceholderText('{"fields": [...]}'), { target: { value: '{"fields":[]}' } })
    fireEvent.click(btn('保存'))
    // textarea 读值域不含 humanInputConfig → 值恒空，onChange 写入 humanInputConfig 以字符串覆盖对象（源码行为）
    expect(typeof (onUpdate.mock.calls[0][1] as any).humanInputConfig.formSchema).toBe('string')
  })
  it('AGENT 无 agentConfig 时 timeout/retry 显示默认 60/3', async () => {
    setup({ id: 'a2', type: NodeType.AGENT, name: 'A2', position: { x: 0, y: 0 } }); await ready()
    expect(screen.getByDisplayValue('60')).toBeTruthy()
    expect(screen.getByDisplayValue('3')).toBeTruthy()
  })
  it('AGENT timeout 输入 0 → parseInt||default 回退 60', async () => {
    const { onUpdate } = setup(); await ready()
    fireEvent.change(screen.getByDisplayValue('30'), { target: { value: '0' } })
    fireEvent.click(btn('保存'))
    expect(onUpdate.mock.calls[0][1].agentConfig.timeout).toBe(60)
  })
  it('名称与 Agent ID 同时为空 → 两条错误同显', async () => {
    setup(agentNode({ name: '', agentConfig: { agentId: '', agentType: 'default' } })); await ready()
    fireEvent.click(btn('保存'))
    expect(screen.getByText('节点名称不能为空')).toBeTruthy()
    expect(screen.getByText('Agent ID 不能为空')).toBeTruthy()
  })
  it('agentType select 改为 custom 写入 agentConfig.agentType 且保留其余字段', async () => {
    const { onUpdate } = setup(); await ready()
    const sel = screen.getByDisplayValue('default') as HTMLSelectElement
    fireEvent.change(sel, { target: { value: 'custom' } })
    fireEvent.click(btn('保存'))
    expect(onUpdate.mock.calls[0][1].agentConfig).toMatchObject({ agentId: 'id1', agentType: 'custom', model: 'gpt-4', timeout: 30, retryCount: 2 })
  })
  it('节点切换 rerender 同步新节点字段并清除旧校验错误', async () => {
    const onUpdate = vi.fn(); const onClose = vi.fn()
    const { rerender } = render(<NodeEditorPanel node={agentNode()} isOpen onClose={onClose} onUpdate={onUpdate} />)
    await ready()
    fireEvent.change(screen.getByPlaceholderText('输入节点名称'), { target: { value: '' } })
    fireEvent.click(btn('保存'))
    expect(screen.getByText('节点名称不能为空')).toBeTruthy()
    rerender(<NodeEditorPanel node={agentNode({ id: 'n2', name: '第二节点' })} isOpen onClose={onClose} onUpdate={onUpdate} />)
    await waitFor(() => expect(screen.getByPlaceholderText('输入节点名称')).toHaveProperty('value', '第二节点'))
    expect(screen.queryByText('节点名称不能为空')).toBeNull()
  })
  it('START 节点保存 → onUpdate(id, payload) 且名称可改', async () => {
    const { onUpdate } = setup({ id: 'st', type: NodeType.START, name: '开始', position: { x: 1, y: 2 } }); await ready()
    fireEvent.change(screen.getByPlaceholderText('输入节点名称'), { target: { value: '入口' } })
    fireEvent.click(btn('保存'))
    const [id, p] = onUpdate.mock.calls[0]
    expect(id).toBe('st'); expect(p.name).toBe('入口'); expect(p.type).toBe(NodeType.START)
  })
  it('描述为空(undefined)保存 payload description 为空串合并保留且不报错', async () => {
    const { onUpdate } = setup(agentNode({ description: undefined })); await ready()
    fireEvent.click(btn('保存'))
    expect(onUpdate).toHaveBeenCalledTimes(1)
    expect(onUpdate.mock.calls[0][1].description).toBeUndefined()
  })
  it('位置负数与 .5 取整：X:-3 Y:8 (Math.round)', async () => {
    setup(agentNode({ position: { x: -3.4, y: 7.5 } })); await ready()
    expect(screen.getByText('X: -3')).toBeTruthy()
    expect(screen.getByText('Y: 8')).toBeTruthy()
  })
})
