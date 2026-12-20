/**
 * @fileoverview 导出进度跟踪器状态机边界/回归测试
 * @description 覆盖 src/lib/export/progress/export-progress.ts 的状态机边界：
 *              - start() → preparing → 后续阶段的完整流转
 *              - 终态互斥：complete/fail/cancel 之后再调另一个终态
 *              - 终态之后 setStage / updateStageProgress 的行为
 *              - 历史记录条目内容与上限
 *              - minProgressDelta=0 / updateIntervalMs 的实际作用
 *              - ExportProgressManager 的清理与 maxTrackers 边界
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  ExportProgressTracker,
  ExportProgressManager,
  type ExportProgressDetail,
} from '../export-progress'

describe('export/progress — 状态机边界', () => {
  let tracker: ExportProgressTracker

  beforeEach(() => {
    tracker = new ExportProgressTracker({ exportId: 'exp-1', totalRecords: 100 })
  })

  afterEach(() => {
    tracker.removeAllListeners()
  })

  describe('阶段流转', () => {
    it('start() 应把阶段置为 preparing 并把状态置为 running', () => {
      tracker.start()
      expect(tracker.getStatus()).toBe('running')
      expect(tracker.getProgress().stage).toBe('preparing')
      expect(tracker.getProgress().stageDescription).toBe('Preparing data...')
    })

    it('preparing → processing → packaging → completed 的完整流转应按序记录历史', () => {
      tracker.start()
      tracker.setStage('preparing')
      tracker.setStage('exporting')
      tracker.setStage('compressing')
      tracker.complete()

      const stages = tracker.getHistory().map(h => h.stage)
      expect(stages).toEqual([
        'initializing',
        'preparing',
        'exporting',
        'compressing',
        'completed',
      ])
    })

    it('每个阶段的描述文案都应与阶段对应', () => {
      tracker.setStage('fetching')
      expect(tracker.getProgress().stageDescription).toBe('Fetching data from source...')
      tracker.setStage('filtering')
      expect(tracker.getProgress().stageDescription).toBe('Applying filters...')
      tracker.setStage('transforming')
      expect(tracker.getProgress().stageDescription).toBe('Transforming data...')
      tracker.setStage('writing')
      expect(tracker.getProgress().stageDescription).toBe('Writing to disk...')
      tracker.setStage('uploading')
      expect(tracker.getProgress().stageDescription).toBe('Uploading to storage...')
    })

    it('setStage 应把 stageProgress 重置为 0', () => {
      tracker.updateStageProgress(80)
      expect(tracker.getProgress().stageProgress).toBe(80)
      tracker.setStage('exporting')
      expect(tracker.getProgress().stageProgress).toBe(0)
    })

    it('setStage 连续切换应每次都触发 stageChange', () => {
      const spy = vi.fn()
      tracker.on('stageChange', spy)
      tracker.setStage('fetching')
      tracker.setStage('filtering')
      tracker.setStage('exporting')
      expect(spy).toHaveBeenCalledTimes(3)
      expect(spy.mock.calls[2][0].previousStage).toBe('filtering')
      expect(spy.mock.calls[2][0].currentStage).toBe('exporting')
    })
  })

  describe('终态互斥', () => {
    it('complete() 之后再 fail() 应把状态改为 failed（记录实际行为）', () => {
      // 注意：fail() 会 emit('error')，EventEmitter 在没有 'error' 监听器时
      // 会抛出未捕获异常，因此这里必须挂一个监听器（生产缺陷见报告）。
      tracker.on('error', () => {})
      tracker.complete()
      expect(tracker.getStatus()).toBe('completed')
      tracker.fail('事后失败')
      expect(tracker.getStatus()).toBe('failed')
      const stages = tracker.getHistory().map(h => h.stage)
      expect(stages[stages.length - 1]).toBe('failed')
    })

    it('fail() 之后再 complete() 应把状态改为 completed（记录实际行为）', () => {
      tracker.on('error', () => {})
      tracker.fail('先失败')
      expect(tracker.getStatus()).toBe('failed')
      tracker.complete()
      expect(tracker.getStatus()).toBe('completed')
    })

    it('cancel() 之后 complete() 应把状态改为 completed（记录实际行为）', () => {
      tracker.cancel()
      expect(tracker.getStatus()).toBe('cancelled')
      tracker.complete()
      expect(tracker.getStatus()).toBe('completed')
    })

    it('cancel() 之后 fail() 应把状态改为 failed（记录实际行为）', () => {
      tracker.on('error', () => {})
      tracker.cancel()
      tracker.fail('取消后又出错')
      expect(tracker.getStatus()).toBe('failed')
      expect(tracker.getHistory()[tracker.getHistory().length - 1].message).toBe('取消后又出错')
    })

    it('complete() 会把 processedRecords 补齐到 totalRecords', () => {
      tracker.updateProcessedRecords(30)
      tracker.complete()
      expect(tracker.getProgress().processedRecords).toBe(100)
    })

    it('fail() 在没有 error 监听器时会抛出未捕获异常（生产缺陷，见报告）', () => {
      // EventEmitter 语义：emit('error') 在无监听器时抛错。
      // 生产代码 fail() 内部无条件 emit('error')，调用方必须自己先挂监听器，
      // 否则导出失败会变成未捕获异常而不是被捕获的失败态。
      const t = new ExportProgressTracker({ exportId: 'no-listener', totalRecords: 10 })
      expect(() => t.fail('boom')).toThrow()
      // 抛错后状态仍然被置为 failed
      expect(t.getStatus()).toBe('failed')
      t.removeAllListeners()
    })

    it('fail() 不会补齐 processedRecords（记录实际行为）', () => {
      tracker.on('error', () => {})
      tracker.updateProcessedRecords(30)
      tracker.fail('炸了')
      expect(tracker.getProgress().processedRecords).toBe(30)
    })

    it('cancel() 不会补齐 processedRecords（记录实际行为）', () => {
      tracker.updateProcessedRecords(30)
      tracker.cancel()
      expect(tracker.getProgress().processedRecords).toBe(30)
    })

    it('终态后 setStage 仍会改变阶段（记录实际行为）', () => {
      tracker.complete()
      tracker.setStage('exporting')
      expect(tracker.getProgress().stage).toBe('exporting')
    })
  })

  describe('历史记录', () => {
    it('历史条目应包含时间戳、进度、阶段与消息', () => {
      tracker.start()
      const entry = tracker.getHistory()[0]
      expect(entry.stage).toBe('initializing')
      expect(entry.message).toBe('Export started')
      expect(entry.progress).toBe(0)
      expect(Number.isNaN(Date.parse(entry.timestamp))).toBe(false)
    })

    it('超过 100 条时应丢弃最旧的条目（保留最后 100 条）', () => {
      for (let i = 0; i < 120; i++) {
        tracker.setStage('fetching')
      }
      const history = tracker.getHistory()
      expect(history).toHaveLength(100)
      // 保留的是最后 100 条
      expect(history[99].stage).toBe('fetching')
    })

    it('fail() 的错误文本应原样写入历史消息', () => {
      tracker.on('error', () => {})
      tracker.fail('SQLITE_BUSY: database is locked')
      expect(tracker.getHistory()[tracker.getHistory().length - 1].message).toBe(
        'SQLITE_BUSY: database is locked'
      )
    })
  })

  describe('minProgressDelta / updateIntervalMs', () => {
    it('minProgressDelta=0 时微小进度变化也应触发 progress 事件', () => {
      const t = new ExportProgressTracker({
        exportId: 'd0',
        totalRecords: 100,
        minProgressDelta: 0,
      })
      const spy = vi.fn()
      t.on('progress', spy)
      t.updateStageProgress(1)
      expect(spy).toHaveBeenCalled()
      t.removeAllListeners()
    })

    it('minProgressDelta=100 时 50% 的变化不应触发 progress 事件', () => {
      const t = new ExportProgressTracker({
        exportId: 'd100',
        totalRecords: 100,
        minProgressDelta: 100,
      })
      const spy = vi.fn()
      t.on('progress', spy)
      t.updateProcessedRecords(50) // 35%
      expect(spy).not.toHaveBeenCalled()
      t.removeAllListeners()
    })
  })

  describe('进度数值边界', () => {
    it('总体进度不应超过 100', () => {
      tracker.updateProcessedRecords(100)
      tracker.updateStageProgress(100)
      expect(tracker.getProgress().overallProgress).toBe(100)
    })

    it('多项目模式下 currentItemIndex 越界不应让进度超过 100', () => {
      const multi = new ExportProgressTracker({
        exportId: 'm',
        totalRecords: 10,
        totalItems: 2,
      })
      multi.setCurrentItem('item', 99)
      const p = multi.getProgress()
      expect(p.overallProgress).toBeLessThanOrEqual(100)
      expect(p.overallProgress).toBeGreaterThanOrEqual(0)
      multi.removeAllListeners()
    })

    it('totalRecords=0 且无阶段进度时总体进度应为 0', () => {
      const empty = new ExportProgressTracker({ exportId: 'z', totalRecords: 0 })
      expect(empty.getProgress().overallProgress).toBe(0)
      empty.removeAllListeners()
    })
  })
})

describe('export/progress — 管理器边界', () => {
  let manager: ExportProgressManager

  beforeEach(() => {
    manager = new ExportProgressManager()
  })

  afterEach(() => {
    manager.close()
  })

  it('同一 exportId 重复 createTracker 应覆盖旧跟踪器', () => {
    const first = manager.createTracker({ exportId: 'dup', totalRecords: 10 })
    const second = manager.createTracker({ exportId: 'dup', totalRecords: 20 })
    expect(manager.getTracker('dup')).toBe(second)
    expect(first).not.toBe(second)
    expect(manager.getAllTrackers()).toHaveLength(1)
  })

  it('已完成的跟踪器应被定时清理掉（maxTrackers 触发）', () => {
    // 先填满 100 个终态跟踪器
    for (let i = 0; i < 100; i++) {
      const t = manager.createTracker({ exportId: `old-${i}`, totalRecords: 1 })
      t.complete()
    }
    expect(manager.getAllTrackers()).toHaveLength(100)

    // 第 101 个触发 cleanup()，清掉已完成的旧跟踪器
    manager.createTracker({ exportId: 'new', totalRecords: 1 })
    const ids = manager.getAllTrackers().map(t => t.getProgress().exportId)
    expect(ids).toContain('new')
    expect(ids).not.toContain('old-0')
  })

  it('运行中的跟踪器不应被清理', () => {
    for (let i = 0; i < 100; i++) {
      manager.createTracker({ exportId: `live-${i}`, totalRecords: 1 }).start()
    }
    manager.createTracker({ exportId: 'new2', totalRecords: 1 })
    const ids = manager.getAllTrackers().map(t => t.getProgress().exportId)
    expect(ids).toContain('live-0')
  })

  it('removeTracker 应移除其绑定监听器并停止通知', () => {
    const spy = vi.fn()
    manager.addProgressListener({ callback: spy, filter: { exportIds: ['rm'] } })
    const t = manager.createTracker({ exportId: 'rm', totalRecords: 10 })
    t.updateProcessedRecords(5)
    const before = spy.mock.calls.length
    expect(before).toBeGreaterThan(0)

    manager.removeTracker('rm')
    t.updateProcessedRecords(8)
    expect(spy.mock.calls.length).toBe(before)
  })

  it('removeTracker 应连带删除绑定该 exportId 的监听器（再删返回 false）', () => {
    const id = manager.addProgressListener({ callback: vi.fn(), filter: { exportIds: ['rm2'] } })
    manager.createTracker({ exportId: 'rm2', totalRecords: 10 })
    manager.removeTracker('rm2')
    expect(manager.removeProgressListener(id)).toBe(false)
  })

  it('监听器抛出异常时其它监听器仍应收到通知', () => {
    const bad = vi.fn(() => {
      throw new Error('boom')
    })
    const good = vi.fn()
    manager.addProgressListener({ callback: bad })
    manager.addProgressListener({ callback: good })
    const t = manager.createTracker({ exportId: 'iso', totalRecords: 100 })
    expect(() => t.updateProcessedRecords(50)).not.toThrow()
    expect(good).toHaveBeenCalled()
  })

  it('manager 应把跟踪器的进度转发为统一结构的快照', () => {
    manager.createTracker({ exportId: 'fwd', totalRecords: 100 })
    const t = manager.getTracker('fwd')!
    t.updateProcessedRecords(50)
    const p = manager.getProgress('fwd') as ExportProgressDetail
    expect(p.exportId).toBe('fwd')
    expect(p.processedRecords).toBe(50)
    expect(p.totalRecords).toBe(100)
  })
})
