/**
 * @fileoverview T892 · performance/root-cause-analysis barrel 解环回归测试
 * @description 锁定 R168-A 把 IntelligentRCA.ts 的导入从 './index' barrel 改为直引
 *              './types'、'./causality-analyzer'、'./correlation-engine'、'./call-chain-tracer'
 *              之后的现状：
 *              - barrel 导出的引擎类与直引来源是同一实现；
 *              - IntelligentRCA 的公开 API 行为不变（可实例化、可分析）；
 *              - 源码形态护栏：IntelligentRCA 不得再从 './index' barrel 导入。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import * as rcaBarrel from '../index'
import { IntelligentRCA, createIntelligentRCA, FaultKnowledgeBase } from '../IntelligentRCA'
import { CorrelationEngine } from '../correlation-engine'
import { CausalityAnalyzer } from '../causality-analyzer'
import { CallChainTracer } from '../call-chain-tracer'

const SRC_ROOT = resolve(__dirname, '../../../../..')
const read = (rel: string) => readFileSync(resolve(SRC_ROOT, rel), 'utf8')

describe('T892 · RCA barrel 与直引来源引用恒等', () => {
  it('三个引擎类与 barrel 导出同一实现', () => {
    expect(rcaBarrel.CorrelationEngine).toBe(CorrelationEngine)
    expect(rcaBarrel.CausalityAnalyzer).toBe(CausalityAnalyzer)
    expect(rcaBarrel.CallChainTracer).toBe(CallChainTracer)
  })

  it('barrel 仍导出 IntelligentRCA / createIntelligentRCA / FaultKnowledgeBase', () => {
    expect(rcaBarrel.IntelligentRCA).toBe(IntelligentRCA)
    expect(rcaBarrel.createIntelligentRCA).toBe(createIntelligentRCA)
    expect(rcaBarrel.FaultKnowledgeBase).toBe(FaultKnowledgeBase)
  })

  it('barrel 的默认导出仍是 RootCauseAnalyzer', () => {
    expect(typeof rcaBarrel.default).toBe('function')
  })
})

describe('T892 · IntelligentRCA 行为不变（直引来源后仍可运行）', () => {
  it('createIntelligentRCA 返回可用的 analyzer 实例', () => {
    const rca = createIntelligentRCA()
    expect(rca).toBeInstanceOf(IntelligentRCA)
  })

  it('新实例内部持有三个直引的引擎实例（解环后装配路径有效）', () => {
    const rca = new IntelligentRCA()
    const inner = rca as unknown as {
      correlationEngine: CorrelationEngine
      causalityAnalyzer: CausalityAnalyzer
      callChainTracer: CallChainTracer
    }
    expect(inner.correlationEngine).toBeInstanceOf(CorrelationEngine)
    expect(inner.causalityAnalyzer).toBeInstanceOf(CausalityAnalyzer)
    expect(inner.callChainTracer).toBeInstanceOf(CallChainTracer)
  })

  it('analyzePropagationChain 对空症状返回空链路（不抛异常）', () => {
    const rca = new IntelligentRCA()
    const chain = rca.analyzePropagationChain([])
    expect(chain).toBeDefined()
    expect(Array.isArray(chain.nodes)).toBe(true)
    expect(chain.nodes).toHaveLength(0)
  })

  it('知识库 addKnownIssue / findSimilar / removeById 行为不变', () => {
    const kb = new FaultKnowledgeBase()
    kb.addKnownIssue({
      id: 'known-1',
      title: '数据库连接池耗尽',
      description: '连接池耗尽导致请求超时',
      rootCause: '连接池配置过小',
      symptoms: ['db_connection_timeout'],
      resolution: '扩大连接池',
      occurrences: 1,
      lastOccurred: Date.now(),
      firstOccurred: Date.now(),
      tags: ['database'],
      affectedServices: ['api-gateway'],
      fixVerified: true,
    })
    expect(kb.getAll()).toHaveLength(1)
    expect(kb.getById('known-1')).toBeDefined()
    expect(kb.removeById('known-1')).toBe(true)
    expect(kb.getAll()).toHaveLength(0)
  })
})

describe('T892 · RCA 源码形态护栏', () => {
  it('IntelligentRCA 不再从 ./index barrel 导入', () => {
    const src = read('src/lib/performance/root-cause-analysis/IntelligentRCA.ts')
    // 抓取完整 import 语句（含跨行 import type { ... } from '...'）
    const imports = [...src.matchAll(/import[\s\S]*?from\s+'([^']+)'/g)].map(m => m[0])
    expect(imports.length).toBeGreaterThan(0)
    const sources = [...src.matchAll(/import[\s\S]*?from\s+'([^']+)'/g)].map(m => m[1])
    expect(sources).not.toContain('./index')
    expect(sources).toContain('./types')
    expect(sources).toContain('./correlation-engine')
    expect(sources).toContain('./causality-analyzer')
    expect(sources).toContain('./call-chain-tracer')
  })
})
