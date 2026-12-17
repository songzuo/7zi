/**
 * @fileoverview Data Import Validator
 * @description 数据验证器，支持多种验证规则和自定义验证
 * @version 1.13.0
 */

import { logger } from '../logger'
import type {
  ValidationRule,
  ValidationResult,
  ValidationError,
  ValidationWarning,
  ValidationLevel,
} from './types'

/**
 * 跨行验证上下文
 *
 * `unique` 规则是跨行规则：必须在整个数据集上共享"已见值"状态，
 * 因此状态保存在 `validate()` 的逐行循环里，而不是规则的实例上。
 */
interface ValidationContext {
  /** unique 规则已见值集合，键 = 规则唯一标识，值为归一化后的值集合 */
  uniqueSeen: Map<string, Set<string>>
}

/**
 * 数据验证器
 */
export class ImportValidator {
  /**
   * 验证数据
   */
  async validate(
    data: Record<string, unknown>[],
    rules: ValidationRule[],
    level: ValidationLevel = 'normal'
  ): Promise<ValidationResult> {
    const errors: ValidationError[] = []
    const warnings: ValidationWarning[] = []
    let validRows = 0
    let invalidRows = 0
    let warningRows = 0

    // 跨行上下文：unique 规则需要在整个数据集上共享已见值
    const context: ValidationContext = {
      uniqueSeen: new Map<string, Set<string>>(),
    }

    for (let i = 0; i < data.length; i++) {
      const row = data[i]
      const rowNumber = i + 1
      let rowHasErrors = false
      let rowHasWarnings = false

      for (const rule of rules) {
        const result = await this.validateField(row, rule, rowNumber, level, context)

        if (result.error) {
          errors.push(result.error)
          rowHasErrors = true
        }

        if (result.warning) {
          warnings.push(result.warning)
          rowHasWarnings = true
        }
      }

      // 统计口径（R284 修正）：
      // - invalidRows = 含至少一条 error 的行数
      // - validRows   = 不含 error 的行数（含仅含 warning 的行）
      // - warningRows = 含至少一条 warning 的行数（不论是否同时含 error）
      // 保证 invalidRows + validRows === totalRows，且 warningRows <= totalRows
      if (rowHasErrors) {
        invalidRows++
      } else {
        validRows++
      }

      if (rowHasWarnings) {
        warningRows++
      }
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      stats: {
        totalRows: data.length,
        validRows,
        invalidRows,
        warningRows,
      },
    }
  }

  /**
   * 验证单个字段
   */
  private async validateField(
    row: Record<string, unknown>,
    rule: ValidationRule,
    rowNumber: number,
    level: ValidationLevel,
    context: ValidationContext
  ): Promise<{ error?: ValidationError; warning?: ValidationWarning }> {
    const value = row[rule.field]
    const ruleLevel = rule.level || 'error'

    // 根据验证级别决定是否执行
    if (level === 'strict' && ruleLevel === 'warning') {
      // 严格模式下，警告也视为错误
      const result = await this.executeRule(value, row, rule, context)
      if (result) {
        return {
          error: {
            row: rowNumber,
            field: rule.field,
            message: result,
            value,
            rule: rule.type,
          },
        }
      }
    } else if (level === 'loose' && ruleLevel === 'error') {
      // 宽松模式下，错误降级为警告
      const result = await this.executeRule(value, row, rule, context)
      if (result) {
        return {
          warning: {
            row: rowNumber,
            field: rule.field,
            message: result,
            value,
          },
        }
      }
    } else {
      // 正常模式
      const result = await this.executeRule(value, row, rule, context)
      if (result) {
        if (ruleLevel === 'error') {
          return {
            error: {
              row: rowNumber,
              field: rule.field,
              message: result,
              value,
              rule: rule.type,
            },
          }
        } else {
          return {
            warning: {
              row: rowNumber,
              field: rule.field,
              message: result,
              value,
            },
          }
        }
      }
    }

    return {}
  }

  /**
   * 执行验证规则
   */
  private async executeRule(
    value: unknown,
    row: Record<string, unknown>,
    rule: ValidationRule,
    context: ValidationContext
  ): Promise<string | null> {
    try {
      switch (rule.type) {
        case 'required':
          return this.validateRequired(value, rule)
        case 'type':
          return this.validateType(value, rule)
        case 'format':
          return this.validateFormat(value, rule)
        case 'range':
          return this.validateRange(value, rule)
        case 'unique':
          return this.validateUnique(value, row, rule, context)
        case 'custom':
          return await this.validateCustom(value, row, rule)
        default:
          return null
      }
    } catch (error) {
      // 规则自身崩溃时不能静默降级为"验证失败"：
      // 必须让调用方能区分"规则判定失败"与"规则执行异常"，
      // 且异常信息要包含在返回消息里（R284 修正）。
      logger.error(`验证规则执行失败: ${rule.type}`, error, { category: 'import-validator' })
      return this.formatRuleError(error, rule)
    }
  }

  /**
   * 将规则执行异常格式化为可辨识的错误消息
   */
  private formatRuleError(error: unknown, rule: ValidationRule): string {
    const detail =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
          ? error
          : (() => {
              try {
                return JSON.stringify(error)
              } catch {
                return String(error)
              }
            })()

    // 自定义规则执行异常
    if (rule.type === 'custom') {
      return `自定义规则执行异常: ${detail}`
    }

    return `验证规则执行异常 (${rule.type}): ${detail}`
  }

  /**
   * 验证必填字段
   */
  private validateRequired(value: unknown, rule: ValidationRule): string | null {
    if (value === null || value === undefined || value === '') {
      return rule.message || `字段 "${rule.field}" 是必填的`
    }
    return null
  }

  /**
   * 验证字段类型
   */
  private validateType(value: unknown, rule: ValidationRule): string | null {
    const expectedType = rule.params?.type as string

    if (value === null || value === undefined) {
      return null // 空值由 required 规则处理
    }

    let isValid = false

    switch (expectedType) {
      case 'string':
        isValid = typeof value === 'string'
        break
      case 'number':
        isValid = typeof value === 'number' && !isNaN(value)
        break
      case 'boolean':
        isValid = typeof value === 'boolean'
        break
      case 'date':
        isValid = !isNaN(Date.parse(String(value)))
        break
      case 'array':
        isValid = Array.isArray(value)
        break
      case 'object':
        isValid = typeof value === 'object' && !Array.isArray(value)
        break
      default:
        return `未知类型: ${expectedType}`
    }

    if (!isValid) {
      return rule.message || `字段 "${rule.field}" 必须是 ${expectedType} 类型`
    }

    return null
  }

  /**
   * 验证字段格式
   */
  private validateFormat(value: unknown, rule: ValidationRule): string | null {
    if (value === null || value === undefined) {
      return null
    }

    const format = rule.params?.format as string
    const strValue = String(value)

    let regex: RegExp

    switch (format) {
      case 'email':
        regex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
        break
      case 'phone':
        regex = /^\+?[\d\s-()]+$/
        break
      case 'url':
        regex = /^https?:\/\/.+/
        break
      case 'uuid':
        regex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        break
      case 'date':
        regex = /^\d{4}-\d{2}-\d{2}$/
        break
      case 'datetime':
        regex = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/
        break
      case 'custom': {
        const pattern = rule.params?.pattern
        if (typeof pattern !== 'string' || pattern === '') {
          return `字段 "${rule.field}" 的自定义格式缺少 pattern 参数`
        }
        try {
          regex = new RegExp(pattern)
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error)
          return `字段 "${rule.field}" 的自定义格式正则无效: ${detail}`
        }
        break
      }
      default:
        return `未知格式: ${format}`
    }

    if (!regex.test(strValue)) {
      return rule.message || `字段 "${rule.field}" 格式不正确`
    }

    return null
  }

  /**
   * 验证字段范围
   */
  private validateRange(value: unknown, rule: ValidationRule): string | null {
    if (value === null || value === undefined) {
      return null
    }

    const min = rule.params?.min as number
    const max = rule.params?.max as number

    if (typeof value === 'number') {
      if (min !== undefined && value < min) {
        return rule.message || `字段 "${rule.field}" 必须大于或等于 ${min}`
      }
      if (max !== undefined && value > max) {
        return rule.message || `字段 "${rule.field}" 必须小于或等于 ${max}`
      }
    } else if (typeof value === 'string') {
      const length = value.length
      if (min !== undefined && length < min) {
        return rule.message || `字段 "${rule.field}" 长度必须大于或等于 ${min}`
      }
      if (max !== undefined && length > max) {
        return rule.message || `字段 "${rule.field}" 长度必须小于或等于 ${max}`
      }
    } else if (Array.isArray(value)) {
      const length = value.length
      if (min !== undefined && length < min) {
        return rule.message || `字段 "${rule.field}" 数量必须大于或等于 ${min}`
      }
      if (max !== undefined && length > max) {
        return rule.message || `字段 "${rule.field}" 数量必须小于或等于 ${max}`
      }
    }

    return null
  }

  /**
   * 验证唯一性（跨行规则）
   *
   * 已见值集合保存在 `ValidationContext` 中，在 `validate()` 的逐行循环里共享，
   * 因此同一批次内重复出现的值会被检出。
   *
   * 归一化规则：
   * - 字符串：默认 `trim()`；`params.caseSensitive === false` 时额外转小写（默认区分大小写）
   * - 数字 / 布尔：按原始值归一（数字 `1` 与字符串 `'1'` 视为不同值）
   * - 空值（null / undefined / trim 后为空串）不参与唯一性判定（交由 required 规则处理）
   */
  private validateUnique(
    value: unknown,
    row: Record<string, unknown>,
    rule: ValidationRule,
    context: ValidationContext
  ): string | null {
    const scopeKey = this.buildUniqueScopeKey(rule, row)
    const normalized = this.normalizeUniqueValue(value, rule)

    // 空值不参与唯一性判定
    if (normalized === null) {
      return null
    }

    let seen = context.uniqueSeen.get(scopeKey)
    if (!seen) {
      seen = new Set<string>()
      context.uniqueSeen.set(scopeKey, seen)
    }

    const displayValue = this.formatUniqueDisplayValue(value)

    if (seen.has(normalized)) {
      const detail = `字段 "${rule.field}" 的值 "${displayValue}" 重复`
      return rule.message ? `${rule.message} (${detail})` : detail
    }

    seen.add(normalized)
    return null
  }

  /**
   * 构造 unique 规则的约束域键
   *
   * 键 = 字段名 + 约束域参数（scope / target / group / by / within）。
   * 不同字段的同名值互不影响（避免误报）。
   *
   * 约束域参数语义：若该参数名在当前行中存在对应字段，则取该字段的行内值作为
   * 分组维度（例如 `params.scope: 'region'` 表示"同一 region 内唯一"）；
   * 否则按字面量常量处理（例如 `params.scope: 'global'` 表示全局唯一）。
   */
  private buildUniqueScopeKey(
    rule: ValidationRule,
    row: Record<string, unknown>
  ): string {
    const params = rule.params || {}
    const parts: string[] = [rule.field]

    // 复合唯一：params.fields 存在时按组合字段生成约束域
    const compositeFields = params.fields
    if (Array.isArray(compositeFields) && compositeFields.length > 0) {
      parts[0] = compositeFields.map((f) => String(f)).join('+')
    }

    for (const key of ['scope', 'target', 'group', 'by', 'within']) {
      const scope = params[key]
      if (scope === undefined || scope === null) {
        continue
      }
      const scopeName = String(scope)
      // 作用域指向行内字段时按字段值分组，否则作为字面量常量
      const scopeValue =
        Object.prototype.hasOwnProperty.call(row, scopeName)
          ? this.formatUniqueDisplayValue(row[scopeName])
          : scopeName
      parts.push(`${key}=${scopeValue}`)
    }

    return parts.join('|')
  }

  /**
   * 归一化唯一性比较用的值
   */
  private normalizeUniqueValue(value: unknown, rule: ValidationRule): string | null {
    const params = rule.params || {}

    if (value === null || value === undefined) {
      return null
    }

    if (typeof value === 'string') {
      const trimmed = params.trim === false ? value : value.trim()
      if (trimmed === '') {
        return null
      }
      const normalized = params.caseSensitive === false ? trimmed.toLowerCase() : trimmed
      return `string:${normalized}`
    }

    if (typeof value === 'number') {
      if (Number.isNaN(value)) {
        return null
      }
      return `number:${value}`
    }

    if (typeof value === 'boolean') {
      return `boolean:${value}`
    }

    if (value instanceof Date) {
      return `date:${value.getTime()}`
    }

    if (typeof value === 'object') {
      try {
        return `object:${JSON.stringify(value)}`
      } catch {
        return `object:${String(value)}`
      }
    }

    return `${typeof value}:${String(value)}`
  }

  /**
   * 用于错误消息展示的原始值
   */
  private formatUniqueDisplayValue(value: unknown): string {
    if (value === null) return 'null'
    if (value === undefined) return 'undefined'
    if (typeof value === 'object') {
      try {
        return JSON.stringify(value)
      } catch {
        return String(value)
      }
    }
    return String(value)
  }

  /**
   * 自定义验证
   */
  private async validateCustom(
    value: unknown,
    row: Record<string, unknown>,
    rule: ValidationRule
  ): Promise<string | null> {
    if (rule.validate) {
      const result = rule.validate(value, row)
      if (typeof result === 'string') {
        return result
      } else if (result === false) {
        return rule.message || `字段 "${rule.field}" 验证失败`
      }
    }
    return null
  }

  /**
   * 创建常用验证规则
   */
  static createRules(): {
    required: (field: string, message?: string) => ValidationRule
    type: (field: string, type: string, message?: string) => ValidationRule
    email: (field: string, message?: string) => ValidationRule
    phone: (field: string, message?: string) => ValidationRule
    url: (field: string, message?: string) => ValidationRule
    range: (field: string, min?: number, max?: number, message?: string) => ValidationRule
    custom: (field: string, validate: (value: unknown, row: Record<string, unknown>) => boolean | string, message?: string) => ValidationRule
  } {
    return {
      required: (field: string, message?: string) => ({
        type: 'required',
        field,
        message,
      }),
      type: (field: string, type: string, message?: string) => ({
        type: 'type',
        field,
        params: { type },
        message,
      }),
      email: (field: string, message?: string) => ({
        type: 'format',
        field,
        params: { format: 'email' },
        message: message || `字段 "${field}" 必须是有效的邮箱地址`,
      }),
      phone: (field: string, message?: string) => ({
        type: 'format',
        field,
        params: { format: 'phone' },
        message: message || `字段 "${field}" 必须是有效的电话号码`,
      }),
      url: (field: string, message?: string) => ({
        type: 'format',
        field,
        params: { format: 'url' },
        message: message || `字段 "${field}" 必须是有效的 URL`,
      }),
      range: (field: string, min?: number, max?: number, message?: string) => ({
        type: 'range',
        field,
        params: { min, max },
        message,
      }),
      custom: (
        field: string,
        validate: (value: unknown, row: Record<string, unknown>) => boolean | string,
        message?: string
      ) => ({
        type: 'custom',
        field,
        validate,
        message,
      }),
    }
  }
}

// 导出单例
export const importValidator = new ImportValidator()