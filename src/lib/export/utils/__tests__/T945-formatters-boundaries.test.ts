/**
 * T945: export/utils/formatters 边界测试
 * 锁定现行怪癖（quirk）行为：不改实现，仅以测试记录当前契约。
 * 覆盖 null/undefined/空/极值/类型错误/循环引用等路径。
 */
import { describe, it, expect } from 'vitest'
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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const asAny = (v: unknown) => v as any

describe('T945 formatters boundaries', () => {
  describe('dateFormatter', () => {
    it('Invalid Date 对象返回 String(value) 即 "Invalid Date"', () => {
      expect(dateFormatter('iso')(new Date('invalid'))).toBe('Invalid Date')
    })
    it('未知 mode 落入 default(iso) 分支 [怪癖]', () => {
      const d = new Date('2026-03-01T10:20:30Z')
      expect(dateFormatter(asAny('bogus'))(d)).toBe(d.toISOString())
    })
    it('布尔 true 被 new Date(true) 解析为纪元+1ms [怪癖]', () => {
      expect(dateFormatter('unix')(asAny(true))).toBe('0')
    })
    it('普通对象无法解析时返回 String(value)', () => {
      expect(dateFormatter('iso')(asAny({}))).toBe('[object Object]')
    })
    it('unix 对负时间戳向下取整(Math.floor)', () => {
      const d = new Date(-1500)
      expect(dateFormatter('unix')(d)).toBe(String(Math.floor(d.getTime() / 1000)))
    })
    it('字符串 "0" 被 new Date 按年份2000解析而非纪元0 [怪癖]', () => {
      expect(dateFormatter('unix')('0')).toBe('946656000')
    })
  })

  describe('booleanFormatter', () => {
    const f = booleanFormatter()
    it('带空白真值字符串被 trim+lower 后识别', () => {
      expect(f('  TRUE ')).toBe('是')
      expect(f('\tNo\n')).toBe('否')
    })
    it('Infinity 数字非0为真', () => {
      expect(f(Infinity)).toBe('是')
    })
    it('对象/数组 String 后无法判定返回空串', () => {
      expect(f(asAny({}))).toBe('')
      expect(f(asAny([]))).toBe('') // String([])==='' 但不在 isBlank 中，走 normalized='' 分支
    })
    it('字符串 "0.0"/"00" 不在集合返回空串 [怪癖:与数字0不同]', () => {
      expect(f('0.0')).toBe('')
      expect(f('00')).toBe('')
    })
  })

  describe('arrayFormatter', () => {
    const f = arrayFormatter()
    it('嵌套数组元素按 object 走 JSON.stringify', () => {
      expect(f([[1, 2]])).toBe('[1,2]')
    })
    it('布尔/数字元素 String 化, 0/false 不被当空', () => {
      expect(f([0, false, true])).toBe('0, false, true')
    })
    it('顶层数字0 不是空值返回 "0"', () => {
      expect(f(asAny(0))).toBe('0')
      expect(f(asAny(false))).toBe('false')
    })
    it('循环引用对象元素 JSON.stringify 抛 TypeError 未捕获 [怪癖]', () => {
      const circ: Record<string, unknown> = {}
      circ.self = circ
      expect(() => f([circ])).toThrow(TypeError)
    })
    it('BigInt 元素 String 化', () => {
      expect(f([asAny(BigInt(10))])).toBe('10')
    })
  })

  describe('truncateFormatter', () => {
    it('maxLength=NaN 时 slice(0,NaN) 为空仅剩省略号 [怪癖]', () => {
      expect(truncateFormatter(NaN)('abc')).toBe('...')
    })
    it('maxLength=Infinity 永不截断', () => {
      expect(truncateFormatter(Infinity)('abcdef')).toBe('abcdef')
    })
    it('maxLength=0 时非空值只剩省略号', () => {
      expect(truncateFormatter(0)('a')).toBe('...')
    })
    it('数值/布尔输入先 String 化再截断', () => {
      expect(truncateFormatter(3)(asAny(12345))).toBe('123...')
      expect(truncateFormatter(10)(asAny(false))).toBe('false')
    })
    it('空表字符之外的空白字符串空格不被 isBlank 捕获', () => {
      expect(truncateFormatter(5)('  ')).toBe('  ')
    })
  })

  describe('numberFormatter', () => {
    it('空白字符串 "  " 不算空, Number=0 返回0 [怪癖]', () => {
      expect(numberFormatter()('  ')).toBe(0)
    })
    it('布尔 true/false 经 Number 转 1/0 [怪癖]', () => {
      expect(numberFormatter()(asAny(true))).toBe(1)
      expect(numberFormatter()(asAny(false))).toBe(0)
    })
    it('空数组经 Number 转 0 [怪癖]', () => {
      expect(numberFormatter()(asAny([]))).toBe(0)
    })
    it('-Infinity 返回字符串 "-Infinity"', () => {
      expect(numberFormatter()(-Infinity)).toBe('-Infinity')
    })
    it('decimals=NaN 时 toFixed(NaN) 等价0位', () => {
      expect(numberFormatter({ decimals: NaN })(3.7)).toBe(4)
    })
    it('decimals 极大被 Math.floor 后传 toFixed, 超100抛 RangeError [怪癖未捕获]', () => {
      expect(() => numberFormatter(101)(3.14)).toThrow(RangeError)
    })
    it('千分位 + Infinity 仍先命中有限检查返回 "Infinity"', () => {
      expect(numberFormatter({ thousands: true })(Infinity)).toBe('Infinity')
    })
    it('十六进制字符串被 Number 解析', () => {
      expect(numberFormatter()('0x10')).toBe(16)
    })
  })

  describe('currencyFormatter', () => {
    it('布尔 true 经 Number=1 格式化 [怪癖]', () => {
      expect(currencyFormatter('CNY', 'en-US')(asAny(true))).toContain('1.00')
    })
    it('Infinity 交给 Intl 输出 ∞ 形式而非空串 [怪癖]', () => {
      const out = currencyFormatter('CNY', 'en-US')(Infinity)
      expect(out).not.toBe('')
      expect(out).toContain('∞')
    })
    it('空白字符串经 Number=0 格式化为零金额 [怪癖]', () => {
      expect(currencyFormatter('CNY', 'en-US')('  ')).toContain('0.00')
    })
    it('非法 locale 回退 `${currency} ${toFixed(2)}`', () => {
      expect(currencyFormatter('CNY', asAny('not_a_locale!!'))(12)).toBe('CNY 12.00')
    })
  })

  describe('percentFormatter', () => {
    it('Infinity 输出 "Infinity%" [怪癖]', () => {
      expect(percentFormatter()(Infinity)).toBe('Infinity%')
    })
    it('字符串数字与布尔均经 Number 转换', () => {
      expect(percentFormatter()('0.5')).toBe('50.00%')
      expect(percentFormatter()(asAny(true))).toBe('100.00%')
    })
    it('空白字符串经 Number=0 输出 "0.00%" [怪癖]', () => {
      expect(percentFormatter()('  ')).toBe('0.00%')
    })
    it('decimals=NaN 时 places=NaN, toFixed(NaN)=0位', () => {
      expect(percentFormatter(NaN)(0.567)).toBe('57%')
    })
    it('decimals 极大抛 RangeError 未捕获 [怪癖]', () => {
      expect(() => percentFormatter(101)(0.5)).toThrow(RangeError)
    })
  })

  describe('enumFormatter', () => {
    it('数值0/false 不是空值, String 后未命中原样返回', () => {
      const f = enumFormatter({ '0': 'ZERO', false: 'F' })
      expect(f(asAny(0))).toBe('ZERO')
      expect(f(asAny(false))).toBe('F')
    })
    it('mapping 为 null 时调用抛 TypeError [怪癖:创建时不校验]', () => {
      const f = enumFormatter(asAny(null))
      expect(() => f('a')).toThrow(TypeError)
    })
    it('映射到空字符串时返回空字符串(命中优先)', () => {
      expect(enumFormatter({ a: '' })('a')).toBe('')
    })
  })

  describe('jsonFormatter', () => {
    it('循环引用 catch 后返回 String(value) [怪癖]', () => {
      const circ: Record<string, unknown> = {}
      circ.self = circ
      expect(jsonFormatter()(circ)).toBe('[object Object]')
    })
    it('BigInt 抛 TypeError 被 catch 返回 String', () => {
      expect(jsonFormatter()(asAny(BigInt(10)))).toBe('10')
    })
    it('函数/Symbol 的 JSON.stringify 为 undefined 返回空串', () => {
      expect(jsonFormatter()(asAny(() => 1))).toBe('')
      expect(jsonFormatter()(asAny(Symbol('s')))).toBe('')
    })
    it('false 返回 "false" (仅 null/undefined 算空)', () => {
      expect(jsonFormatter()(false)).toBe('false')
    })
  })

  describe('linkFormatter', () => {
    it('空字符串 label 为 falsy, 输出裸URL [怪癖]', () => {
      expect(linkFormatter('')('https://x.com')).toBe('https://x.com')
    })
    it('label 含括号/空格不转义原样拼入 [怪癖]', () => {
      expect(linkFormatter('a] (b')('https://x.com')).toBe('[a] (b](https://x.com)')
    })
    it('数字0 不是空值返回 "0"', () => {
      expect(linkFormatter()(asAny(0))).toBe('0')
    })
  })

  describe('conditionalFormatter', () => {
    it('predicate 抛错向外传播未捕获 [怪癖]', () => {
      const f = conditionalFormatter<number>(() => { throw new Error('boom') }, 'y', 'n')
      expect(() => f(1)).toThrow('boom')
    })
    it('分支函数抛错向外传播', () => {
      const f = conditionalFormatter<number>(() => true, () => { throw new Error('branch') }, 'n')
      expect(() => f(1)).toThrow('branch')
    })
    it('分支函数返回 undefined 转空串', () => {
      const f = conditionalFormatter<number>(() => true, () => undefined, 'n')
      expect(f(1)).toBe('')
    })
    it('分支返回循环对象 JSON.stringify 抛错未捕获 [怪癖]', () => {
      const circ: Record<string, unknown> = {}
      circ.self = circ
      // ConditionalBranch 只接受字面量或函数；对象/数组分支由实现层 resolveBranch
      // 处理（见 formatters.ts:298），故用返回对象的函数分支表达同一运行时行为。
      const f = conditionalFormatter<number>(() => true, () => circ, null)
      expect(() => f(1)).toThrow(TypeError)
    })
    it('分支返回数组被 JSON 序列化为字符串', () => {
      const f = conditionalFormatter<number>(() => true, () => [1, 2], null)
      expect(f(1)).toBe('[1,2]')
    })
  })
})
