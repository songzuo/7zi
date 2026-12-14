/**
 * T848 — tests for src/lib/websocket-manager.ts (37-line stub-compat module)
 *
 * IMPORTANT: this module is a STUB. connect/disconnect/send are no-ops,
 * getState() is hard-coded 'disconnected', and _url is ignored entirely.
 * These tests LOCK the current no-op behavior — they intentionally do NOT
 * assert real WebSocket semantics (no connection, no I/O, no state changes).
 * The only real logic is the in-memory handler registry: on/off/emit backed
 * by Map<string, Set<EventHandler>>.
 *
 * No stubs needed: pure in-memory module, real code runs throughout.
 */
import { describe, it, expect, vi } from 'vitest';
import { createWebSocketManager } from '../websocket-manager';

describe('T848 websocket-manager stub: factory & shape', () => {
  it('factory returns an object exposing all 7 manager methods as functions', () => {
    const m = createWebSocketManager('ws://example.test/socket');
    const keys: Array<keyof typeof m> = ['connect', 'disconnect', 'send', 'getState', 'on', 'off', 'emit']
    for (const key of keys) {
      expect(typeof m[key]).toBe('function');
    }
  });

  it('each factory call returns a distinct manager object', () => {
    const a = createWebSocketManager('ws://a.test');
    const b = createWebSocketManager('ws://a.test');
    expect(a).not.toBe(b);
  });

  it('factory does not throw for an empty-string url', () => {
    expect(() => createWebSocketManager('')).not.toThrow();
  });

  it('factory does not throw for an unusual/non-url string', () => {
    expect(() => createWebSocketManager('not a url at all ///')).not.toThrow();
  });

  it('factory tolerates undefined url at runtime (parameter is ignored)', () => {
    const asString = undefined as unknown as string; // 运行时忽略 _url（websocket-manager.ts:18），传 undefined 锁 stub 怪癖
    expect(() => createWebSocketManager(asString)).not.toThrow();
    expect(createWebSocketManager(asString).getState()).toBe('disconnected');
  });

  it('factory tolerates null url at runtime (parameter is ignored)', () => {
    const asString = null as unknown as string; // 同上：_url 被忽略（websocket-manager.ts:18）
    expect(() => createWebSocketManager(asString)).not.toThrow();
    expect(createWebSocketManager(asString).getState()).toBe('disconnected');
  });
});

describe('T848 stub: getState is hard-coded disconnected', () => {
  it('initial getState() is "disconnected"', () => {
    expect(createWebSocketManager('ws://x.test').getState()).toBe('disconnected');
  });

  it('getState() stays "disconnected" after connect()', () => {
    const m = createWebSocketManager('ws://x.test');
    m.connect();
    expect(m.getState()).toBe('disconnected');
  });

  it('getState() stays "disconnected" after disconnect()', () => {
    const m = createWebSocketManager('ws://x.test');
    m.disconnect();
    expect(m.getState()).toBe('disconnected');
  });

  it('getState() stays "disconnected" after send()', () => {
    const m = createWebSocketManager('ws://x.test');
    m.send({ hello: 'world' });
    expect(m.getState()).toBe('disconnected');
  });

  it('getState() is still "disconnected" after connect -> send -> disconnect sequence', () => {
    const m = createWebSocketManager('ws://x.test');
    m.connect();
    m.send('ping');
    m.disconnect();
    expect(m.getState()).toBe('disconnected');
  });

  it('QUIRK LOCK: "connecting"/"connected"/"reconnecting" states are never reachable', () => {
    const m = createWebSocketManager('ws://x.test');
    const seen = new Set<string>();
    seen.add(m.getState());
    m.connect(); seen.add(m.getState());
    m.send(1); seen.add(m.getState());
    m.emit('open'); seen.add(m.getState());
    m.on('message', () => {}); seen.add(m.getState());
    m.disconnect(); seen.add(m.getState());
    expect([...seen]).toEqual(['disconnected']);
  });
});

describe('T848 stub: connect/disconnect/send are no-ops', () => {
  it('connect() returns undefined and does not throw', () => {
    const m = createWebSocketManager('ws://x.test');
    expect(m.connect()).toBeUndefined();
    expect(() => m.connect()).not.toThrow();
  });

  it('disconnect() returns undefined and does not throw', () => {
    const m = createWebSocketManager('ws://x.test');
    expect(m.disconnect()).toBeUndefined();
    expect(() => m.disconnect()).not.toThrow();
  });

  it('send() returns undefined for string payloads and does not throw', () => {
    const m = createWebSocketManager('ws://x.test');
    expect(m.send('hello')).toBeUndefined();
    expect(() => m.send('hello')).not.toThrow();
  });

  it('send() accepts objects, numbers, arrays, null and undefined without throwing', () => {
    const m = createWebSocketManager('ws://x.test');
    for (const payload of [{ a: 1 }, 42, [1, 2, 3], null, undefined, true]) {
      expect(() => m.send(payload)).not.toThrow();
      expect(m.send(payload)).toBeUndefined();
    }
  });

  it('connect/disconnect/send never invoke registered handlers (no synthetic events)', () => {
    const m = createWebSocketManager('ws://x.test');
    const h = vi.fn();
    m.on('open', h); m.on('close', h); m.on('message', h); m.on('error', h);
    m.connect();
    m.send('data');
    m.disconnect();
    expect(h).not.toHaveBeenCalled();
  });

  it('repeated connect() calls are harmless and state remains disconnected', () => {
    const m = createWebSocketManager('ws://x.test');
    m.connect(); m.connect(); m.connect();
    expect(m.getState()).toBe('disconnected');
  });

  it('disconnect() before any connect() is harmless', () => {
    const m = createWebSocketManager('ws://x.test');
    expect(() => m.disconnect()).not.toThrow();
    expect(m.getState()).toBe('disconnected');
  });

  it('QUIRK LOCK: url argument is ignored — different urls behave identically', () => {
    const a = createWebSocketManager('ws://one.test/a');
    const b = createWebSocketManager('wss://two.test:9999/deep/path?x=1');
    const ha = vi.fn(); const hb = vi.fn();
    a.on('evt', ha); b.on('evt', hb);
    a.connect(); b.connect();
    a.send('same'); b.send('same');
    a.emit('evt', 1); b.emit('evt', 1);
    expect(a.getState()).toBe(b.getState());
    expect(ha.mock.calls).toEqual(hb.mock.calls);
    a.disconnect(); b.disconnect();
    expect(a.getState()).toBe(b.getState());
  });
});

describe('T848 registry: on/emit dispatch', () => {
  it('emit() dispatches a single argument to the registered handler', () => {
    const m = createWebSocketManager('ws://x.test');
    const h = vi.fn();
    m.on('message', h);
    m.emit('message', 'payload');
    expect(h).toHaveBeenCalledTimes(1);
    expect(h).toHaveBeenCalledWith('payload');
  });

  it('emit() passes multiple arguments through in order', () => {
    const m = createWebSocketManager('ws://x.test');
    const h = vi.fn();
    m.on('multi', h);
    m.emit('multi', 1, 'two', { three: 3 }, [4]);
    expect(h).toHaveBeenCalledWith(1, 'two', { three: 3 }, [4]);
  });

  it('emit() with zero arguments calls handler with no arguments', () => {
    const m = createWebSocketManager('ws://x.test');
    const h = vi.fn();
    m.on('ping', h);
    m.emit('ping');
    expect(h).toHaveBeenCalledTimes(1);
    expect(h.mock.calls[0]).toHaveLength(0);
  });

  it('emit() passes object arguments by reference (identity preserved)', () => {
    const m = createWebSocketManager('ws://x.test');
    const h = vi.fn();
    const payload = { nested: { n: 1 } };
    m.on('ref', h);
    m.emit('ref', payload);
    expect(h.mock.calls[0][0]).toBe(payload);
  });

  it('emit() on an unregistered event is a no-op and does not throw', () => {
    const m = createWebSocketManager('ws://x.test');
    expect(() => m.emit('nobody-listens', 1, 2)).not.toThrow();
    expect(m.emit('nobody-listens')).toBeUndefined();
  });

  it('on() and emit() return undefined', () => {
    const m = createWebSocketManager('ws://x.test');
    expect(m.on('e', () => {})).toBeUndefined();
    expect(m.emit('e')).toBeUndefined();
  });

  it('all handlers registered for the same event are invoked', () => {
    const m = createWebSocketManager('ws://x.test');
    const h1 = vi.fn(); const h2 = vi.fn(); const h3 = vi.fn();
    m.on('evt', h1); m.on('evt', h2); m.on('evt', h3);
    m.emit('evt', 'x');
    expect(h1).toHaveBeenCalledTimes(1);
    expect(h2).toHaveBeenCalledTimes(1);
    expect(h3).toHaveBeenCalledTimes(1);
  });

  it('handlers fire in registration order', () => {
    const m = createWebSocketManager('ws://x.test');
    const order: string[] = [];
    m.on('evt', () => order.push('first'));
    m.on('evt', () => order.push('second'));
    m.on('evt', () => order.push('third'));
    m.emit('evt');
    expect(order).toEqual(['first', 'second', 'third']);
  });

  it('events are isolated: handlers of other events are not invoked', () => {
    const m = createWebSocketManager('ws://x.test');
    const ha = vi.fn(); const hb = vi.fn();
    m.on('a', ha); m.on('b', hb);
    m.emit('a', 1);
    expect(ha).toHaveBeenCalledTimes(1);
    expect(hb).not.toHaveBeenCalled();
  });

  it('empty-string event name works as a normal key', () => {
    const m = createWebSocketManager('ws://x.test');
    const h = vi.fn();
    m.on('', h);
    m.emit('', 'empty-key');
    expect(h).toHaveBeenCalledWith('empty-key');
  });

  it('multiple emits accumulate calls on the same handler', () => {
    const m = createWebSocketManager('ws://x.test');
    const h = vi.fn();
    m.on('tick', h);
    m.emit('tick', 1); m.emit('tick', 2); m.emit('tick', 3);
    expect(h).toHaveBeenCalledTimes(3);
    expect(h.mock.calls.map(c => c[0])).toEqual([1, 2, 3]);
  });

  it('QUIRK LOCK: a throwing handler propagates out of emit() and stops later handlers (Set.forEach semantics)', () => {
    const m = createWebSocketManager('ws://x.test');
    const boom = new Error('handler boom');
    const before = vi.fn();
    const after = vi.fn();
    m.on('evt', before);
    m.on('evt', () => { throw boom; });
    m.on('evt', after);
    expect(() => m.emit('evt')).toThrow(boom);
    expect(before).toHaveBeenCalledTimes(1);
    expect(after).not.toHaveBeenCalled();
  });

  it('QUIRK LOCK: handler registered during emit still fires within the same emit (live Set iteration)', () => {
    const m = createWebSocketManager('ws://x.test');
    const late = vi.fn();
    m.on('evt', () => { m.on('evt', late); });
    m.emit('evt');
    expect(late).toHaveBeenCalledTimes(1);
  });

  it('QUIRK LOCK: handler removed during emit before its turn does not fire in that emit', () => {
    const m = createWebSocketManager('ws://x.test');
    const victim = vi.fn();
    m.on('evt', () => { m.off('evt', victim); });
    m.on('evt', victim);
    m.emit('evt');
    expect(victim).not.toHaveBeenCalled();
  });
});

describe('T848 registry: Set de-duplication on double registration', () => {
  it('registering the same handler twice for one event invokes it only once per emit', () => {
    const m = createWebSocketManager('ws://x.test');
    const h = vi.fn();
    m.on('evt', h);
    m.on('evt', h);
    m.emit('evt');
    expect(h).toHaveBeenCalledTimes(1);
  });

  it('the same handler can be registered for two different events independently', () => {
    const m = createWebSocketManager('ws://x.test');
    const h = vi.fn();
    m.on('a', h); m.on('b', h);
    m.emit('a'); m.emit('b');
    expect(h).toHaveBeenCalledTimes(2);
  });
});

describe('T848 registry: off()', () => {
  it('off() removes a registered handler so emit no longer calls it', () => {
    const m = createWebSocketManager('ws://x.test');
    const h = vi.fn();
    m.on('evt', h);
    m.off('evt', h);
    m.emit('evt');
    expect(h).not.toHaveBeenCalled();
  });

  it('off() removes only the given handler; siblings still fire', () => {
    const m = createWebSocketManager('ws://x.test');
    const h1 = vi.fn(); const h2 = vi.fn();
    m.on('evt', h1); m.on('evt', h2);
    m.off('evt', h1);
    m.emit('evt');
    expect(h1).not.toHaveBeenCalled();
    expect(h2).toHaveBeenCalledTimes(1);
  });

  it('off() on an unknown event does not throw and returns undefined', () => {
    const m = createWebSocketManager('ws://x.test');
    expect(() => m.off('nope', () => {})).not.toThrow();
    expect(m.off('nope', () => {})).toBeUndefined();
  });

  it('off() with a handler that was never registered is a harmless no-op', () => {
    const m = createWebSocketManager('ws://x.test');
    const registered = vi.fn();
    m.on('evt', registered);
    expect(() => m.off('evt', vi.fn())).not.toThrow();
    m.emit('evt');
    expect(registered).toHaveBeenCalledTimes(1);
  });

  it('off() twice for the same handler does not throw', () => {
    const m = createWebSocketManager('ws://x.test');
    const h = vi.fn();
    m.on('evt', h);
    m.off('evt', h);
    expect(() => m.off('evt', h)).not.toThrow();
    m.emit('evt');
    expect(h).not.toHaveBeenCalled();
  });

  it('handler can be re-registered after off() and fires again', () => {
    const m = createWebSocketManager('ws://x.test');
    const h = vi.fn();
    m.on('evt', h);
    m.off('evt', h);
    m.on('evt', h);
    m.emit('evt', 'back');
    expect(h).toHaveBeenCalledWith('back');
  });

  it('off() for one event does not affect the same handler on another event', () => {
    const m = createWebSocketManager('ws://x.test');
    const h = vi.fn();
    m.on('a', h); m.on('b', h);
    m.off('a', h);
    m.emit('a'); m.emit('b');
    expect(h).toHaveBeenCalledTimes(1);
  });
});

describe('T848 registry: instance isolation', () => {
  it('two managers do not share handlers: emit on A does not reach handlers on B', () => {
    const a = createWebSocketManager('ws://same.test');
    const b = createWebSocketManager('ws://same.test');
    const ha = vi.fn(); const hb = vi.fn();
    a.on('evt', ha); b.on('evt', hb);
    a.emit('evt', 1);
    expect(ha).toHaveBeenCalledTimes(1);
    expect(hb).not.toHaveBeenCalled();
    b.emit('evt', 2);
    expect(hb).toHaveBeenCalledTimes(1);
    expect(ha).toHaveBeenCalledTimes(1);
  });

  it('off() on one instance does not unregister the same handler on another instance', () => {
    const a = createWebSocketManager('ws://x.test');
    const b = createWebSocketManager('ws://x.test');
    const h = vi.fn();
    a.on('evt', h); b.on('evt', h);
    a.off('evt', h);
    a.emit('evt'); b.emit('evt');
    expect(h).toHaveBeenCalledTimes(1);
  });
});
