/**
 * @fileoverview T650 导出队列聚焦测试
 * @description 覆盖 ExportQueue 的公开导出面（纯逻辑 + mock 边界）：
 *              - submitJob 自动初始化、内存态存储、优先级计算（background=1 / 默认 5）
 *              - getJob 命中内存 / 未命中回落到 Bull / 都不存在返回 null
 *              - queryJobs 过滤（status/userId）、按 createdAt 倒序、分页
 *              - cancelJob / deleteJob 状态流转与不存在时返回 false
 *              - getStats 计数兜底为 0
 *              - completed / failed / progress 事件驱动的状态更新
 *              - cleanupExpiredFiles 过期文件删除（mock fs）
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

// ---- 边界 mock ----
// bull-stub 是纯内存 stub，add/getJob 全是空实现，测不到状态流转，
// 因此这里替换成可控的假 Bull，事件处理器可被测试手动触发。
const bullJobs = new Map<string, any>()
const bullCounts = {
  waiting: 0,
  active: 0,
  completed: 0,
  failed: 0,
  delayed: 0,
  paused: 0,
}
const bullHandlers = new Map<string, Array<(...args: any[]) => void>>()
const addCalls: Array<{ name: string; opts: any }> = []
const removedJobs: string[] = []
const processCalls: Array<{ concurrency: number }> = []

vi.mock('../bull-stub', () => {
  class FakeQueue {
    constructor(public name: string, public opts?: any) {}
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
          removedJobs.push(job.id)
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
      return bullCounts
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
    process(concurrency: number, _handler: (job: any) => Promise<unknown>) {
      processCalls.push({ concurrency })
    }
  }
  return { BullQueue: FakeQueue, Queue: FakeQueue, default: {} }
})

// fs 不做 mock：vite 环境下 vi.mock('fs') 不可靠（内部归一到 node:fs），
// 改为使用真实临时目录 —— initialize() 的 mkdir 与 cleanupExpiredFiles()
// 的 readdir/stat/unlink 都在真实 fs 上验证（更强的断言）。
import { promises as realFs } from 'fs'
import os from 'os'
import path from 'path'

const tmpRoot = path.join(os.tmpdir(), `t650-exports-${process.pid}`)
let tempDir: string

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

describe('T650 ExportQueue', () => {
  let queue: ExportQueue<Row>

  beforeEach(async () => {
    bullJobs.clear()
    bullHandlers.clear()
    addCalls.length = 0
    removedJobs.length = 0
    processCalls.length = 0
    Object.assign(bullCounts, {
      waiting: 0,
      active: 0,
      completed: 0,
      failed: 0,
      delayed: 0,
      paused: 0,
    })
    // 真实临时目录（初始化后应被 mkdir 创建出来）
    tempDir = path.join(tmpRoot, `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`)
    await realFs.rm(tempDir, { recursive: true, force: true })
    queue = new ExportQueue<Row>({ tempDir })
  })

  afterEach(async () => {
    await queue.close()
  })

  describe('initialize', () => {
    it('应创建临时目录、等待队列就绪并按 maxConcurrent 启动 Worker', async () => {
      // initialize() 实现：先 fs.mkdir(tempDir, {recursive:true})，再 waitUntilReady，
      // 然后 startWorker() 调用 queue.process(maxConcurrent, handler)。
      await queue.initialize()
      const st = await realFs.stat(tempDir)
      expect(st.isDirectory()).toBe(true)
      expect(processCalls).toHaveLength(1)
      expect(processCalls[0].concurrency).toBe(3) // 默认 maxConcurrent=3
    })

    it('重复 initialize 应幂等（不重复启动 Worker）', async () => {
      await queue.initialize()
      await queue.initialize()
      expect(processCalls).toHaveLength(1)
    })

    it('可配置 maxConcurrent', async () => {
      const q2 = new ExportQueue<Row>({ maxConcurrent: 7, tempDir })
      await q2.initialize()
      expect(processCalls[0].concurrency).toBe(7)
      await q2.close()
    })
  })

  describe('submitJob', () => {
    it('应自动初始化并把任务存入内存 + 提交到 Bull', async () => {
      const job = makeJob('j1')
      await queue.submitJob(job)
      // submitJob 未初始化时应自动 initialize（mkdir 建目录 + 启动 Worker）
      const st = await realFs.stat(tempDir)
      expect(st.isDirectory()).toBe(true)
      expect(processCalls).toHaveLength(1)
      expect(addCalls).toHaveLength(1)
      expect(addCalls[0].name).toBe('j1')
      expect(addCalls[0].opts.jobId).toBe('j1')
      expect(await queue.getJob('j1')).toBe(job)
    })

    it('background=true 的任务优先级应为 1，普通任务为 5', async () => {
      await queue.submitJob(makeJob('bg'))
      await queue.submitJob(
        makeJob('fg', {
          request: {
            ...makeJob('fg').request,
            background: true,
          },
        })
      )
      expect(addCalls[0].opts.priority).toBe(5)
      expect(addCalls[1].opts.priority).toBe(1)
    })
  })

  describe('getJob', () => {
    it('内存中存在时直接返回该对象', async () => {
      const job = makeJob('j2')
      await queue.submitJob(job)
      expect(await queue.getJob('j2')).toBe(job)
    })

    it('内存没有但 Bull 有时应由 Bull 数据构建（含状态推导）', async () => {
      bullJobs.set('j3', {
        id: 'j3',
        data: makeJob('j3'),
        returnvalue: undefined,
        failedReason: undefined,
        finishedOn: undefined,
        remove: async () => {},
        update: async () => {},
        updateProgress: async () => {},
      })
      const job = await queue.getJob('j3')
      expect(job?.id).toBe('j3')
      expect(job?.status).toBe('processing')
    })

    it('Bull job 带 failedReason 时状态应为 failed', async () => {
      bullJobs.set('j4', {
        id: 'j4',
        data: makeJob('j4'),
        returnvalue: undefined,
        failedReason: 'boom',
        finishedOn: undefined,
        remove: async () => {},
        update: async () => {},
        updateProgress: async () => {},
      })
      expect((await queue.getJob('j4'))?.status).toBe('failed')
    })

    it('Bull job 带 finishedOn 时状态应为 completed', async () => {
      bullJobs.set('j5', {
        id: 'j5',
        data: makeJob('j5'),
        returnvalue: undefined,
        failedReason: undefined,
        finishedOn: Date.now(),
        remove: async () => {},
        update: async () => {},
        updateProgress: async () => {},
      })
      expect((await queue.getJob('j5'))?.status).toBe('completed')
    })

    it('两边都没有时应返回 null', async () => {
      expect(await queue.getJob('missing')).toBeNull()
    })
  })

  describe('queryJobs', () => {
    beforeEach(async () => {
      await queue.submitJob(
        makeJob('a', { createdAt: '2026-01-01T00:00:00.000Z' })
      )
      await queue.submitJob(
        makeJob('b', {
          createdAt: '2026-01-03T00:00:00.000Z',
          status: 'completed',
        })
      )
      await queue.submitJob(
        makeJob('c', {
          createdAt: '2026-01-02T00:00:00.000Z',
          request: { ...makeJob('c').request, userId: 'u1' },
        })
      )
    })

    it('默认按 createdAt 倒序返回全部任务', async () => {
      const res = await queue.queryJobs()
      expect(res.total).toBe(3)
      expect(res.page).toBe(1)
      expect(res.pageSize).toBe(20)
      expect(res.jobs.map(j => j.id)).toEqual(['b', 'c', 'a'])
    })

    it('按 status 过滤', async () => {
      const res = await queue.queryJobs({ status: 'completed' })
      expect(res.total).toBe(1)
      expect(res.jobs[0].id).toBe('b')
    })

    it('按 userId 过滤', async () => {
      const res = await queue.queryJobs({ userId: 'u1' })
      expect(res.total).toBe(1)
      expect(res.jobs[0].id).toBe('c')
    })

    it('分页应返回对应切片且 total 为过滤后总数', async () => {
      const res = await queue.queryJobs({ page: 2, pageSize: 2 })
      expect(res.total).toBe(3)
      expect(res.page).toBe(2)
      expect(res.pageSize).toBe(2)
      expect(res.jobs).toHaveLength(1)
      expect(res.jobs[0].id).toBe('a')
    })

    it('超出范围的页应返回空数组但保留 total', async () => {
      const res = await queue.queryJobs({ page: 99, pageSize: 10 })
      expect(res.total).toBe(3)
      expect(res.jobs).toHaveLength(0)
    })
  })

  describe('cancelJob / deleteJob', () => {
    it('cancelJob 应移除 Bull job 并把内存态置为 cancelled', async () => {
      const job = makeJob('cj')
      await queue.submitJob(job)
      expect(await queue.cancelJob('cj')).toBe(true)
      expect(job.status).toBe('cancelled')
      expect(removedJobs).toContain('cj')
    })

    it('cancelJob 对不存在的任务应返回 false', async () => {
      expect(await queue.cancelJob('nope')).toBe(false)
    })

    it('deleteJob 应从内存与 Bull 中删除', async () => {
      await queue.submitJob(makeJob('dj'))
      expect(await queue.deleteJob('dj')).toBe(true)
      expect(await queue.getJob('dj')).toBeNull()
      expect(removedJobs).toContain('dj')
    })

    it('deleteJob 对不存在的任务应返回 true（幂等删除）', async () => {
      expect(await queue.deleteJob('never-existed')).toBe(true)
    })
  })

  describe('getStats', () => {
    it('应返回 Bull 计数', async () => {
      bullCounts.waiting = 2
      bullCounts.active = 1
      bullCounts.completed = 5
      const stats = await queue.getStats()
      expect(stats.waiting).toBe(2)
      expect(stats.active).toBe(1)
      expect(stats.completed).toBe(5)
      expect(stats.failed).toBe(0)
      expect(stats.delayed).toBe(0)
      expect(stats.paused).toBe(0)
    })
  })

  describe('事件驱动的状态流转', () => {
    it('completed 事件应把内存态任务置为 completed 并写入 result', async () => {
      const job = makeJob('ev1')
      await queue.submitJob(job)
      const bullJob = bullJobs.get('ev1')
      bullJob.returnvalue = { filename: 'f.csv', size: 100, downloadUrl: '/dl' }
      await fire('completed', 'completed', bullJob)
      expect(job.status).toBe('completed')
      expect(job.completedAt).toBeTruthy()
      expect(job.result?.downloadUrl).toBe('/dl')
    })

    it('failed 事件应写入错误信息（优先用 extra Error.message）', async () => {
      const job = makeJob('ev2')
      await queue.submitJob(job)
      const bullJob = bullJobs.get('ev2')
      await fire('failed', 'failed', bullJob, new Error('数据库炸了'))
      expect(job.status).toBe('failed')
      expect(job.error).toBe('数据库炸了')
    })

    it('failed 事件在没有 extra 时回落到 job.failedReason', async () => {
      const job = makeJob('ev3')
      await queue.submitJob(job)
      const bullJob = bullJobs.get('ev3')
      bullJob.failedReason = '连接超时'
      await fire('failed', 'failed', bullJob)
      expect(job.error).toBe('连接超时')
    })

    it('failed 事件两者都没有时应回落到「未知错误」', async () => {
      const job = makeJob('ev4')
      await queue.submitJob(job)
      await fire('failed', 'failed', bullJobs.get('ev4'))
      expect(job.error).toBe('未知错误')
    })

    it('progress 事件应更新任务进度（合法结构）', async () => {
      const job = makeJob('ev5')
      await queue.submitJob(job)
      await fire('progress', 'progress', bullJobs.get('ev5'), {
        total: 10,
        processed: 5,
        percentage: 50,
        stage: 'exporting',
      })
      expect(job.progress.percentage).toBe(50)
      expect(job.progress.stage).toBe('exporting')
    })

    it('progress 事件收到非法结构时应忽略，不覆盖原进度', async () => {
      const job = makeJob('ev6')
      await queue.submitJob(job)
      await fire('progress', 'progress', bullJobs.get('ev6'), { foo: 'bar' })
      expect(job.progress.percentage).toBe(0)
      expect(job.progress.stage).toBe('waiting')
    })
  })

  describe('cleanupExpiredFiles', () => {
    // 用真实 fs：建文件 + utimes 设置 mtime，然后断言旧文件被 unlink、新文件保留
    it('超过 24 小时的文件应被删除', async () => {
      await realFs.mkdir(tempDir, { recursive: true })
      const oldPath = path.join(tempDir, 'old.csv')
      const newPath = path.join(tempDir, 'new.csv')
      await realFs.writeFile(oldPath, 'old')
      await realFs.writeFile(newPath, 'new')
      const oldTime = new Date(Date.now() - 25 * 60 * 60 * 1000)
      await realFs.utimes(oldPath, oldTime, oldTime)

      await queue.cleanupExpiredFiles()

      await expect(realFs.stat(oldPath)).rejects.toMatchObject({ code: 'ENOENT' })
      const st = await realFs.stat(newPath)
      expect(st.isFile()).toBe(true)
    })

    it('全部文件都新鲜时不应删除任何文件', async () => {
      await realFs.mkdir(tempDir, { recursive: true })
      const freshPath = path.join(tempDir, 'a.csv')
      await realFs.writeFile(freshPath, 'a')

      await queue.cleanupExpiredFiles()

      expect((await realFs.stat(freshPath)).isFile()).toBe(true)
    })

    it('读取目录失败时应吞掉异常而不抛出', async () => {
      // tempDir 还没建出来（beforeEach 只 rm 了它，cleanup 应 ENOENT 后吞错）
      await expect(queue.cleanupExpiredFiles()).resolves.toBeUndefined()
    })
  })
})
