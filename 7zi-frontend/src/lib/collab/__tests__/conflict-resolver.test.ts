/**
 * Conflict Resolver Unit Tests
 *
 * @version 1.12.3
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ConflictResolver } from '../conflict-resolver'
import type { Conflict } from '../state-manager'

describe('ConflictResolver', () => {
  let resolver: ConflictResolver

  beforeEach(() => {
    resolver = new ConflictResolver({
      defaultStrategy: 'last-write-wins',
      debug: true,
    })
  })

  afterEach(() => {
    resolver.destroy()
  })

  describe('Constructor', () => {
    it('should initialize with default strategy', () => {
      expect(resolver).toBeDefined()
      expect(resolver.getStrategy()).toBe('last-write-wins')
    })

    it('should initialize with custom strategy', () => {
      const customResolver = new ConflictResolver({
        defaultStrategy: 'operational-transform',
      })
      expect(customResolver.getStrategy()).toBe('operational-transform')
      customResolver.destroy()
    })
  })

  describe('Strategy Management', () => {
    it('should set strategy', () => {
      resolver.setStrategy('operational-transform')
      expect(resolver.getStrategy()).toBe('operational-transform')
    })

    it('should get current strategy', () => {
      expect(resolver.getStrategy()).toBe('last-write-wins')
    })
  })

  describe('Last-Write-Wins Resolution', () => {
    it('should resolve conflict with latest change winning', () => {
      const conflict: Conflict = {
        id: 'conflict-1',
        nodeId: 'node-1',
        type: 'concurrent_edit',
        changes: [
          {
            id: 'change-1',
            type: 'update',
            nodeId: 'node-1',
            userId: 'user-1',
            userName: 'User 1',
            timestamp: Date.now() - 1000,
            version: 1,
          },
          {
            id: 'change-2',
            type: 'update',
            nodeId: 'node-1',
            userId: 'user-2',
            userName: 'User 2',
            timestamp: Date.now(),
            version: 1,
          },
        ],
        detectedAt: Date.now(),
        resolved: false,
      }

      const result = resolver.resolve(conflict)

      expect(result.success).toBe(true)
      expect(result.strategy).toBe('last-write-wins')
      expect(result.resolvedChanges.length).toBe(1)
      expect(result.resolvedChanges[0].id).toBe('change-2')
    })

    it('should handle empty changes', () => {
      const conflict: Conflict = {
        id: 'conflict-1',
        nodeId: 'node-1',
        type: 'concurrent_edit',
        changes: [],
        detectedAt: Date.now(),
        resolved: false,
      }

      const result = resolver.resolve(conflict)

      expect(result.success).toBe(false)
      expect(result.resolvedChanges.length).toBe(0)
    })

    it('should handle single change', () => {
      const conflict: Conflict = {
        id: 'conflict-1',
        nodeId: 'node-1',
        type: 'concurrent_edit',
        changes: [
          {
            id: 'change-1',
            type: 'update',
            nodeId: 'node-1',
            userId: 'user-1',
            userName: 'User 1',
            timestamp: Date.now(),
            version: 1,
          },
        ],
        detectedAt: Date.now(),
        resolved: false,
      }

      const result = resolver.resolve(conflict)

      expect(result.success).toBe(true)
      expect(result.resolvedChanges.length).toBe(1)
    })
  })

  describe('Operational Transformation Resolution', () => {
    it('should resolve conflict with OT strategy', () => {
      resolver.setStrategy('operational-transform')

      const conflict: Conflict = {
        id: 'conflict-1',
        nodeId: 'node-1',
        type: 'concurrent_edit',
        changes: [
          {
            id: 'change-1',
            type: 'update',
            nodeId: 'node-1',
            userId: 'user-1',
            userName: 'User 1',
            timestamp: Date.now() - 100,
            version: 1,
          },
          {
            id: 'change-2',
            type: 'update',
            nodeId: 'node-1',
            userId: 'user-2',
            userName: 'User 2',
            timestamp: Date.now(),
            version: 1,
          },
        ],
        detectedAt: Date.now(),
        resolved: false,
      }

      const result = resolver.resolve(conflict)

      expect(result.success).toBe(true)
      expect(result.strategy).toBe('operational-transform')
      expect(result.resolvedChanges.length).toBe(2)
    })

    it('should handle single change with OT', () => {
      resolver.setStrategy('operational-transform')

      const conflict: Conflict = {
        id: 'conflict-1',
        nodeId: 'node-1',
        type: 'concurrent_edit',
        changes: [
          {
            id: 'change-1',
            type: 'update',
            nodeId: 'node-1',
            userId: 'user-1',
            userName: 'User 1',
            timestamp: Date.now(),
            version: 1,
          },
        ],
        detectedAt: Date.now(),
        resolved: false,
      }

      const result = resolver.resolve(conflict)

      expect(result.success).toBe(true)
      expect(result.resolvedChanges.length).toBe(1)
    })
  })

  describe('Manual Resolution', () => {
    it('should request manual resolution', async () => {
      resolver.setStrategy('manual')

      const conflict: Conflict = {
        id: 'conflict-1',
        nodeId: 'node-1',
        type: 'concurrent_edit',
        changes: [
          {
            id: 'change-1',
            type: 'update',
            nodeId: 'node-1',
            userId: 'user-1',
            userName: 'User 1',
            timestamp: Date.now(),
            version: 1,
          },
        ],
        detectedAt: Date.now(),
        resolved: false,
      }

      const promise = resolver.requestManualResolution(conflict)

      // Manually resolve
      const result = resolver.resolveManually(conflict.id, 'accept_local')

      expect(result).not.toBeNull()
      expect(result?.success).toBe(true)

      // Wait for promise to resolve
      const resolved = await promise
      expect(resolved.success).toBe(true)
    })

    // R264-E: 原为空壳 skip（零断言），改为真实 auto-resolve 断言：
    // requestManualResolution 注册 pending 后由 setTimeout(autoResolveTimeout) 触发 autoResolve，
    // 其以空 changes 调 resolve()（manual 回退 LWW），promise 应被 resolve 且 pending 被清除。
    it('should auto-resolve on timeout', async () => {
      vi.useFakeTimers()
      const autoResolver = new ConflictResolver({
        defaultStrategy: 'manual',
        debug: true,
        autoResolveTimeout: 50,
      })
      try {
        const conflict: Conflict = {
          id: 'conflict-auto',
          nodeId: 'node-1',
          type: 'concurrent_edit',
          changes: [
            {
              id: 'change-1',
              type: 'update',
              nodeId: 'node-1',
              userId: 'user-1',
              userName: 'User 1',
              timestamp: Date.now(),
              version: 1,
            },
          ],
          detectedAt: Date.now(),
          resolved: false,
        }

        let settled = false
        const promise = autoResolver.requestManualResolution(conflict).then(result => {
          settled = true
          return result
        })

        // R264-E: 超时前（49ms）promise 未 settle → 初始状态未解决
        await vi.advanceTimersByTimeAsync(49)
        expect(settled).toBe(false)

        // R264-E: 推进越过 50ms timeout → autoResolve 触发，promise settle
        await vi.advanceTimersByTimeAsync(1)
        const result = await promise
        expect(settled).toBe(true)
        // R264-E: autoResolve 以空 changes 调 resolve()，manual 回退 LWW 得 success:false
        expect(result.success).toBe(false)
        expect(result.strategy).toBe('last-write-wins')
        expect(result.resolvedChanges).toEqual([])

        // R264-E: pending 已清除，后续手动解决无 pending → null
        expect(autoResolver.resolveManually(conflict.id, 'accept_local')).toBeNull()
      } finally {
        autoResolver.destroy()
        vi.useRealTimers()
      }
    })
  })

  describe('OT Transform Static Methods', () => {
    describe('transform', () => {
      it('should transform two insert operations', () => {
        const op1 = { type: 'insert' as const, position: 5, text: 'abc' }
        const op2 = { type: 'insert' as const, position: 10, text: 'def' }

        const result = ConflictResolver.transform(op1, op2)

        expect(result.operation1Prime).toEqual(op1)
        expect(result.operation2Prime.position).toBe(13) // 10 + 3
      })

      it('should transform insert before insert', () => {
        const op1 = { type: 'insert' as const, position: 5, text: 'abc' }
        const op2 = { type: 'insert' as const, position: 3, text: 'def' }

        const result = ConflictResolver.transform(op1, op2)

        expect(result.operation1Prime.position).toBe(8) // 5 + 3
        expect(result.operation2Prime).toEqual(op2)
      })

      it('should transform two delete operations', () => {
        const op1 = { type: 'delete' as const, position: 5, length: 3 }
        const op2 = { type: 'delete' as const, position: 10, length: 2 }

        const result = ConflictResolver.transform(op1, op2)

        expect(result.operation1Prime).toEqual(op1)
        expect(result.operation2Prime.position).toBe(7) // 10 - 3
      })

      it('should transform insert and delete', () => {
        const op1 = { type: 'insert' as const, position: 5, text: 'abc' }
        const op2 = { type: 'delete' as const, position: 10, length: 2 }

        const result = ConflictResolver.transform(op1, op2)

        expect(result.operation1Prime).toEqual(op1)
        expect(result.operation2Prime.position).toBe(13) // 10 + 3
      })
    })

    describe('changesEqual', () => {
      it('should return true for equal changes', () => {
        const change1 = {
          id: 'change-1',
          type: 'update' as const,
          nodeId: 'node-1',
          userId: 'user-1',
          userName: 'User 1',
          timestamp: Date.now(),
          version: 1,
        }

        const change2 = {
          id: 'change-1',
          type: 'update' as const,
          nodeId: 'node-1',
          userId: 'user-1',
          userName: 'User 1',
          timestamp: Date.now(),
          version: 1,
        }

        expect(ConflictResolver.changesEqual(change1, change2)).toBe(true)
      })

      it('should return false for different changes', () => {
        const change1 = {
          id: 'change-1',
          type: 'update' as const,
          nodeId: 'node-1',
          userId: 'user-1',
          userName: 'User 1',
          timestamp: Date.now(),
          version: 1,
        }

        const change2 = {
          id: 'change-2',
          type: 'update' as const,
          nodeId: 'node-1',
          userId: 'user-1',
          userName: 'User 1',
          timestamp: Date.now(),
          version: 1,
        }

        expect(ConflictResolver.changesEqual(change1, change2)).toBe(false)
      })
    })

    describe('areConcurrent', () => {
      it('should return true for concurrent changes', () => {
        const change1 = {
          id: 'change-1',
          type: 'update' as const,
          nodeId: 'node-1',
          userId: 'user-1',
          userName: 'User 1',
          timestamp: Date.now(),
          version: 1,
        }

        const change2 = {
          id: 'change-2',
          type: 'update' as const,
          nodeId: 'node-1',
          userId: 'user-2',
          userName: 'User 2',
          timestamp: Date.now() + 500,
          version: 1,
        }

        expect(ConflictResolver.areConcurrent(change1, change2)).toBe(true)
      })

      it('should return false for non-concurrent changes', () => {
        const change1 = {
          id: 'change-1',
          type: 'update' as const,
          nodeId: 'node-1',
          userId: 'user-1',
          userName: 'User 1',
          timestamp: Date.now(),
          version: 1,
        }

        const change2 = {
          id: 'change-2',
          type: 'update' as const,
          nodeId: 'node-1',
          userId: 'user-2',
          userName: 'User 2',
          timestamp: Date.now() + 2000,
          version: 1,
        }

        expect(ConflictResolver.areConcurrent(change1, change2)).toBe(false)
      })
    })
  })
})
