/**
 * T1104-B — A2A 优先级纯函数直测（src/lib/a2a/types.ts）
 *
 * `isValidPriority` / `comparePriority` 此前无任何测试文件引用；
 * `generateId` 此前仅在 utils-exports 中冒烟（指向 utils 的同名导出，非本模块）。
 * 这里补本模块三函数的直接行为测试。generateId 含时间戳+随机数，只验形状/唯一性。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { isValidPriority, comparePriority, generateId, PRIORITY_WEIGHTS } from '../types';

describe('a2a/types:isValidPriority (T1104-B)', () => {
  it.each(['low', 'normal', 'high', 'critical'])('%s → true', (p) => {
    expect(isValidPriority(p)).toBe(true);
  });

  it.each(['', 'LOW', 'High', 'urgent', 'medium', '0', ' low', 'low '])(
    '%j → false（大小写/空白敏感，不做归一化）',
    (p) => {
      expect(isValidPriority(p)).toBe(false);
    },
  );
});

describe('a2a/types:comparePriority (T1104-B)', () => {
  it('权重表：critical<high<normal<low（数值越小优先级越高）', () => {
    expect(PRIORITY_WEIGHTS).toEqual({ critical: 0, high: 1, normal: 2, low: 3 });
  });

  it('相同优先级 → 0', () => {
    expect(comparePriority('high', 'high')).toBe(0);
    expect(comparePriority('low', 'low')).toBe(0);
  });

  it('高优先级排在低优先级之前（负数）', () => {
    expect(comparePriority('critical', 'low')).toBeLessThan(0);
    expect(comparePriority('high', 'normal')).toBe(-1);
  });

  it('反向比较为正数且与正向互为相反数', () => {
    expect(comparePriority('low', 'critical')).toBeGreaterThan(0);
    expect(comparePriority('low', 'critical')).toBe(-comparePriority('critical', 'low'));
    expect(comparePriority('normal', 'high')).toBe(1);
  });

  it('全序传递：critical < high < normal < low', () => {
    const order = ['critical', 'high', 'normal', 'low'] as const;
    for (let i = 0; i < order.length - 1; i++) {
      expect(comparePriority(order[i], order[i + 1])).toBeLessThan(0);
    }
  });
});

describe('a2a/types:generateId (T1104-B)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('无前缀：`<base36时间戳>-<base36随机段>`', () => {
    const id = generateId();
    expect(id).toMatch(/^[0-9a-z]+-[0-9a-z]{1,7}$/);
    expect(id.startsWith('-')).toBe(false);
  });

  it('有前缀：以 `<prefix>-` 开头', () => {
    expect(generateId('task')).toMatch(/^task-[0-9a-z]+-[0-9a-z]{1,7}$/);
    expect(generateId('')).not.toMatch(/^-/);
  });

  it('时间戳段反映当前时间（base36）', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-01-01T00:00:00.000Z'));
    try {
      const expected = new Date('2024-01-01T00:00:00.000Z').getTime().toString(36);
      expect(generateId('x').startsWith(`x-${expected}-`)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('连续生成不重复（随机段区分）', () => {
    const ids = new Set(Array.from({ length: 100 }, () => generateId('t')));
    expect(ids.size).toBe(100);
  });
});
