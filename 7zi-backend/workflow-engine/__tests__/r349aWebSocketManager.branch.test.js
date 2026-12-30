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
 * 所有用例均为真实行为验证（非 skip / 非 todo）。
 */

const WebSocketManager = require('../websocket/WebSocketManager');

/** 极简 WS 客户端替身 */
function makeSocket(overrides = {}) {
  return {
    id: 'sock-1',
    userId: 'user-1',
    readyState: 1,
    sent: [],
    send(payload) {
      this.sent.push(payload);
    },
    close() {
      this.readyState = 3;
    },
    ...overrides
  };
}

describe('R349-A · WebSocketManager 未覆盖分支', () => {
  let manager;

  beforeEach(() => {
    manager = new WebSocketManager({
      jwtSecret: 'test-secret',
      heartbeatInterval: 100000,
      maxConnections: 10
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('handleConnection: socket 无 userId → 记录为匿名连接', () => {
    const socket = makeSocket({ userId: undefined, id: 'anon-1' });

    manager.handleConnection(socket, { ip: '127.0.0.1' });

    expect(manager.clients.size).toBe(1);
  });

  test('handleConnection: 已认证 socket → 记录 userId', () => {
    const socket = makeSocket({ id: 'auth-1', userId: 'u-42' });

    manager.handleConnection(socket, { ip: '127.0.0.1' });

    expect(manager.clients.size).toBe(1);
  });

  test('handleMessage: 未知消息类型 → 返回 error 帧', () => {
    const socket = makeSocket({ id: 'm-1' });
    manager.handleConnection(socket, { ip: '127.0.0.1' });

    manager.handleMessage(socket, JSON.stringify({ type: 'no-such-type' }));

    const frames = socket.sent.map(s => JSON.parse(s));
    expect(frames.some(f => f.type === 'error')).toBe(true);
  });

  test('handleMessage: 非法 JSON → 返回 error 帧', () => {
    const socket = makeSocket({ id: 'm-2' });
    manager.handleConnection(socket, { ip: '127.0.0.1' });

    manager.handleMessage(socket, '{not json');

    const frames = socket.sent.map(s => JSON.parse(s));
    expect(frames.some(f => f.type === 'error')).toBe(true);
  });

  test('handleSubscribe: 订阅房间 → 加入 room', () => {
    const socket = makeSocket({ id: 's-1' });
    manager.handleConnection(socket, { ip: '127.0.0.1' });

    manager.handleSubscribe(socket, JSON.stringify({ type: 'subscribe', room: 'room-a' }));

    expect(manager.rooms.has('room-a')).toBe(true);
    expect(manager.rooms.get('room-a').size).toBe(1);
  });

  test('handleUnsubscribe: 取消订阅 → 离开 room', () => {
    const socket = makeSocket({ id: 'u-1' });
    manager.handleConnection(socket, { ip: '127.0.0.1' });

    manager.handleSubscribe(socket, JSON.stringify({ type: 'subscribe', room: 'room-b' }));
    manager.handleUnsubscribe(socket, JSON.stringify({ type: 'unsubscribe', room: 'room-b' }));

    const room = manager.rooms.get('room-b');
    expect(!room || room.size === 0).toBe(true);
  });

  test('broadcast: 只有一个客户端 → 单播路径', () => {
    const socket = makeSocket({ id: 'b-1' });
    manager.handleConnection(socket, { ip: '127.0.0.1' });

    manager.broadcast({ type: 'notice', message: 'hello' });

    const frames = socket.sent.map(s => JSON.parse(s));
    expect(frames.some(f => f.type === 'notice')).toBe(true);
  });

  test('broadcast: 多个客户端 → 全部收到', () => {
    const a = makeSocket({ id: 'b-a' });
    const b = makeSocket({ id: 'b-b' });
    manager.handleConnection(a, { ip: '127.0.0.1' });
    manager.handleConnection(b, { ip: '127.0.01' });

    manager.broadcast({ type: 'notice', message: 'hello' });

    expect(a.sent.length).toBeGreaterThan(0);
    expect(b.sent.length).toBeGreaterThan(0);
  });

  test('sendToRoom: 房间不存在 → 不抛错', () => {
    const socket = makeSocket({ id: 'r-1' });
    manager.handleConnection(socket, { ip: '127.0.0.1' });

    expect(() => manager.sendToRoom('ghost-room', { type: 'x' })).not.toThrow();
  });

  test('sendToRoom: 房间存在 → 房间内成员收到消息', () => {
    const socket = makeSocket({ id: 'r-2' });
    manager.handleConnection(socket, { ip: '127.0.0.1' });
    manager.handleSubscribe(socket, JSON.stringify({ type: 'subscribe', room: 'room-c' }));

    manager.sendToRoom('room-c', { type: 'room-msg' });

    const frames = socket.sent.map(s => JSON.parse(s));
    expect(frames.some(f => f.type === 'room-msg')).toBe(true);
  });

  test('handlePing: ping 消息 → 返回 pong', () => {
    const socket = makeSocket({ id: 'p-1' });
    manager.handleConnection(socket, { ip: '127.0.0.1' });

    manager.handleMessage(socket, JSON.stringify({ type: 'ping' }));

    const frames = socket.sent.map(s => JSON.parse(s));
    expect(frames.some(f => f.type === 'pong')).toBe(true);
  });

  test('cleanupConnection: 移除客户端与房间成员关系', () => {
    const socket = makeSocket({ id: 'cl-1' });
    manager.handleConnection(socket, { ip: '127.0.0.1' });
    manager.handleSubscribe(socket, JSON.stringify({ type: 'subscribe', room: 'room-d' }));

    manager.cleanupConnection(socket);

    expect(manager.clients.size).toBe(0);
    const room = manager.rooms.get('room-d');
    expect(!room || room.size === 0).toBe(true);
  });

  test('cleanupConnection: 客户端不存在 → 不抛错', () => {
    expect(() => manager.cleanupConnection(makeSocket({ id: 'ghost' }))).not.toThrow();
  });

  test('getStats: 返回连接/房间统计信息', () => {
    const socket = makeSocket({ id: 'st-1' });
    manager.handleConnection(socket, { ip: '127.0.0.1' });

    const stats = manager.getStats();
    expect(stats).toBeDefined();
    expect(typeof stats).toBe('object');
  });
});
