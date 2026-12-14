/**
 * @fileoverview Database Performance Logger Tests
 */


import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import {
  withPerformanceLogging,
  getQueryMetricsSummary,
  clearQueryMetrics,
  getRecentQueryMetrics,
  getQueryInsights,
  getQueryMetrics,
} from '../db-performance'
import type { PerformanceLoggingConnection } from '../db-performance'
import type { DatabaseResult, DatabaseStatement } from '@/lib/db/types'
import type { Mock } from 'vitest'

type MockQuery = Mock<(sql: string, params?: unknown[]) => unknown>
type MockQueryRows = Mock<PerformanceLoggingConnection['queryRows']>
type MockGet = Mock<PerformanceLoggingConnection['get']>
type MockExec = Mock<(sql: string, params?: unknown[]) => DatabaseResult>
type MockPrepare = Mock<(sql: string) => DatabaseStatement>
type MockPragma = Mock<(name: string, options?: { simple: boolean }) => unknown>
type MockBatch = Mock<(statements: Array<{ sql: string; params?: unknown[] }>) => Promise<DatabaseResult[]>>
type MockTx = Mock<() => void>
type MockIsInTx = Mock<() => boolean>
type MockDb = Omit<PerformanceLoggingConnection, 'query' | 'queryRows' | 'get' | 'exec' | 'prepare' | 'pragma' | 'batch' | 'beginTransaction' | 'commit' | 'rollback' | 'isInTransaction'> & {
  query: MockQuery
  queryRows: MockQueryRows
  get: MockGet
  exec: MockExec
  prepare: MockPrepare
  pragma: MockPragma
  batch: MockBatch
  beginTransaction: MockTx
  commit: MockTx
  rollback: MockTx
  isInTransaction: MockIsInTx
}

// Mock database connection
const mockQuery: MockQuery = vi.fn<(sql: string, params?: unknown[]) => unknown>()
const mockQueryRows = vi.fn((sql: string, params?: unknown[]): Record<string, unknown>[] => []) as unknown as MockQueryRows
const mockGet = vi.fn((sql: string, params?: unknown[]): Record<string, unknown> | null => null) as unknown as MockGet
const mockExec: MockExec = vi.fn<(sql: string, params?: unknown[]) => DatabaseResult>()
const mockPrepare: MockPrepare = vi.fn<(sql: string) => DatabaseStatement>()
const mockPragma: MockPragma = vi.fn<(name: string, options?: { simple: boolean }) => unknown>()
const mockBatch: MockBatch = vi.fn<(statements: Array<{ sql: string; params?: unknown[] }>) => Promise<DatabaseResult[]>>()
const mockDb: MockDb = {
  query: mockQuery,
  queryRows: mockQueryRows,
  get: mockGet,
  exec: mockExec,
  prepare: mockPrepare,
  pragma: mockPragma,
  batch: mockBatch,
  beginTransaction: vi.fn<() => void>(),
  commit: vi.fn<() => void>(),
  rollback: vi.fn<() => void>(),
  isInTransaction: vi.fn<() => boolean>().mockReturnValue(false),
}

function wrapDb(): PerformanceLoggingConnection {
  // vitest Mock<genericFn> erases the <T> return type of queryRows/get, so the
  // mock container cannot be structurally assigned to PerformanceLoggingConnection.
  // Cast once here (test double) rather than at every call site.
  return withPerformanceLogging(mockDb as unknown as PerformanceLoggingConnection)
}

// Mock prepared statement
const mockStatement: DatabaseStatement & {
  run: Mock<DatabaseStatement['run']>
  get: Mock<DatabaseStatement['get']>
  all: Mock<DatabaseStatement['all']>
} = {
  run: vi.fn<DatabaseStatement['run']>(),
  get: vi.fn<DatabaseStatement['get']>(),
  all: vi.fn<DatabaseStatement['all']>(),
}

// Store original performance.now and Date.now
const originalPerformanceNow = performance.now
const originalDateNow = Date.now

// Mock time tracking
let mockTime = 0

// Helper to simulate a delay
function advanceTime(ms: number) {
  mockTime += ms
}

// Setup performance mock
function setupPerformanceMock() {
  mockTime = 0
  const baseTime = Date.now()
  global.performance.now = vi.fn(() => mockTime)
  global.Date.now = vi.fn(() => baseTime + mockTime)
}

// Restore performance mock
function restorePerformanceMock() {
  global.performance.now = originalPerformanceNow
  global.Date.now = originalDateNow
}

describe('withPerformanceLogging', () => {
  beforeEach(() => {
    setupPerformanceMock()
    clearQueryMetrics()
    vi.clearAllMocks()
    mockDb.prepare.mockReturnValue(mockStatement)
  })

  afterEach(() => {
    restorePerformanceMock()
  })

  describe('query method', () => {
    it('should track successful queries', async () => {
      mockDb.query.mockReturnValue([{ id: 1, name: 'test' }])

      const db = wrapDb()
      await db.query('SELECT * FROM users')

      const summary = getQueryMetricsSummary()
      expect(summary.total).toBe(1)
      expect(summary.successRate).toBe(100)
    })

    it('should track query duration', async () => {
      mockDb.query.mockImplementation((sql: string) => {
        advanceTime(50)
        return [{ id: 1, name: 'test' }]
      })

      const db = wrapDb()
      await db.query('SELECT * FROM users')

      const summary = getQueryMetricsSummary()
      expect(summary.avgDuration).toBeGreaterThan(40)
      expect(summary.avgDuration).toBeLessThan(60)
    })

    it('should track row count', async () => {
      mockDb.query.mockReturnValue([
        { id: 1, name: 'test1' },
        { id: 2, name: 'test2' },
        { id: 3, name: 'test3' },
      ])

      const db = wrapDb()
      await db.query('SELECT * FROM users')

      const metrics = getQueryMetrics()
      expect(metrics[0].rowCount).toBe(3)
    })

    it('should track query parameters', async () => {
      mockDb.query.mockReturnValue([{ id: 1, name: 'test' }])

      const db = wrapDb()
      await db.query('SELECT * FROM users WHERE id = ?', [1])

      const metrics = getQueryMetrics()
      expect(metrics[0].paramsCount).toBe(1)
    })

    it('should detect slow queries (> 100ms)', async () => {
      mockDb.query.mockImplementation((sql: string) => {
        advanceTime(150)
        return [{ id: 1, name: 'test' }]
      })

      const db = wrapDb()
      await db.query('SELECT * FROM users')

      const summary = getQueryMetricsSummary()
      expect(summary.slowQueries.length).toBe(1)
      expect(summary.slowQueries[0].duration).toBeGreaterThan(100)
    })

    it('should handle query errors', async () => {
      mockDb.query.mockImplementation(() => {
        throw new Error('Table not found')
      })

      const db = wrapDb()
      let errorThrown = false
      try {
        await db.query('SELECT * FROM unknown_table')
      } catch (e) {
        errorThrown = true
        expect(e instanceof Error && e.message).toBe('Table not found')
      }
      expect(errorThrown).toBe(true)

      const summary = getQueryMetricsSummary()
      expect(summary.total).toBe(1)
      expect(summary.successRate).toBe(0)
      expect(summary.errorQueries.length).toBe(1)
    })

    it('should sanitize queries in logs', async () => {
      mockDb.query.mockReturnValue([{ id: 1, name: 'test' }])

      const db = wrapDb()
      await db.query("SELECT * FROM users WHERE name = 'John' AND age = 30")

      const metrics = getQueryMetrics()
      expect(metrics[0].query).toBe('SELECT * FROM users WHERE name = ? AND age = ?')
    })
  })

  describe('exec method', () => {
    it('should track successful exec operations', async () => {
      mockDb.exec.mockReturnValue({ changes: 5, lastInsertRowid: 1 })

      const db = wrapDb()
      await db.exec('UPDATE users SET status = "active"')

      const summary = getQueryMetricsSummary()
      expect(summary.total).toBe(1)
      expect(summary.successRate).toBe(100)
    })

    it('should track number of changed rows', async () => {
      mockDb.exec.mockReturnValue({ changes: 10, lastInsertRowid: 1 })

      const db = wrapDb()
      await db.exec('UPDATE users SET status = "active"')

      const metrics = getQueryMetrics()
      expect(metrics[0].rowCount).toBe(10)
    })

    it('should detect slow exec operations', async () => {
      mockDb.exec.mockImplementation((sql: string) => {
        advanceTime(150)
        return { changes: 1, lastInsertRowid: 1 }
      })

      const db = wrapDb()
      await db.exec('UPDATE users SET status = "active"')

      const summary = getQueryMetricsSummary()
      expect(summary.slowQueries.length).toBe(1)
    })

    it('should handle exec errors', async () => {
      mockDb.exec.mockImplementation(() => {
        throw new Error('Constraint violation')
      })

      const db = wrapDb()
      let errorThrown = false
      try {
        await db.exec('INSERT INTO users VALUES (1, "test")')
      } catch (e) {
        errorThrown = true
        expect(e instanceof Error && e.message).toBe('Constraint violation')
      }
      expect(errorThrown).toBe(true)

      const summary = getQueryMetricsSummary()
      expect(summary.errorQueries.length).toBe(1)
    })
  })

  describe('prepared statement methods', () => {
    beforeEach(() => {
      mockStatement.run.mockReturnValue({ changes: 1, lastInsertRowid: 1 })
      mockStatement.get.mockReturnValue({ id: 1, name: 'test' })
      mockStatement.all.mockReturnValue([{ id: 1, name: 'test' }])
    })

    describe('run method', () => {
      it('should track prepared statement run', async () => {
        const db = wrapDb()
        const stmt = db.prepare('INSERT INTO users (name) VALUES (?)')
        await stmt.run('John')

        const summary = getQueryMetricsSummary()
        expect(summary.total).toBe(1)
        expect(summary.successRate).toBe(100)
      })

      it('should track run duration', async () => {
        mockStatement.run.mockImplementation((...args: unknown[]) => {
          advanceTime(50)
          return { changes: 1, lastInsertRowid: 1 }
        })

        const db = wrapDb()
        const stmt = db.prepare('INSERT INTO users (name) VALUES (?)')
        await stmt.run('John')

        const summary = getQueryMetricsSummary()
        expect(summary.avgDuration).toBeGreaterThan(40)
      })

      it('should detect slow run operations', async () => {
        mockStatement.run.mockImplementation((...args: unknown[]) => {
          advanceTime(150)
          return { changes: 1, lastInsertRowid: 1 }
        })

        const db = wrapDb()
        const stmt = db.prepare('INSERT INTO users (name) VALUES (?)')
        await stmt.run('John')

        const summary = getQueryMetricsSummary()
        expect(summary.slowQueries.length).toBe(1)
      })
    })

    describe('get method', () => {
      it('should track prepared statement get', async () => {
        const db = wrapDb()
        const stmt = db.prepare('SELECT * FROM users WHERE id = ?')
        await stmt.get(1)

        const summary = getQueryMetricsSummary()
        expect(summary.total).toBe(1)
      })

      it('should track result row count', async () => {
        const db = wrapDb()
        const stmt = db.prepare('SELECT * FROM users WHERE id = ?')
        await stmt.get(1)

        const metrics = getQueryMetrics()
        expect(metrics[0].rowCount).toBe(1)
      })
    })

    describe('all method', () => {
      it('should track prepared statement all', async () => {
        const db = wrapDb()
        const stmt = db.prepare('SELECT * FROM users')
        await stmt.all()

        const summary = getQueryMetricsSummary()
        expect(summary.total).toBe(1)
      })

      it('should track multiple rows', async () => {
        mockStatement.all.mockReturnValue([
          { id: 1, name: 'test1' },
          { id: 2, name: 'test2' },
        ])

        const db = wrapDb()
        const stmt = db.prepare('SELECT * FROM users')
        await stmt.all()

        const metrics = getQueryMetrics()
        expect(metrics[0].rowCount).toBe(2)
      })

      it('should detect slow all operations', async () => {
        mockStatement.all.mockImplementation((...args: unknown[]) => {
          advanceTime(150)
          return [{ id: 1, name: 'test' }]
        })

        const db = wrapDb()
        const stmt = db.prepare('SELECT * FROM users')
        await stmt.all()

        const summary = getQueryMetricsSummary()
        expect(summary.slowQueries.length).toBe(1)
      })
    })
  })

  describe('batch method', () => {
    it('should track batch operations', async () => {
      const statements = [
        { sql: 'INSERT INTO users (name) VALUES (?)', params: ['John'] },
        { sql: 'INSERT INTO users (name) VALUES (?)', params: ['Jane'] },
      ]

      mockDb.batch.mockResolvedValue([{ changes: 1 }, { changes: 1 }])

      const db = wrapDb()
      await db.batch(statements)

      const summary = getQueryMetricsSummary()
      expect(summary.total).toBe(1)
    })

    it('should include statement count in query', async () => {
      const statements = [
        { sql: 'INSERT INTO users (name) VALUES (?)', params: ['John'] },
        { sql: 'INSERT INTO users (name) VALUES (?)', params: ['Jane'] },
      ]

      mockDb.batch.mockResolvedValue([{ changes: 1 }, { changes: 1 }])

      const db = wrapDb()
      await db.batch(statements)

      const metrics = getQueryMetrics()
      expect(metrics[0].query).toBe('BATCH (2 statements)')
    })

    it('should detect slow batch operations', async () => {
      mockDb.batch.mockImplementation(async () => {
        advanceTime(150)
        return [{ changes: 1 }]
      })

      const db = wrapDb()
      await db.batch([{ sql: 'INSERT INTO users (name) VALUES (?)', params: ['John'] }])

      const summary = getQueryMetricsSummary()
      expect(summary.slowQueries.length).toBe(1)
    })
  })

  describe('operation grouping', () => {
    beforeEach(async () => {
      // Add different operation types
      const db = wrapDb()

      mockDb.query.mockReturnValue([{ id: 1 }])
      await db.query('SELECT * FROM users')
      await db.query('SELECT * FROM posts')

      mockDb.exec.mockReturnValue({ changes: 1, lastInsertRowid: 1 })
      await db.exec('UPDATE users SET status = "active"')

      mockDb.exec.mockReturnValue({ changes: 1, lastInsertRowid: 1 })
      await db.exec('DELETE FROM users WHERE id = 1')

      mockDb.exec.mockReturnValue({ changes: 1, lastInsertRowid: 1 })
      await db.exec('INSERT INTO users (name) VALUES ("test")')
    })

    it('should group queries by operation type', () => {
      const summary = getQueryMetricsSummary()
      expect(summary.byOperation.SELECT).toBeDefined()
      expect(summary.byOperation.UPDATE).toBeDefined()
      expect(summary.byOperation.DELETE).toBeDefined()
      expect(summary.byOperation.INSERT).toBeDefined()
    })

    it('should count operations correctly', () => {
      const summary = getQueryMetricsSummary()
      expect(summary.byOperation.SELECT.count).toBe(2)
      expect(summary.byOperation.UPDATE.count).toBe(1)
      expect(summary.byOperation.DELETE.count).toBe(1)
      expect(summary.byOperation.INSERT.count).toBe(1)
    })

    it('should calculate average duration per operation', () => {
      const summary = getQueryMetricsSummary()
      expect(summary.byOperation.SELECT.avgDuration).toBeGreaterThanOrEqual(0)
      expect(summary.byOperation.UPDATE.avgDuration).toBeGreaterThanOrEqual(0)
    })
  })

  describe('metrics storage limits', () => {
    it('should limit total metrics to 2000', async () => {
      const db = wrapDb()
      mockDb.query.mockReturnValue([{ id: 1 }])

      // Make 2100 queries
      for (let i = 0; i < 2100; i++) {
        await db.query('SELECT * FROM users')
      }

      const metrics = getQueryMetrics()
      expect(metrics.length).toBe(2000)
    })

    it('should remove oldest metrics when limit reached', async () => {
      const db = wrapDb()
      mockDb.query.mockReturnValue([{ id: 1 }])

      // Make first query
      await db.query('SELECT * FROM users WHERE id = 1')

      // Make 2000 more queries
      for (let i = 0; i < 2000; i++) {
        await db.query(`SELECT * FROM users WHERE id = ${i}`)
      }

      const metrics = getQueryMetrics()
      // First metric should be gone
      expect(metrics[0].timestamp).not.toBeLessThan(metrics[1999].timestamp)
    })
  })

  describe('recent metrics filtering', () => {
    it('should return metrics from last N minutes', async () => {
      const db = wrapDb()
      mockDb.query.mockReturnValue([{ id: 1 }])

      await db.query('SELECT * FROM users')

      const recentMetrics = getRecentQueryMetrics(5)
      expect(recentMetrics.length).toBeGreaterThan(0)
    })

    it('should filter out old metrics', async () => {
      const db = wrapDb()
      mockDb.query.mockReturnValue([{ id: 1 }])

      await db.query('SELECT * FROM users')

      // Create an old metric by manipulating timestamp
      const metrics = getQueryMetrics()
      if (metrics.length > 0) {
        metrics[0].timestamp = Date.now() - 10 * 60 * 1000 // 10 minutes ago
      }

      const recentMetrics = getRecentQueryMetrics(5)
      expect(recentMetrics.every(m => m.timestamp > Date.now() - 5 * 60 * 1000)).toBe(true)
    })
  })

  describe('query insights', () => {
    it('should provide insights for slow queries', async () => {
      setupPerformanceMock()
      const db = wrapDb()
      mockDb.query.mockImplementation((sql: string) => {
        advanceTime(150)
        return [{ id: 1 }]
      })

      // Add slow queries
      for (let i = 0; i < 5; i++) {
        await db.query('SELECT * FROM users')
      }

      const insights = getQueryInsights()
      expect(insights.length).toBeGreaterThan(0)
      expect(insights.some(i => i.includes('slow queries'))).toBe(true)
      restorePerformanceMock()
    })

    it('should provide insights for failed queries', async () => {
      setupPerformanceMock()
      const db = wrapDb()
      mockDb.query.mockImplementation(() => {
        throw new Error('Table not found')
      })

      for (let i = 0; i < 5; i++) {
        try {
          await db.query('SELECT * FROM unknown_table')
        } catch (error) {
          // Expected error
        }
      }

      const insights = getQueryInsights()
      expect(insights.length).toBeGreaterThan(0)
      expect(insights.some(i => i.includes('failed queries'))).toBe(true)
      restorePerformanceMock()
    })

    it('should provide recommendations for many slow queries', async () => {
      setupPerformanceMock()
      const db = wrapDb()
      mockDb.query.mockImplementation((sql: string) => {
        advanceTime(150)
        return [{ id: 1 }]
      })

      // Add 11 slow queries
      for (let i = 0; i < 11; i++) {
        await db.query('SELECT * FROM users')
      }

      const insights = getQueryInsights()
      expect(insights.some(i => i.includes('indexes') || i.includes('optimizing'))).toBe(true)
      restorePerformanceMock()
    })

    it('should provide recommendations for multiple failures', async () => {
      setupPerformanceMock()
      const db = wrapDb()
      mockDb.query.mockImplementation(() => {
        throw new Error('Table not found')
      })

      // Add 6 failed queries
      for (let i = 0; i < 6; i++) {
        try {
          await db.query('SELECT * FROM unknown_table')
        } catch (error) {
          // Expected error
        }
      }

      const insights = getQueryInsights()
      expect(
        insights.some(i => i.includes('schema issues') || i.includes('constraint violations'))
      ).toBe(true)
      restorePerformanceMock()
    })
  })

  describe('summary calculations', () => {
    beforeEach(async () => {
      setupPerformanceMock()
      const db = wrapDb()

      // Create test metrics with varying durations
      mockDb.query.mockImplementation(() => {
        advanceTime(10)
        return [{ id: 1 }]
      })

      await db.query('SELECT 1')
      await db.query('SELECT 2')
      await db.query('SELECT 3')
      await db.query('SELECT 4')
      await db.query('SELECT 5')

      // Add one failed query
      mockDb.query.mockImplementation(() => {
        throw new Error('Test error')
      })
      try {
        await db.query('SELECT 6')
      } catch (error) {
        // Expected error
      }
    })

    afterEach(() => {
      restorePerformanceMock()
    })

    it('should calculate average duration correctly', () => {
      const summary = getQueryMetricsSummary()
      expect(summary.avgDuration).toBeGreaterThan(0)
    })

    it('should calculate min and max duration', () => {
      const summary = getQueryMetricsSummary()
      expect(summary.minDuration).toBeLessThan(summary.maxDuration)
    })

    it('should calculate success rate', () => {
      const summary = getQueryMetricsSummary()
      expect(summary.successRate).toBeCloseTo(83.33, 1) // 5/6
    })

    it('should sort slow queries by duration', async () => {
      const db = wrapDb()
      clearQueryMetrics()

      let queryDelay = 0
      mockDb.query.mockImplementation(() => {
        advanceTime(queryDelay)
        return [{ id: 1 }]
      })

      // Add queries with different durations
      queryDelay = 200
      await db.query('SELECT 1')
      queryDelay = 150
      await db.query('SELECT 2')
      queryDelay = 300
      await db.query('SELECT 3')

      const summary = getQueryMetricsSummary()
      expect(summary.slowQueries[0].duration).toBeGreaterThan(summary.slowQueries[1].duration)
    })

    it('should sort error queries by timestamp', async () => {
      const db = wrapDb()
      clearQueryMetrics()

      mockDb.query.mockImplementation(() => {
        throw new Error('Test error')
      })

      // Add failed queries
      for (let i = 0; i < 3; i++) {
        try {
          await db.query(`SELECT ${i}`)
        } catch (error) {
          // Expected error
        }
      }

      const summary = getQueryMetricsSummary()
      expect(summary.errorQueries[0].timestamp).toBeGreaterThanOrEqual(
        summary.errorQueries[1].timestamp
      )
    })

    it('should limit slow and error queries to top 20', async () => {
      const db = wrapDb()
      clearQueryMetrics()

      mockDb.query.mockImplementation(() => {
        advanceTime(150)
        return [{ id: 1 }]
      })

      // Add 25 slow queries
      for (let i = 0; i < 25; i++) {
        await db.query('SELECT 1')
      }

      // Add 25 failed queries
      mockDb.query.mockImplementation(() => {
        throw new Error('Test error')
      })
      for (let i = 0; i < 25; i++) {
        try {
          await db.query(`SELECT ${i}`)
        } catch (error) {
          // Expected error
        }
      }

      const summary = getQueryMetricsSummary()
      expect(summary.slowQueries.length).toBe(20)
      expect(summary.errorQueries.length).toBe(20)
    })
  })
})
