/**
 * Visual Workflow Orchestrator
 * 可视化工作流编排器 - 核心实现
 *
 * 支持:
 * - 节点类型: task, condition, parallel, merge
 * - 状态管理: pending, running, completed, failed
 * - 异步执行引擎
 * - 完整的生命周期管理
 *
 * @deprecated 请使用 WorkflowExecutor，它使用真实的节点执行器
 */

import {
  WorkflowDefinition,
  WorkflowNode,
  WorkflowEdge,
  NodeType,
  NodeStatus,
  InstanceStatus,
  WorkflowInstance,
  EdgeType,
} from '@/types/workflow'
import { ExecutionContext, createExecutionContext } from './types'
import { nodeExecutorRegistry } from './executors/registry'
import { evaluateSafeBooleanExpression } from './safe-expression'

/**
 * 节点状态
 */
export type OrchestratorNodeState =
  | 'pending' // 待执行
  | 'running' // 运行中
  | 'completed' // 已完成
  | 'failed' // 失败
  | 'skipped' // 跳过

/**
 * 执行结果
 */
export interface OrchestratorExecutionResult {
  success: boolean
  nodeId: string
  output?: Record<string, unknown>
  error?: {
    code: string
    message: string
    stack?: string
  }
  duration: number
  logs: Array<{
    level: 'info' | 'warn' | 'error'
    message: string
    timestamp: string
  }>
}

/**
 * 节点执行器接口（兼容旧接口）
 */
export interface NodeExecutorHandler {
  /**
   * 执行节点
   */
  execute(node: WorkflowNode, context: ExecutionContext): Promise<OrchestratorExecutionResult>

  /**
   * 验证节点配置
   */
  validate(node: WorkflowNode): { valid: boolean; errors: string[] }
}

/**
 * 工作流执行事件
 */
export interface WorkflowExecutionEvent {
  type: 'node_started' | 'node_completed' | 'node_failed' | 'workflow_completed' | 'workflow_failed'
  timestamp: string
  nodeId?: string
  instanceId: string
  data?: unknown
}

/**
 * 事件监听器类型
 */
export type EventListener = (event: WorkflowExecutionEvent) => void

/**
 * Visual Workflow Orchestrator 配置
 */
export interface OrchestratorConfig {
  /** 全局超时时间（毫秒） */
  globalTimeout?: number
  /** 最大重试次数 */
  maxRetries?: number
  /** 重试间隔（毫秒） */
  retryInterval?: number
  /** 是否启用日志 */
  enableLogs?: boolean
  /** 并行执行最大数量 */
  maxParallelism?: number
}

/**
 * 工作流节点状态映射
 */
export interface NodeStateMap {
  [nodeId: string]: OrchestratorNodeState
}

/**
 * Visual Workflow Orchestrator
 * 可视化工作流编排器核心类
 */
export class VisualWorkflowOrchestrator {
  private instances: Map<string, WorkflowInstance> = new Map()
  private nodeStates: Map<string, NodeStateMap> = new Map()
  private executorHandlers: Map<NodeType, NodeExecutorHandler> = new Map()
  private eventListeners: Set<EventListener> = new Set()
  private config: OrchestratorConfig

  // 默认配置
  private static defaultConfig: OrchestratorConfig = {
    globalTimeout: 3600000, // 1小时
    maxRetries: 3,
    retryInterval: 1000,
    enableLogs: true,
    maxParallelism: 5,
  }

  constructor(config: OrchestratorConfig = {}) {
    this.config = { ...VisualWorkflowOrchestrator.defaultConfig, ...config }
    this.registerDefaultExecutors()
  }

  /**
   * 注册默认执行器
   * 现在使用真实的节点执行器注册表
   */
  private registerDefaultExecutors(): void {
    // 使用 nodeExecutorRegistry 中的真实执行器进行注册
    // 所有节点类型都通过注册表获取真实执行器

    // 注册一个通用的包装执行器，委托给 nodeExecutorRegistry
    const registerAllFromRegistry = (nodeType: NodeType) => {
      const executor = nodeExecutorRegistry.get(nodeType)
      if (executor) {
        this.registerExecutor(nodeType, {
          execute: async (node, context) => {
            const startTime = Date.now()
            try {
              // 创建执行上下文
              const execContext = createExecutionContext(
                context.instanceId,
                context.workflowId,
                node,
                context.variables,
                context.inputs,
                context.outputs
              )

              // 使用真实执行器
              const result = await executor.execute(execContext)

              return {
                success: result.status === NodeStatus.SUCCESS,
                nodeId: node.id,
                output: result.output,
                error: result.error,
                duration: Date.now() - startTime,
                logs: execContext.logs.map(log => ({
                  level: log.level,
                  message: log.message,
                  timestamp: log.timestamp,
                })),
              }
            } catch (error) {
              return {
                success: false,
                nodeId: node.id,
                error: {
                  code: 'EXECUTION_FAILED',
                  message: error instanceof Error ? error.message : 'Unknown error',
                  stack: error instanceof Error ? error.stack : undefined,
                },
                duration: Date.now() - startTime,
                logs: context.logs,
              }
            }
          },
          validate: (node) => executor.validate(node),
        })
      }
    }

    // 为所有已注册的节点类型注册执行器
    const registeredTypes = nodeExecutorRegistry.getRegisteredTypes()
    for (const nodeType of registeredTypes) {
      registerAllFromRegistry(nodeType)
    }
  }

  /**
   * 注册节点执行器
   */
  registerExecutor(type: NodeType, handler: NodeExecutorHandler): void {
    this.executorHandlers.set(type, handler)
  }

  /**
   * 注册事件监听器
   */
  addEventListener(listener: EventListener): void {
    this.eventListeners.add(listener)
  }

  /**
   * 移除事件监听器
   */
  removeEventListener(listener: EventListener): void {
    this.eventListeners.delete(listener)
  }

  /**
   * 触发事件
   */
  private emitEvent(event: WorkflowExecutionEvent): void {
    this.eventListeners.forEach(listener => {
      try {
        listener(event)
      } catch (error) {
        console.error('Event listener error:', error)
      }
    })
  }

  /**
   * 添加日志
   */
  private addLog(
    context: ExecutionContext,
    level: 'info' | 'warn' | 'error',
    message: string
  ): void {
    if (this.config.enableLogs) {
      context.logs.push({
        level,
        message,
        timestamp: new Date().toISOString(),
      })
    }
  }

  /**
   * 评估条件（受限求值；{{variable}} 仅作数据路径读取，不拼回源码）
   */
  private evaluateCondition(condition: string, context: ExecutionContext): boolean {
    const scope: Record<string, unknown> = {
      ...(context.inputs ?? {}),
      ...context.variables,
      inputs: context.inputs ?? {},
      variables: context.variables,
      data: { ...(context.inputs ?? {}), ...context.variables },
    }
    return evaluateSafeBooleanExpression(condition, scope)
  }

  /**
   * 延迟辅助函数
   */
  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms))
  }

  /**
   * 创建工作流实例
   */
  createInstance(
    workflow: WorkflowDefinition,
    inputs: Record<string, unknown> = {}
  ): WorkflowInstance {
    const instanceId = `instance_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`

    const instance: WorkflowInstance = {
      id: instanceId,
      workflowId: workflow.id,
      workflowVersion: workflow.version,
      status: InstanceStatus.PENDING,
      progress: {
        total: workflow.nodes.length,
        completed: 0,
        failed: 0,
        percentage: 0,
      },
      nodeResults: new Map(),
      data: {
        inputs,
        outputs: {},
        variables: { ...workflow.config.variables },
      },
      metadata: {
        startedAt: new Date().toISOString(),
        triggeredBy: 'system',
        triggerType: 'manual',
      },
    }

    // 初始化所有节点状态
    const states: NodeStateMap = {}
    workflow.nodes.forEach(node => {
      states[node.id] = 'pending'
      instance.nodeResults.set(node.id, {
        nodeId: node.id,
        status: NodeStatus.IDLE,
        startTime: new Date().toISOString(),
      })
    })

    this.instances.set(instanceId, instance)
    this.nodeStates.set(instanceId, states)

    return instance
  }

  /**
   * 验证工作流
   */
  validateWorkflow(workflow: WorkflowDefinition): {
    valid: boolean
    errors: string[]
    warnings: string[]
  } {
    const errors: string[] = []
    const warnings: string[] = []

    // 检查节点
    if (!workflow.nodes || workflow.nodes.length === 0) {
      errors.push('Workflow must contain at least one node')
    }

    // 检查开始和结束节点
    const startNodes = workflow.nodes.filter(n => n.type === NodeType.START)
    const endNodes = workflow.nodes.filter(n => n.type === NodeType.END)

    if (startNodes.length === 0) {
      errors.push('Workflow must have a start node')
    } else if (startNodes.length > 1) {
      warnings.push('Workflow has multiple start nodes')
    }

    if (endNodes.length === 0) {
      errors.push('Workflow must have an end node')
    }

    // 检查节点ID唯一性
    const nodeIds = new Set<string>()
    workflow.nodes.forEach(node => {
      if (nodeIds.has(node.id)) {
        errors.push(`Duplicate node ID: ${node.id}`)
      }
      nodeIds.add(node.id)
    })

    // 检查边
    workflow.edges.forEach(edge => {
      if (!nodeIds.has(edge.source)) {
        errors.push(`Edge references non-existent source node: ${edge.source}`)
      }
      if (!nodeIds.has(edge.target)) {
        errors.push(`Edge references non-existent target node: ${edge.target}`)
      }
      // 自循环边直接拒绝：执行引擎以已完成短路防无限递归，但这会掩盖建模错误
      if (edge.source === edge.target) {
        errors.push(`Self-loop edge detected: ${edge.source} -> ${edge.target}`)
      }
    })

    // 检查孤立节点
    const connectedNodes = new Set<string>()
    workflow.edges.forEach(edge => {
      connectedNodes.add(edge.source)
      connectedNodes.add(edge.target)
    })

    workflow.nodes.forEach(node => {
      if (
        node.type !== NodeType.START &&
        node.type !== NodeType.END &&
        !connectedNodes.has(node.id)
      ) {
        warnings.push(`Isolated node: ${node.id} (no connections)`)
      }
    })

    // 验证节点配置
    workflow.nodes.forEach(node => {
      const executor = this.executorHandlers.get(node.type)
      if (executor) {
        const validation = executor.validate(node)
        errors.push(...validation.errors.map(e => `Node ${node.id}: ${e}`))
      }
    })

    return {
      valid: errors.length === 0,
      errors,
      warnings,
    }
  }

  /**
   * 读取实例当前状态。
   *
   * 显式 widen 到完整的 InstanceStatus，避免 TypeScript 在 await 前的赋值后
   * 把并发 cancel() 的状态变化收窄掉；运行时始终读取最新状态。
   */
  private getInstanceStatus(instance: WorkflowInstance): InstanceStatus {
    return instance.status
  }

  /**
   * 执行工作流
   */
  async execute(
    workflow: WorkflowDefinition,
    inputs: Record<string, unknown> = {}
  ): Promise<WorkflowInstance> {
    // 验证工作流
    const validation = this.validateWorkflow(workflow)
    if (!validation.valid) {
      throw new Error(`Workflow validation failed: ${validation.errors.join(', ')}`)
    }

    // 创建实例
    const instance = this.createInstance(workflow, inputs)
    instance.status = InstanceStatus.RUNNING

    // 获取开始节点
    const startNode = workflow.nodes.find(n => n.type === NodeType.START)
    if (!startNode) {
      throw new Error('No start node found')
    }

    try {
      // 执行工作流
      await this.executeNode(workflow, startNode, instance)

      // cancel() 已把状态置 CANCELLED 时不得覆写为 COMPLETED（取消语义优先）
      if (this.getInstanceStatus(instance) === InstanceStatus.CANCELLED) {
        return instance
      }

      // 完成
      instance.status = InstanceStatus.COMPLETED
      instance.metadata.endedAt = new Date().toISOString()
      instance.metadata.duration =
        new Date(instance.metadata.endedAt).getTime() -
        new Date(instance.metadata.startedAt).getTime()

      this.emitEvent({
        type: 'workflow_completed',
        timestamp: new Date().toISOString(),
        instanceId: instance.id,
        data: { duration: instance.metadata.duration },
      })
    } catch (error) {
      // cancel() 已生效时保持 CANCELLED，不得覆写为 FAILED
      if (this.getInstanceStatus(instance) === InstanceStatus.CANCELLED) {
        return instance
      }
      instance.status = InstanceStatus.FAILED
      // 透传失败节点的原始错误码（附加在 Error 对象上）；无码时回退 EXECUTION_FAILED
      const errCode = (error as { code?: string }).code
      const failedNode = Array.from(instance.nodeResults.entries()).find(
        ([, r]) => r.status === NodeStatus.FAILED
      )
      instance.error = {
        nodeId: failedNode?.[0] ?? 'unknown',
        code: errCode ?? 'EXECUTION_FAILED',
        message: error instanceof Error ? error.message : 'Unknown error',
        stack: error instanceof Error ? error.stack : undefined,
      }
      instance.metadata.endedAt = new Date().toISOString()

      this.emitEvent({
        type: 'workflow_failed',
        timestamp: new Date().toISOString(),
        instanceId: instance.id,
        data: { error: instance.error },
      })

      throw error
    }

    return instance
  }

  /**
   * 执行单个节点
   */
  private async executeNode(
    workflow: WorkflowDefinition,
    node: WorkflowNode,
    instance: WorkflowInstance
  ): Promise<void> {
    const states = this.nodeStates.get(instance.id)!

    // 检查节点状态
    if (states[node.id] === 'completed') {
      return // 节点已执行
    }

    // 更新状态为运行中
    states[node.id] = 'running'
    const runningResult = instance.nodeResults.get(node.id)!
    runningResult.status = NodeStatus.RUNNING
    // startTime 必须在节点实际开始执行时刷新（createInstance 时的统一时间会让下游节点
    // 的 startTime 早于上游 endTime，破坏"后启动 start>=前完成 end"的时序契约）
    runningResult.startTime = new Date().toISOString()

    this.emitEvent({
      type: 'node_started',
      timestamp: new Date().toISOString(),
      nodeId: node.id,
      instanceId: instance.id,
    })

    // 获取执行器
    const executor = this.executorHandlers.get(node.type)
    if (!executor) {
      throw new Error(`No executor found for node type: ${node.type}`)
    }

    // 创建执行上下文
    const context: ExecutionContext = {
      instanceId: instance.id,
      workflowId: workflow.id,
      node,
      variables: instance.data.variables || {},
      inputs: instance.data.inputs || {},
      outputs: {},
      logs: [],
    }

    try {
      // 执行节点
      const result = await executor.execute(node, context)

      // 更新结果
      const nodeResult = instance.nodeResults.get(node.id)!
      nodeResult.status = result.success ? NodeStatus.SUCCESS : NodeStatus.FAILED
      nodeResult.endTime = new Date().toISOString()
      nodeResult.duration = result.duration
      nodeResult.output = result.output
      // enableLogs=false 时不落盘日志（与 addLog 守卫一致）
      nodeResult.logs = this.config.enableLogs ? result.logs : []

      // cancel() 已生效时：在途节点不标 SUCCESS、不计数、不再下传（保持 CANCELLED 控制流）
      if (instance.status === InstanceStatus.CANCELLED) {
        nodeResult.status = NodeStatus.FAILED
        nodeResult.error = {
          code: 'CANCELLED',
          message: `工作流已取消，节点 ${node.id} 结果作废`,
        }
        return
      }

      // 更新状态
      if (result.success) {
        states[node.id] = 'completed'
        instance.progress.completed++
      } else {
        states[node.id] = 'failed'
        instance.progress.failed++
      }

      // 更新进度
      instance.progress.percentage = Math.round(
        (instance.progress.completed / instance.progress.total) * 100
      )

      this.emitEvent({
        type: result.success ? 'node_completed' : 'node_failed',
        timestamp: new Date().toISOString(),
        nodeId: node.id,
        instanceId: instance.id,
        data: result,
      })

      // 如果节点失败，抛出错误（透传原始错误码，供上层写 instance.error）
      if (!result.success) {
        const failure = new Error(result.error?.message || 'Node execution failed') as Error & { code?: string }
        if (result.error?.code) failure.code = result.error.code
        throw failure
      }

      // 获取下一个节点
      const nextNodes = this.getNextNodes(workflow, node, result.output)

      // 根据节点类型执行下一个节点
      if (node.type === NodeType.CONDITION) {
        // 条件节点：执行条件分支
        // 条件执行器返回 output.label 作为分支标签
        const branch = result.output?.label as string

        // 首先尝试使用 label 匹配
        let nextNode = nextNodes.find(n => {
          const edge = workflow.edges.find(e => e.source === node.id && e.target === n.id)
          return edge?.conditionConfig?.label?.toLowerCase() === branch?.toLowerCase()
        })

        // 如果没有找到，尝试使用 condition 字段匹配（向后兼容）
        if (!nextNode) {
          nextNode = nextNodes.find(n => {
            const edge = workflow.edges.find(e => e.source === node.id && e.target === n.id)
            return edge?.conditionConfig?.condition?.toLowerCase() === branch?.toLowerCase()
          })
        }

        // 如果还是没有找到，尝试默认分支
        if (!nextNode) {
          nextNode = nextNodes.find(n => {
            const edge = workflow.edges.find(e => e.source === node.id && e.target === n.id)
            return edge?.type === EdgeType.DEFAULT
          })
        }

        if (nextNode) {
          await this.executeNode(workflow, nextNode, instance)
        } else {
          console.warn(`条件节点 ${node.id} 没有找到匹配的分支: ${branch}`)
        }
      } else if (node.type === NodeType.PARALLEL) {
        // 并行节点：并行执行所有分支
        await Promise.all(nextNodes.map(nextNode => this.executeNode(workflow, nextNode, instance)))
      } else {
        // 顺序执行
        for (const nextNode of nextNodes) {
          await this.executeNode(workflow, nextNode, instance)
        }
      }
    } catch (error) {
      // 祖先节点不得因下游失败被重标 FAILED：仅当本节点自身执行失败（尚未 completed）时标失败。
      // 已 completed 的祖先只透传错误，不改状态、不重复计数。
      const nodeResult = instance.nodeResults.get(node.id)!
      if (states[node.id] !== 'completed') {
        states[node.id] = 'failed'
        instance.progress.failed++
        nodeResult.status = NodeStatus.FAILED
        nodeResult.endTime = new Date().toISOString()
        nodeResult.error = {
          code: (error as { code?: string }).code ?? 'NODE_FAILED',
          message: error instanceof Error ? error.message : 'Unknown error',
        }
      }

      throw error
    }
  }

  /**
   * 获取下一个节点
   */
  private getNextNodes(
    workflow: WorkflowDefinition,
    currentNode: WorkflowNode,
    _output?: Record<string, unknown>
  ): WorkflowNode[] {
    const edges = workflow.edges.filter(e => e.source === currentNode.id)
    return edges
      .map(edge => workflow.nodes.find(n => n.id === edge.target))
      .filter((n): n is WorkflowNode => n !== undefined)
  }

  /**
   * 获取实例
   */
  getInstance(instanceId: string): WorkflowInstance | undefined {
    return this.instances.get(instanceId)
  }

  /**
   * 获取节点状态
   */
  getNodeState(instanceId: string, nodeId: string): OrchestratorNodeState | undefined {
    return this.nodeStates.get(instanceId)?.[nodeId]
  }

  /**
   * 获取所有实例
   */
  getAllInstances(): WorkflowInstance[] {
    return Array.from(this.instances.values())
  }

  /**
   * 取消执行
   */
  cancel(instanceId: string): void {
    const instance = this.instances.get(instanceId)
    if (instance && instance.status === InstanceStatus.RUNNING) {
      instance.status = InstanceStatus.CANCELLED
      instance.metadata.endedAt = new Date().toISOString()
    }
  }

  /**
   * 暂停执行
   */
  pause(instanceId: string): void {
    const instance = this.instances.get(instanceId)
    if (instance && instance.status === InstanceStatus.RUNNING) {
      instance.status = InstanceStatus.PENDING
    }
  }

  /**
   * 恢复执行
   */
  resume(instanceId: string): void {
    const instance = this.instances.get(instanceId)
    if (instance && instance.status === InstanceStatus.PENDING) {
      instance.status = InstanceStatus.RUNNING
    }
  }

  /**
   * 获取统计信息
   */
  getStatistics(workflowId: string): {
    totalInstances: number
    completed: number
    failed: number
    cancelled: number
    avgDuration: number
  } {
    const instances = this.getAllInstances().filter(i => i.workflowId === workflowId)

    return {
      totalInstances: instances.length,
      completed: instances.filter(i => i.status === InstanceStatus.COMPLETED).length,
      failed: instances.filter(i => i.status === InstanceStatus.FAILED).length,
      cancelled: instances.filter(i => i.status === InstanceStatus.CANCELLED).length,
      avgDuration:
        instances.length > 0
          ? instances.reduce((sum, i) => sum + (i.metadata.duration || 0), 0) / instances.length
          : 0,
    }
  }
}

// 导出单例
export const visualWorkflowOrchestrator = new VisualWorkflowOrchestrator()

// 导出类型
export type { WorkflowNode, WorkflowEdge, WorkflowDefinition }
export type { ExecutionContext } from './types'
