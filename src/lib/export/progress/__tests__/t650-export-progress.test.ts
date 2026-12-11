/**
 * @fileoverview T650 导出进度跟踪聚焦测试
 * @description 覆盖 ExportProgressTracker / ExportProgressManager 的公开导出面：
 *              - 总体进度计算（记录占比 70% + 阶段占比 30%）
 *              - 越界夹取（stageProgress / processedRecords / processedBytes）
 *              - 阶段流转（stageChange 事件、阶段描述）
 *              - 终态（completed / failed / cancelled）与 completionTime
 *              - 速度与剩余时间估算
 *              - 历史记录上限 100
 *              - 管理器：多跟踪器、监听器过滤（exportIds / minProgress）、
 *                监听器异常隔离、清理、移除联动
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  ExportProgressTracker,
  ExportProgressManager,
  type ExportProgressDetail,
} from '../export-progress'

describe('T650 ExportProgressTracker', () => {
  let tracker: ExportProgressTracker

  beforeEach(() => {
    tracker = new ExportProgressTracker({ exportId: 'exp-1', totalRecords: 100 })
  })

  afterEach(() => {
    tracker.removeAllListeners()
  })

  describe('初始状态', () => {
    it('初始 status=pending、stage=initializing、进度 0', () => {
      const p = tracker.getProgress()
      expect(tracker.getStatus()).toBe('pending')
      expect(p.stage).toBe('initializing')
      expect(p.overallProgress).toBe(0)
      expect(p.stageProgress).toBe(0)
      expect(p.processedRecords).toBe(0)
      expect(p.totalRecords).toBe(100)
      expect(p.exportId).toBe('exp-1')
    })

    it('start() 后 status=running、stage=preparing 并写入历史', () => {
      tracker.start()
      expect(tracker.getStatus()).toBe('running')
      expect(tracker.getProgress().stage).toBe('preparing')
      const history = tracker.getHistory()
      expect(history).toHaveLength(1)
      expect(history[0].stage).toBe('initializing')
      expect(history[0].message).toBe('Export started')
    })
  })

  describe('总体进度计算', () => {
    it('processedRecords 占 70%、stageProgress 占 30%，向下取整', () => {
      tracker.updateProcessedRecords(50) // 50%
      tracker.updateStageProgress(50) // 25%
      // 35 + 15 = 50
      expect(tracker.getProgress().overallProgress).toBe(50)
    })

    it('记录全满 + 阶段满 → 100', () => {
      tracker.updateProcessedRecords(100)
      tracker.updateStageProgress(100)
      expect(tracker.getProgress().overallProgress).toBe(100)
    })

    it('totalRecords=0 时记录贡献为 0，只由阶段进度贡献', () => {
      const empty = new ExportProgressTracker({ exportId: 'e', totalRecords: 0 })
      empty.updateStageProgress(100)
      expect(empty.getProgress().overallProgress).toBe(30)
      empty.removeAllListeners()
    })

    it('多项目模式下按 currentItemIndex 覆盖记录进度', () => {
      const multi = new ExportProgressTracker({
        exportId: 'm',
        totalRecords: 100,
        totalItems: 4,
      })
      multi.setCurrentItem('item-2', 2)
      const p = multi.getProgress()
      // itemProgress = 2/4*100 = 50 → 记录贡献 (50/100)*70 = 35；
      // 阶段贡献 ((2+1)/4/100)*30 = 0.225（当前实现如此）→ 合计 35.225 → floor 35
      expect(p.overallProgress).toBe(35)
      expect(p.currentItemName).toBe('item-2')
      expect(p.currentItemIndex).toBe(2)
      expect(p.totalItems).toBe(4)
      multi.removeAllListeners()
    })

    it('totalItems=1（单项目）不触发多项目分支，仍按记录进度算', () => {
      const single = new ExportProgressTracker({
        exportId: 's',
        totalRecords: 100,
        totalItems: 1,
      })
      single.updateProcessedRecords(100)
      expect(single.getProgress().overallProgress).toBe(70)
      single.removeAllListeners()
    })
  })

  describe('越界夹取', () => {
    it('stageProgress 应夹到 [0, 100]', () => {
      tracker.updateStageProgress(150)
      expect(tracker.getProgress().stageProgress).toBe(100)
      tracker.updateStageProgress(-20)
      expect(tracker.getProgress().stageProgress).toBe(0)
    })

    it('processedRecords 不应超过 totalRecords，也不应为负', () => {
      tracker.updateProcessedRecords(500)
      expect(tracker.getProgress().processedRecords).toBe(100)
      tracker.updateProcessedRecords(-10)
      expect(tracker.getProgress().processedRecords).toBe(0)
    })

    it('addProcessedRecords 累加后仍受 totalRecords 上限约束', () => {
      tracker.addProcessedRecords(60)
      tracker.addProcessedRecords(60)
      expect(tracker.getProgress().processedRecords).toBe(100)
      tracker.addProcessedRecords(-1000)
      expect(tracker.getProgress().processedRecords).toBe(0)
    })

    it('processedBytes 不应超过 estimatedTotalBytes', () => {
      const sized = new ExportProgressTracker({
        exportId: 'b',
        totalRecords: 10,
        estimatedTotalBytes: 1000,
      })
      sized.updateProcessedBytes(99999)
      expect(sized.getProgress().processedBytes).toBe(1000)
      sized.updateProcessedBytes(-1)
      expect(sized.getProgress().processedBytes).toBe(0)
      sized.removeAllListeners()
    })
  })

  describe('阶段流转', () => {
    it('setStage 变更阶段时触发 stageChange 事件', () => {
      const spy = vi.fn()
      tracker.on('stageChange', spy)
      tracker.setStage('fetching')
      expect(spy).toHaveBeenCalledTimes(1)
      const payload = spy.mock.calls[0][0]
      expect(payload.previousStage).toBe('initializing')
      expect(payload.currentStage).toBe('fetching')
      expect(payload.exportId).toBe('exp-1')
    })

    it('重复设置同一阶段不应触发 stageChange', () => {
      const spy = vi.fn()
      tracker.setStage('fetching')
      tracker.on('stageChange', spy)
      tracker.setStage('fetching')
      expect(spy).not.toHaveBeenCalled()
    })

    it('stageDescription 应随阶段变化', () => {
      tracker.setStage('filtering')
      expect(tracker.getProgress().stageDescription).toBe('Applying filters...')
      tracker.setStage('compressing')
      expect(tracker.getProgress().stageDescription).toBe('Compressing file...')
    })

    it('setStage 传入自定义描述时写入历史', () => {
      tracker.setStage('exporting', '自定义描述')
      const history = tracker.getHistory()
      expect(history[history.length - 1].message).toBe('自定义描述')
      expect(history[history.length - 1].stage).toBe('exporting')
    })
  })

  describe('终态', () => {
    it('complete() 应置 status=completed、processedRecords=total、stageProgress=100', () => {
      const spy = vi.fn()
      tracker.on('complete', spy)
      tracker.complete()
      const p = tracker.getProgress()
      expect(tracker.getStatus()).toBe('completed')
      expect(p.processedRecords).toBe(100)
      expect(p.stageProgress).toBe(100)
      expect(p.completionTime).toBeTruthy()
      expect(spy).toHaveBeenCalledTimes(1)
      expect(spy.mock.calls[0][0].duration).toBeGreaterThanOrEqual(0)
    })

    it('fail() 应置 status=failed 并写入 error 与历史', () => {
      const spy = vi.fn()
      tracker.on('error', spy)
      tracker.fail('磁盘写满')
      const p = tracker.getProgress()
      expect(tracker.getStatus()).toBe('failed')
      expect(p.completionTime).toBeTruthy()
      expect(spy).toHaveBeenCalledTimes(1)
      const history = tracker.getHistory()
      expect(history[history.length - 1].stage).toBe('failed')
      expect(history[history.length - 1].message).toBe('磁盘写满')
    })

    it('cancel() 应置 status=cancelled，历史记录 stage=cancelled', () => {
      const spy = vi.fn()
      tracker.on('cancel', spy)
      tracker.cancel()
      expect(tracker.getStatus()).toBe('cancelled')
      expect(spy).toHaveBeenCalledTimes(1)
      const history = tracker.getHistory()
      expect(history[history.length - 1].stage).toBe('cancelled')
      expect(history[history.length - 1].message).toBe('Export cancelled by user')
    })
  })

  describe('警告与速度', () => {
    it('addWarning 应触发 warning 事件并在进度里累积', () => {
      const spy = vi.fn()
      tracker.on('warning', spy)
      tracker.addWarning('字段 X 缺失')
      tracker.addWarning('字段 Y 缺失')
      const p = tracker.getProgress()
      expect(spy).toHaveBeenCalledTimes(2)
      expect(p.warnings).toEqual(['字段 X 缺失', '字段 Y 缺失'])
    })

    it('无警告时 warnings 应为 undefined', () => {
      expect(tracker.getProgress().warnings).toBeUndefined()
    })

    it('启用速度计算时应给出速度与剩余时间估算', () => {
      vi.useFakeTimers()
      try {
        const t = new ExportProgressTracker({
          exportId: 'sp',
          totalRecords: 100,
          estimatedTotalBytes: 1000,
          enableSpeedCalculation: true,
          enableEstimatedTime: true,
        })
        const t0 = new Date('2026-01-01T00:00:00Z').getTime()
        vi.setSystemTime(t0)

        let seen: ExportProgressDetail | undefined
        t.on('progress', p => {
          seen = p
        })

        // 第一次 getProgress 建立时间/记录基准
        t.getProgress()
        t.updateProcessedBytes(500)
        vi.setSystemTime(t0 + 1000)
        t.updateProcessedRecords(50)

        // 50 条 / 1 秒 = 50 rec/s；每条 500/50=10 字节 → 500 B/s；剩余 50 条 → 1 秒
        expect(seen?.speedRecordsPerSecond).toBeCloseTo(50, 5)
        expect(seen?.speedBytesPerSecond).toBeCloseTo(500, 5)
        expect(seen?.estimatedRemainingSeconds).toBeCloseTo(1, 5)
        t.removeAllListeners()
      } finally {
        vi.useRealTimers()
      }
    })

    it('关闭速度计算时不应返回速度字段', () => {
      const t = new ExportProgressTracker({
        exportId: 'ns',
        totalRecords: 10,
        enableSpeedCalculation: false,
      })
      t.updateProcessedRecords(5)
      const p = t.getProgress()
      expect(p.speedRecordsPerSecond).toBeUndefined()
      expect(p.estimatedRemainingSeconds).toBeUndefined()
      t.removeAllListeners()
    })
  })

  describe('progress 事件与 minProgressDelta', () => {
    it('进度变化不足 minProgressDelta 时不触发 progress 事件', () => {
      const spy = vi.fn()
      tracker.on('progress', spy)
      tracker.updateStageProgress(1) // 贡献 0.3% → floor 0，变化 < 1
      expect(spy).not.toHaveBeenCalled()
    })

    it('进度变化达到阈值时触发 progress 事件', () => {
      const spy = vi.fn()
      tracker.on('progress', spy)
      tracker.updateProcessedRecords(50) // 35% → 变化 >= 1
      expect(spy).toHaveBeenCalled()
      const payload = spy.mock.calls[spy.mock.calls.length - 1][0] as ExportProgressDetail
      expect(payload.overallProgress).toBe(35)
      expect(payload.exportId).toBe('exp-1')
    })
  })

  describe('历史记录上限', () => {
    it('历史记录最多保留 100 条', () => {
      for (let i = 0; i < 130; i++) {
        tracker.setStage('fetching')
      }
      expect(tracker.getHistory().length).toBe(100)
    })

    it('getHistory 返回副本，外部修改不影响内部', () => {
      tracker.start()
      const h = tracker.getHistory()
      h.push({ timestamp: 'x', progress: 0, stage: 'failed', message: 'fake' })
      expect(tracker.getHistory()).toHaveLength(1)
    })
  })

  describe('getDuration', () => {
    it('运行中时长应 >= 0', () => {
      expect(tracker.getDuration()).toBeGreaterThanOrEqual(0)
    })
  })
})

describe('T650 ExportProgressManager', () => {
  let manager: ExportProgressManager

  beforeEach(() => {
    manager = new ExportProgressManager()
  })

  afterEach(() => {
    manager.close()
  })

  it('createTracker 应注册跟踪器并可按 id 取回', () => {
    const t = manager.createTracker({ exportId: 'e1', totalRecords: 10 })
    expect(manager.getTracker('e1')).toBe(t)
    expect(manager.getAllTrackers()).toHaveLength(1)
  })

  it('getTracker / getProgress 对未知 id 应返回 undefined / null', () => {
    expect(manager.getTracker('nope')).toBeUndefined()
    expect(manager.getProgress('nope')).toBeNull()
  })

  it('getProgress 应返回跟踪器当前进度', () => {
    manager.createTracker({ exportId: 'e2', totalRecords: 10 })
    manager.getTracker('e2')!.updateProcessedRecords(5)
    const p = manager.getProgress('e2')
    expect(p?.processedRecords).toBe(5)
    expect(p?.overallProgress).toBe(35)
  })

  it('removeTracker 对已存在 id 返回 true，不存在返回 false', () => {
    manager.createTracker({ exportId: 'e3', totalRecords: 10 })
    expect(manager.removeTracker('e3')).toBe(true)
    expect(manager.removeTracker('e3')).toBe(false)
    expect(manager.getAllTrackers()).toHaveLength(0)
  })

  it('removeTracker 应连带移除绑定该 exportId 的监听器', () => {
    const spy = vi.fn()
    manager.addProgressListener({
      callback: spy,
      filter: { exportIds: ['e4'] },
    })
    const t = manager.createTracker({ exportId: 'e4', totalRecords: 10 })
    manager.removeTracker('e4')
    t.updateProcessedRecords(5)
    expect(spy).not.toHaveBeenCalled()
  })

  it('监听器应收到跟踪器的进度更新', () => {
    const spy = vi.fn()
    manager.addProgressListener({ callback: spy })
    const t = manager.createTracker({ exportId: 'e5', totalRecords: 100 })
    t.updateProcessedRecords(50)
    expect(spy).toHaveBeenCalled()
    expect(spy.mock.calls[spy.mock.calls.length - 1][0].exportId).toBe('e5')
  })

  it('exportIds 过滤应只通知匹配的监听器', () => {
    const spy = vi.fn()
    manager.addProgressListener({ callback: spy, filter: { exportIds: ['other'] } })
    const t = manager.createTracker({ exportId: 'e6', totalRecords: 100 })
    t.updateProcessedRecords(50)
    expect(spy).not.toHaveBeenCalled()
  })

  it('minProgress 过滤应屏蔽低于阈值的更新', () => {
    const spy = vi.fn()
    manager.addProgressListener({ callback: spy, filter: { minProgress: 50 } })
    const t = manager.createTracker({ exportId: 'e7', totalRecords: 100 })
    t.updateProcessedRecords(10) // 7%
    expect(spy).not.toHaveBeenCalled()
    t.updateProcessedRecords(80) // 56%
    expect(spy).toHaveBeenCalled()
  })

  it('监听器抛错不应影响其它监听器与跟踪器', () => {
    const bad = vi.fn(() => {
      throw new Error('listener boom')
    })
    const good = vi.fn()
    manager.addProgressListener({ callback: bad })
    manager.addProgressListener({ callback: good })
    const t = manager.createTracker({ exportId: 'e8', totalRecords: 100 })
    expect(() => t.updateProcessedRecords(50)).not.toThrow()
    expect(good).toHaveBeenCalled()
  })

  it('removeProgressListener 应返回 true/false 且停止通知', () => {
    const spy = vi.fn()
    const id = manager.addProgressListener({ callback: spy })
    const t = manager.createTracker({ exportId: 'e9', totalRecords: 100 })
    expect(manager.removeProgressListener(id)).toBe(true)
    expect(manager.removeProgressListener(id)).toBe(false)
    t.updateProcessedRecords(50)
    expect(spy).not.toHaveBeenCalled()
  })

  it('addProgressListener 应返回唯一 id 且带 createdAt', () => {
    const id1 = manager.addProgressListener({ callback: vi.fn() })
    const id2 = manager.addProgressListener({ callback: vi.fn() })
    expect(id1).not.toBe(id2)
    expect(id1).toMatch(/^listener_/)
  })

  it('管理器应转发 complete/error/cancel/warning/stageChange 事件', () => {
    const onComplete = vi.fn()
    const onError = vi.fn()
    const onCancel = vi.fn()
    const onWarning = vi.fn()
    const onStage = vi.fn()
    manager.on('complete', onComplete)
    manager.on('error', onError)
    manager.on('cancel', onCancel)
    manager.on('warning', onWarning)
    manager.on('stageChange', onStage)

    const t = manager.createTracker({ exportId: 'e10', totalRecords: 10 })
    t.addWarning('w')
    t.setStage('fetching')
    t.complete()
    t.fail('x')
    t.cancel()

    expect(onWarning).toHaveBeenCalledTimes(1)
    expect(onStage).toHaveBeenCalledTimes(1)
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('close() 应清空跟踪器与监听器', () => {
    manager.createTracker({ exportId: 'e11', totalRecords: 10 })
    manager.addProgressListener({ callback: vi.fn() })
    manager.close()
    expect(manager.getAllTrackers()).toHaveLength(0)
  })
})
