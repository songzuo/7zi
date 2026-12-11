import { describe, it, expect } from 'vitest';
import {
  parseQueryParams,
  buildQueryParams,
  DEFAULT_QUERY_LIMITS,
  DANGEROUS_QUERY_KEYS,
  type BuildValue,
} from '../url-query-params';

// Object.create(null) 的结果与普通字面量用 toEqual 比较在 vitest 中可比内容；
// 为稳健，断言前 spread 成普通对象（同时验证公共可枚举键）。

describe('parseQueryParams - 正常', () => {
  it('解析基本键值', () => {
    expect({ ...parseQueryParams('a=1&b=2') }).toEqual({ a: '1', b: '2' });
  });

  it('带 ? 前缀 / 完整 URL / URL / URLSearchParams 输入等价', () => {
    expect({ ...parseQueryParams('?a=1') }).toEqual({ a: '1' });
    expect({ ...parseQueryParams('https://x.com/p?a=1&b=2#frag') }).toEqual({ a: '1', b: '2' });
    expect({ ...parseQueryParams(new URL('https://x.com/p?a=1')) }).toEqual({ a: '1' });
    expect({ ...parseQueryParams(new URLSearchParams('a=1')) }).toEqual({ a: '1' });
  });

  it('重复键默认聚合成数组，单次出现为字符串', () => {
    expect({ ...parseQueryParams('tag=a&tag=b&tag=c') }).toEqual({ tag: ['a', 'b', 'c'] });
    expect({ ...parseQueryParams('tag=a') }).toEqual({ tag: 'a' });
  });

  it('重复键策略 first / last', () => {
    expect({ ...parseQueryParams('a=1&a=2', { duplicate: 'first' }) }).toEqual({ a: '1' });
    expect({ ...parseQueryParams('a=1&a=2', { duplicate: 'last' }) }).toEqual({ a: '2' });
  });

  it('空值 / 无等号键 / 空段 / 空键', () => {
    expect({ ...parseQueryParams('a=&b&c=3&&=x&=') }).toEqual({ a: '', b: '', c: '3' });
  });

  it('编码：%20、+、中文、键编码', () => {
    expect({ ...parseQueryParams('q=%E4%BD%A0%E5%A5%BD+world') }).toEqual({ q: '你好 world' });
    expect({ ...parseQueryParams('%E4%B8%AD=%E6%96%87') }).toEqual({ 中: '文' });
  });

  it('含 = 的值只拆第一个', () => {
    expect({ ...parseQueryParams('a=b=c=d') }).toEqual({ a: 'b=c=d' });
  });

  it('空字符串 / 仅 ? / 仅 #片段 -> {}', () => {
    expect({ ...parseQueryParams('') }).toEqual({});
    expect({ ...parseQueryParams('?') }).toEqual({});
    expect({ ...parseQueryParams('#x') }).toEqual({});
  });

  it('结果为 null-prototype 且不污染 Object.prototype', () => {
    const r = parseQueryParams('a=1');
    expect(Object.getPrototypeOf(r)).toBeNull();
  });
});

describe('parseQueryParams - 恶意/边界输入', () => {
  it('__proto__/constructor/prototype 键被丢弃且无污染', () => {
    const r = parseQueryParams('__proto__=polluted&constructor=x&prototype=y&a=1');
    expect({ ...r }).toEqual({ a: '1' });
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(DANGEROUS_QUERY_KEYS.has('__proto__')).toBe(true);
  });

  it('编码后的危险键（%5F%5Fproto%5F%5F）同样被丢弃', () => {
    expect({ ...parseQueryParams('%5F%5Fproto%5F%5F=p&ok=1') }).toEqual({ ok: '1' });
  });

  it('畸形百分号编码不抛异常，保留原文', () => {
    expect({ ...parseQueryParams('a=%E0%A4%A') }).toEqual({ a: '%E0%A4%A' });
    expect({ ...parseQueryParams('a=%zz') }).toEqual({ a: '%zz' });
  });

  it('超长输入抛 RangeError', () => {
    const long = 'a=' + 'x'.repeat(DEFAULT_QUERY_LIMITS.maxInputLength + 1);
    expect(() => parseQueryParams(long)).toThrow(RangeError);
    expect(() => parseQueryParams('a=' + 'y'.repeat(100), { maxInputLength: 10 })).toThrow(RangeError);
  });

  it('超长键/值/参数个数抛 RangeError，可调上限', () => {
    expect(() => parseQueryParams('k'.repeat(200) + '=v')).toThrow(RangeError);
    expect(() => parseQueryParams('a=' + 'v'.repeat(3000))).toThrow(RangeError);
    expect(() => parseQueryParams('a=1&b=2&c=3', { maxParams: 2 })).toThrow(RangeError);
    expect({ ...parseQueryParams('a=' + 'v'.repeat(50), { maxValueLength: 100 }) }).toEqual({
      a: 'v'.repeat(50),
    });
  });

  it('非法输入类型抛 TypeError，上限参数非法抛 TypeError', () => {
    expect(() => parseQueryParams(123 as unknown as string)).toThrow(TypeError);
    expect(() => parseQueryParams(null as unknown as string)).toThrow(TypeError);
    expect(() => parseQueryParams('a=1', { maxParams: -1 })).toThrow(TypeError);
  });

  it('控制字符键被清洗，清洗后为空则丢弃', () => {
    expect({ ...parseQueryParams('%01%02=1&ok=2') }).toEqual({ ok: '2' });
  });

  it('分号不当分隔符（RFC 3986 查询以 & 为准）', () => {
    expect({ ...parseQueryParams('a=1;b=2') }).toEqual({ a: '1;b=2' });
  });
});

describe('buildQueryParams - 正常', () => {
  it('基本构建与编码', () => {
    expect(buildQueryParams({ a: '1', b: 'hello world' })).toBe('a=1&b=hello+world');
    expect(buildQueryParams({ q: '你好' })).toBe('q=%E4%BD%A0%E5%A5%BD');
  });

  it('数字/布尔自动转字符串', () => {
    expect(buildQueryParams({ n: 42, ok: true, f: 1.5 })).toBe('n=42&ok=true&f=1.5');
  });

  it('数组值重复键输出', () => {
    expect(buildQueryParams({ tag: ['a', 'b'] })).toBe('tag=a&tag=b');
  });

  it('round-trip：parse(build(x)) 还原', () => {
    const built = buildQueryParams({ tag: ['a', 'b'], q: 'x y', empty: '' });
    expect({ ...parseQueryParams(built) }).toEqual({ tag: ['a', 'b'], q: 'x y', empty: '' });
  });

  it('Map / URLSearchParams 输入', () => {
    expect(buildQueryParams(new Map<string, BuildValue>([['a', '1'], ['b', ['2', '3']]]))).toBe('a=1&b=2&b=3');
    expect(buildQueryParams(new URLSearchParams('a=1&b=2'))).toBe('a=1&b=2');
  });

  it('保持插入顺序；sortKeys 时升序（数组内部顺序不变）', () => {
    expect(buildQueryParams({ b: '2', a: '1' })).toBe('b=2&a=1');
    expect(buildQueryParams({ b: ['2', '1'], a: 'x' }, { sortKeys: true })).toBe('a=x&b=2&b=1');
  });
});

describe('buildQueryParams - 边界/恶意', () => {
  it('null/undefined 默认跳过，skipNullish:false 输出空值', () => {
    expect(buildQueryParams({ a: null, b: undefined, c: '1' })).toBe('c=1');
    expect(buildQueryParams({ a: null }, { skipNullish: false })).toBe('a=');
    expect(buildQueryParams({ a: [null, 'x', undefined] })).toBe('a=x');
  });

  it('空字符串默认保留，emptyString:skip 跳过', () => {
    expect(buildQueryParams({ a: '', b: '1' })).toBe('a=&b=1');
    expect(buildQueryParams({ a: '', b: '1' }, { emptyString: 'skip' })).toBe('b=1');
  });

  it('空对象 / 空数组 -> 空串；空键跳过', () => {
    expect(buildQueryParams({})).toBe('');
    expect(buildQueryParams({ a: [] })).toBe('');
    expect(buildQueryParams({ '': 'x', a: '1' })).toBe('a=1');
  });

  it('危险键被丢弃（__proto__ 字面量键不输出）', () => {
    const obj: Record<string, string> = Object.create(null);
    obj['__proto__'] = 'p';
    obj['ok'] = '1';
    expect(buildQueryParams(obj)).toBe('ok=1');
    expect(buildQueryParams({ constructor: 'x', ok: '1' })).toBe('ok=1');
  });

  it('嵌套对象值抛 TypeError；非法 params 抛 TypeError', () => {
    expect(() => buildQueryParams({ a: { b: 1 } as unknown as string })).toThrow(TypeError);
    expect(() => buildQueryParams(null as unknown as Record<string, BuildValue>)).toThrow(TypeError);
    expect(() => buildQueryParams('a=1' as unknown as Record<string, BuildValue>)).toThrow(TypeError);
  });

  it('特殊字符值经 URLSearchParams 编码，& = 不注入新参数', () => {
    const built = buildQueryParams({ a: '1&b=2', c: 'x=y' });
    expect({ ...parseQueryParams(built) }).toEqual({ a: '1&b=2', c: 'x=y' });
  });
});
