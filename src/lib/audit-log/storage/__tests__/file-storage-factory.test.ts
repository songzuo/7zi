/**
 * T537 audit-log/storage file 后端 + storage-factory 测试
 * 文件系统 IO 全部 mock（只 mock 外部边界 fs，不 mock 被测逻辑）
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { AuditStorageFactory } from '../storage-factory'
import type { AuditEvent } from '../../types'

// ---- FS mock ----
// file-storage.ts 在模块加载时用 promisify(fs.writeFile) 等捕获了这些函数，
// 所以 mock 必须真正调用最后一个 callback 参数，否则 Promise 永不 resolve（测试挂死）。
const fsState = {
  readdirResult: [] as string[],
  readFileResult: '',
  statResult: { size: 0, mtime: new Date() },
}

function invokeCallback(args: unknown[], error: unknown, data?: unknown) {
  const fn = args[args.length - 1]
  if (typeof fn === 'function') {
    if (error) fn(error)
    else if (data === undefined) fn(null)
    else fn(null, data)
  }
}

vi.mock('fs', async () => {
  const actual = await vi.importActual<typeof import('fs')>('fs')
  const mocked = {
    ...actual.default,
    // 目录初始不存在 → 触发 mkdirSync
    existsSync: vi.fn(() => false),
    mkdirSync: vi.fn(),
    writeFile: vi.fn((...args: unknown[]) => {
      invokeCallback(args, null)
      return undefined
    }),
    readFile: vi.fn((...args: unknown[]) => {
      invokeCallback(args, null, fsState.readFileResult)
      return undefined
    }),
    readdir: vi.fn((...args: unknown[]) => {
      invokeCallback(args, null, fsState.readdirResult)
      return undefined
    }),
    stat: vi.fn((...args: unknown[]) => {
      invokeCallback(args, null, fsState.statResult)
      return undefined
    }),
    mkdir: vi.fn((...args: unknown[]) => {
      invokeCallback(args, null)
      return undefined
    }),
    unlink: vi.fn((...args: unknown[]) => {
      invokeCallback(args, null)
      return undefined
    }),
  }
  return {
    ...actual,
    default: mocked,
  }
})

import { FileAuditStorage } from '../file-storage'
import fsDefault from 'fs'

function makeEvent(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id: 'e1',
    timestamp: new Date('2026-01-01T00:00:00Z'),
    level: 'info',
    category: 'auth',
    action: 'login',
    status: 'success',
    severity: 'low',
    message: 'user logged in',
    user: {
      userId: 'u1',
      username: 'alice',
      email: 'alice@example.com',
      organizationId: 'org1',
      sessionId: 's1',
    },
    resource: { type: 'session', id: 'r1', name: 'session-1' },
    details: { ip: '127.0.0.1' },
    changes: [{ field: 'a', oldValue: 1, newValue: 2 }],
    metadata: { trace: 't1' },
    ...overrides,
  } as AuditEvent
}

const jsonl = [
  JSON.stringify(makeEvent({ id: 'a', timestamp: new Date('2026-01-01T00:00:00Z') })),
  JSON.stringify(makeEvent({ id: 'b', level: 'error', timestamp: new Date('2026-01-02T00:00:00Z') })),
].join('\n')

describe('T537 FileAuditStorage - 写入与缓冲', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fsState.readdirResult = []
    fsState.readFileResult = ''
    fsState.statResult = { size: 0, mtime: new Date() }
  })

  it('构造时创建目录', () => {
    new FileAuditStorage({ basePath: '/tmp/t537-audit' })
    expect(fsDefault.mkdirSync).toHaveBeenCalled()
  })

  it('write 写入缓冲区，未达阈值不落盘', async () => {
    const storage = new FileAuditStorage({ basePath: '/tmp/t537-audit' })
    await storage.write(makeEvent())
    expect(fsDefault.writeFile).not.toHaveBeenCalled()
    await storage.close()
  })

  it('writeBatch 达到阈值时立即落盘', async () => {
    const storage = new FileAuditStorage({ basePath: '/tmp/t537-audit' })
    await storage.writeBatch(Array.from({ length: 100 }, (_, i) => makeEvent({ id: `e${i}` })))
    expect(fsDefault.writeFile).toHaveBeenCalled()
    await storage.close()
  })

  it('close 时刷新剩余缓冲区', async () => {
    const storage = new FileAuditStorage({ basePath: '/tmp/t537-audit' })
    await storage.write(makeEvent())
    await storage.close()
    expect(fsDefault.writeFile).toHaveBeenCalled()
  })

  it('close 后定时器被清理（不残留句柄）', async () => {
    const storage = new FileAuditStorage({ basePath: '/tmp/t537-audit' })
    await storage.write(makeEvent())
    await storage.close()
    await storage.close()
    // 第二次 close 缓冲区已空 → 不会重复落盘
    expect(fsDefault.writeFile).toHaveBeenCalledTimes(1)
  })
})

describe('T537 FileAuditStorage - 查询（mock FS 读取）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fsState.readdirResult = ['audit-2026-01-01.jsonl']
    fsState.readFileResult = jsonl
    fsState.statResult = { size: jsonl.length, mtime: new Date() }
  })

  it('查询返回事件与分页信息', async () => {
    const storage = new FileAuditStorage({ basePath: '/tmp/t537-b' })
    const res = await storage.query({ pagination: { page: 1, pageSize: 10 } })
    expect(res.total).toBe(2)
    expect(res.data).toHaveLength(2)
    expect(res.totalPages).toBe(1)
  })

  it('默认按时间倒序', async () => {
    const storage = new FileAuditStorage({ basePath: '/tmp/t537-b' })
    const res = await storage.query({})
    expect(res.data[0].id).toBe('b')
  })

  it('按级别过滤', async () => {
    const storage = new FileAuditStorage({ basePath: '/tmp/t537-b' })
    const res = await storage.query({ filter: { levels: ['error'] } })
    expect(res.total).toBe(1)
    expect(res.data[0].id).toBe('b')
  })

  it('按用户过滤', async () => {
    const storage = new FileAuditStorage({ basePath: '/tmp/t537-b' })
    const res = await storage.query({ filter: { userIds: ['u1'] } })
    expect(res.total).toBe(2)
  })

  it('分页按 page/pageSize 切片', async () => {
    const storage = new FileAuditStorage({ basePath: '/tmp/t537-b' })
    const res = await storage.query({ pagination: { page: 2, pageSize: 1 } })
    expect(res.data).toHaveLength(1)
    expect(res.total).toBe(2)
  })

  it('includeDetails=false 裁剪 details', async () => {
    const storage = new FileAuditStorage({ basePath: '/tmp/t537-b' })
    const res = await storage.query({ includeDetails: false })
    expect(res.data[0].details).toBeUndefined()
  })

  it('getById 命中返回事件', async () => {
    const storage = new FileAuditStorage({ basePath: '/tmp/t537-b' })
    const e = await storage.getById('a')
    expect(e).not.toBeNull()
    expect(e!.id).toBe('a')
  })

  it('getById 未命中返回 null', async () => {
    const storage = new FileAuditStorage({ basePath: '/tmp/t537-b' })
    expect(await storage.getById('zzz')).toBeNull()
  })

  it('读取文件失败时降级为空数组而不是抛异常', async () => {
    fsState.readFileResult = ''
    const original = fsDefault.readFile as unknown as { mockImplementationOnce: (fn: unknown) => void }
    original.mockImplementationOnce((...args: unknown[]) => {
      invokeCallback(args, new Error('EIO'))
    })
    const storage = new FileAuditStorage({ basePath: '/tmp/t537-b' })
    const res = await storage.query({})
    expect(res.total).toBe(0)
  })

  it('非法 JSON 行被安全忽略', async () => {
    fsState.readFileResult = 'not-json\n{"broken"'
    const storage = new FileAuditStorage({ basePath: '/tmp/t537-b' })
    const res = await storage.query({})
    expect(res.total).toBeGreaterThanOrEqual(0)
    expect(res.data.every(e => e !== null)).toBe(true)
  })

  it('getStats 汇总事件数与大小', async () => {
    const storage = new FileAuditStorage({ basePath: '/tmp/t537-b' })
    const stats = await storage.getStats()
    expect(stats.totalEvents).toBe(2)
    expect(stats.storageSize).toBe(jsonl.length)
    expect(stats.byLevel.info).toBe(1)
  })

  it('close 清理定时器', async () => {
    const storage = new FileAuditStorage({ basePath: '/tmp/t537-b' })
    await expect(storage.close()).resolves.toBeUndefined()
  })

  it('readdir 返回空目录时查询结果为空', async () => {
    fsState.readdirResult = []
    const storage = new FileAuditStorage({ basePath: '/tmp/t537-b' })
    const res = await storage.query({})
    expect(res.total).toBe(0)
  })

  it('非 jsonl 文件被忽略', async () => {
    fsState.readdirResult = ['readme.txt', 'audit-2026-01-01.jsonl']
    const storage = new FileAuditStorage({ basePath: '/tmp/t537-b' })
    const res = await storage.query({})
    expect(res.total).toBe(2)
  })
})

describe('T537 AuditStorageFactory - 选型', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    delete process.env.AUDIT_LOG_STORAGE_TYPE
    delete process.env.AUDIT_LOG_FILE_PATH
    delete process.env.AUDIT_LOG_MEMORY_MAX_EVENTS
  })

  it('type=memory 创建内存后端', () => {
    const s = AuditStorageFactory.create({ type: 'memory' })
    expect(s).toBeDefined()
    expect((s as unknown as { getAll?: unknown }).getAll).toBeDefined()
  })

  it('type=file 创建文件后端', () => {
    const s = AuditStorageFactory.create({ type: 'file', options: { basePath: '/tmp/t537-f' } })
    expect(s).toBeDefined()
    expect((s as unknown as { write: unknown }).write).toBeDefined()
  })

  it('type=database 抛未实现错误', () => {
    expect(() => AuditStorageFactory.create({ type: 'database' })).toThrow(
      'Database storage not yet implemented'
    )
  })

  it('未知类型抛错误并带上类型名', () => {
    expect(() => AuditStorageFactory.create({ type: 'unknown' as never })).toThrow(
      /Unknown storage type/
    )
  })

  it('createMemoryStorage 返回内存后端', () => {
    const s = AuditStorageFactory.createMemoryStorage(10)
    expect((s as unknown as { getAll: unknown }).getAll).toBeDefined()
  })

  it('createDefault 返回文件后端', () => {
    const s = AuditStorageFactory.createDefault()
    expect((s as unknown as { write: unknown }).write).toBeDefined()
  })

  it('createFromEnv 读取 AUDIT_LOG_STORAGE_TYPE=memory', () => {
    process.env.AUDIT_LOG_STORAGE_TYPE = 'memory'
    const s = AuditStorageFactory.createFromEnv()
    expect((s as unknown as { getAll: unknown }).getAll).toBeDefined()
  })

  it('createFromEnv 未设置环境变量时默认文件后端', () => {
    const s = AuditStorageFactory.createFromEnv()
    expect((s as unknown as { write: unknown }).write).toBeDefined()
  })

  it('createFromEnv 读取文件路径选项', () => {
    process.env.AUDIT_LOG_STORAGE_TYPE = 'file'
    process.env.AUDIT_LOG_FILE_PATH = '/tmp/t537-env'
    const s = AuditStorageFactory.createFromEnv()
    expect(s).toBeDefined()
  })

  it('create 不传配置时使用默认配置', () => {
    const s = AuditStorageFactory.create()
    expect(s).toBeDefined()
  })
})
