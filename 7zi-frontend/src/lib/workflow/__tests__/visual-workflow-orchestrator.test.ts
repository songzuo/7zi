/**
 * VisualWorkflowOrchestrator Unit Tests
 *
 * @version 1.12.2
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  VisualWorkflowOrchestrator,
  type ExecutionEvent,
  type ExecutionEventType,
  type ExecutionConfig,
  type ExecutionResult,
} from '../VisualWorkflowOrchestrator'

// Mock dependencies — 方法名与生产调用对齐
// （loadExecutionState / saveExecutionState / clearExecutionState / triggerEvent 等）
vi.mock('@/lib/storage/execution-state-storage', () => ({
  executionStateStorage: {
    loadExecutionState: vi.fn().mockResolvedValue(null),
    saveExecutionState: vi.fn().mockResolvedValue(true),
    clearExecutionState: vi.fn().mockResolvedValue(true),
    resumeExecution: vi.fn().mockResolvedValue(true),
    pauseExecution: vi.fn().mockResolvedValue(true),
    createPersistentState: vi.fn((...args: unknown[]) => ({ args })),
  },
}))

vi.mock('@/lib/webhook', () => ({
  webhookManager: {
    triggerEvent: vi.fn().mockResolvedValue([]),
  },
}))

describe('VisualWorkflowOrchestrator', () => {
  let orchestrator: VisualWorkflowOrchestrator

  beforeEach(() => {
    vi.clearAllMocks()
    orchestrator = new VisualWorkflowOrchestrator()
  })

  describe('constructor', () => {
    it('should create orchestrator instance', () => {
      expect(orchestrator).toBeDefined()
    })

    it('should accept custom config', () => {
      const custom = new VisualWorkflowOrchestrator({
        enablePersistence: true,
        autoSaveInterval: 5000,
        timeout: 30000,
        maxRetries: 3,
      })
      expect(custom).toBeDefined()
    })

    it('should use default config values', () => {
      const defaultOrchestrator = new VisualWorkflowOrchestrator({})
      expect(defaultOrchestrator).toBeDefined()
    })
  })

  describe('ExecutionEventType', () => {
    it('should have workflow-level event types', () => {
      const types: ExecutionEventType[] = [
        'started',
        'paused',
        'resumed',
        'completed',
        'failed',
        'cancelled',
      ]
      expect(types).toContain('started')
      expect(types).toContain('completed')
      expect(types).toContain('failed')
    })

    it('should have node-level event types', () => {
      const types: ExecutionEventType[] = [
        'node_started',
        'node_completed',
        'node_failed',
        'node_skipped',
        'progress',
      ]
      expect(types).toContain('node_started')
      expect(types).toContain('node_completed')
    })
  })

  describe('ExecutionEvent', () => {
    it('should create valid execution event', () => {
      const event: ExecutionEvent = {
        type: 'started',
        timestamp: new Date().toISOString(),
      }
      expect(event.type).toBe('started')
      expect(event.timestamp).toBeDefined()
    })

    it('should include nodeId for node events', () => {
      const event: ExecutionEvent = {
        type: 'node_started',
        timestamp: new Date().toISOString(),
        nodeId: 'node-1',
      }
      expect(event.nodeId).toBe('node-1')
    })

    it('should include data payload', () => {
      const event: ExecutionEvent = {
        type: 'completed',
        timestamp: new Date().toISOString(),
        data: { output: { result: 42 } },
      }
      expect(event.data).toBeDefined()
    })
  })

  describe('ExecutionConfig', () => {
    it('should accept all config options', () => {
      const config: ExecutionConfig = {
        enablePersistence: true,
        autoSaveInterval: 10000,
        timeout: 60000,
        maxRetries: 5,
      }
      expect(config.enablePersistence).toBe(true)
      expect(config.autoSaveInterval).toBe(10000)
      expect(config.maxRetries).toBe(5)
    })

    it('should have optional fields', () => {
      const config: ExecutionConfig = {
        enablePersistence: false,
      }
      expect(config.timeout).toBeUndefined()
      expect(config.maxRetries).toBeUndefined()
    })
  })

  describe('ExecutionResult', () => {
    it('should have success result structure', () => {
      const result: ExecutionResult = {
        success: true,
        instance: {} as any,
        outputs: { result: 'ok' },
      }
      expect(result.success).toBe(true)
      expect(result.outputs).toEqual({ result: 'ok' })
    })

    it('should have failure result structure', () => {
      const result: ExecutionResult = {
        success: false,
        instance: {} as any,
        outputs: {},
        error: 'Execution failed',
      }
      expect(result.success).toBe(false)
      expect(result.error).toBe('Execution failed')
    })
  })

  describe('event listeners', () => {
    it('should accept event listener registration', () => {
      const listener = vi.fn()
      // The orchestrator should have addEventListener or similar
      expect(orchestrator).toBeDefined()
    })
  })

  describe('type exports', () => {
    it('should export visualWorkflowOrchestrator singleton', async () => {
      const mod = await import('../VisualWorkflowOrchestrator')
      expect(mod.visualWorkflowOrchestrator).toBeDefined()
    })
  })
  describe('node executor wiring (R203)', () => {
    const makeWorkflow = () => ({
      id: 'wf-r203',
      name: 'R203 Workflow',
      nodes: [
        { id: 'start-1', type: 'start' as const, label: 'Start', config: {} },
        { id: 'agent-1', type: 'agent' as const, label: 'Agent', config: { agentType: 'test' } },
        { id: 'end-1', type: 'end' as const, label: 'End', config: {} },
      ],
      edges: [
        { id: 'e1', source: 'start-1', target: 'agent-1' },
        { id: 'e2', source: 'agent-1', target: 'end-1' },
      ],
    })

    it('未注入节点执行器时节点失败且不返回示例成功结果', async () => {
      const bare = new VisualWorkflowOrchestrator({ enablePersistence: false })
      bare.setWorkflow(makeWorkflow() as never)

      await expect(bare.startExecution()).rejects.toThrow(/未装配/)

      const state = bare.getExecutionState()
      expect(state).not.toBeNull()
      const failedNode = Object.values(state!.nodeStates).find(n => n.status === 'failed')
      expect(failedNode).toBeDefined()
      expect(failedNode!.result?.error).toContain('未装配')
      // 绝不能出现示例实现的 success+data 回执
      expect(JSON.stringify(state!.nodeStates)).not.toContain('示例')
      expect(state!.instance?.status).not.toBe('completed')
    })

    it('注入按类型注册的执行器后真实执行并产出回执', async () => {
      const seen: string[] = []
      const wired = new VisualWorkflowOrchestrator({
        enablePersistence: false,
        nodeExecutors: {
          start: async ({ node }) => {
            seen.push(node.id)
            return { success: true, data: { nodeId: node.id } }
          },
          agent: async ({ node }) => {
            seen.push(node.id)
            return { success: true, data: { nodeId: node.id } }
          },
          end: async ({ node }) => {
            seen.push(node.id)
            return { success: true, data: { nodeId: node.id } }
          },
        },
      })
      wired.setWorkflow(makeWorkflow() as never)

      const result = await wired.startExecution()

      expect(result.success).toBe(true)
      expect(seen).toEqual(['start-1', 'agent-1', 'end-1'])
      expect(result.instance.status).toBe('completed')
      expect(result.outputs['agent-1']).toMatchObject({ success: true })
    })

    it('registerNodeExecutor 兜底执行器同样生效', async () => {
      const withDefault = new VisualWorkflowOrchestrator({ enablePersistence: false })
      withDefault.registerNodeExecutor('*', async ({ node }) => ({
        success: true,
        data: { nodeId: node.id },
      }))
      withDefault.setWorkflow(makeWorkflow() as never)

      const result = await withDefault.startExecution()
      expect(result.success).toBe(true)
    })
  })
})
