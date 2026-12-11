/**
 * T558 — PluginHooks 弱覆盖补齐（executeParallel / executeWaterfall / 超时 / retry / 禁用过滤 / 事件 / HookBuilder）
 * 时间相关用 fake timers。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PluginHooks, HookBuilder, BUILTIN_HOOKS } from '../PluginHooks';

describe('PluginHooks 扩展面 (T558)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('executeParallel 并发执行、过滤 undefined 结果', async () => {
    const h = new PluginHooks();
    h.register('onEvent', async () => 'a');
    h.register('onEvent', async () => undefined);
    h.register('onEvent', async () => 'c');
    await expect(h.executeParallel('onEvent', {})).resolves.toEqual(['a', 'c']);
  });

  it('executeWaterfall 顺序变换输入；无 handler 时原样返回', async () => {
    const h = new PluginHooks();
    expect(await h.executeWaterfall('onRequest', 5)).toBe(5);
    h.register('onRequest', (_c: any, v: any) => v + 1, { priority: 10 });
    h.register('onRequest', (_c: any, v: any) => v * 10, { priority: 1 });
    expect(await h.executeWaterfall('onRequest', 5)).toBe(60); // 高优先先行: (5+1)*10
  });

  it('超时：慢 handler 在 timeout 后拒绝（fake timers）', async () => {
    const h = new PluginHooks();
    h.register('onEvent', () => new Promise(() => {}), { timeout: 50 });
    const p = h.execute('onEvent', {});
    const assertion = expect(p).rejects.toThrow('timed out after 50ms');
    await vi.advanceTimersByTimeAsync(50);
    await assertion;
  });

  it('异常：retry=false 时 execute 抛出、emit hook:error；retry=true 时 execute 跳过该 handler 继续', async () => {
    const h = new PluginHooks();
    const errListener = vi.fn();
    h.on('hook:error', errListener);
    h.register('onError', () => { throw new Error('kaboom'); });
    await expect(h.execute('onError', {})).rejects.toThrow('kaboom');
    expect(errListener).toHaveBeenCalledTimes(1);

    const h2 = new PluginHooks();
    h2.register('onError', () => { throw new Error('kaboom'); }, { retry: true });
    h2.register('onError', () => 'ok', { priority: -1 });
    await expect(h2.execute('onError', {})).resolves.toEqual(['ok']);
  });

  it('禁用 handler 被 getHandlers 过滤；count/list/clear/clearHook', async () => {
    const h = new PluginHooks();
    const fn = () => 1;
    h.register('onLog', fn, { enabled: false });
    h.register('onLog', () => 2);
    h.register('beforeInit', () => 3);
    expect(h.getHandlers('onLog')).toHaveLength(1);
    expect(h.count('onLog')).toBe(2); // count 计总数含禁用
    expect(h.count()).toBe(3);
    expect(h.list()).toEqual(expect.arrayContaining(['onLog', 'beforeInit']));
    expect(await h.execute('onLog', {})).toEqual([2]);
    h.clearHook('onLog');
    expect(h.has('onLog')).toBe(false);
    h.clear();
    expect(h.count()).toBe(0); expect(h.list()).toEqual([]);
    // 未知 hook 安全空转
    h.unregister('nope' as any, fn);
    expect(await h.execute('onMetrics', {})).toEqual([]);
  });

  it('事件总线 on/off/emit 透传；BUILTIN_HOOKS 含关键钩子', () => {
    const h = new PluginHooks();
    const seen: unknown[] = [];
    const listener = (v: unknown) => seen.push(v);
    expect(h.on('custom', listener)).toBe(h);
    expect(h.emit('custom', 42)).toBe(true);
    expect(seen).toEqual([42]);
    h.off('custom', listener);
    expect(h.emit('custom', 43)).toBe(false);
    expect(BUILTIN_HOOKS).toEqual(expect.arrayContaining(['beforeExecute', 'onCacheHit', 'onAuthSuccess', 'onWebhookReceived']));
  });

  it('HookBuilder 流式配置 priority/timeout/async/retry 后 handler 注册生效', async () => {
    const h = new PluginHooks();
    const fn = vi.fn(() => 'built');
    new HookBuilder(h, 'beforeExecute').priority(99).timeout(1234).async().retry(true).handler(fn as any);
    const handlers = h.getHandlers('beforeExecute');
    expect(handlers).toHaveLength(1);
    expect(handlers[0].config).toMatchObject({ priority: 99, timeout: 1234, async: true, retry: true });
    await expect(h.execute('beforeExecute', {})).resolves.toEqual(['built']);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
