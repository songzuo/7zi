/**
 * @fileoverview T782 — NotificationFilter 专属覆盖
 * 真实源码：props={filter:{type?,priority?}, onChange}；type/priority 双 select，
 * 'all'→undefined、清除→{}、有任一筛选时才显示「清除筛选」。筛选派生=受控 value。
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { NotificationFilter } from '@/components/NotificationCenter/NotificationFilter'
import { NotificationType, NotificationPriority } from '@/types/notifications'

const selects = (c: HTMLElement) => Array.from(c.querySelectorAll('select')) as HTMLSelectElement[]
const opts = (s: HTMLSelectElement) => Array.from(s.options).map(o => [o.value, o.textContent])

describe('T782 NotificationFilter', () => {
  it('空筛选：两 select 值=all 且无清除按钮', () => { const { container } = render(<NotificationFilter filter={{}} onChange={vi.fn()} />); expect(selects(container).map(s => s.value)).toEqual(['all', 'all']); expect(screen.queryByText('清除筛选')).toBeNull() })
  it('类型选项顺序与中文标签完整派生（all+11 类型）', () => { const { container } = render(<NotificationFilter filter={{}} onChange={vi.fn()} />); expect(opts(selects(container)[0])).toEqual([['all', '所有类型'], ['task_assigned', '任务分配'], ['task_updated', '任务更新'], ['task_completed', '任务完成'], ['task_overdue', '任务逾期'], ['meeting_reminder', '会议提醒'], ['meeting_started', '会议开始'], ['meeting_canceled', '会议取消'], ['system_announcement', '系统公告'], ['user_mention', '@提及'], ['project_update', '项目更新'], ['report_ready', '报告就绪']]) })
  it('优先级选项顺序与标签（all+4）', () => { const { container } = render(<NotificationFilter filter={{}} onChange={vi.fn()} />); expect(opts(selects(container)[1])).toEqual([['all', '所有优先级'], ['low', '低'], ['normal', '普通'], ['high', '重要'], ['urgent', '紧急']]) })
  it('受控派生：filter.type 命中时 select 值同步', () => { const { container } = render(<NotificationFilter filter={{ type: NotificationType.TASK_OVERDUE }} onChange={vi.fn()} />); expect(selects(container)[0].value).toBe('task_overdue') })
  it('受控派生：filter.priority 命中时 select 值同步', () => { const { container } = render(<NotificationFilter filter={{ priority: NotificationPriority.URGENT }} onChange={vi.fn()} />); expect(selects(container)[1].value).toBe('urgent') })
  it('改类型回调 payload：{type:新值} 且不带 priority 键', () => { const onChange = vi.fn(); const { container } = render(<NotificationFilter filter={{}} onChange={onChange} />); fireEvent.change(selects(container)[0], { target: { value: 'meeting_started' } }); expect(onChange).toHaveBeenCalledTimes(1); expect(onChange.mock.calls[0][0]).toEqual({ type: 'meeting_started' }) })
  it('改优先级回调 payload 保留既有 type（spread 派生）', () => { const onChange = vi.fn(); const { container } = render(<NotificationFilter filter={{ type: NotificationType.USER_MENTION }} onChange={onChange} />); fireEvent.change(selects(container)[1], { target: { value: 'high' } }); expect(onChange.mock.calls[0][0]).toEqual({ type: 'user_mention', priority: 'high' }) })
  it('改类型回调保留既有 priority', () => { const onChange = vi.fn(); const { container } = render(<NotificationFilter filter={{ priority: NotificationPriority.LOW }} onChange={onChange} />); fireEvent.change(selects(container)[0], { target: { value: 'report_ready' } }); expect(onChange.mock.calls[0][0]).toEqual({ priority: 'low', type: 'report_ready' }) })
  it('选 all 类型 → type=undefined 但保留 priority', () => { const onChange = vi.fn(); const { container } = render(<NotificationFilter filter={{ type: NotificationType.TASK_ASSIGNED, priority: NotificationPriority.NORMAL }} onChange={onChange} />); fireEvent.change(selects(container)[0], { target: { value: 'all' } }); const p = onChange.mock.calls[0][0]; expect(p.priority).toBe('normal'); expect(p.type).toBeUndefined() })
  it('选 all 优先级 → priority=undefined', () => { const onChange = vi.fn(); const { container } = render(<NotificationFilter filter={{ priority: NotificationPriority.HIGH }} onChange={onChange} />); fireEvent.change(selects(container)[1], { target: { value: 'all' } }); expect(onChange.mock.calls[0][0].priority).toBeUndefined() })
  it('仅 priority 有值时显示清除按钮', () => { render(<NotificationFilter filter={{ priority: NotificationPriority.NORMAL }} onChange={vi.fn()} />); expect(screen.getByText('清除筛选')).toBeTruthy() })
  it('仅 type 有值时显示清除按钮', () => { render(<NotificationFilter filter={{ type: NotificationType.PROJECT_UPDATE }} onChange={vi.fn()} />); expect(screen.getByText('清除筛选')).toBeTruthy() })
  it('点清除筛选回调 payload 精确为 {}（全重置）', () => { const onChange = vi.fn(); render(<NotificationFilter filter={{ type: NotificationType.TASK_COMPLETED, priority: NotificationPriority.URGENT }} onChange={onChange} />); fireEvent.click(screen.getByText('清除筛选')); expect(onChange).toHaveBeenCalledTimes(1); expect(onChange.mock.calls[0][0]).toEqual({}) })
  it('无筛选时无清除按钮、不会误触发 onChange', () => { const onChange = vi.fn(); render(<NotificationFilter filter={{}} onChange={onChange} />); expect(screen.queryByText('清除筛选')).toBeNull(); expect(onChange).not.toHaveBeenCalled() })
  it('连续回调序列：type→priority→all-type 的 payload 链', () => { const calls: unknown[] = []; const onChange = vi.fn((f: unknown) => calls.push(f)); const { container } = render(<NotificationFilter filter={{}} onChange={onChange} />); const [t, p] = selects(container); fireEvent.change(t, { target: { value: 'system_announcement' } }); fireEvent.change(p, { target: { value: 'urgent' } }); fireEvent.change(t, { target: { value: 'all' } }); expect(calls).toEqual([{ type: 'system_announcement' }, { priority: 'urgent' }, { type: undefined }]) }) })
