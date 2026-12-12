/**
 * DataImportService 进程级并发闸门测试。
 * 通过替身替换 private parseFile 边界控制执行耗时，不触碰 DB/真实解析失败路径。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { DataImportService } from '../import-service'
import type { ImportOptions } from '../types'

const validOptions = (over: Partial<ImportOptions> = {}): ImportOptions => ({
  format: 'json',
  mode: 'insert',
  targetTable: 'users',
  fieldMappings: [{ sourceField: 'name', targetField: 'name' }],
  ...over,
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function tick(times = 3) {
  for (let i = 0; i < times; i++) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
}

describe('DataImportService 执行闸门', () => {
  let svc: DataImportService

  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    svc = new DataImportService()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    delete process.env.IMPORT_MAX_CONCURRENT
  })

  it('默认上限为 2，且快照初始为空', () => {
    expect(svc.getExecutionQueueSnapshot()).toEqual({
      maxConcurrent: 2,
      active: 0,
      queued: 0,
      activeTaskIds: [],
      queuedTaskIds: [],
    })
  })

  it('同一任务重复 executeTask 复用同一 Promise（去重），只执行一次', async () => {
    const gate = deferred<Awaited<ReturnType<typeof svc.executeTask>>>()
    const parseFile = vi.spyOn(svc as any, 'parseFile').mockImplementation(async () => {
      await gate.promise
      return { success: true, data: [{ name: 'a' }], totalRows: 1, errors: [] }
    })
    const importToDatabase = vi.spyOn(svc as any, 'importToDatabase').mockResolvedValue({
      success: 1,
      failed: 0,
      skipped: 0,
    })

    const t = await svc.createTask(Buffer.from('x'), 'x.json', validOptions())
    const p1 = svc.executeTask(t.id)
    const p2 = svc.executeTask(t.id)

    expect(p2).toBe(p1)
    await tick()
    expect(parseFile).toHaveBeenCalledTimes(1)
    expect(importToDatabase).not.toHaveBeenCalled()

    gate.resolve({} as any)
    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1).toBe(r2)
    expect(r1.taskId).toBe(t.id)
    expect(svc.getTask(t.id)?.status).toBe('completed')
    await tick()
    expect(svc.getExecutionQueueSnapshot()).toMatchObject({ active: 0, queued: 0 })
  })

  it('超过并发上限时后续任务保持 pending 并按 FIFO 排队，槽位释放后才启动', async () => {
    const started: string[] = []
    const parseFile = vi.spyOn(svc as any, 'parseFile').mockImplementation(async (task: any) => {
      started.push(task.id)
      await new Promise((r) => setTimeout(r, 25))
      return { success: true, data: [{ name: 'a' }], totalRows: 1, errors: [] }
    })
    vi.spyOn(svc as any, 'importToDatabase').mockResolvedValue({ success: 1, failed: 0, skipped: 0 })

    const a = await svc.createTask(Buffer.from('x'), 'a.json', validOptions())
    const b = await svc.createTask(Buffer.from('x'), 'b.json', validOptions())
    const c = await svc.createTask(Buffer.from('x'), 'c.json', validOptions())

    const pa = svc.executeTask(a.id)
    const pb = svc.executeTask(b.id)
    const pc = svc.executeTask(c.id)
    await tick(2)

    const snap = svc.getExecutionQueueSnapshot()
    expect(snap.maxConcurrent).toBe(2)
    expect(snap.activeTaskIds).toEqual(expect.arrayContaining([a.id, b.id]))
    expect(snap.queuedTaskIds).toEqual([c.id])
    expect(svc.getTask(c.id)?.status).toBe('pending')
    expect(started).toEqual(expect.arrayContaining([a.id, b.id]))
    expect(started).not.toContain(c.id)

    await Promise.all([pa, pb])
    await tick(2)
    expect(started).toContain(c.id)
    await pc
    expect(svc.getTask(c.id)?.status).toBe('completed')
    expect(parseFile).toHaveBeenCalledTimes(3)
  })

  it('排队中被取消的任务不执行解析，并以取消错误收敛执行 Promise', async () => {
    const parseFile = vi.spyOn(svc as any, 'parseFile').mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 30))
      return { success: true, data: [{ name: 'a' }], totalRows: 1, errors: [] }
    })
    vi.spyOn(svc as any, 'importToDatabase').mockResolvedValue({ success: 1, failed: 0, skipped: 0 })

    const a = await svc.createTask(Buffer.from('x'), 'a.json', validOptions())
    const b = await svc.createTask(Buffer.from('x'), 'b.json', validOptions())
    const c = await svc.createTask(Buffer.from('x'), 'c.json', validOptions())

    const pa = svc.executeTask(a.id)
    const pb = svc.executeTask(b.id)
    const pc = svc.executeTask(c.id)
    await tick(2)
    expect(svc.getExecutionQueueSnapshot().queuedTaskIds).toEqual([c.id])

    expect(svc.cancelTask(c.id)).toBe(true)
    await expect(pc).rejects.toThrow(/任务已取消/)
    expect(svc.getTask(c.id)?.status).toBe('cancelled')

    await Promise.all([pa, pb])
    await tick()
    expect(parseFile).toHaveBeenCalledTimes(2)
    expect(svc.getExecutionQueueSnapshot()).toMatchObject({ active: 0, queued: 0 })
  })

  it('未知任务仍以任务不存在拒绝（不进入执行队列）', async () => {
    await expect(svc.executeTask('missing-id')).rejects.toThrow(/任务不存在: missing-id/)
    expect(svc.getExecutionQueueSnapshot()).toMatchObject({ active: 0, queued: 0 })
  })

  it('执行失败后同一任务可再次 executeTask 重试（去重映射已清理）', async () => {
    let calls = 0
    vi.spyOn(svc as any, 'parseFile').mockImplementation(async () => {
      calls++
      if (calls === 1) return { success: false, data: [], totalRows: 0, errors: [{ message: '解析炸了' }] }
      return { success: true, data: [{ name: 'a' }], totalRows: 1, errors: [] }
    })
    vi.spyOn(svc as any, 'importToDatabase').mockResolvedValue({ success: 1, failed: 0, skipped: 0 })

    const t = await svc.createTask(Buffer.from('x'), 'x.json', validOptions())
    await expect(svc.executeTask(t.id)).rejects.toThrow(/解析炸了/)
    expect(svc.getTask(t.id)?.status).toBe('failed')

    // 重置为 pending 以便重试语义清晰；failed 任务本身不被闸门拦截，executeTaskInternal 会重新置 processing。
    const result = await svc.executeTask(t.id)
    expect(result.taskId).toBe(t.id)
    expect(svc.getTask(t.id)?.status).toBe('completed')
    expect(calls).toBe(2)
  })
})
