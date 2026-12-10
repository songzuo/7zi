/**
 * 高级条件节点执行器
 * 支持复杂条件表达式、多分支、嵌套条件
 */

import { NodeExecutor, ExecutionContext, ExecutionResult, addLog } from '../../lib/workflow/types'
import { NodeType, NodeStatus, WorkflowNode } from '@/types/workflow'
import { evaluateSafeBooleanExpression, isSafeExpression } from '../../lib/workflow/safe-expression'

/**
 * 条件分支配置
 */
export interface ConditionBranch {
  expression: string // 条件表达式
  label: string // 分支标签
  targetNodeId?: string // 目标节点ID（可选，用于路由）
}

/**
 * 高级条件节点配置
 */
export interface AdvancedConditionConfig {
  branches: ConditionBranch[] // 条件分支列表
  defaultBranch?: string // 默认分支标签
  operator?: 'AND' | 'OR' // 多条件操作符
  timeout?: number // 超时时间（秒）
}

export class AdvancedConditionNodeExecutor implements NodeExecutor {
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

    // 支持新旧两种配置格式
    const hasOldConfig = node.conditionConfig
    const hasNewConfig = node.config?.advancedCondition

    if (!hasOldConfig && !hasNewConfig) {
      errors.push('条件节点必须配置 conditionConfig 或 config.advancedCondition')
    }

    // 验证高级配置
    if (hasNewConfig) {
      const advancedConfig = node.config?.advancedCondition as AdvancedConditionConfig | undefined

      if (!advancedConfig || !advancedConfig.branches || advancedConfig.branches.length === 0) {
        errors.push('高级条件节点必须包含至少一个分支')
      }

      advancedConfig?.branches?.forEach((branch, index) => {
        if (!branch.expression) {
          errors.push(`分支 ${index + 1} 缺少表达式`)
        }
        if (!branch.label) {
          errors.push(`分支 ${index + 1} 缺少标签`)
        }
        if (!this.isSafeExpression(branch.expression)) {
          errors.push(`分支 ${index + 1} 的表达式包含不安全的内容`)
        }
      })
    }

    // 验证旧配置
    if (hasOldConfig) {
      if (!node.conditionConfig!.expression) {
        errors.push('条件节点必须包含表达式')
      }
      if (!this.isSafeExpression(node.conditionConfig!.expression)) {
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

    addLog(context, 'info', `开始执行高级条件节点: ${node.name}`)

    try {
      // 检查是否使用高级配置
      const useAdvanced = node.config?.advancedCondition

      let result: {
        matched: boolean
        branchLabel: string
        expression: string
        branches?: ConditionBranch[]
      }

      if (useAdvanced) {
        result = await this.executeAdvancedCondition(node, inputs, variables, context)
      } else {
        result = await this.executeSimpleCondition(node, inputs, variables, context)
      }

      const endTime = new Date()
      const duration = endTime.getTime() - startTime.getTime()

      addLog(context, 'info', `条件判断完成: ${result.branchLabel}`)

      return {
        status: NodeStatus.SUCCESS,
        output: {
          matched: result.matched,
          branchLabel: result.branchLabel,
          expression: result.expression,
          branches: result.branches,
        },
        logs: context.logs,
        metrics: {
          cpuTime: duration,
          memoryUsage: process.memoryUsage?.().heapUsed,
        },
      }
    } catch (error) {
      addLog(
        context,
        'error',
        `条件表达式执行失败: ${error instanceof Error ? error.message : '未知错误'}`
      )

      return {
        status: NodeStatus.FAILED,
        error: {
          nodeId: node.id,
          code: 'CONDITION_EVALUATION_FAILED',
          message: error instanceof Error ? error.message : '条件表达式执行失败',
          stack: error instanceof Error ? error.stack : undefined,
          retryable: false,
        },
        logs: context.logs,
      }
    }
  }

  /**
   * 执行简单条件（兼容旧版）
   */
  private async executeSimpleCondition(
    node: WorkflowNode,
    inputs: Record<string, unknown>,
    variables: Record<string, unknown>,
    context: ExecutionContext
  ): Promise<{ matched: boolean; branchLabel: string; expression: string }> {
    const config = node.conditionConfig!
    const conditionResult = this.evaluateExpression(config.expression, inputs, variables)

    const branchLabel = conditionResult ? config.trueLabel || 'true' : config.falseLabel || 'false'

    addLog(context, 'info', `简单条件判断: ${conditionResult} -> ${branchLabel}`)

    return {
      matched: conditionResult,
      branchLabel,
      expression: config.expression,
    }
  }

  /**
   * 执行高级条件（多分支）
   */
  private async executeAdvancedCondition(
    node: WorkflowNode,
    inputs: Record<string, unknown>,
    variables: Record<string, unknown>,
    context: ExecutionContext
  ): Promise<{
    matched: boolean
    branchLabel: string
    expression: string
    branches: ConditionBranch[]
  }> {
    const advancedConfig = node.config?.advancedCondition as AdvancedConditionConfig | undefined
    if (!advancedConfig) {
      throw new Error('高级条件配置缺失')
    }
    const { branches, defaultBranch } = advancedConfig

    addLog(context, 'info', `评估 ${branches.length} 个条件分支`)

    // 依次评估每个分支
    for (const branch of branches) {
      const branchResult = this.evaluateExpression(branch.expression, inputs, variables)

      addLog(context, 'info', `分支 "${branch.label}": ${branchResult}`)

      if (branchResult) {
        return {
          matched: true,
          branchLabel: branch.label,
          expression: branch.expression,
          branches,
        }
      }
    }

    // 没有匹配的分支，使用默认分支
    const defaultLabel = defaultBranch || 'default'
    addLog(context, 'info', `没有匹配的分支，使用默认分支: ${defaultLabel}`)

    return {
      matched: false,
      branchLabel: defaultLabel,
      expression: 'default',
      branches,
    }
  }

  /**
   * 安全执行条件表达式（受限求值；helper 仅限 safe-expression 白名单）
   */
  private evaluateExpression(
    expression: string,
    inputs: Record<string, unknown>,
    variables: Record<string, unknown>
  ): boolean {
    const context: Record<string, unknown> = { ...inputs, ...variables, inputs, variables, data: { ...inputs, ...variables } }
    return evaluateSafeBooleanExpression(expression, context)
  }

  /**
   * 检查表达式是否安全（白名单解析验证）
   */
  private isSafeExpression(expression: string): boolean {
    return isSafeExpression(expression)
  }
}
