/**
 * @fileoverview 导出格式化器单元测试
 * @description 覆盖：日期/布尔/数组/截断/数字/货币/百分比/枚举/JSON/链接/条件格式化
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  dateFormatter,
  booleanFormatter,
  arrayFormatter,
  truncateFormatter,
  numberFormatter,
  currencyFormatter,
  percentFormatter,
  enumFormatter,
  jsonFormatter,
  linkFormatter,
  conditionalFormatter,
} from '../formatters'

describe('export/utils/formatters', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  describe('dateFormatter', () => {
    it('iso 模式应输出 ISO 字符串', () => {
      const d = new Date('2026-03-01T10:20:30Z')
      expect(dateFormatter('iso')(d)).toBe('2026-03-01T10:20:30.000Z')
    })

    it('unix 模式应输出秒级时间戳', () => {
      const d = new Date('2026-03-01T10:20:30Z')
      expect(dateFormatter('unix')(d)).toBe(String(Math.floor(d.getTime() / 1000)))
    })

    it('date 模式应只输出日期部分', () => {
      const d = new Date('2026-03-01T10:20:30Z')
      const out = dateFormatter('date')(d)
      expect(out).not.toContain('10:20')
    })

    it('locale 模式应返回本地化字符串', () => {
      const d = new Date('2026-03-01T10:20:30Z')
      expect(dateFormatter('locale')(d)).toEqual(expect.any(String))
    })

    it('默认模式应为 iso', () => {
      const d = new Date('2026-03-01T10:20:30Z')
      expect(dateFormatter()(d)).toBe('2026-03-01T10:20:30.000Z')
    })

    it('空值应返回空字符串', () => {
      expect(dateFormatter('iso')(null)).toBe('')
      expect(dateFormatter('iso')(undefined)).toBe('')
      expect(dateFormatter('iso')('')).toBe('')
    })

    it('无法解析的日期应返回原始字符串', () => {
      expect(dateFormatter('iso')('not-a-date')).toBe('not-a-date')
    })

    it('数字时间戳应被正确解析', () => {
      const ts = Date.UTC(2026, 0, 1)
      expect(dateFormatter('unix')(ts)).toBe(String(Math.floor(ts / 1000)))
    })
  })

  describe('booleanFormatter', () => {
    it('boolean 值应映射为标签', () => {
      expect(booleanFormatter()(true)).toBe('是')
      expect(booleanFormatter()(false)).toBe('否')
    })

    it('自定义标签应生效', () => {
      expect(booleanFormatter('Y', 'N')(true)).toBe('Y')
      expect(booleanFormatter('Y', 'N')(false)).toBe('N')
    })

    it('数字 0 应为假，其余为真', () => {
      expect(booleanFormatter()(0)).toBe('否')
      expect(booleanFormatter()(1)).toBe('是')
      expect(booleanFormatter()(-5)).toBe('是')
    })

    it('常见真值字符串应识别', () => {
      for (const v of ['true', 'YES', 'y', '1', 'on']) {
        expect(booleanFormatter()(v)).toBe('是')
      }
    })

    it('常见假值字符串应识别', () => {
      for (const v of ['false', 'NO', 'n', '0', 'off']) {
        expect(booleanFormatter()(v)).toBe('否')
      }
    })

    it('空值应返回空字符串', () => {
      expect(booleanFormatter()(null)).toBe('')
      expect(booleanFormatter()(undefined)).toBe('')
      expect(booleanFormatter()('')).toBe('')
    })

    it('NaN 应返回空字符串', () => {
      expect(booleanFormatter()(NaN)).toBe('')
    })

    it('无法判定的字符串应返回空字符串', () => {
      expect(booleanFormatter()('maybe')).toBe('')
    })
  })

  describe('arrayFormatter', () => {
    it('应按分隔符连接', () => {
      expect(arrayFormatter()(['a', 'b', 'c'])).toBe('a, b, c')
    })

    it('自定义分隔符应生效', () => {
      expect(arrayFormatter(' | ')(['a', 'b'])).toBe('a | b')
    })

    it('空数组应返回空字符串', () => {
      expect(arrayFormatter()([])).toBe('')
    })

    it('null / undefined 元素应转为空串', () => {
      expect(arrayFormatter()(['a', null, undefined, 'b'])).toBe('a, , , b')
    })

    it('对象元素应 JSON 序列化', () => {
      expect(arrayFormatter()([{ a: 1 }])).toBe('{"a":1}')
    })

    it('非数组值应转字符串', () => {
      expect(arrayFormatter()('hello')).toBe('hello')
    })

    it('空值应返回空字符串', () => {
      expect(arrayFormatter()(null)).toBe('')
    })
  })

  describe('truncateFormatter', () => {
    it('超过上限应截断并追加省略号', () => {
      expect(truncateFormatter(5)('abcdefgh')).toBe('abcde...')
    })

    it('未超过上限应原样返回', () => {
      expect(truncateFormatter(10)('abc')).toBe('abc')
    })

    it('恰好等于上限不追加省略号', () => {
      expect(truncateFormatter(3)('abc')).toBe('abc')
    })

    it('自定义省略号应生效', () => {
      expect(truncateFormatter(3, '…')('abcdef')).toBe('abc…')
    })

    it('负数上限应按 0 处理', () => {
      expect(truncateFormatter(-5)('abc')).toBe('...')
    })

    it('小数上限应向下取整', () => {
      expect(truncateFormatter(2.9)('abcdef')).toBe('ab...')
    })

    it('空值应返回空字符串', () => {
      expect(truncateFormatter(5)(null)).toBe('')
    })
  })

  describe('numberFormatter', () => {
    it('无参数时应保留原数字', () => {
      expect(numberFormatter()(1234.5)).toBe(1234.5)
    })

    it('数字参数应指定小数位', () => {
      expect(numberFormatter(2)(3.14159)).toBe(3.14)
    })

    it('options.decimals 应指定小数位', () => {
      expect(numberFormatter({ decimals: 1 })(3.14159)).toBe(3.1)
    })

    it('负数小数位应按 0 处理', () => {
      expect(numberFormatter(-2)(3.14159)).toBe(3)
    })

    it('thousands 应输出千分位（不得为 NaN）', () => {
      expect(numberFormatter({ thousands: true })(1234567)).toBe('1,234,567')
    })

    it('thousands 与 decimals 同时使用应输出千分位字符串', () => {
      expect(numberFormatter({ decimals: 2, thousands: true })(1234.5)).toBe('1,234.50')
    })

    it('非数字字符串应原样返回', () => {
      expect(numberFormatter()('abc')).toBe('abc')
    })

    it('数字字符串应被转换为数字', () => {
      expect(numberFormatter()('42')).toBe(42)
    })

    it('空值应返回空字符串', () => {
      expect(numberFormatter()(null)).toBe('')
      expect(numberFormatter()('')).toBe('')
    })

    it('NaN 应返回空字符串', () => {
      expect(numberFormatter()(NaN)).toBe('')
    })

    it('Infinity 应返回字符串形式的 Infinity', () => {
      expect(numberFormatter()(Infinity)).toBe('Infinity')
    })
  })

  describe('currencyFormatter', () => {
    it('应输出货币格式', () => {
      const out = currencyFormatter('CNY', 'zh-CN')(1234.5)
      expect(out).toContain('1,234.50')
    })

    it('默认币种应为 CNY', () => {
      expect(currencyFormatter()(100)).toContain('100')
    })

    it('空值应返回空字符串', () => {
      expect(currencyFormatter()(null)).toBe('')
    })

    it('NaN 应返回空字符串', () => {
      expect(currencyFormatter()('abc')).toBe('')
    })

    it('非法币种应回退到简单格式', () => {
      const out = currencyFormatter('NOT_A_CURRENCY', 'en-US')(12)
      expect(out).toContain('12')
    })
  })

  describe('percentFormatter', () => {
    it('应把小数转为百分比', () => {
      expect(percentFormatter()(0.1234)).toBe('12.34%')
    })

    it('自定义小数位应生效', () => {
      expect(percentFormatter(0)(0.5)).toBe('50%')
    })

    it('负数应保留符号', () => {
      expect(percentFormatter()(-0.1)).toBe('-10.00%')
    })

    it('空值应返回空字符串', () => {
      expect(percentFormatter()(null)).toBe('')
    })

    it('NaN 应返回空字符串', () => {
      expect(percentFormatter()('abc')).toBe('')
    })
  })

  describe('enumFormatter', () => {
    it('映射命中应返回映射值', () => {
      expect(enumFormatter({ a: 'A', b: 'B' })('a')).toBe('A')
    })

    it('未命中应返回原值', () => {
      expect(enumFormatter({ a: 'A' })('z')).toBe('z')
    })

    it('不应命中原型链属性', () => {
      expect(enumFormatter({ a: 'A' })('toString')).toBe('toString')
    })

    it('空值应返回空字符串', () => {
      // 泛型参数显式标注为 string | null：实现内部用 isBlank 判空返回 ''（formatters.ts:249）
      expect(enumFormatter<string | null>({ a: 'A' })(null)).toBe('')
    })
  })

  describe('jsonFormatter', () => {
    it('应序列化为 JSON 字符串', () => {
      expect(jsonFormatter()({ a: 1 })).toBe('{\n  "a": 1\n}')
    })

    it('自定义缩进应生效', () => {
      expect(jsonFormatter(0)({ a: 1 })).toBe('{"a":1}')
    })

    it('undefined 应返回空字符串', () => {
      expect(jsonFormatter()(undefined)).toBe('')
    })

    it('null 应返回空字符串', () => {
      expect(jsonFormatter()(null)).toBe('')
    })

    it('0 应序列化为 "0"', () => {
      expect(jsonFormatter()(0)).toBe('0')
    })
  })

  describe('linkFormatter', () => {
    it('带 label 应生成 Markdown 链接', () => {
      expect(linkFormatter('官网')('https://x.com')).toBe('[官网](https://x.com)')
    })

    it('无 label 应返回原始地址', () => {
      expect(linkFormatter()('https://x.com')).toBe('https://x.com')
    })

    it('空值应返回空字符串', () => {
      expect(linkFormatter('x')(null)).toBe('')
    })
  })

  describe('conditionalFormatter', () => {
    it('条件命中应返回 true 分支', () => {
      const f = conditionalFormatter<number>(v => v > 10, 'big', 'small')
      expect(f(20)).toBe('big')
    })

    it('条件未命中应返回 false 分支', () => {
      const f = conditionalFormatter<number>(v => v > 10, 'big', 'small')
      expect(f(1)).toBe('small')
    })

    it('分支可为函数并接收 value 与 row', () => {
      const f = conditionalFormatter<number>((v, row) => (row as { ok: boolean }).ok, v => `v=${v}`, 'no')
      expect(f(5, { ok: true })).toBe('v=5')
    })

    it('分支返回对象时应 JSON 序列化', () => {
      // ConditionalBranch 只允许字面量或函数；返回对象的能力由实现层的
      // resolveBranch 处理（见 formatters.ts:298），因此这里用返回对象的函数分支表达。
      const f = conditionalFormatter<number>(() => true, () => ({ a: 1 }), null)
      expect(f(1)).toBe('{"a":1}')
    })

    it('分支返回 null / undefined 应转为空字符串', () => {
      const f = conditionalFormatter<number>(() => true, null, undefined)
      expect(f(1)).toBe('')
    })

    it('默认分支应为空字符串', () => {
      const f = conditionalFormatter<number>(() => false)
      expect(f(1)).toBe('')
    })

    it('分支可返回数字与布尔', () => {
      expect(conditionalFormatter<number>(() => true, 1, 0)(1)).toBe(1)
      expect(conditionalFormatter<number>(() => true, true, false)(1)).toBe(true)
    })
  })
})
