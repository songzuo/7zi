/**
 * T527 — PluginMarket 单元测试
 *
 * 覆盖：搜索（关键词/分类/标签/作者/verified/featured/official）、
 *      排序（评分×下载量）、分页（offset/limit）、插件详情查询、
 *      索引维护（分类/标签增删）、统计、评分与安装计数更新、移除与清空。
 *
 * 实现引用：真实 `src/lib/plugins/marketplace/PluginMarket.ts`（不 mock 被测逻辑）。
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { PluginMarket } from '../PluginMarket';
import type { PluginMarketEntry } from '../../types';

function entry(overrides: Partial<PluginMarketEntry> & { marketplaceId: string }): PluginMarketEntry {
  return {
    id: overrides.marketplaceId,
    name: overrides.marketplaceId,
    version: '1.0.0',
    description: 'desc',
    category: 'logging',
    tags: ['a'],
    author: { name: 'Author' },
    license: { type: 'MIT' },
    downloadUrl: 'https://example.com/p.tgz',
    installCount: 100,
    rating: { average: 4.0, count: 10 },
    verified: false,
    featured: false,
    official: false,
    ...overrides,
  } as PluginMarketEntry;
}

let market: PluginMarket;

beforeEach(() => {
  market = new PluginMarket();
});

describe('PluginMarket — 初始样例数据', () => {
  it('预置 4 个插件', () => {
    expect(market.getAllPlugins()).toHaveLength(4);
  });

  it('按 marketplaceId 取插件', () => {
    const plugin = market.getPlugin('logging-plugin');
    expect(plugin?.id).toBe('@openclaw/plugin-logging');
  });

  it('按 plugin ID 取插件', () => {
    const plugin = market.getPluginById('@openclaw/plugin-cache');
    expect(plugin?.marketplaceId).toBe('cache-plugin');
  });

  it('不存在的 marketplaceId 返回 undefined', () => {
    expect(market.getPlugin('nope')).toBeUndefined();
  });

  it('不存在的 plugin ID 返回 undefined', () => {
    expect(market.getPluginById('@nope/nope')).toBeUndefined();
  });

  it('预置插件均为 official', () => {
    expect(market.getOfficialPlugins()).toHaveLength(4);
  });

  it('预置插件均 verified', () => {
    expect(market.getVerifiedPlugins()).toHaveLength(4);
  });

  it('featured 插件为 3 个', () => {
    expect(market.getFeaturedPlugins()).toHaveLength(3);
  });
});

describe('PluginMarket.search — 过滤', () => {
  it('无参数返回全部', () => {
    expect(market.search()).toHaveLength(4);
  });

  it('关键词匹配 name', () => {
    const results = market.search({ query: 'cache' });
    expect(results).toHaveLength(1);
    expect(results[0].marketplaceId).toBe('cache-plugin');
  });

  it('关键词匹配 description', () => {
    const results = market.search({ query: 'webhooks' });
    expect(results[0].marketplaceId).toBe('webhook-plugin');
  });

  it('关键词匹配 plugin id', () => {
    const results = market.search({ query: 'plugin-auth' });
    expect(results[0].marketplaceId).toBe('auth-plugin');
  });

  it('关键词大小写不敏感', () => {
    expect(market.search({ query: 'CACHE' })).toHaveLength(1);
  });

  it('无匹配关键词返回空数组', () => {
    expect(market.search({ query: 'zzz-not-exist' })).toEqual([]);
  });

  it('按 category 过滤', () => {
    const results = market.search({ category: 'authentication' });
    expect(results).toHaveLength(1);
    expect(results[0].marketplaceId).toBe('auth-plugin');
  });

  it('不存在的 category 返回空数组', () => {
    expect(market.search({ category: 'nonexistent' as never })).toEqual([]);
  });

  it('按 tags 过滤（任一命中即可）', () => {
    const results = market.search({ tags: ['redis'] });
    expect(results).toHaveLength(1);
    expect(results[0].marketplaceId).toBe('cache-plugin');
  });

  it('空 tags 数组不生效', () => {
    expect(market.search({ tags: [] })).toHaveLength(4);
  });

  it('按 author 过滤', () => {
    expect(market.search({ author: 'OpenClaw Team' })).toHaveLength(4);
  });

  it('author 不匹配返回空', () => {
    expect(market.search({ author: 'Nobody' })).toEqual([]);
  });

  it('author 为字符串的插件也能被匹配', () => {
    market.addPlugin(entry({ marketplaceId: 'str-author', author: 'String Author' as never }));
    const results = market.search({ author: 'string author' });
    expect(results.some((p) => p.marketplaceId === 'str-author')).toBe(true);
  });

  it('author 为数组的插件取首个作者名匹配', () => {
    market.addPlugin(
      entry({
        marketplaceId: 'arr-author',
        author: [{ name: 'First Author' }, { name: 'Second' }] as never,
      })
    );
    const results = market.search({ author: 'first author' });
    expect(results.some((p) => p.marketplaceId === 'arr-author')).toBe(true);
  });

  it('verified:false 过滤掉未验证插件', () => {
    market.addPlugin(entry({ marketplaceId: 'unverified', verified: false }));
    const results = market.search({ verified: false });
    expect(results.every((p) => p.verified === false)).toBe(true);
    expect(results.some((p) => p.marketplaceId === 'unverified')).toBe(true);
  });

  it('verified:true 只返回已验证插件', () => {
    const results = market.search({ verified: true });
    expect(results.every((p) => p.verified)).toBe(true);
  });

  it('featured:false 过滤', () => {
    const results = market.search({ featured: false });
    expect(results.every((p) => p.featured === false)).toBe(true);
  });

  it('official:false 过滤', () => {
    const results = market.search({ official: false });
    expect(results.every((p) => p.official === false)).toBe(true);
  });

  it('多条件组合过滤（AND 语义）', () => {
    const results = market.search({ category: 'logging', verified: true, official: true });
    expect(results.every((p) => p.category === 'logging' && p.verified && p.official)).toBe(true);
  });
});

describe('PluginMarket.search — 排序与分页', () => {
  beforeEach(() => {
    market.addPlugin(
      entry({
        marketplaceId: 'hot',
        name: 'Hot',
        installCount: 10000,
        rating: { average: 5.0, count: 100 },
      })
    );
    market.addPlugin(
      entry({
        marketplaceId: 'cold',
        name: 'Cold',
        installCount: 1,
        rating: { average: 1.0, count: 1 },
      })
    );
  });

  it('按 rating×installCount 降序排序', () => {
    const results = market.search();
    expect(results[0].marketplaceId).toBe('hot');
    expect(results[results.length - 1].marketplaceId).toBe('cold');
  });

  it('limit 截断结果数量', () => {
    expect(market.search({ limit: 2 })).toHaveLength(2);
  });

  it('offset 跳过前 N 条', () => {
    const all = market.search();
    const shifted = market.search({ offset: 1 });
    expect(shifted).toHaveLength(all.length - 1);
    expect(shifted[0].marketplaceId).toBe(all[1].marketplaceId);
  });

  it('offset 超出范围返回空数组', () => {
    expect(market.search({ offset: 999 })).toEqual([]);
  });

  it('limit 为 0 时回退默认 20', () => {
    expect(market.search({ limit: 0 }).length).toBeGreaterThan(0);
  });

  it('offset+limit 组合正确切片', () => {
    const all = market.search();
    const page = market.search({ offset: 2, limit: 2 });
    expect(page.map((p) => p.marketplaceId)).toEqual(
      all.slice(2, 4).map((p) => p.marketplaceId)
    );
  });
});

describe('PluginMarket — 索引维护', () => {
  it('addPlugin 建立分类索引', () => {
    market.addPlugin(entry({ marketplaceId: 'x', category: 'ai' }));
    expect(market.getPluginsByCategory('ai').map((p) => p.marketplaceId)).toEqual(['x']);
  });

  it('addPlugin 建立标签索引', () => {
    market.addPlugin(entry({ marketplaceId: 'y', tags: ['ml', 'nlp'] }));
    expect(market.getPluginsByTag('ml').map((p) => p.marketplaceId)).toEqual(['y']);
    expect(market.getTags()).toContain('ml');
  });

  it('getPluginsByCategory 不存在的分类返回空', () => {
    expect(market.getPluginsByCategory('nope' as never)).toEqual([]);
  });

  it('getPluginsByTag 不存在的标签返回空', () => {
    expect(market.getPluginsByTag('nope')).toEqual([]);
  });

  it('getCategories 返回全部已用分类', () => {
    expect(market.getCategories()).toEqual(
      expect.arrayContaining(['logging', 'caching', 'authentication', 'webhook'])
    );
  });

  it('removePlugin 同时清理分类与标签索引', () => {
    market.addPlugin(entry({ marketplaceId: 'rm', category: 'data', tags: ['rm-tag'] }));
    market.removePlugin('rm');
    expect(market.getPlugin('rm')).toBeUndefined();
    expect(market.getPluginsByCategory('data')).toEqual([]);
    expect(market.getPluginsByTag('rm-tag')).toEqual([]);
  });

  it('removePlugin 移除不存在的插件不抛错', () => {
    expect(() => market.removePlugin('ghost')).not.toThrow();
  });

  it('clear 清空全部插件与索引', () => {
    market.clear();
    expect(market.getAllPlugins()).toEqual([]);
    expect(market.getCategories()).toEqual([]);
    expect(market.getTags()).toEqual([]);
    expect(market.search()).toEqual([]);
  });

  it('重复 addPlugin 同 marketplaceId 覆盖旧条目', () => {
    market.addPlugin(entry({ marketplaceId: 'dup', name: 'First' }));
    market.addPlugin(entry({ marketplaceId: 'dup', name: 'Second' }));
    expect(market.getPlugin('dup')?.name).toBe('Second');
    expect(market.getAllPlugins().filter((p) => p.marketplaceId === 'dup')).toHaveLength(1);
  });
});

describe('PluginMarket — 统计与计数', () => {
  it('getStats.totalPlugins 等于插件总数', () => {
    expect(market.getStats().totalPlugins).toBe(4);
  });

  it('getStats.totalDownloads 为安装数之和', () => {
    const expected = market.getAllPlugins().reduce((s, p) => s + p.installCount, 0);
    expect(market.getStats().totalDownloads).toBe(expected);
  });

  it('getStats.categories 计数正确', () => {
    expect(market.getStats().categories.logging).toBe(1);
    expect(market.getStats().categories.caching).toBe(1);
  });

  it('getStats.topPlugins 按下载量降序且最多 10 条', () => {
    const stats = market.getStats();
    expect(stats.topPlugins.length).toBeLessThanOrEqual(10);
    expect(stats.topPlugins[0].installCount).toBeGreaterThanOrEqual(
      stats.topPlugins[1].installCount
    );
  });

  it('getStats.recentPlugins 按 updatedAt 降序', () => {
    market.addPlugin(
      entry({ marketplaceId: 'newer', updatedAt: new Date('2026-06-01') as never })
    );
    const stats = market.getStats();
    expect(stats.recentPlugins[0].marketplaceId).toBe('newer');
  });

  it('incrementInstallCount 累加安装数', () => {
    const before = market.getPlugin('logging-plugin')!.installCount;
    market.incrementInstallCount('logging-plugin');
    expect(market.getPlugin('logging-plugin')!.installCount).toBe(before + 1);
  });

  it('incrementInstallCount 对不存在插件不抛错', () => {
    expect(() => market.incrementInstallCount('ghost')).not.toThrow();
  });

  it('addRating 更新平均分与评分数', () => {
    market.addRating('logging-plugin', 5);
    const plugin = market.getPlugin('logging-plugin')!;
    expect(plugin.rating.count).toBe(43);
    expect(plugin.rating.average).toBeGreaterThan(4.8);
  });

  it('addRating 对不存在插件不抛错', () => {
    expect(() => market.addRating('ghost', 5)).not.toThrow();
  });

  it('updateSecurityScan 更新扫描状态', () => {
    market.updateSecurityScan('logging-plugin', {
      status: 'failed',
      issues: [{ severity: 'high', message: 'bad' }],
      scannedAt: new Date(),
    });
    const plugin = market.getPlugin('logging-plugin')!;
    expect(plugin.securityScan?.status).toBe('failed');
    expect(plugin.securityScan?.issues).toHaveLength(1);
  });

  it('updateSecurityScan 对不存在插件不抛错', () => {
    expect(() =>
      market.updateSecurityScan('ghost', {
        status: 'passed',
        issues: [],
        scannedAt: new Date(),
      })
    ).not.toThrow();
  });
});
