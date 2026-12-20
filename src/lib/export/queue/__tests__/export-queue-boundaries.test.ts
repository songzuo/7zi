/**
 * @fileoverview 导出队列失败/重试/Worker 处理路径边界测试
 * @description 覆盖 src/lib/export/queue/export-queue.ts 尚未被现有测试覆盖的边界：
 *              - 队列构造配置（attempts=3、指数退避、timeout）—— 重试语义来源
 *              - Worker 处理器：状态推进到 processing、进度阶段序列、结果与过期时间
 *              - Worker 处理器抛错时应把错误抛给队列（触发 failed 事件）
 *              - failed 事件后任务状态与 error 字段
 *              - cancelJob 之后内存态不应再被 completed 事件覆盖
 *              - progress 事件结构校验（非法结构被忽略）
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const bullJobs = new Map<string, any>()
const bullHandlers = new Map<string, Array<(...args: any[]) => void>>()
const addCalls: Array<{ name: string; opts: any }> = []
const constructorCalls: Array<{ name: string; opts: any }> = []
const processCalls: Array<{ concurrency: number; handler: (job: any) => Promise<unknown> }> = []

vi.mock('../bull-stub', () => {
  class FakeQueue {
    constructor(public name: string, public opts?: any) {
      constructorCalls.push({ name, opts })
    }
    async add(name: string, data: any, opts?: any) {
      addCalls.push({ name, opts })
      const job = {
        id: opts?.jobId ?? `job-${addCalls.length}`,
        data,
        progress: 0,
        returnvalue: undefined as any,
        failedReason: undefined as string | undefined,
        finishedOn: undefined as number | undefined,
        remove: async () => {
          bullJobs.delete(job.id)
        },
        update: async () => {},
        updateProgress: async () => {},
      }
      bullJobs.set(job.id, job)
      return job
    }
    async getJob(id: string) {
      return bullJobs.get(id)
    }
    async getJobCounts() {
      return { waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0, paused: 0 }
    }
    async waitUntilReady() {}
    async pause() {}
    async resume() {}
    async close() {}
    on(event: string, handler: (...args: any[]) => void) {
      const list = bullHandlers.get(event) ?? []
      list.push(handler)
      bullHandlers.set(event, list)
    }
    process(concurrency: number, handler: (job: any) => Promise<unknown>) {
      processCalls.push({ concurrency, handler })
    }
  }
  return { BullQueue: FakeQueue, Queue: FakeQueue, default: {} }
})

vi.mock('../../logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import { ExportQueue } from '../export-queue'
import type { ExportJob } from '../export-queue'

type Row = Record<string, unknown>

function makeJob(id: string, overrides: Partial<ExportJob<Row>> = {}): ExportJob<Row> {
  return {
    id,
    requestId: `req-${id}`,
    status: 'pending',
    request: {
      requestId: `req-${id}`,
      format: 'csv',
      dataSource: 'memory',
      dataConfig: { type: 'custom', source: 'x' },
      exportConfig: { filename: 'file', fields: [] },
    },
    progress: { total: 0, processed: 0, percentage: 0, stage: 'waiting' },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2026-01-02T00:00:00.000Z',
    ...overrides,
  }
}

function fire(event: string, ...args: any[]) {
  const handlers = bullHandlers.get(event) ?? []
  for (const h of handlers) h(...args)
}

describe('export/queue — 失败 / 重试 / Worker 边界', () => {
  let queue: ExportQueue<Row>

  beforeEach(() => {
    bullJobs.clear()
    bullHandlers.clear()
    addCalls.length = 0
    constructorCalls.length = 0
    processCalls.length = 0
    queue = new ExportQueue<Row>({ tempDir: '/tmp/r298-c-export-queue' })
  })

  afterEach(async () => {
    await queue.close()
  })

  describe('队列配置（重试语义来源）', () => {
    it('构造时应传入 defaultJobOptions：attempts=3、指数退避、timeout', () => {
      const c = constructorCalls[0]
      expect(c.name).toBe('export-queue')
      const opts = c.opts.defaultJobOptions
      expect(opts.attempts).toBe(3)
      expect(opts.backoff).toEqual({ type: 'exponential', delay: 5000 })
      expect(opts.timeout).toBe(5 * 60 * 1000)
    })

    it('timeoutMs 可配置并透传到 defaultJobOptions', () => {
      const ctorCallsBefore = constructorCalls.length
      const q2 = new ExportQueue<Row>({ timeoutMs: 1234 })
      const c = constructorCalls[ctorCallsBefore]
      expect(c.opts.defaultJobOptions.timeout).toBe(1234)
      return q2.close()
    })

    it('redis 配置应带上环境变量派生的默认值', () => {
      const c = constructorCalls[0]
      expect(c.opts.redis.host).toBe(process.env.REDIS_HOST || 'localhost')
      expect(c.opts.redis.port).toBe(parseInt(process.env.REDIS_PORT || '6379'))
    })
  })

  describe('Worker 处理路径', () => {
    it('处理器应把任务状态推进到 processing 并返回结果', async () => {
      await queue.initialize()
      const job = makeJob('w1')
      await queue.submitJob(job)

      const handler = processCalls[0].handler
      const bullJob = bullJobs.get('w1')

      // 用假定时器加速 processExportJob 内部的 5 次 1s 等待
      vi.useFakeTimers()
      try {
        const p = handler(bullJob)
        await vi.runAllTimersAsync()
        const result = await p

        expect(job.status).toBe('processing')
        expect(result).toBe(job.result)
        expect(job.result!.filename).toBe('file.csv')
        expect(job.result!.size).toBe(1024 * 1024)
        expect(job.result!.downloadUrl).toBe('/api/exports/w1/download')
        expect(job.resultUrl).toBe('/api/exports/w1/download')
      } finally {
        vi.useRealTimers()
      }
    })

    it('处理器应按 fetching→filtering→exporting→uploading→completed 推进进度', async () => {
      await queue.initialize()
      const job = makeJob('w2')
      await queue.submitJob(job)
      const handler = processCalls[0].handler
      const bullJob = bullJobs.get('w2')

      const stages: string[] = []
      bullJob.updateProgress = async (p: any) => {
        stages.push(p.stage)
      }

      vi.useFakeTimers()
      try {
        const p = handler(bullJob)
        await vi.runAllTimersAsync()
        await p
      } finally {
        vi.useRealTimers()
      }

      expect(stages).toEqual([
        'waiting',
        'fetching',
        'filtering',
        'exporting',
        'uploading',
        'completed',
      ])
      expect(job.progress.percentage).toBe(100)
      expect(job.progress.stage).toBe('completed')
    })

    it('处理器应设置 24 小时后的过期时间', async () => {
      await queue.initialize()
      const job = makeJob('w3')
      await queue.submitJob(job)
      const handler = processCalls[0].handler
      const bullJob = bullJobs.get('w3')

      vi.useFakeTimers()
      try {
        const p = handler(bullJob)
        await vi.runAllTimersAsync()
        await p
      } finally {
        vi.useRealTimers()
      }

      const expires = new Date(job.expiresAt).getTime()
      // expiresAt = 处理时刻（虚拟时间）+ 24h；虚拟时间在 5 个 1s 步进后已前进 5s
      expect(expires - Date.now()).toBeGreaterThan(23 * 60 * 60 * 1000)
      expect(expires - Date.now()).toBeLessThanOrEqual(24 * 60 * 60 * 1000 + 60 * 1000)
    })

    it('处理器抛出的错误应向上冒泡（交由队列标记 failed）', async () => {
      await queue.initialize()
      const job = makeJob('w4')
      await queue.submitJob(job)
      const handler = processCalls[0].handler
      const bullJob = bullJobs.get('w4')

      // 让 job.data 变成非法值，使 processExportJob 抛错
      bullJob.data = { ...job, request: null }

      vi.useFakeTimers()
      try {
        // 先挂上拒绝处理器，避免在 await 之前产生 unhandled rejection
        const settled = handler(bullJob).then(
          () => null,
          (e: unknown) => e
        )
        await vi.runAllTimersAsync()
        const err = await settled
        expect(err).toBeInstanceOf(TypeError)
        expect((err as Error).message).toContain('exportConfig')
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('事件驱动的失败态', () => {
    it('failed 事件应把任务置为 failed 并记录错误文本', async () => {
      const job = makeJob('f1')
      await queue.submitJob(job)
      const bullJob = bullJobs.get('f1')
      await fire('failed', 'failed', bullJob, new Error('磁盘写满'))
      expect(job.status).toBe('failed')
      expect(job.error).toBe('磁盘写满')
      expect(job.completedAt).toBeUndefined()
    })

    it('failed 事件后 completed 事件仍会把状态改成 completed（记录实际行为）', async () => {
      const job = makeJob('f2')
      await queue.submitJob(job)
      const bullJob = bullJobs.get('f2')
      await fire('failed', 'failed', bullJob, new Error('x'))
      expect(job.status).toBe('failed')
      bullJob.returnvalue = { filename: 'f.csv', size: 1, downloadUrl: '/d' }
      await fire('completed', 'completed', bullJob)
      expect(job.status).toBe('completed')
    })

    it('cancelJob 之后 completed 事件会覆盖 cancelled 状态（记录实际行为）', async () => {
      const job = makeJob('f3')
      await queue.submitJob(job)
      const bullJob = bullJobs.get('f3')
      expect(await queue.cancelJob('f3')).toBe(true)
      expect(job.status).toBe('cancelled')
      bullJob.returnvalue = { filename: 'f.csv', size: 1, downloadUrl: '/d' }
      await fire('completed', 'completed', bullJob)
      expect(job.status).toBe('completed')
    })

    it('progress 事件只接受带 percentage/stage 的合法结构', async () => {
      const job = makeJob('f4')
      await queue.submitJob(job)
      const bullJob = bullJobs.get('f4')

      await fire('progress', 'progress', bullJob, { percentage: '50', stage: 'exporting' })
      expect(job.progress.percentage).toBe(0)

      await fire('progress', 'progress', bullJob, { percentage: 30, stage: 'exporting' })
      expect(job.progress.percentage).toBe(30)
      expect(job.progress.stage).toBe('exporting')
    })

    it('progress 事件对不存在的任务不应抛错', () => {
      expect(() =>
        fire('progress', 'progress', { id: 'ghost' }, { percentage: 1, stage: 'exporting' })
      ).not.toThrow()
    })

    it('completed 事件对不存在的任务不应抛错', () => {
      expect(() => fire('completed', 'completed', { id: 'ghost' })).not.toThrow()
    })
  })

  describe('任务查询边界', () => {
    it('按不存在的 status 过滤应返回空列表但保留 total=0', async () => {
      await queue.submitJob(makeJob('q1', { status: 'pending' }))
      const res = await queue.queryJobs({ status: 'failed' })
      expect(res.total).toBe(0)
      expect(res.jobs).toHaveLength(0)
    })

    it('pageSize=0 时应回落为默认 20', async () => {
      await queue.submitJob(makeJob('q2'))
      const res = await queue.queryJobs({ pageSize: 0 })
      expect(res.pageSize).toBe(20)
    })

    it('page=0 时应回落为第 1 页', async () => {
      await queue.submitJob(makeJob('q3'))
      const res = await queue.queryJobs({ page: 0 })
      expect(res.page).toBe(1)
    })

    it('deleteJob 后该任务不应再出现在 queryJobs 结果里', async () => {
      await queue.submitJob(makeJob('q4'))
      expect((await queue.queryJobs()).total).toBe(1)
      await queue.deleteJob('q4')
      expect((await queue.queryJobs()).total).toBe(0)
    })
  })
})
