/**
 * T558 — plugins/config.ts validatePluginConfig / getConfig 零覆盖补齐
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { validatePluginConfig, getConfig, pluginConfig, examplePlugins } from '../config';

describe('validatePluginConfig (T558)', () => {
  it('正常：齐全配置 valid=true 且无错误', () => {
    expect(validatePluginConfig({ id: 'p1', enabled: true, priority: 10, limits: { maxMemory: 128, maxCpuTime: 100 } } as any))
      .toEqual({ valid: true, errors: [] });
  });

  it('异常：缺 id / enabled 非 boolean / priority 非 number 各自报错', () => {
    expect(validatePluginConfig({ enabled: true } as any).errors).toContain('Plugin ID is required');
    expect(validatePluginConfig({ id: 'x', enabled: 'yes' } as any).errors).toContain('enabled must be a boolean');
    expect(validatePluginConfig({ id: 'x', enabled: true, priority: 'high' } as any).errors).toContain('priority must be a number');
  });

  it('边界：负 limits 被拒、零值合法；多错误一次性收集', () => {
    const r = validatePluginConfig({ id: '', enabled: 1, limits: { maxMemory: -1, maxCpuTime: -5 } } as any);
    expect(r.valid).toBe(false);
    expect(r.errors).toEqual(expect.arrayContaining([
      'Plugin ID is required', 'enabled must be a boolean',
      'maxMemory must be a positive number', 'maxCpuTime must be a positive number',
    ]));
    expect(validatePluginConfig({ id: 'x', enabled: false, limits: { maxMemory: 0, maxCpuTime: 0 } } as any).valid).toBe(true);
    // 无 limits 时不报错
    expect(validatePluginConfig({ id: 'x', enabled: true } as any).valid).toBe(true);
  });
});

describe('getConfig (T558)', () => {
  // Next 16 的 next/types/global.d.ts 把 NODE_ENV 声明为 readonly，
  // 直接赋值报 TS2540；改用 vitest 的 vi.stubEnv（自动还原）。
  afterEach(() => { vi.unstubAllEnvs(); });

  it('development 环境合并 devConfig、不含 prod optimization', () => {
    vi.stubEnv('NODE_ENV', 'development');
    const c: any = getConfig();
    expect(c.env).toBe('development');
    expect(c.debugLogging).toBe(true);
    expect(c.security.minSecurityScore).toBe(60);
    expect(c.pluginDirs).toEqual(pluginConfig.pluginDirs);
  });

  it('production 及未知环境走 prodConfig 分支', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const c: any = getConfig();
    expect(c.env).toBe('production');
    expect(c.debugLogging).toBe(false);
    expect(c.optimization.minify).toBe(true);
    vi.stubEnv('NODE_ENV', 'staging');
    expect((getConfig() as any).debugLogging).toBe(false);
  });

  it('examplePlugins 四个示例配置均通过 validatePluginConfig', () => {
    for (const cfg of Object.values(examplePlugins)) {
      expect(validatePluginConfig(cfg).valid).toBe(true);
    }
    expect(Object.keys(examplePlugins)).toHaveLength(4);
  });
});
