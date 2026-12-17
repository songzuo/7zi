/**
 * @fileoverview R284-A Import Validator Regression Tests
 * @description 数据导入校验器 unique 规则实现 + 统计口径 + 异常可辨识性回归测试
 * @version 1.13.0
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { ImportValidator } from '../validator'
import type { ValidationRule } from '../types'

describe('R284-A ImportValidator', () => {
  let validator: ImportValidator

  beforeEach(() => {
    validator = new ImportValidator()
  })

  // ==========================================================================
  // 缺陷 1（P0）—— unique 规则实现
  // ==========================================================================
  describe('unique 规则（缺陷 1 / P0）', () => {
    it('应检出重复值并使 valid=false', async () => {
      const data = [{ phone: '13800138000' }, { phone: '13800138000' }]

      const result = await validator.validate(data, [{ type: 'unique', field: 'phone' }])

      expect(result.valid).toBe(false)
      expect(result.errors).toHaveLength(1)
      expect(result.errors[0].row).toBe(2)
      expect(result.errors[0].field).toBe('phone')
      expect(result.errors[0].rule).toBe('unique')
    })

    it('重复值错误消息应包含字段名与重复值', async () => {
      const data = [{ email: 'dup@example.com' }, { email: 'dup@example.com' }]

      const result = await validator.validate(data, [{ type: 'unique', field: 'email' }])

      expect(result.errors).toHaveLength(1)
      expect(result.errors[0].message).toContain('email')
      expect(result.errors[0].message).toContain('dup@example.com')
    })

    it('unique 规则跨行生效（第三行重复同样报错）', async () => {
      const data = [
        { orderNo: 'A-1' },
        { orderNo: 'A-2' },
        { orderNo: 'A-1' },
        { orderNo: 'A-3' },
        { orderNo: 'A-2' },
      ]

      const result = await validator.validate(data, [{ type: 'unique', field: 'orderNo' }])

      expect(result.valid).toBe(false)
      expect(result.errors).toHaveLength(2)
      expect(result.errors.map((e) => e.row).sort()).toEqual([3, 5])
    })

    it('不重复的数据应全部通过', async () => {
      const data = [{ phone: '13800138001' }, { phone: '13800138002' }, { phone: '13800138003' }]

      const result = await validator.validate(data, [{ type: 'unique', field: 'phone' }])

      expect(result.valid).toBe(true)
      expect(result.errors).toHaveLength(0)
      expect(result.stats.invalidRows).toBe(0)
      expect(result.stats.validRows).toBe(3)
    })

    it('unique 规则在 warning 级别下记为警告而非错误', async () => {
      const data = [{ code: 'X1' }, { code: 'X1' }]

      const result = await validator.validate(data, [
        { type: 'unique', field: 'code', level: 'warning' },
      ])

      expect(result.valid).toBe(true)
      expect(result.errors).toHaveLength(0)
      expect(result.warnings).toHaveLength(1)
      expect(result.warnings[0].row).toBe(2)
      expect(result.warnings[0].field).toBe('code')
      expect(result.stats.warningRows).toBe(1)
      expect(result.stats.validRows).toBe(2)
    })

    it('unique 规则在 strict 模式下 warning 升级为 error', async () => {
      const data = [{ code: 'X1' }, { code: 'X1' }]

      const result = await validator.validate(
        data,
        [{ type: 'unique', field: 'code', level: 'warning' }],
        'strict'
      )

      expect(result.valid).toBe(false)
      expect(result.errors).toHaveLength(1)
      expect(result.errors[0].rule).toBe('unique')
    })

    it('unique 规则在 loose 模式下 error 降级为 warning', async () => {
      const data = [{ code: 'X1' }, { code: 'X1' }]

      const result = await validator.validate(
        data,
        [{ type: 'unique', field: 'code' }],
        'loose'
      )

      expect(result.valid).toBe(true)
      expect(result.errors).toHaveLength(0)
      expect(result.warnings).toHaveLength(1)
    })

    it('字符串默认区分大小写（ABC 与 abc 不算重复）', async () => {
      const data = [{ sku: 'ABC' }, { sku: 'abc' }]

      const result = await validator.validate(data, [{ type: 'unique', field: 'sku' }])

      expect(result.valid).toBe(true)
      expect(result.errors).toHaveLength(0)
    })

    it('params.caseSensitive=false 时大小写归一后视为重复', async () => {
      const data = [{ sku: 'ABC' }, { sku: 'abc' }]

      const result = await validator.validate(data, [
        { type: 'unique', field: 'sku', params: { caseSensitive: false } },
      ])

      expect(result.valid).toBe(false)
      expect(result.errors).toHaveLength(1)
      expect(result.errors[0].row).toBe(2)
    })

    it('字符串默认做 trim 归一（前后空格视为重复）', async () => {
      const data = [{ name: 'John' }, { name: '  John  ' }]

      const result = await validator.validate(data, [{ type: 'unique', field: 'name' }])

      expect(result.valid).toBe(false)
      expect(result.errors).toHaveLength(1)
      expect(result.errors[0].message).toContain('John')
    })

    it('params.trim=false 时不做 trim 归一', async () => {
      const data = [{ name: 'John' }, { name: ' John' }]

      const result = await validator.validate(data, [
        { type: 'unique', field: 'name', params: { trim: false } },
      ])

      expect(result.valid).toBe(true)
    })

    it('数字按原始值归一（1 与 1 视为重复）', async () => {
      const data = [{ amount: 1 }, { amount: 1 }, { amount: 2 }]

      const result = await validator.validate(data, [{ type: 'unique', field: 'amount' }])

      expect(result.valid).toBe(false)
      expect(result.errors).toHaveLength(1)
      expect(result.errors[0].row).toBe(2)
    })

    it('数字与字符串属不同类型，不视为重复', async () => {
      const data = [{ amount: 1 }, { amount: '1' }]

      const result = await validator.validate(data, [{ type: 'unique', field: 'amount' }])

      expect(result.valid).toBe(true)
    })

    it('布尔值按原始值归一', async () => {
      const data = [{ active: true }, { active: true }, { active: false }]

      const result = await validator.validate(data, [{ type: 'unique', field: 'active' }])

      expect(result.valid).toBe(false)
      expect(result.errors).toHaveLength(1)
    })

    it('相同值出现在不同字段不误报', async () => {
      const data = [
        { email: 'same@example.com', phone: 'same@example.com' },
        { email: 'other@example.com', phone: 'same@example.com' },
      ]

      const result = await validator.validate(data, [
        { type: 'unique', field: 'email' },
        { type: 'unique', field: 'phone' },
      ])

      expect(result.valid).toBe(false)
      expect(result.errors).toHaveLength(1)
      expect(result.errors[0].field).toBe('phone')
    })

    it('空值不参与唯一性判定（交由 required 规则处理）', async () => {
      const data = [{ code: null }, { code: undefined }, { code: '' }]

      const result = await validator.validate(data, [{ type: 'unique', field: 'code' }])

      expect(result.valid).toBe(true)
      expect(result.errors).toHaveLength(0)
    })

    it('不同 scope 参数的同名值互不影响', async () => {
      const data = [
        { code: 'A', region: 'cn' },
        { code: 'A', region: 'us' },
        { code: 'A', region: 'cn' },
      ]

      const result = await validator.validate(data, [
        { type: 'unique', field: 'code', params: { scope: 'region' } },
      ])

      expect(result.valid).toBe(false)
      expect(result.errors).toHaveLength(1)
      expect(result.errors[0].row).toBe(3)
    })

    it('自定义 unique 消息应保留并附带重复详情', async () => {
      const data = [{ code: 'A' }, { code: 'A' }]

      const result = await validator.validate(data, [
        { type: 'unique', field: 'code', message: '编码不能重复' },
      ])

      expect(result.errors).toHaveLength(1)
      expect(result.errors[0].message).toContain('编码不能重复')
      expect(result.errors[0].message).toContain('code')
      expect(result.errors[0].message).toContain('A')
    })

    it('每次 validate 调用使用独立状态（不跨批次泄漏）', async () => {
      const rules: ValidationRule[] = [{ type: 'unique', field: 'code' }]

      const first = await validator.validate([{ code: 'A' }, { code: 'A' }], rules)
      expect(first.valid).toBe(false)

      const second = await validator.validate([{ code: 'A' }], rules)
      expect(second.valid).toBe(true)
      expect(second.errors).toHaveLength(0)
    })
  })

  // ==========================================================================
  // 缺陷 2（P1）—— 统计口径
  // ==========================================================================
  describe('stats 统计口径（缺陷 2 / P1）', () => {
    it('validRows + invalidRows 应等于 totalRows', async () => {
      const data = [{ name: 'ok' }, { name: '' }, { name: 'ok2' }]

      const result = await validator.validate(data, [{ type: 'required', field: 'name' }])

      expect(result.stats.totalRows).toBe(3)
      expect(result.stats.validRows + result.stats.invalidRows).toBe(3)
    })

    it('仅含 warning 的行应同时计入 validRows 与 warningRows', async () => {
      const data = [{ name: 'ok' }, { name: '' }]

      const result = await validator.validate(data, [
        { type: 'required', field: 'name', level: 'warning' },
      ])

      expect(result.stats.totalRows).toBe(2)
      expect(result.stats.validRows).toBe(2)
      expect(result.stats.invalidRows).toBe(0)
      expect(result.stats.warningRows).toBe(1)
      expect(result.stats.validRows + result.stats.invalidRows).toBe(2)
    })

    it('同时含 error 与 warning 的行应计入 invalidRows 且 warningRows 也计数', async () => {
      const data = [{ name: '', age: 'x' }]

      const result = await validator.validate(data, [
        { type: 'required', field: 'name' },
        { type: 'type', field: 'age', params: { type: 'number' }, level: 'warning' },
      ])

      expect(result.stats.totalRows).toBe(1)
      expect(result.stats.invalidRows).toBe(1)
      expect(result.stats.validRows).toBe(0)
      expect(result.stats.warningRows).toBe(1)
      expect(result.stats.validRows + result.stats.invalidRows).toBe(1)
      expect(result.stats.warningRows).toBeLessThanOrEqual(result.stats.totalRows)
    })

    it('warningRows 永不超过 totalRows', async () => {
      const data = [{ name: '' }, { name: '' }, { name: '' }]

      const result = await validator.validate(data, [
        { type: 'required', field: 'name', level: 'warning' },
      ])

      expect(result.stats.warningRows).toBe(3)
      expect(result.stats.warningRows).toBeLessThanOrEqual(result.stats.totalRows)
      expect(result.stats.validRows + result.stats.invalidRows).toBe(result.stats.totalRows)
    })

    it('空数据集统计全为 0 且口径自洽', async () => {
      const result = await validator.validate([], [{ type: 'required', field: 'name' }])

      expect(result.stats.totalRows).toBe(0)
      expect(result.stats.validRows).toBe(0)
      expect(result.stats.invalidRows).toBe(0)
      expect(result.stats.warningRows).toBe(0)
      expect(result.stats.validRows + result.stats.invalidRows).toBe(result.stats.totalRows)
    })
  })

  // ==========================================================================
  // 缺陷 3（P1）—— 异常不得静默吞掉
  // ==========================================================================
  describe('自定义规则异常（缺陷 3 / P1）', () => {
    it('自定义规则抛异常时应产生可辨识的错误消息', async () => {
      const data = [{ code: 'X' }]

      const result = await validator.validate(data, [
        {
          type: 'custom',
          field: 'code',
          validate: () => {
            throw new Error('规则炸了')
          },
        },
      ])

      expect(result.valid).toBe(false)
      expect(result.errors).toHaveLength(1)
      expect(result.errors[0].message).toContain('自定义规则执行异常')
      expect(result.errors[0].message).toContain('规则炸了')
    })

    it('自定义规则异常应计入 error 统计', async () => {
      const data = [{ code: 'X' }]

      const result = await validator.validate(data, [
        {
          type: 'custom',
          field: 'code',
          validate: () => {
            throw new Error('boom')
          },
        },
      ])

      expect(result.stats.invalidRows).toBe(1)
      expect(result.stats.validRows).toBe(0)
      expect(result.stats.validRows + result.stats.invalidRows).toBe(result.stats.totalRows)
    })

    it('自定义规则抛非 Error 值时也应可辨识', async () => {
      const data = [{ code: 'X' }]

      const result = await validator.validate(data, [
        {
          type: 'custom',
          field: 'code',
          validate: () => {
            // eslint-disable-next-line @typescript-eslint/only-throw-error
            throw '字符串异常'
          },
        },
      ])

      expect(result.errors).toHaveLength(1)
      expect(result.errors[0].message).toContain('自定义规则执行异常')
      expect(result.errors[0].message).toContain('字符串异常')
    })

    it('自定义规则 level=warning 抛异常时应记为 warning 且 valid 保持 true', async () => {
      const data = [{ code: 'X' }]

      const result = await validator.validate(data, [
        {
          type: 'custom',
          field: 'code',
          level: 'warning',
          validate: () => {
            throw new Error('warn boom')
          },
        },
      ])

      expect(result.valid).toBe(true)
      expect(result.warnings).toHaveLength(1)
      expect(result.warnings[0].message).toContain('warn boom')
    })
  })

  // ==========================================================================
  // 其他：格式校验健壮性 + 既有行为不回归
  // ==========================================================================
  describe('其他与回归', () => {
    it('非法 custom 正则应给出明确消息而非抛出', async () => {
      const data = [{ code: 'abc' }]

      const result = await validator.validate(data, [
        { type: 'format', field: 'code', params: { format: 'custom', pattern: '([' } },
      ])

      expect(result.errors).toHaveLength(1)
      expect(result.errors[0].message).toContain('正则无效')
    })

    it('custom 格式缺少 pattern 参数应给出明确消息', async () => {
      const data = [{ code: 'abc' }]

      const result = await validator.validate(data, [
        { type: 'format', field: 'code', params: { format: 'custom' } },
      ])

      expect(result.errors).toHaveLength(1)
      expect(result.errors[0].message).toContain('缺少 pattern')
    })

    it('既有行为不回归：required / type / format / range / custom 仍按原语义工作', async () => {
      const data = [
        { name: '', age: 'x', email: 'bad', score: 200, code: 'ab' },
      ]

      const result = await validator.validate(data, [
        { type: 'required', field: 'name' },
        { type: 'type', field: 'age', params: { type: 'number' } },
        { type: 'format', field: 'email', params: { format: 'email' } },
        { type: 'range', field: 'score', params: { min: 0, max: 100 } },
        {
          type: 'custom',
          field: 'code',
          validate: (v) => typeof v === 'string' && v.length === 6,
        },
      ])

      expect(result.valid).toBe(false)
      expect(result.errors).toHaveLength(5)
      expect(result.stats.invalidRows).toBe(1)
      expect(result.stats.validRows).toBe(0)
    })

    it('既有行为不回归：未知类型与未知格式仍返回原有提示', async () => {
      const data = [{ a: 'x' }]

      const typeResult = await validator.validate(data, [
        { type: 'type', field: 'a', params: { type: '不存在的类型' } },
      ])
      expect(typeResult.errors[0].message).toContain('未知类型')

      const formatResult = await validator.validate(data, [
        { type: 'format', field: 'a', params: { format: '不存在的格式' } },
      ])
      expect(formatResult.errors[0].message).toContain('未知格式')
    })

    it('既有行为不回归：strict / loose 模式语义保持不变', async () => {
      const data = [{ name: '' }]
      const rules: ValidationRule[] = [{ type: 'required', field: 'name', level: 'warning' }]

      const normal = await validator.validate(data, rules, 'normal')
      expect(normal.valid).toBe(true)
      expect(normal.warnings).toHaveLength(1)

      const strict = await validator.validate(data, rules, 'strict')
      expect(strict.valid).toBe(false)
      expect(strict.errors).toHaveLength(1)

      const loose = await validator.validate(data, rules, 'loose')
      expect(loose.valid).toBe(true)
    })
  })
})
