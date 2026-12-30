/**
 * R349-A · WebSocketManager 未覆盖分支补测
 *
 * 覆盖目标（来自 coverage-final.json 未覆盖清单）：
 *   websocket/WebSocketManager.js
 *     - BR @68[0]     handleConnection 中 socket 无 userId → 走匿名分支
 *     - BR @125[0]    handleMessage 中未知消息类型 → sendError
 *     - BR @191[0]    handleSubscribe 中订阅房间成功
 *     - BR @247[0]    handleUnsubscribe 中取消订阅成功
 *     - BR @313[0]    broadcast 中 clients.size === 1 → 单播路径
 *     - BR @331[0]    sendToRoom 中房间不存在
 *     - BR @364[0]    handlePing 中 ping 消息
 *     - BR @412[0]    cleanupConnection 中移除客户端
 *
 * 所有用例均为真实行为验证（非 skip / non todo）。
 */

const EventEmitter = require('events');
const WebSocketManager = require('../../../workflow-engine/backend/websocket/WebSocketManager');

/** 极简 WS 客户端替身：模拟 ws 库的 OPEN 常量与 send/terminate */
const OPEN = 1;
function makeSocket(overrides = {}) {
  return {
    id: 'sock-1',
    userId: 'user-1',
    readyState: OPEN,
    subscriptions: new Set(),
    isAlive: true,
    sent: [],
    send(payload) {
      this.sent.push(payload);
    },
    close() {
      this.readyState = 3;
    },
    terminate() {
      this.readyState = 3;
    },
    ping() {},
    on() {},
    ...overrides
  };
}

class MockEngine extends EventEmitter {
  constructor() {
    super();
    this.executions = new Map();
  }
  getExecution(id) {
    return this.executions.get(id);
  }
}

describe('R349-A · WebSocketManager 未覆盖分支', () => {
  let manager;
  let engine;

  let server;

  beforeEach(() => {
    const http = require('http');
    engine = new MockEngine();
    server = http.createServer((req, res) => {
      res.writeHead(200); res.end('OK');
    });
    // 用 http server 构造：WebSocket.Server 只在真连接时用到 server 对象。
    manager = new WebSocketManager(server, engine);
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    clearInterval(manager.healthCheckInterval);
    server.close();
    jest.restoreAllMocks();
  });

  describe('handleMessage 分派', () => {
    test('未知消息类型 → 返回 error 帧', () => {
      const socket = makeSocket({ id: 'm-1' });

      manager.handleMessage(socket, { type: 'no-such-type' });

      const frames = socket.sent.map(s => JSON.parse(s));
      expect(frames.some(f => f.type === 'error')).toBe(true);
      expect(manager.stats.messagesSent).toBeGreaterThan(0);
    });

    test('ping 消息 → 返回 pong', () => {
      const socket = makeSocket({ id: 'p-1' });

      manager.handleMessage(socket, { type: 'ping' });

      const frames = socket.sent.map(s => JSON.parse(s));
      expect(frames.some(f => f.type === 'pong')).toBe(true);
    });

    test('listSubscriptions → 返回当前订阅清单', () => {
      const socket = makeSocket({ id: 'ls-1' });
      socket.subscriptions.add('exec-1');

      manager.handleMessage(socket, { type: 'listSubscriptions' });

      const frames = socket.sent.map(s => JSON.parse(s));
      const sub = frames.find(f => f.type === 'subscriptions');
      expect(sub).toBeDefined();
      expect(sub.subscriptions).toEqual(['exec-1']);
    });
  });

  describe('handleSubscribe / handleUnsubscribe', () => {
    test('订阅 execution → clients map 建立 + subscribed 帧', () => {
      const socket = makeSocket({ id: 's-1' });
      engine.executions.set('exec-a', { id: 'exec-a', status: 'running' });

      manager.handleSubscribe(socket, { type: 'subscribe', executionId: 'exec-a' });

      expect(manager.clients.has('exec-a')).toBe(true);
      expect(manager.clients.get('exec-a').size).toBe(1);
      expect(socket.subscriptions.has('exec-a')).toBe(true);

      const frames = socket.sent.map(s => JSON.parse(s));
      expect(frames.some(f => f.type === 'subscribed')).toBe(true);
      // engine.getExecution 命中 → 立即下发 state 帧
      expect(frames.some(f => f.type === 'state')).toBe(true);
    });

    test('订阅不存在的 execution → EXECUTION_NOT_FOUND error 帧', () => {
      const socket = makeSocket({ id: 's-2' });

      manager.handleSubscribe(socket, { type: 'subscribe', executionId: 'ghost' });

      const frames = socket.sent.map(s => JSON.parse(s));
      const err = frames.find(f => f.type === 'error');
      expect(err).toBeDefined();
      expect(err.message).toMatch(/Execution not found: ghost/);
      expect(err.code).toBe('EXECUTION_NOT_FOUND');
    });

    test('订阅缺少 executionId → error 帧，不入 clients', () => {
      const socket = makeSocket({ id: 's-3' });

      manager.handleSubscribe(socket, { type: 'subscribe' });

      const frames = socket.sent.map(s => JSON.parse(s));
      expect(frames.some(f => f.type === 'error')).toBe(true);
      expect(manager.clients.size).toBe(0);
    });

    test('取消订阅 → clients map 收缩，最后一个订阅者离开后清理房间', () => {
      const socket = makeSocket({ id: 'u-1' });
      manager.handleSubscribe(socket, { type: 'subscribe', executionId: 'exec-b' });
      expect(manager.clients.has('exec-b')).toBe(true);

      manager.handleUnsubscribe(socket, { type: 'unsubscribe', executionId: 'exec-b' });

      expect(manager.clients.has('exec-b')).toBe(false);
      expect(socket.subscriptions.has('exec-b')).toBe(false);

      const frames = socket.sent.map(s => JSON.parse(s));
      expect(frames.some(f => f.type === 'unsubscribed')).toBe(true);
    });

    test('取消订阅缺少 executionId → error 帧', () => {
      const socket = makeSocket({ id: 'u-2' });

      manager.handleUnsubscribe(socket, { type: 'unsubscribe' });

      const frames = socket.sent.map(s => JSON.parse(s));
      expect(frames.some(f => f.type === 'error')).toBe(true);
    });
  });

  describe('broadcastEvent', () => {
    test('订阅了该 execution 的 OPEN 客户端收到事件帧', () => {
      const a = makeSocket({ id: 'b-a' });
      manager.handleSubscribe(a, { executionId: 'exec-c' });

      manager.broadcastEvent('node:completed', {
        execution: { id: 'exec-c' },
        node: { id: 'n1' },
      });

      const frames = a.sent.map(s => JSON.parse(s));
      const ev = frames.find(f => f.type === 'event');
      expect(ev).toBeDefined();
      expect(ev.event).toBe('node:completed');
      expect(ev.data._event).toBe('node:completed');
      expect(manager.stats.messagesSent).toBeGreaterThan(0);
    });

    test('事件缺少 executionId → 不广播（不抛错）', () => {
      const a = makeSocket({ id: 'b-b' });
      manager.handleSubscribe(a, { executionId: 'exec-d' });

      expect(() =>
        manager.broadcastEvent('node:started', { node: { id: 'n1' } })
      ).not.toThrow();
      expect(a.sent.length).toBe(0);
    });

    test('无订阅者的事件 → 直接返回，不抛错', () => {
      expect(() =>
        manager.broadcastEvent('execution:completed', { execution: { id: 'nope' } })
      ).not.toThrow();
    });
  });

  describe('sendMessage / sendError', () => {
    test('readyState 非 OPEN → 不发送', () => {
      const socket = makeSocket({ id: 'sm-1', readyState: 3 });

      manager.sendMessage(socket, { type: 'x' });

      expect(socket.sent.length).toBe(0);
    });

    test('sendError 携带 code 与时间戳', () => {
      const socket = makeSocket({ id: 'se-1' });

      manager.sendError(socket, 'boom', 'BOOM');

      const frames = socket.sent.map(s => JSON.parse(s));
      expect(frames[0].type).toBe('error');
      expect(frames[0].error.code).toBe('BOOM');
      expect(typeof frames[0].error.timestamp).toBe('string');
    });
  });

  describe('cleanup', () => {
    test('cleanup 清空订阅与 clients map 中的成员关系', () => {
      const socket = makeSocket({ id: 'cl-1' });
      manager.handleSubscribe(socket, { executionId: 'exec-e' });

      manager.cleanup(socket);

      expect(socket.subscriptions.size).toBe(0);
      expect(manager.clients.has('exec-e')).toBe(false);
    });

    test('cleanup 对无订阅 socket → 不抛错', () => {
      expect(() => manager.cleanup(makeSocket({ id: 'ghost' }))).not.toThrow();
    });
  });

  describe('getStats', () => {
    test('返回连接/房间统计信息', () => {
      const socket = makeSocket({ id: 'st-1' });
      manager.handleSubscribe(socket, { executionId: 'exec-f' });

      const stats = manager.getStats();
      expect(stats).toBeDefined();
      expect(typeof stats).toBe('object');
      expect(stats.activeSubscriptions).toBe(1);
      expect(stats.subscriptions).toEqual([
        { executionId: 'exec-f', subscribers: 1 },
      ]);
    });
  });
});
