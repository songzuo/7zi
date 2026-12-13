/**
 * RealTimeStream 组件单元测试
 *
 * 覆盖：渲染契约（标题 / 连接状态 / 等待数据空态）、定时器推送事件后渲染事件条目、
 *       事件上限 20 条、RealTimeIndicator 计数。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import { RealTimeStream, RealTimeIndicator } from '../RealTimeStream'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('RealTimeStream', () => {
  it('渲染标题、已连接徽标与「等待数据...」空态', () => {
    render(<RealTimeStream />)

    expect(screen.getByText('实时数据流')).toBeInTheDocument()
    expect(screen.getByText('已连接')).toBeInTheDocument()
    expect(screen.getByText('等待数据...')).toBeInTheDocument()
  })

  it('定时器触发后渲染事件条目（消息 + 类型徽标）', async () => {
    render(<RealTimeStream />)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })

    // 事件内容为内置随机文案池之一
    const messages = [
      '工作流执行完成',
      '任务分配成功',
      '节点执行超时',
      '系统资源警告',
      'API 响应时间异常',
      '数据同步完成',
      '缓存更新成功',
      'WebSocket 连接重连',
    ]
    const types = ['workflow', 'task', 'node', 'system']
    expect(messages.some(m => screen.queryByText(m) !== null)).toBe(true)
    expect(types.some(t => screen.queryByText(t) !== null)).toBe(true)
    expect(screen.queryByText('等待数据...')).not.toBeInTheDocument()
  })

  it('事件列表上限为 20 条', async () => {
    const { container } = render(<RealTimeStream />)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000 * 25)
    })

    const items = container.querySelectorAll('.flex.items-start.space-x-3.p-2')
    expect(items.length).toBeGreaterThan(0)
    expect(items.length).toBeLessThanOrEqual(20)
  })

  it('className 透传到根节点', () => {
    const { container } = render(<RealTimeStream className="stream-custom" />)
    expect(container.querySelector('.stream-custom')).not.toBeNull()
  })
})

describe('RealTimeIndicator', () => {
  it('初始展示 0 事件', () => {
    render(<RealTimeIndicator />)
    expect(screen.getByText('0 事件')).toBeInTheDocument()
  })

  it('定时器触发后事件计数递增', async () => {
    render(<RealTimeIndicator />)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })

    expect(screen.getByText('1 事件')).toBeInTheDocument()
  })
})
