/**
 * T692 — utils/helpers parseTimeRange 相对时间分支补齐
 *
 * 缺口依据：覆盖率实测 helpers.ts 未覆盖 [41,42,44,45,53,54]，
 * 即 parseTimeRange 的 'last N seconds/minutes/months' 分支
 * （既有测试覆盖了 hour/day/week 与 ISO 范围/单日）。
 *
 * 约定：parseTimeRange 为纯函数；用 vi.setSystemTime 固定 now。
 * end 应等于 now，start 应按单位回退 —— 只断言差值语义，不锚定绝对日期。
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { parseTimeRange } from '../utils/helpers.js';

const NOW = new Date('2026-04-15T12:00:00.000Z');

describe('T692 parseTimeRange — 相对时间单位', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("'last 30 seconds' → start 比 end 早 30 秒", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const range = parseTimeRange('last 30 seconds');
    expect(range.end.getTime()).toBe(NOW.getTime());
    expect(range.end.getTime() - range.start.getTime()).toBe(30_000);
  });

  it("'last 5 minutes' → start 比 end 早 5 分钟", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const range = parseTimeRange('last 5 minutes');
    expect(range.end.getTime() - range.start.getTime()).toBe(5 * 60_000);
  });

  it("'last 2 months' → start 退到 2 个月前同日", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const range = parseTimeRange('last 2 months');
    expect(range.start.getMonth()).toBe(1); // April → February
    expect(range.start.getDate()).toBe(15);
    expect(range.end.getTime()).toBe(NOW.getTime());
  });

  it("单位大小写不敏感但 'last' 前缀大小写敏感（当前实现语义）", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    // 正则带 /i → Hour 可解析；但 startsWith('last') 大写敏感 → 'LAST' 抛错
    const range = parseTimeRange('last 1 Hour');
    expect(range.end.getTime() - range.start.getTime()).toBe(3_600_000);
    expect(() => parseTimeRange('LAST 1 hour')).toThrow('Invalid time range');
  });

  it('单数单位与多空格同样解析', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const range = parseTimeRange('last  1 minute');
    expect(range.end.getTime() - range.start.getTime()).toBe(60_000);
  });

  it('非法输入抛 Error（异常路径）', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    expect(() => parseTimeRange('not-a-range-at-all')).toThrow('Invalid time range');
  });
});
