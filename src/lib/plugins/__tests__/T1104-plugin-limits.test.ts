/**
 * T1104-B — `collectLimitIssues`（src/lib/plugins/limits.ts）直测
 *
 * 此前该纯函数无直接单测：T962 只通过 validatePluginConfig / PluginValidator
 * 间接覆盖。按 limits.ts 头部口径逐项直锁：undefined/null 缺省放行、
 * 0 合法、负数与非 number 被拒、NaN 沿用既有行为（视为合法）。
 */
import { describe, it, expect } from 'vitest';
import { collectLimitIssues } from '../limits';

describe('collectLimitIssues (T1104-B)', () => {
  it('null / undefined / 非对象 → 无问题', () => {
    expect(collectLimitIssues(null)).toEqual([]);
    expect(collectLimitIssues(undefined)).toEqual([]);
    expect(collectLimitIssues('512mb' as unknown as Record<string, unknown>)).toEqual([]);
    expect(collectLimitIssues(42 as unknown as Record<string, unknown>)).toEqual([]);
  });

  it('空对象 / 字段显式 undefined|null → 缺省放行', () => {
    expect(collectLimitIssues({})).toEqual([]);
    expect(collectLimitIssues({ maxMemory: undefined, maxCpuTime: null })).toEqual([]);
  });

  it('0 是合法限额（不被 truthy 短路误判）', () => {
    expect(collectLimitIssues({ maxMemory: 0, maxCpuTime: 0 })).toEqual([]);
  });

  it('正数合法', () => {
    expect(collectLimitIssues({ maxMemory: 512, maxCpuTime: 1000 })).toEqual([]);
    expect(collectLimitIssues({ maxMemory: 0.5 })).toEqual([]);
  });

  it('负数 → must be a positive number，两字段分别报错', () => {
    expect(collectLimitIssues({ maxMemory: -1 })).toEqual([
      { field: 'maxMemory', message: 'maxMemory must be a positive number' },
    ]);
    expect(collectLimitIssues({ maxCpuTime: -100 })).toEqual([
      { field: 'maxCpuTime', message: 'maxCpuTime must be a positive number' },
    ]);
    const both = collectLimitIssues({ maxMemory: -1, maxCpuTime: -2 });
    expect(both.map((i) => i.field)).toEqual(['maxMemory', 'maxCpuTime']);
  });

  it('非 number（字符串/布尔/对象/数组）→ must be a number', () => {
    for (const bad of ['', '512mb', false, true, {}, []]) {
      expect(collectLimitIssues({ maxMemory: bad })).toEqual([
        { field: 'maxMemory', message: 'maxMemory must be a number' },
      ]);
    }
  });

  it('无关字段被忽略', () => {
    expect(collectLimitIssues({ unrelated: -999, timeout: 'x' })).toEqual([]);
  });

  it('NaN 沿用既有口径：typeof number 且 NaN<0 为 false → 放行（现状锁定）', () => {
    expect(collectLimitIssues({ maxMemory: NaN })).toEqual([]);
  });

  it('纯函数：不修改入参', () => {
    const limits = { maxMemory: -1, maxCpuTime: 10 };
    const snapshot = { ...limits };
    collectLimitIssues(limits);
    expect(limits).toEqual(snapshot);
  });
});
