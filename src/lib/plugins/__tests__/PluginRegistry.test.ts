/**
 * T514 — PluginRegistry 单元测试
 * 真实引用生产实现（src/lib/plugins/PluginRegistry.ts），仅构造内存插件对象。
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { PluginRegistry } from '../PluginRegistry';
import type { Plugin, PluginMetadata } from '../types';

function makePlugin(overrides: Partial<PluginMetadata> = {}): Plugin {
  const metadata: PluginMetadata = {
    id: 'plugin-a',
    name: 'Plugin A',
    version: '1.0.0',
    description: 'A test plugin',
    ...overrides,
  };

  return {
    metadata,
    config: { id: metadata.id, enabled: true },
    async init() {},
    async start() {},
    async stop() {},
    async destroy() {},
  };
}

describe('PluginRegistry', () => {
  let registry: PluginRegistry;

  beforeEach(() => {
    registry = new PluginRegistry();
  });

  describe('register', () => {
    it('registers a plugin and exposes it via get()', () => {
      const plugin = makePlugin();
      registry.register(plugin);

      expect(registry.get('plugin-a')).toBe(plugin);
      expect(registry.has('plugin-a')).toBe(true);
      expect(registry.count()).toBe(1);
    });

    it('throws when registering the same id twice', () => {
      registry.register(makePlugin());
      expect(() => registry.register(makePlugin())).toThrow(/already registered/);
    });

    it('indexes plugin by category', () => {
      registry.register(makePlugin({ id: 'p-cat', category: 'logging' }));

      expect(registry.getCategories()).toContain('logging');
      expect(registry.getByCategory('logging').map((p) => p.metadata.id)).toEqual(['p-cat']);
    });

    it('indexes plugin by tags', () => {
      registry.register(makePlugin({ id: 'p-tag', tags: ['alpha', 'beta'] }));

      expect(registry.getTags().sort()).toEqual(['alpha', 'beta']);
      expect(registry.getByTag('beta').map((p) => p.metadata.id)).toEqual(['p-tag']);
    });

    it('indexes plugin by string author', () => {
      registry.register(makePlugin({ id: 'p-auth-str', author: 'alice' }));

      expect(registry.getAuthors()).toContain('alice');
      expect(registry.getByAuthor('alice').map((p) => p.metadata.id)).toEqual(['p-auth-str']);
    });

    it('indexes plugin by object author', () => {
      registry.register(
        makePlugin({ id: 'p-auth-obj', author: { name: 'bob', email: 'b@example.com' } })
      );

      expect(registry.getByAuthor('bob').map((p) => p.metadata.id)).toEqual(['p-auth-obj']);
    });

    it('indexes plugin by first author of an author array', () => {
      registry.register(
        makePlugin({
          id: 'p-auth-arr',
          author: [{ name: 'carol' }, { name: 'dave' }],
        })
      );

      expect(registry.getByAuthor('carol').map((p) => p.metadata.id)).toEqual(['p-auth-arr']);
      expect(registry.getByAuthor('dave')).toHaveLength(0);
    });

    it('tolerates a plugin without category, tags or author', () => {
      registry.register(makePlugin({ id: 'p-bare' }));

      expect(registry.getCategories()).toHaveLength(0);
      expect(registry.getTags()).toHaveLength(0);
      expect(registry.getAuthors()).toHaveLength(0);
      expect(registry.getByCategory('logging')).toHaveLength(0);
    });
  });

  describe('unregister', () => {
    it('removes the plugin from the main map', () => {
      registry.register(makePlugin());
      registry.unregister('plugin-a');

      expect(registry.get('plugin-a')).toBeUndefined();
      expect(registry.count()).toBe(0);
    });

    it('cleans up category / tag / author indexes', () => {
      registry.register(
        makePlugin({ category: 'caching', tags: ['t1'], author: 'eve' })
      );
      registry.unregister('plugin-a');

      expect(registry.getByCategory('caching')).toHaveLength(0);
      expect(registry.getByTag('t1')).toHaveLength(0);
      expect(registry.getByAuthor('eve')).toHaveLength(0);
    });

    it('is a no-op for an unknown plugin id', () => {
      expect(() => registry.unregister('does-not-exist')).not.toThrow();
      expect(registry.count()).toBe(0);
    });
  });

  describe('search', () => {
    beforeEach(() => {
      registry.register(
        makePlugin({
          id: 'search-logging',
          name: 'Logger',
          description: 'logs things',
          category: 'logging',
          tags: ['log'],
          keywords: ['logger', 'output'],
          status: 'active',
          author: 'alice',
        })
      );
      registry.register(
        makePlugin({
          id: 'search-cache',
          name: 'Cache',
          description: 'caches things',
          category: 'caching',
          tags: ['perf'],
          keywords: ['cache'],
          status: 'inactive',
          author: 'bob',
        })
      );
    });

    it('filters by name (case-insensitive)', () => {
      const results = registry.search({ name: 'logg' });
      expect(results.map((p) => p.metadata.id)).toEqual(['search-logging']);
    });

    it('filters by category and returns empty for unknown category', () => {
      expect(registry.search({ category: 'caching' })).toHaveLength(1);
      expect(registry.search({ category: 'webhook' })).toHaveLength(0);
    });

    it('filters by tags with OR semantics', () => {
      const results = registry.search({ tags: ['log', 'perf'] });
      expect(results).toHaveLength(2);
    });

    it('filters by status', () => {
      const results = registry.search({ status: 'active' });
      expect(results.map((p) => p.metadata.id)).toEqual(['search-logging']);
    });

    it('filters by author and returns empty for unknown author', () => {
      expect(registry.search({ author: 'bob' })).toHaveLength(1);
      expect(registry.search({ author: 'nobody' })).toHaveLength(0);
    });

    it('filters by keywords against name/description/tags/keywords', () => {
      expect(registry.search({ keywords: ['caches'] })).toHaveLength(1);
      expect(registry.search({ keywords: ['nomatch'] })).toHaveLength(0);
    });

    it('returns all plugins for an empty query', () => {
      expect(registry.search({})).toHaveLength(2);
    });
  });

  describe('misc', () => {
    it('getAll returns every registered plugin', () => {
      registry.register(makePlugin({ id: 'x1' }));
      registry.register(makePlugin({ id: 'x2' }));

      expect(registry.getAll()).toHaveLength(2);
    });

    it('clear removes plugins and all indexes', () => {
      registry.register(makePlugin({ category: 'logging', tags: ['t'], author: 'zed' }));
      registry.clear();

      expect(registry.count()).toBe(0);
      expect(registry.getCategories()).toHaveLength(0);
      expect(registry.getTags()).toHaveLength(0);
      expect(registry.getAuthors()).toHaveLength(0);
    });

    it('getByCategory / getByTag / getByAuthor return empty arrays for unknown keys', () => {
      expect(registry.getByCategory('ai')).toEqual([]);
      expect(registry.getByTag('nope')).toEqual([]);
      expect(registry.getByAuthor('nope')).toEqual([]);
    });
  });
});
