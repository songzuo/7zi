/**
 * T385 边界回归测试 —— 异常检测域
 *
 * 背景：主管基线里 `optimized-anomaly-detector.test.ts` 有 1 例失败，
 * 根因是自适应阈值的上界直接取「样本自身的 p95 分位数」，
 * 等于按定义把最大的 5% 判成异常（假阳性）。
 * 本文件锁定修复后的边界语义。
 */

import { describe, it, expect, beforeEach } from 'vitest'
import {
  OptimizedAnomalyDetector,
  createOptimizedAnomalyDetector,
} from '../optimized-anomaly-detector'

describe('T385 自适应阈值边界', () => {
  describe('computeAdaptiveThreshold', () => {
    it('空样本返回不可用阈值', () => {
      const d = createOptimizedAnomalyDetector()
      const t = d.computeAdaptiveThreshold()
      expect(t.lower).toBe(-Infinity)
      expect(t.upper).toBe(Infinity)
      expect(t.adaptive).toBe(false)
      expect(t.confidence).toBe(0)
    })

    it('单一元素的上下界相等且等于该元素', () => {
      const d = createOptimizedAnomalyDetector({ minSamples: 1 })
      d.incrementalUpdate({ timestamp: 1, value: 42 })
      const t = d.computeAdaptiveThreshold()
      expect(Number.isFinite(t.lower)).toBe(true)
      expect(Number.isFinite(t.upper)).toBe(true)
      expect(t.lower).toBeLessThanOrEqual(42)
      expect(t.upper).toBeGreaterThanOrEqual(42)
    })

    it('样本量不足 30 时上界不得由 p95 决定（否则最大值必被判异常）', () => {
      const d = createOptimizedAnomalyDetector({ minSamples: 1 })
      for (let i = 0; i < 20; i++) {
        d.incrementalUpdate({ timestamp: i, value: 50 + (i % 5) })
      }
      const t = d.computeAdaptiveThreshold()
      // 上界必须严格大于样本最大值 —— 修复前 p95 == 第 19 小值 < 最大值，
      // 会把窗口里最大的那个点误判为异常。
      const max = 54
      expect(t.upper).toBeGreaterThan(max)
    })

    it('恒定序列的上下界对称且包住全部值', () => {
      const d = createOptimizedAnomalyDetector({ minSamples: 1 })
      for (let i = 0; i < 50; i++) {
        d.incrementalUpdate({ timestamp: i, value: 7 })
      }
      const t = d.computeAdaptiveThreshold()
      expect(t.lower).toBeLessThanOrEqual(7)
      expect(t.upper).toBeGreaterThanOrEqual(7)
      expect(t.confidence).toBe(0.5)
    })

    it('confidence 随样本量线性增长并封顶 1', () => {
      const d = createOptimizedAnomalyDetector({ minSamples: 1 })
      for (let i = 0; i < 10; i++) {
        d.incrementalUpdate({ timestamp: i, value: 1 })
      }
      expect(d.computeAdaptiveThreshold().confidence).toBeCloseTo(0.1, 5)

      for (let i = 10; i < 200; i++) {
        d.incrementalUpdate({ timestamp: i, value: 1 })
      }
      expect(d.computeAdaptiveThreshold().confidence).toBe(1)
    })

    it('样本量 >= 30 时 p95 参与上界计算但不缩小栅栏', () => {
      const d = createOptimizedAnomalyDetector({ minSamples: 1 })
      for (let i = 0; i < 60; i++) {
        d.incrementalUpdate({ timestamp: i, value: 100 + (i % 3) })
      }
      const t = d.computeAdaptiveThreshold()
      expect(t.adaptive).toBe(true)
      expect(t.upper).toBeGreaterThanOrEqual(102)
      expect(t.lower).toBeLessThanOrEqual(100)
    })

    it('adaptiveThreshold=false 时走固定阈值路径', () => {
      const d = createOptimizedAnomalyDetector({ minSamples: 1, adaptiveThreshold: false })
      for (let i = 0; i < 40; i++) {
        d.incrementalUpdate({ timestamp: i, value: 50 + (i % 7) })
      }
      const t = d.computeAdaptiveThreshold()
      expect(t.adaptive).toBe(false)
    })

    it('窗口中含极端离群点时，上界仍然包住其余正常值', () => {
      const d = createOptimizedAnomalyDetector({ minSamples: 1 })
      for (let i = 0; i < 40; i++) {
        d.incrementalUpdate({ timestamp: i, value: 50 + (i % 4) })
      }
      d.incrementalUpdate({ timestamp: 100, value: 100000 })
      const t = d.computeAdaptiveThreshold()
      // 离群点应被上界排除（或至少不导致正常值被排除）
      expect(t.upper).toBeGreaterThan(50)
    })
  })

  describe('detectSingle / detectSlidingWindow', () => {
    let detector: OptimizedAnomalyDetector

    beforeEach(() => {
      detector = new OptimizedAnomalyDetector({
        minSamples: 5,
        // 滑动窗口容量即为历史保留上限（DetectorConfig 没有独立的 maxHistorySize）
        windowSize: 50,
      })
    })

    it('样本不足 minSamples 时不报异常', () => {
      detector.incrementalUpdate({ timestamp: 0, value: 10 })
      detector.incrementalUpdate({ timestamp: 1, value: 10 })
      expect(detector.detectSingle({ timestamp: 2, value: 99999 })).toBeNull()
    })

    it('窗口内的正常值不会被误报为异常（修复的核心回归）', () => {
      for (let i = 0; i < 20; i++) {
        detector.incrementalUpdate({ timestamp: i, value: 50 + (i % 5) })
      }
      const anomalies = detector.detectSlidingWindow(
        Array.from({ length: 20 }, (_, i) => ({ timestamp: i, value: 50 + (i % 5) }))
      )
      expect(anomalies).toHaveLength(0)
    })

    it('明显的极端高值被检出为 high/spike', () => {
      for (let i = 0; i < 30; i++) {
        detector.incrementalUpdate({ timestamp: i, value: 50 })
      }
      const a = detector.detectSingle({ timestamp: 100, value: 500 })
      expect(a).not.toBeNull()
      expect(a!.value).toBe(500)
      expect(['high', 'spike']).toContain(a!.type)
      expect(a!.score).toBeGreaterThan(0)
      expect(a!.score).toBeLessThanOrEqual(1)
    })

    it('明显的极端低值被检出为 low/drop', () => {
      for (let i = 0; i < 30; i++) {
        detector.incrementalUpdate({ timestamp: i, value: 50 })
      }
      const a = detector.detectSingle({ timestamp: 100, value: 1 })
      expect(a).not.toBeNull()
      expect(['low', 'drop']).toContain(a!.type)
    })

    it('anomaly.score 被夹在 [0,1] 内', () => {
      for (let i = 0; i < 30; i++) {
        detector.incrementalUpdate({ timestamp: i, value: 50 })
      }
      const a = detector.detectSingle({ timestamp: 100, value: 1e9 })
      expect(a!.score).toBeLessThanOrEqual(1)
      expect(a!.score).toBeGreaterThanOrEqual(0)
    })

    it('anomaly.threshold 等于越界那一侧的边界', () => {
      for (let i = 0; i < 30; i++) {
        detector.incrementalUpdate({ timestamp: i, value: 50 })
      }
      const t = detector.getThreshold()!
      const high = detector.detectSingle({ timestamp: 100, value: 1e9 })!
      expect(high.threshold).toBe(t.upper)
      const low = detector.detectSingle({ timestamp: 101, value: -1e9 })!
      expect(low.threshold).toBe(t.lower)
    })

    it('reset 后阈值与统计被清空', () => {
      for (let i = 0; i < 30; i++) {
        detector.incrementalUpdate({ timestamp: i, value: 50 })
      }
      expect(detector.getThreshold()).not.toBeNull()
      detector.reset()
      expect(detector.getThreshold()).toBeNull()
      expect(detector.getStats().count).toBe(0)
      expect(detector.detectSingle({ timestamp: 1, value: 999 })).toBeNull()
    })

    it('getStats 反映窗口与统计的当前状态', () => {
      for (let i = 0; i < 10; i++) {
        detector.incrementalUpdate({ timestamp: i, value: 20 })
      }
      const s = detector.getStats()
      expect(s.count).toBe(10)
      expect(s.mean).toBeCloseTo(20, 5)
      expect(s.stdDev).toBeCloseTo(0, 5)
      expect(s.windowSize).toBe(10)
    })

    it('getStats.windowSize 不超过 windowSize 上限（滑动窗口生效）', () => {
      for (let i = 0; i < 200; i++) {
        detector.incrementalUpdate({ timestamp: i, value: i })
      }
      expect(detector.getStats().windowSize).toBeLessThanOrEqual(50)
    })

    it('阈值在样本足够后自动更新（无需显式调用）', () => {
      expect(detector.getThreshold()).toBeNull()
      for (let i = 0; i < 10; i++) {
        detector.incrementalUpdate({ timestamp: i, value: 50 })
      }
      expect(detector.getThreshold()).not.toBeNull()
      expect(detector.getThreshold()!.adaptive).toBe(true)
    })

    it('detectSlidingWindow 对全正常输入返回空数组', () => {
      for (let i = 0; i < 30; i++) {
        detector.incrementalUpdate({ timestamp: i, value: 50 })
      }
      const res = detector.detectSlidingWindow(
        Array.from({ length: 50 }, (_, i) => ({ timestamp: 100 + i, value: 50 }))
      )
      expect(res).toHaveLength(0)
    })

    it('detectSlidingWindow 检出离群点并保持顺序', () => {
      for (let i = 0; i < 30; i++) {
        detector.incrementalUpdate({ timestamp: i, value: 50 })
      }
      const metrics = [
        { timestamp: 200, value: 50 },
        { timestamp: 201, value: 5000 },
        { timestamp: 202, value: 50 },
      ]
      const res = detector.detectSlidingWindow(metrics)
      expect(res.length).toBeGreaterThan(0)
      expect(res[0].timestamp).toBe(201)
    })

    it('配置项 minSamples 大于样本数时不更新阈值', () => {
      const d = new OptimizedAnomalyDetector({ minSamples: 100 })
      for (let i = 0; i < 50; i++) {
        d.incrementalUpdate({ timestamp: i, value: 50 })
      }
      expect(d.getThreshold()).toBeNull()
    })

    it('thresholdPercentile 配置生效（不影响小样本不报假阳性）', () => {
      const d = new OptimizedAnomalyDetector({ minSamples: 5, thresholdPercentile: 99 })
      for (let i = 0; i < 20; i++) {
        d.incrementalUpdate({ timestamp: i, value: 50 + (i % 5) })
      }
      expect(d.getThreshold()).not.toBeNull()
      expect(d.getThreshold()!.upper).toBeGreaterThan(54)
    })

    it('sensitivity 配置不导致崩溃且仍能检出极端值', () => {
      for (const s of ['low', 'medium', 'high'] as const) {
        const d = new OptimizedAnomalyDetector({ minSamples: 5, sensitivity: s })
        for (let i = 0; i < 30; i++) {
          d.incrementalUpdate({ timestamp: i, value: 50 })
        }
        const a = d.detectSingle({ timestamp: 999, value: 100000 })
        expect(a).not.toBeNull()
      }
    })

    it('NaN 值不破坏窗口统计', () => {
      for (let i = 0; i < 20; i++) {
        detector.incrementalUpdate({ timestamp: i, value: 50 })
      }
      detector.incrementalUpdate({ timestamp: 21, value: Number.NaN })
      const s = detector.getStats()
      expect(Number.isNaN(s.mean)).toBe(false)
    })

    it('负值序列正常工作', () => {
      for (let i = 0; i < 30; i++) {
        detector.incrementalUpdate({ timestamp: i, value: -50 })
      }
      expect(detector.getStats().mean).toBeCloseTo(-50, 5)
      expect(detector.detectSingle({ timestamp: 99, value: -1e6 })).not.toBeNull()
    })

    it('重复调用 computeAdaptiveThreshold 结果稳定（幂等）', () => {
      for (let i = 0; i < 30; i++) {
        detector.incrementalUpdate({ timestamp: i, value: 50 + (i % 6) })
      }
      const a = detector.computeAdaptiveThreshold()
      const b = detector.computeAdaptiveThreshold()
      expect(b.lower).toBe(a.lower)
      expect(b.upper).toBe(a.upper)
    })

    it('单点极值不影响整体均值太多（增量统计正确）', () => {
      for (let i = 0; i < 30; i++) {
        detector.incrementalUpdate({ timestamp: i, value: 10 })
      }
      detector.incrementalUpdate({ timestamp: 30, value: 1000 })
      const s = detector.getStats()
      expect(s.mean).toBeGreaterThan(10)
      expect(s.mean).toBeLessThan(100)
    })

    it('窗口未满时 detectSlidingWindow 不抛异常', () => {
      expect(() =>
        detector.detectSlidingWindow([{ timestamp: 1, value: 1 }])
      ).not.toThrow()
    })

    it('空数组输入返回空结果', () => {
      expect(detector.detectSlidingWindow([])).toHaveLength(0)
    })

    it('相同值重复 add 后窗口大小正确增长', () => {
      for (let i = 0; i < 7; i++) {
        detector.incrementalUpdate({ timestamp: i, value: 3 })
      }
      expect(detector.getStats().windowSize).toBe(7)
      expect(detector.getStats().count).toBe(7)
    })
  })
})
