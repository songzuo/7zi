/**
 * analytics/index.ts 导出契约测试
 *
 * 覆盖：桶文件导出的组件与类型均可解析，且导出函数为可渲染组件。
 */

import { describe, it, expect } from 'vitest'
import * as analyticsIndex from '../index'

describe('analytics index barrel', () => {
  it('导出 WorkflowStatsCard 相关组件', () => {
    expect(analyticsIndex.WorkflowStatsCard).toBeTypeOf('function')
    expect(analyticsIndex.WorkflowStatsMiniCard).toBeTypeOf('function')
  })

  it('导出 ExecutionTrendChart 相关组件', () => {
    expect(analyticsIndex.ExecutionTrendChart).toBeTypeOf('function')
    expect(analyticsIndex.MiniTrendChart).toBeTypeOf('function')
    expect(analyticsIndex.ComparisonTrendChart).toBeTypeOf('function')
  })

  it('导出的键集合与预期一致（防止意外的导出漂移）', () => {
    expect(Object.keys(analyticsIndex).sort()).toEqual([
      'ComparisonTrendChart',
      'ExecutionTrendChart',
      'MiniTrendChart',
      'WorkflowStatsCard',
      'WorkflowStatsMiniCard',
    ])
  })
})
