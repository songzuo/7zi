/**
 * @fileoverview R303-B —— markAll 纯函数单测
 * @description
 *
 * 覆盖「全部已读」的两个纯函数：
 * - `chunkIds` —— 按服务端单批上限切片；
 * - `buildMarkAllMessage` —— 生成成功 / 截断 / 降级 / 失败四类提示文案。
 */

import { describe, it, expect } from 'vitest'

import {
  BULK_BATCH_SIZE,
  MARK_ALL_MAX_IDS,
  buildMarkAllMessage,
  chunkIds,
} from '../markAll'

describe('R303-B markAll 纯函数', () => {
  describe('chunkIds', () => {
    it('按 BULK_BATCH_SIZE 切片', () => {
      const ids = Array.from({ length: 250 }, (_, i) => `id-${i}`)
      const chunks = chunkIds(ids)
      expect(chunks).toHaveLength(3)
      expect(chunks[0]).toHaveLength(100)
      expect(chunks[1]).toHaveLength(100)
      expect(chunks[2]).toHaveLength(50)
    })

    it('切片后拼接回原数组（不丢不重）', () => {
      const ids = Array.from({ length: 205 }, (_, i) => `id-${i}`)
      expect(chunkIds(ids).flat()).toEqual(ids)
    })

    it('空数组返回空数组', () => {
      expect(chunkIds([])).toEqual([])
    })

    it('恰好等于上限时只有一批', () => {
      const ids = Array.from({ length: BULK_BATCH_SIZE }, (_, i) => `id-${i}`)
      const chunks = chunkIds(ids)
      expect(chunks).toHaveLength(1)
      expect(chunks[0]).toHaveLength(BULK_BATCH_SIZE)
    })

    it('上限 + 1 时拆成两批', () => {
      const ids = Array.from({ length: BULK_BATCH_SIZE + 1 }, (_, i) => `id-${i}`)
      const chunks = chunkIds(ids)
      expect(chunks).toHaveLength(2)
      expect(chunks[1]).toHaveLength(1)
    })

    it('size <= 0 抛 RangeError（防御非法参数）', () => {
      expect(() => chunkIds(['a'], 0)).toThrow(RangeError)
    })
  })

  describe('buildMarkAllMessage', () => {
    it('单批成功 → info', () => {
      const message = buildMarkAllMessage({
        affected: 3,
        batches: 1,
        degraded: false,
        truncated: false,
        remaining: 0,
        error: null,
      })
      expect(message.tone).toBe('info')
      expect(message.text).toContain('3')
      expect(message.text).toContain('已标记')
    })

    it('多批成功 → info 且含批次数', () => {
      const message = buildMarkAllMessage({
        affected: 125,
        batches: 2,
        degraded: false,
        truncated: false,
        remaining: 0,
        error: null,
      })
      expect(message.tone).toBe('info')
      expect(message.text).toContain('125')
      expect(message.text).toContain('2 批')
    })

    it('截断 → warn 且说明还剩多少', () => {
      const message = buildMarkAllMessage({
        affected: MARK_ALL_MAX_IDS,
        batches: 10,
        degraded: false,
        truncated: true,
        remaining: 50,
        error: null,
      })
      expect(message.tone).toBe('warn')
      expect(message.text).toContain('仍有 50 条未读')
    })

    it('降级 → warn 且说明服务端不支持按状态批量', () => {
      const message = buildMarkAllMessage({
        affected: 7,
        batches: 1,
        degraded: true,
        truncated: false,
        remaining: 0,
        error: null,
      })
      expect(message.tone).toBe('warn')
      expect(message.text).toContain('服务端不支持按状态批量')
      expect(message.text).toContain('7')
    })

    it('降级 + 多批 → 仍说明降级，并附批次数', () => {
      const message = buildMarkAllMessage({
        affected: 125,
        batches: 2,
        degraded: true,
        truncated: false,
        remaining: 0,
        error: null,
      })
      expect(message.tone).toBe('warn')
      expect(message.text).toContain('服务端不支持按状态批量')
      expect(message.text).toContain('2 批')
    })

    it('失败 → error 且带上错误文案', () => {
      const message = buildMarkAllMessage({
        affected: 0,
        batches: 0,
        degraded: false,
        truncated: false,
        remaining: 0,
        error: 'Internal Server Error',
      })
      expect(message.tone).toBe('error')
      expect(message.text).toContain('Internal Server Error')
    })

    it('失败优先级最高（即使同时截断）', () => {
      const message = buildMarkAllMessage({
        affected: 10,
        batches: 1,
        degraded: true,
        truncated: true,
        remaining: 5,
        error: 'boom',
      })
      expect(message.tone).toBe('error')
      expect(message.text).toContain('boom')
    })
  })
})
