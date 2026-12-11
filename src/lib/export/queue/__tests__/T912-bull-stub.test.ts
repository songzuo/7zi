import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import bullStub, { Queue, BullQueue } from '../bull-stub'
import type { Job } from '../bull-stub'

describe('T912 bull-stub Queue (class)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('new Queue() constructs; add returns job with id job-<now> using fake clock', async () => {
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const q = new Queue('x')
    const job = await q.add('name', { a: 1 })
    expect(job.id).toBe(`job-${Date.now()}`)
    expect(job.id).toMatch(/^job-\d+$/)
  })
  it('add ignores name/data/opts: data undefined quirk', async () => {
    const q = new Queue('x')
    const job = await q.add('n', { secret: 1 }, { jobId: 'given', priority: 5 })
    expect(job.data).toBeUndefined(); expect(job.id).not.toBe('given')
  })
  it('job progress 0, finishedOn undefined', async () => {
    const job = await new Queue('x').add('n', 'd')
    expect(job.progress).toBe(0); expect(job.finishedOn).toBeUndefined()
  })
  it('two adds at same fake time get identical ids (collision quirk)', async () => {
    vi.setSystemTime(1000)
    const q = new Queue('x')
    const a = await q.add('n', 1); const b = await q.add('n', 2)
    expect(a.id).toBe(b.id)
  })
  it('job.remove resolves undefined', async () => {
    const job = await new Queue('x').add('n', 1)
    await expect(job.remove()).resolves.toBeUndefined()
  })
  it('job.update resolves undefined and does not change data', async () => {
    const job = await new Queue('x').add('n', { v: 1 } as never)
    await job.update({ v: 2 } as never); expect(job.data).toBeUndefined()
  })
  it('job.updateProgress resolves undefined', async () => {
    const job = await new Queue('x').add('n', 1)
    await expect(job.updateProgress(50)).resolves.toBeUndefined(); expect(job.progress).toBe(0)
  })
  it('getJob always undefined even for added id', async () => {
    const q = new Queue('x'); const j = await q.add('n', 1)
    await expect(q.getJob(j.id)).resolves.toBeUndefined()
  })
  it('getWaiting/getActive/getCompleted/getFailed all []', async () => {
    const q = new Queue('x'); await q.add('n', 1)
    await expect(q.getWaiting()).resolves.toEqual([])
    await expect(q.getActive()).resolves.toEqual([])
    await expect(q.getCompleted()).resolves.toEqual([])
    await expect(q.getFailed()).resolves.toEqual([])
  })
  it('getJobCounts all zero', async () => {
    await expect(new Queue('x').getJobCounts()).resolves.toEqual({ waiting: 0, active: 0, completed: 0, failed: 0, paused: 0, delayed: 0 })
  })
  it.each(['clean', 'close', 'pause', 'resume', 'waitUntilReady'] as const)('%s resolves undefined', async (m) => {
    const q = new Queue('x')
    await expect((q[m] as (...a: never[]) => Promise<void>).call(q, ...(m === 'clean' ? [0] : []))).resolves.toBeUndefined()
  })
  it('on() registers nothing: handler never called', async () => {
    const handler = vi.fn(); const q = new Queue('x'); q.on('completed', handler); await q.add('n', 1)
    expect(handler).not.toHaveBeenCalled()
  })
  it('process() is noop: handler never called', async () => {
    const handler = vi.fn(async () => 1); const q = new Queue('x'); q.process(2, handler); await q.add('n', 1)
    expect(handler).not.toHaveBeenCalled()
  })
  it('Queue callable without new? BullQueue as function throws quirk', () => {
    expect(() => (Queue as unknown as (n: string) => void)('x')).toThrow()
  })
  it('BullQueue direct class works identically', async () => {
    const q = new BullQueue('y'); const j = await q.add('n', 1)
    expect(j.id).toMatch(/^job-/); await expect(q.getJobCounts()).resolves.toMatchObject({ waiting: 0 })
  })
  it('two queue instances are independent objects', () => {
    expect(new Queue('a')).not.toBe(new Queue('a'))
  })
  it('default export has createQueue', () => { expect(typeof bullStub.createQueue).toBe('function') })
  it('createQueue returns working stub queue', async () => {
    const q = bullStub.createQueue('z'); const j = await q.add('n', 1)
    expect(j.id).toMatch(/^job-/); await expect(q.getWaiting()).resolves.toEqual([])
  })
  it('Job type fields attemptNumber/returnvalue/failedReason absent at runtime', async () => {
    const j: Job<number> = await new Queue<number>('x').add('n', 1)
    expect(j.attemptNumber).toBeUndefined(); expect(j.returnvalue).toBeUndefined(); expect(j.failedReason).toBeUndefined()
  })
})
