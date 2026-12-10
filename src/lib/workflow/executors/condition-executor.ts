/**
 * 条件节点执行器
 * 支持条件表达式判断
 */

import { NodeExecutor, ExecutionContext, ExecutionResult, addLog } from '../types'
import { NodeType, NodeStatus, WorkflowNode } from '@/types/workflow'
import { evaluateSafeBooleanExpression, isSafeExpression } from '../safe-expression'

export class ConditionNodeExecutor implements NodeExecutor {
  canHandle(nodeType: NodeType): boolean {
    return nodeType === NodeType.CONDITION
  }

  validate(node: WorkflowNode): { valid: boolean; errors: string[] } {
    const errors: string[] = []

    if (!node.id) {
      errors.push('条件节点必须包含 ID')
    }

    if (!node.name) {
      errors.push('条件节点必须包含名称')
    }

    if (!node.conditionConfig) {
      errors.push('条件节点必须配置 conditionConfig')
    } else {
      if (!node.conditionConfig.expression) {
        errors.push('条件节点必须包含表达式')
      }

      // 验证表达式安全性
      if (!this.isSafeExpression(node.conditionConfig.expression)) {
        errors.push('条件表达式包含不安全的内容')
      }
    }

    return {
      valid: errors.length === 0,
      errors,
    }
  }

  async execute(context: ExecutionContext): Promise<ExecutionResult> {
    const startTime = new Date()
    const { node, inputs, variables } = context
    const config = node.conditionConfig!

    addLog(context, 'info', `开始执行条件节点: ${node.name}`)

    try {
      // 安全执行条件表达式
      const conditionResult = this.evaluateExpressionSafe(config.expression, inputs, variables)

      const endTime = new Date()

      addLog(context, 'info', `条件判断完成: ${conditionResult ? 'true' : 'false'}`)

      return {
        status: NodeStatus.SUCCESS,
        output: {
          condition: conditionResult,
          expression: config.expression,
          label: conditionResult ? config.trueLabel || 'true' : config.falseLabel || 'false',
          // branch 是 label 的语义化别名。
          //
          // label 是历史字段名（生产代码 executor.ts / WorkflowExecutor.ts /
          // VisualWorkflowOrchestrator.ts 都读它，不能动），
          // 但 'branch' 才是「走哪条分支」这个语义更准的名字 ——
          // 6 个测试文件都按 branch 断言。两个都给，向后兼容。
          branch: conditionResult ? config.trueLabel || 'true' : config.falseLabel || 'false',
        },
        logs: context.logs,
        metrics: {
          cpuTime: endTime.getTime() - startTime.getTime(),
          memoryUsage: process.memoryUsage?.().heapUsed,
        },
      }
    } catch (error) {
      addLog(
        context,
        'warn',
        `条件表达式执行失败，回退为 false: ${error instanceof Error ? error.message : '未知错误'}`
      )

      // 返回 false 而不是失败，让工作流继续执行
      const endTime = new Date()
      return {
        status: NodeStatus.SUCCESS,
        output: {
          condition: false,
          expression: config.expression,
          label: config.falseLabel || 'false',
          branch: config.falseLabel || 'false',
          error: error instanceof Error ? error.message : '条件表达式执行失败',
        },
        logs: context.logs,
        metrics: {
          cpuTime: endTime.getTime() - startTime.getTime(),
          memoryUsage: process.memoryUsage?.().heapUsed,
        },
      }
    }
  }

  /**
   * 安全执行条件表达式
   * 支持 {{variable}} 模板变量语法；模板值只作为数据读取，
   * 不拼回源码、不进入代码生成路径。
   */
  private evaluateExpressionSafe(
    expression: string,
    inputs: Record<string, unknown>,
    variables: Record<string, unknown>
  ): boolean {
    const context: Record<string, unknown> = { ...inputs, ...variables, inputs, variables, data: { ...inputs, ...variables } }
    return evaluateSafeBooleanExpression(expression, context)
  }

  /**
   * 检查表达式是否安全（白名单解析验证，不再使用危险字符串黑名单）
   */
  private isSafeExpression(expression: string): boolean {
    return isSafeExpression(expression)
  }
}
