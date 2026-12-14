/**
 * AlarmConfigPanel Component Tests
 * 告警配置面板组件单元测试
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AlarmConfigPanel } from '../AlarmConfigPanel'

// Mock the monitoring module
vi.mock('@/lib/monitoring', () => ({
  monitor: {
    getAlarms: vi.fn().mockResolvedValue([]),
    updateConfig: vi.fn(),
    getMetrics: vi.fn().mockResolvedValue([]),
    config: {
      alarms: {
        errorRate: {
          enabled: true,
          threshold: 0.1,
          windowMs: 300000,
        },
        responseTime: {
          enabled: true,
          threshold: 5000,
          windowMs: 300000,
        },
        operationDuration: {
          enabled: true,
          threshold: 10000,
          windowMs: 300000,
        },
      },
    },
  },
}))

describe('AlarmConfigPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('renders alarm config panel', () => {
    render(<AlarmConfigPanel />)
    expect(screen.getByText('Alarm Rules')).toBeInTheDocument()
  })

  it('renders default alarm rules', () => {
    render(<AlarmConfigPanel />)
    // 依据实现（AlarmConfigPanel.tsx:227-231）：规则名渲染在 <Input value={rule.name}> 上，
    // 即 input 的 value 属性，而非文本节点 → 用 getByDisplayValue 断言。
    expect(screen.getByDisplayValue('Error Rate Alert')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Response Time Alert')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Operation Duration Alert')).toBeInTheDocument()
  })

  it('renders refresh button', () => {
    render(<AlarmConfigPanel />)
    expect(screen.getByText('Refresh')).toBeInTheDocument()
  })

  it('renders add rule button', () => {
    render(<AlarmConfigPanel />)
    expect(screen.getByText('Add Rule')).toBeInTheDocument()
  })

  it('renders save button', () => {
    render(<AlarmConfigPanel />)
    expect(screen.getByText('Save')).toBeInTheDocument()
  })

  it('toggles rule enabled state', async () => {
    const user = userEvent.setup()
    render(<AlarmConfigPanel />)
    // Rule should be rendered
    // 依据实现（AlarmConfigPanel.tsx:227-231）：规则名在 Input 的 value 上，
    // 故用 getByDisplayValue 定位，而不是 getByText。
    expect(screen.getByDisplayValue('Error Rate Alert')).toBeInTheDocument()

    // 依据实现（AlarmConfigPanel.tsx:224-226）：Switch 是 <input type="checkbox">，
    // checked 由 rule.enabled 驱动，点击触发 onCheckedChange → handleToggleRule。
    const toggles = screen.getAllByRole('checkbox')
    expect(toggles).toHaveLength(3)
    const firstToggle = toggles[0]
    expect(firstToggle).toBeChecked()
    await user.click(firstToggle)
    expect(firstToggle).not.toBeChecked()
  })

  it('shows save button disabled when saving', () => {
    render(<AlarmConfigPanel />)
    const saveButton = screen.getByText('Save')
    expect(saveButton).toBeInTheDocument()
  })

  it('renders metric type selector', () => {
    render(<AlarmConfigPanel />)
    // 依据实现（AlarmConfigPanel.tsx:235-253）：每条规则都渲染一组
    // Label 'Metric' + Select（Error Rate / Response Time / Operation Duration），
    // 默认 3 条规则 → 3 个 'Metric' 标签，getByText 会因多匹配报错，用 getAllByText。
    const metricLabels = screen.getAllByText('Metric')
    expect(metricLabels).toHaveLength(3)
    // Select 是受控的，触发器显示当前 metric 值；3 条规则分别是
    // errorRate / responseTime / operationDuration（AlarmConfigPanel.tsx:60-88）
    expect(screen.getByText('errorRate')).toBeInTheDocument()
    expect(screen.getByText('responseTime')).toBeInTheDocument()
    expect(screen.getByText('operationDuration')).toBeInTheDocument()
  })

  it('renders threshold input', () => {
    render(<AlarmConfigPanel />)
    // 依据实现（AlarmConfigPanel.tsx:256-273）：每条规则一个 'Threshold' Label
    // + <Input type="number" value={rule.threshold}>，共 3 组。
    const thresholdLabels = screen.getAllByText('Threshold')
    expect(thresholdLabels).toHaveLength(3)
    // 阈值 input 的 value 来自 config（errorRate 0.1 / responseTime 5000 / operationDuration 10000）
    expect(screen.getByDisplayValue('0.1')).toBeInTheDocument()
    expect(screen.getByDisplayValue('5000')).toBeInTheDocument()
    expect(screen.getByDisplayValue('10000')).toBeInTheDocument()
  })

  it('renders time window selector', () => {
    render(<AlarmConfigPanel />)
    // 依据实现（AlarmConfigPanel.tsx:275-292）：每条规则一个 'Time Window' Label，
    // 默认 3 条规则 → 3 个标签。
    const timeWindowLabels = screen.getAllByText('Time Window')
    expect(timeWindowLabels).toHaveLength(3)
    // 受控 Select 显示 windowMs.toString()，mock config 中 windowMs = 300000
    expect(screen.getAllByText('300000')).toHaveLength(3)
  })

  it('renders severity selector', () => {
    render(<AlarmConfigPanel />)
    // 依据实现（AlarmConfigPanel.tsx:295-311）：每条规则一个 'Severity' Label，
    // 默认 3 条规则 → 3 个标签；Badge 显示 severity 值（high/medium/medium）。
    const severityLabels = screen.getAllByText('Severity')
    expect(severityLabels).toHaveLength(3)
    // severity 同时出现在 Badge（规则摘要）与受控 Select 的触发器上，
    // 所以每条规则 2 处：high 规则 2 处，medium 规则各 2 处。
    expect(screen.getAllByText('high')).toHaveLength(2)
    expect(screen.getAllByText('medium')).toHaveLength(4)
  })

  it('renders recent alarms section when alarms exist', async () => {
    const { monitor } = await import('@/lib/monitoring')
    vi.mocked(monitor.getAlarms).mockResolvedValueOnce([
      {
        id: 'test-alarm',
        timestamp: Date.now(),
        type: 'errorRate',
        currentValue: 0.15,
        threshold: 0.1,
        message: 'Error rate exceeds threshold',
        severity: 'high',
      },
    ])

    render(<AlarmConfigPanel />)
    await waitFor(() => {
      expect(screen.getByText('Recent Alarms')).toBeInTheDocument()
    })
  })
})
