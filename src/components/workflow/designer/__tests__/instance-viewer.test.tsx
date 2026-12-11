import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { InstanceViewer, InstanceList } from '../instance-viewer'
import { WorkflowInstance, InstanceStatus, NodeStatus, NodeExecutionResult } from '@/types/workflow'

const result = (patch: Partial<NodeExecutionResult> = {}): NodeExecutionResult => ({
  nodeId: 'node-a', status: NodeStatus.SUCCESS, startTime: '2026-01-01T00:00:00Z',
  duration: 120, input: { in: 1 }, output: { out: 2 }, ...patch,
})

const instance = (patch: Partial<WorkflowInstance> = {}): WorkflowInstance => ({
  id: 'inst-1', workflowId: 'wf-1', workflowVersion: 1, status: InstanceStatus.RUNNING,
  progress: { total: 3, completed: 1, failed: 0, percentage: 33 },
  nodeResults: new Map([['node-a', result()]]),
  data: {},
  metadata: { startedAt: '2026-01-01T00:00:00Z', triggeredBy: 'u1', triggerType: 'manual' },
  ...patch,
} as WorkflowInstance)

describe('InstanceViewer status rendering', () => {
  it.each([
    [InstanceStatus.PENDING, '待运行', 'bg-gray-400'],
    [InstanceStatus.RUNNING, '运行中', 'bg-blue-500'],
    [InstanceStatus.COMPLETED, '已完成', 'bg-green-500'],
    [InstanceStatus.FAILED, '失败', 'bg-red-500'],
    [InstanceStatus.CANCELLED, '已取消', 'bg-gray-500'],
  ] as const)('status %s shows text %s', (status, text) => {
    const { container } = render(<InstanceViewer instance={instance({ status })} />)
    expect(screen.getByText(text)).toBeTruthy()
    expect(screen.getByText('inst-1')).toBeTruthy()
    expect(container.querySelector('.rounded-full')).toBeTruthy()
  })

  it('progress text and bar width reflect progress; failed bar is red', () => {
    const { container } = render(<InstanceViewer instance={instance({ progress: { total: 4, completed: 3, failed: 1, percentage: 75 } })} />)
    expect(screen.getByText('3/4 节点')).toBeTruthy()
    const bar = container.querySelector('div[style*="width"]') as HTMLElement
    expect(bar.style.width).toBe('75%')
    expect(bar.className).toContain('bg-blue-500')
    const { container: c2 } = render(<InstanceViewer instance={instance({ status: InstanceStatus.FAILED })} />)
    expect((c2.querySelector('div[style*="width"]') as HTMLElement).className).toContain('bg-red-500')
  })

  it('running shows 取消 button calling onCancel; hidden otherwise or without handler', () => {
    const onCancel = vi.fn(), onRetry = vi.fn()
    render(<InstanceViewer instance={instance()} onCancel={onCancel} onRetry={onRetry} />)
    fireEvent.click(screen.getByText('取消'))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('重试')).toBeNull()
  })

  it('failed shows 重试 calling onRetry and no 取消', () => {
    const onCancel = vi.fn(), onRetry = vi.fn()
    render(<InstanceViewer instance={instance({ status: InstanceStatus.FAILED })} onCancel={onCancel} onRetry={onRetry} />)
    fireEvent.click(screen.getByText('重试'))
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('取消')).toBeNull()
  })

  it('completed/pending show neither action button', () => {
    const { container, rerender } = render(<InstanceViewer instance={instance({ status: InstanceStatus.COMPLETED })} onCancel={vi.fn()} onRetry={vi.fn()} />)
    expect(container.textContent).not.toContain('取消'); expect(container.textContent).not.toContain('重试')
    rerender(<InstanceViewer instance={instance({ status: InstanceStatus.PENDING })} onCancel={vi.fn()} onRetry={vi.fn()} />)
    expect(container.textContent).not.toContain('取消')
  })

  it('node execution item expand/collapse shows input/output JSON', () => {
    render(<InstanceViewer instance={instance()} />)
    expect(screen.queryByText('输入')).toBeNull()
    fireEvent.click(screen.getByText('node-a').closest('button')!)
    expect(screen.getByText('输入')).toBeTruthy()
    expect(screen.getByText('输出')).toBeTruthy()
    expect(screen.getByText(/"in": 1/)).toBeTruthy()
    expect(screen.getByText(/"out": 2/)).toBeTruthy()
    expect(screen.getByText('120 ms')).toBeTruthy()
    fireEvent.click(screen.getByText('node-a').closest('button')!)
    expect(screen.queryByText('输入')).toBeNull()
  })

  it('failed node result expands to show error message', () => {
    const failed = result({ nodeId: 'node-b', status: NodeStatus.FAILED, error: { code: 'E1', message: 'boom happened' } })
    render(<InstanceViewer instance={instance({ nodeResults: new Map([['node-b', failed]]) })} />)
    fireEvent.click(screen.getByText('node-b').closest('button')!)
    expect(screen.getByText('boom happened')).toBeTruthy()
  })

  it('empty nodeResults renders header with no items', () => {
    render(<InstanceViewer instance={instance({ nodeResults: new Map() })} />)
    expect(screen.getByText('节点执行状态')).toBeTruthy()
  })

  it('time info: endedAt and duration shown only when present; instance error block shown', () => {
    const { rerender } = render(<InstanceViewer instance={instance()} />)
    expect(screen.getByText('开始时间')).toBeTruthy()
    expect(screen.queryByText('结束时间')).toBeNull()
    expect(screen.queryByText('运行时长')).toBeNull()
    rerender(<InstanceViewer instance={instance({
      metadata: { startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T00:01:00Z', duration: 60000, triggeredBy: 'u', triggerType: 'manual' },
      error: { code: 'X', message: 'kaboom', nodeId: 'node-a' },
    })} />)
    expect(screen.getByText('结束时间')).toBeTruthy()
    expect(screen.getByText('60000 ms')).toBeTruthy()
    expect(screen.getByText('kaboom')).toBeTruthy()
    expect(screen.getByText('节点: node-a')).toBeTruthy()
  })
})

describe('InstanceList', () => {
  it('empty list shows 暂无运行记录', () => {
    render(<InstanceList instances={[]} />)
    expect(screen.getByText('暂无运行记录')).toBeTruthy()
  })

  it('renders items with status text & percentage; click calls onSelect(id)', () => {
    const onSelect = vi.fn()
    render(<InstanceList instances={[instance({ id: 'i-a' }), instance({ id: 'i-b', status: InstanceStatus.COMPLETED, progress: { total: 2, completed: 2, failed: 0, percentage: 100 } })]} onSelect={onSelect} />)
    expect(screen.getByText('i-a')).toBeTruthy(); expect(screen.getByText('i-b')).toBeTruthy()
    expect(screen.getAllByText('运行中').length).toBeGreaterThan(0)
    expect(screen.getByText('已完成')).toBeTruthy()
    expect(screen.getByText('100%')).toBeTruthy()
    fireEvent.click(screen.getByText('i-b'))
    expect(onSelect).toHaveBeenCalledWith('i-b')
  })

  it('selected item highlighted with border-blue-300 bg-blue-50', () => {
    const { container } = render(<InstanceList instances={[instance({ id: 'i-a' }), instance({ id: 'i-b' })]} selectedId="i-b" />)
    const btns = container.querySelectorAll('button')
    expect(btns[1].className).toContain('border-blue-300')
    expect(btns[1].className).toContain('bg-blue-50')
    expect(btns[0].className).not.toContain('border-blue-300')
  })

  it('click without onSelect does not throw', () => {
    render(<InstanceList instances={[instance({ id: 'i-a' })]} />)
    expect(() => fireEvent.click(screen.getByText('i-a'))).not.toThrow()
  })
})
