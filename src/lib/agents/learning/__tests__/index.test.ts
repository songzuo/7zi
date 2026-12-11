/**
 * T508 — learning/index.ts 桶文件导出契约测试
 *
 * index.ts 是纯 re-export 桶文件（v8 覆盖率天然为 0，登记为遗留项）。
 * 这里锁定对外导出的类 / 工厂函数 / 类型可用性，防止重构时桶文件漏导出。
 */

import { describe, it, expect } from 'vitest'
import * as learning from '../index'
import {
  AdaptiveScheduler,
  createAdaptiveScheduler,
  LearningOptimizer,
  FeatureEngineer,
  InMemoryFeatureStore,
  createFeatureEngineer,
  createFeatureEngineerWithStore,
  TimePredictionEngine,
  createTimePredictionEngine,
  SuccessPredictionModel,
  createSuccessPredictionModel,
  predictSuccess,
  TimePredictionModel,
  createTimePredictionModel,
  adaptToEngineFormat,
} from '../index'

describe('learning/index 桶文件导出', () => {
  it('导出调度 / 优化 / 特征 / 预测等核心类', () => {
    expect(typeof AdaptiveScheduler).toBe('function')
    expect(typeof LearningOptimizer).toBe('function')
    expect(typeof FeatureEngineer).toBe('function')
    expect(typeof TimePredictionEngine).toBe('function')
    expect(typeof SuccessPredictionModel).toBe('function')
    expect(typeof TimePredictionModel).toBe('function')
  })

  it('导出的工厂函数可创建实例', () => {
    expect(createAdaptiveScheduler()).toBeInstanceOf(AdaptiveScheduler)
    expect(createTimePredictionEngine()).toBeInstanceOf(TimePredictionEngine)
    expect(createFeatureEngineer()).toBeInstanceOf(FeatureEngineer)
    expect(createFeatureEngineerWithStore(new InMemoryFeatureStore())).toBeInstanceOf(FeatureEngineer)
    expect(createSuccessPredictionModel()).toBeInstanceOf(SuccessPredictionModel)
    expect(createTimePredictionModel()).toBeInstanceOf(TimePredictionModel)
  })

  it('predictSuccess 与 adaptToEngineFormat 是可调用函数', () => {
    expect(typeof predictSuccess).toBe('function')
    expect(typeof adaptToEngineFormat).toBe('function')
  })

  it('命名空间导出不缺失核心符号', () => {
    expect(learning.AdaptiveScheduler).toBeDefined()
    expect(learning.LearningOptimizer).toBeDefined()
    expect(learning.TimePredictionEngine).toBeDefined()
    expect(learning.FeatureEngineer).toBeDefined()
  })
})
