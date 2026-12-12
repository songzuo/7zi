/**
 * useWorkflowExecution - 工作流执行 Hook
 *
 * 当前仅维护执行日志与执行中状态。真实节点执行尚未接通：
 * VisualWorkflowOrchestrator 的 executeNodeLogic 仍是示例实现，
 * 因此这里不再用固定时长的模拟执行伪造 COMPLETED 结果。
 */

import { useState, useCallback } from 'react'
import type { Edge, Node } from 'reactflow'
import type { ExecutionLog, ExecutionState } from '../types'

interface UseWorkflowExecutionProps {
  workflowId?: string
  nodes: Node[]
  edges: Edge[]
}

export const WORKFLOW_EXECUTION_NOT_WIRED_MESSAGE =
  '工作流执行尚未接入真实节点执行器（VisualWorkflowOrchestrator 节点逻辑仍为示例实现），已拒绝模拟执行'

export function useWorkflowExecution({ workflowId, nodes, edges }: UseWorkflowExecutionProps) {
  const [executionState, setExecutionState] = useState<ExecutionState | null>(null)
  const [isExecuting, setIsExecuting] = useState(false)
  const [logs, setLogs] = useState<ExecutionLog[]>([])

  const addLog = useCallback((log: Omit<ExecutionLog, 'timestamp'>) => {
    setLogs(prev => [
      ...prev,
      {
        ...log,
        timestamp: new Date().toISOString(),
      },
    ])
  }, [])

  const startExecution = useCallback(async () => {
    setLogs([])

    if (!workflowId) {
      const message = 'Workflow ID is required for execution'
      console.error(message)
      addLog({ level: 'error', message })
      return
    }

    // 保留已构建定义的计数信息用于诊断，但不执行任何节点，
    // 也绝不把未执行的工作流标记为完成。
    addLog({
      level: 'warn',
      message: WORKFLOW_EXECUTION_NOT_WIRED_MESSAGE,
      data: {
        workflowId,
        nodeCount: nodes.length,
        edgeCount: edges.length,
      },
    })
    setExecutionState(null)
  }, [workflowId, nodes, edges, addLog])

  const stopExecution = useCallback(() => {
    setIsExecuting(false)
    addLog({
      level: 'warn',
      message: '工作流执行已停止',
    })
  }, [addLog])

  return {
    executionState,
    isExecuting,
    logs,
    startExecution,
    stopExecution,
  }
}
