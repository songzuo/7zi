/**
 * T530 新增测试 —— core/message.ts 生命周期与序列化边界
 *
 * 已有覆盖（tests/core-message.test.ts）：基本构造、过期、延迟、重试能力、
 * 状态迁移、处理时长、toJSON/fromJSON 往返、错误类型。
 * 本文件补齐：边界时刻（恰好等于过期时间）、零值选项、fromJSON 的可选字段
 * 缺失、canRetry 的临界点、序列化后的 JSON 可往返性。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Message } from '../message';
import { MessageStatus } from '../../types';

const FIXED_NOW = 1_700_000_000_000;

describe('Message 生命周期与序列化边界 (T530)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('构造边界', () => {
    it('应该把 maxRetries 缺省为 3', () => {
      const msg = new Message('q', 'payload');
      expect(msg.maxRetries).toBe(3);
    });

    it('应该把 maxRetries 显式设为 0 时保留 0 而不是回退到 3', () => {
      const msg = new Message('q', 'payload', { maxRetries: 0 });
      expect(msg.maxRetries).toBe(0);
      expect(msg.canRetry()).toBe(false);
    });

    it('应该只在传入 ttl 时才设置 expiresAt', () => {
      const withoutTtl = new Message('q', 1);
      expect(withoutTtl.expiresAt).toBeUndefined();

      const withTtl = new Message('q', 1, { ttl: 1000 });
      expect(withTtl.expiresAt).toBe(FIXED_NOW + 1000);
    });

    it('应该把 ttl 为 0 当作"未设置 ttl" (0 为 falsy), 消息永不过期', () => {
      const msg = new Message('q', 1, { ttl: 0 });
      expect(msg.expiresAt).toBeUndefined();
      vi.setSystemTime(FIXED_NOW + 1);
      expect(msg.isExpired()).toBe(false);
    });

    it('应该把 delay 为 0 视为不需要延迟', () => {
      const msg = new Message('q', 1, { delay: 0 });
      expect(msg.needsDelay()).toBe(false);
      expect(msg.getDelayRemaining()).toBe(0);
    });

    it('应该生成格式为 msg_<base36 时间>_<随机串> 的 id', () => {
      const msg = new Message('q', 1);
      expect(msg.id).toMatch(/^msg_[0-9a-z]+_[0-9a-z]+$/);
    });

    it('应该为同一毫秒内创建的两条消息生成不同的 id', () => {
      const a = new Message('q', 1);
      const b = new Message('q', 2);
      expect(a.id).not.toBe(b.id);
    });
  });

  describe('过期边界', () => {
    it('应该在恰好等于 expiresAt 时仍未过期', () => {
      const msg = new Message('q', 1, { ttl: 500 });
      vi.setSystemTime(FIXED_NOW + 500);
      expect(msg.isExpired()).toBe(false);
    });

    it('应该在超过 expiresAt 一个毫秒后过期', () => {
      const msg = new Message('q', 1, { ttl: 500 });
      vi.setSystemTime(FIXED_NOW + 501);
      expect(msg.isExpired()).toBe(true);
    });

    it('应该在没有 expiresAt 时永远不报告过期', () => {
      const msg = new Message('q', 1);
      vi.setSystemTime(FIXED_NOW + 10 * 365 * 24 * 3600 * 1000);
      expect(msg.isExpired()).toBe(false);
    });
  });

  describe('延迟边界', () => {
    it('应该在恰好到达延迟窗口时不再需要延迟', () => {
      const msg = new Message('q', 1, { delay: 1000 });
      expect(msg.needsDelay()).toBe(true);
      vi.setSystemTime(FIXED_NOW + 1000);
      expect(msg.needsDelay()).toBe(false);
      expect(msg.getDelayRemaining()).toBe(0);
    });

    it('应该报告剩余延迟毫秒数', () => {
      const msg = new Message('q', 1, { delay: 1000 });
      vi.setSystemTime(FIXED_NOW + 400);
      expect(msg.getDelayRemaining()).toBe(600);
    });

    it('应该在已超过延迟窗口后把剩余时间钳制为 0 而不是负数', () => {
      const msg = new Message('q', 1, { delay: 1000 });
      vi.setSystemTime(FIXED_NOW + 5000);
      expect(msg.getDelayRemaining()).toBe(0);
    });
  });

  describe('重试能力边界', () => {
    it('应该在 retryCount 等于 maxRetries 时拒绝重试', () => {
      const msg = new Message('q', 1, { maxRetries: 2 });
      msg.markRetrying();
      expect(msg.retryCount).toBe(1);
      expect(msg.canRetry()).toBe(true);
      msg.markRetrying();
      expect(msg.retryCount).toBe(2);
      expect(msg.canRetry()).toBe(false);
    });

    it('应该让 markRetrying 递增 retryCount 并清空处理中信息', () => {
      const msg = new Message('q', 1);
      msg.markProcessing('consumer-1');
      msg.markRetrying();
      expect(msg.retryCount).toBe(1);
      expect(msg.consumerId).toBeUndefined();
      expect(msg.processingStartedAt).toBeUndefined();
      expect(msg.status).toBe(MessageStatus.RETRYING);
    });

    it('应该让 markDeadLetter 保留 retryCount', () => {
      const msg = new Message('q', 1);
      msg.markRetrying();
      msg.markDeadLetter();
      expect(msg.retryCount).toBe(1);
      expect(msg.status).toBe(MessageStatus.DEAD_LETTER);
    });
  });

  describe('序列化边界', () => {
    it('应该把未设置的字段以 undefined 出现在 toJSON 中而不是省略键', () => {
      const json = new Message('q', 1).toJSON();
      expect('priority' in json).toBe(true);
      expect(json.priority).toBeUndefined();
      expect(json.expiresAt).toBeUndefined();
      expect(json.consumerId).toBeUndefined();
    });

    it('应该在 fromJSON 时保留原始 id 而不是重新生成', () => {
      const original = new Message('q', { a: 1 }, { priority: 8, metadata: { k: 'v' } });
      const restored = Message.fromJSON(original.toJSON());
      expect(restored.id).toBe(original.id);
      expect(restored.priority).toBe(8);
      expect(restored.metadata).toEqual({ k: 'v' });
    });

    it('应该在 fromJSON 时按 expiresAt 与 createdAt 的差值重建 ttl', () => {
      const json = {
        id: 'msg_x',
        queueName: 'q',
        data: 'd',
        status: MessageStatus.PENDING,
        createdAt: 1000,
        expiresAt: 3500,
        retryCount: 0,
        maxRetries: 3
      };
      const restored = Message.fromJSON(json);
      expect(restored.expiresAt).toBe(3500);
    });

    it('应该在 fromJSON 缺少 expiresAt 时不设置过期时间', () => {
      const restored = Message.fromJSON({
        id: 'msg_y',
        queueName: 'q',
        data: 'd',
        status: MessageStatus.PENDING,
        createdAt: 1000,
        retryCount: 0,
        maxRetries: 3
      });
      expect(restored.expiresAt).toBeUndefined();
      expect(restored.isExpired()).toBe(false);
    });

    it('应该在 fromJSON 时恢复消费中状态与重试次数', () => {
      const restored = Message.fromJSON({
        id: 'msg_z',
        queueName: 'q',
        data: 'd',
        status: MessageStatus.PROCESSING,
        createdAt: 1000,
        retryCount: 2,
        maxRetries: 5,
        consumerId: 'c-1',
        processingStartedAt: 1200
      });
      expect(restored.status).toBe(MessageStatus.PROCESSING);
      expect(restored.retryCount).toBe(2);
      expect(restored.consumerId).toBe('c-1');
      expect(restored.processingStartedAt).toBe(1200);
    });

    it('应该让 toJSON 的结果可以被 JSON.stringify/parse 完整往返', () => {
      const msg = new Message('q', { nested: { x: [1, 2, 3] } }, {
        priority: 3,
        delay: 50,
        ttl: 1000,
        maxRetries: 7,
        metadata: { tag: 'x' }
      });
      const roundTripped = JSON.parse(JSON.stringify(msg.toJSON()));
      expect(roundTripped.id).toBe(msg.id);
      expect(roundTripped.data).toEqual({ nested: { x: [1, 2, 3] } });
      expect(roundTripped.metadata).toEqual({ tag: 'x' });
    });

    it('应该在 toJSON 中原样透传 data 引用 (不深拷贝)', () => {
      const msg = new Message('q', { mutable: true });
      const json = msg.toJSON();
      expect(json.data).toBe(msg.data);
    });
  });
});
