/**
 * T710 — feedback 覆盖补齐（新文件，≥26 条）
 *
 * 补 T654 未覆盖分支：anti-spam.detectSpam 各判定路径（限流/重复/内容过滤/
 * 短内容/大写/URL/标点/重复字符）、getSpamStatistics 聚合与空集、
 * notifications.processFeedbackNotifications 分发、sendFeedbackEmail 占位日志、
 * notifyHighPriorityFeedback urgent 分支、helpers 边界、storage uploadFiles/
 * deleteFile/MIME→扩展名全表。
 *
 * db/logger 为外部边界，按 SQL 形状分派 mock；storage 用真实 fs（临时 env 目录）。
 * 不修改既有测试。
 */
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import fs from 'fs'
import path from 'path'

const mockQueryRows = vi.fn()
const mockExec = vi.fn()
const mockQuery = vi.fn()

vi.unmock('@/lib/db/index')
vi.unmock('@/lib/db/connection')
vi.unmock('../index')
vi.unmock('../connection')
vi.unmock('@/lib/feedback/anti-spam')
vi.unmock('../anti-spam')
vi.unmock('@/lib/feedback/notifications')
vi.unmock('../notifications')
vi.unmock('@/lib/feedback/helpers')
vi.unmock('../helpers')
vi.unmock('@/lib/feedback/storage')
vi.unmock('../storage')

vi.mock('@/lib/db/index', () => ({
  getDatabaseAsync: async () => ({ queryRows: mockQueryRows, query: mockQuery, exec: mockExec }),
  getDatabase: async () => ({ queryRows: mockQueryRows, query: mockQuery, exec: mockExec }),
}))

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

process.env.FEEDBACK_UPLOAD_DIR = 'public/uploads/feedback-t710-test'

import { logger as mockLogger } from '@/lib/logger'
import { detectSpam, getSpamStatistics, getAntiSpamConfig } from '../anti-spam'
import {
  processFeedbackNotifications,
  sendFeedbackEmail,
  notifyHighPriorityFeedback,
  notifyFeedbackResolved,
  getUnreadFeedbackNotifications,
  FeedbackNotificationType,
} from '../notifications'
import { parseDbTimestamp, toSqliteUtcTimestamp, extractCount, firstRow } from '../helpers'
import { uploadFiles, deleteFile, isAllowedFileType, isAllowedFileSize, getUploadConfig } from '../storage'

const fb = {
  id: 'fb-t710', type: 'bug', title: 'T710 标题', description: '真实描述内容比较长',
  status: 'open', priority: 'high', rating: 4, user_id: 'user-1', email: 'x@y.z',
  created_at: '2026-01-01 10:00:00', updated_at: '2026-01-01 10:00:00',
  helpful_count: 0, not_helpful_count: 0,
} as never

/** 按 SQL 形状分派：COUNT→count；description 查询→dupRows；last created_at→lastRow；其余 rows */
function dispatch(count: unknown, dupRows: unknown[] = [], lastRow: unknown = undefined, generic: unknown[] = []) {
  mockQueryRows.mockImplementation((sql: string) => {
    const s = String(sql)
    if (/COUNT\s*\(/i.test(s)) return count
    if (/FROM feedbacks[\s\S]*description/i.test(s) || /SELECT description/i.test(s)) return dupRows
    if (/ORDER BY created_at DESC\s+LIMIT 1/i.test(s) && !/description/i.test(s)) return lastRow ? [lastRow] : []
    if (/FROM spam_detection_logs/i.test(s) && /LIMIT 20/i.test(s)) return generic
    return generic
  })
}

beforeEach(() => {
  mockQueryRows.mockReset(); mockExec.mockReset(); mockQuery.mockReset()
  Object.values(mockLogger).forEach((f: any) => f.mockReset())
  dispatch([{ count: 0 }])
})

describe('T710 anti-spam.detectSpam 内容判定', () => {
  it('干净长内容 -> 非 spam，score 0，metadata.type=feedback', async () => {
    dispatch([{ count: 0 }], [])
    const r = await detectSpam('u1', '这是一个完全正常且足够长的反馈内容描述问题')
    expect(r.is_spam).toBe(false)
    expect(r.score).toBe(0)
    expect(r.metadata?.type).toBe('feedback')
  })

  it('超短内容 (<10) 单独为 0.4 不达阈值 -> reason 门控为 No spam detected（真实行为）', async () => {
    dispatch([{ count: 0 }], [])
    const r = await detectSpam('u1', 'hi')
    expect(r.is_spam).toBe(false)
    expect(r.reason).toBe('No spam detected')
  })

  it('超短+blocked 组合达阈值时 reason 含 Content too short', async () => {
    dispatch([{ count: 0 }], [])
    const r = await detectSpam('u1', 'testx')
    expect(r.reason).toContain('Content too short')
    expect(r.reason).toContain('blocked')
  })

  it('含 blocked word(test) + 超短 -> 累加达阈值判 spam', async () => {
    dispatch([{ count: 0 }], [])
    const r = await detectSpam('u1', 'test')
    // blocked 0.5 + short 0.4 = 0.9 >= 0.7
    expect(r.is_spam).toBe(true)
    expect(r.reason).toContain('blocked')
    expect(r.score).toBeGreaterThanOrEqual(0.7)
  })

  it('全大写长串触发 excessive capitalization', async () => {
    dispatch([{ count: 0 }], [])
    const r = await detectSpam('u1', 'TESTTHISFEEDBACKISALLCAPSANDLONGENOUGH')
    expect(r.reason).toContain('capitalization')
  })

  it('大量标点触发 excessive punctuation', async () => {
    dispatch([{ count: 0 }], [])
    const r = await detectSpam('u1', 'testaaaaaaaaaaaaaaaa!!!!!!??????')
    expect(r.reason).toContain('punctuation')
  })

  it('重复字符触发 repetitive characters', async () => {
    dispatch([{ count: 0 }], [])
    const r = await detectSpam('u1', 'test feedback aaaaaaaa 内容足够长继续写')
    expect(r.reason).toContain('Repetitive')
  })

  it('>2 个 URL 触发 too many URLs', async () => {
    dispatch([{ count: 0 }], [])
    const r = await detectSpam('u1', 'test see http://a.com http://b.com https://c.com please fix this issue now')
    expect(r.reason).toContain('URLs')
  })

  it('type=rating 时 metadata.type=rating', async () => {
    dispatch([{ count: 0 }], [])
    const r = await detectSpam('u1', '这是一个完全正常且足够长的反馈内容描述问题', 'rating')
    expect(r.metadata?.type).toBe('rating')
  })

  it('detectSpam 写入 spam_detection_logs（exec INSERT，is_spam=0/1 区分）', async () => {
    dispatch([{ count: 0 }], [])
    await detectSpam('u-clean', '这是一个完全正常且足够长的反馈内容描述问题')
    const ins = mockExec.mock.calls.find(c => /INSERT INTO spam_detection_logs/.test(String(c[0])))
    expect(ins).toBeDefined()
    expect((ins![1] as unknown[])[1]).toBe('u-clean')
    expect((ins![1] as unknown[])[3]).toBe(0)
  })

  it('spam 命中时 logger.warn 记录 userId/type/score', async () => {
    dispatch([{ count: 0 }], [])
    await detectSpam('u-spam', 'test')
    expect(mockLogger.warn).toHaveBeenCalledWith('Spam detected', expect.objectContaining({ userId: 'u-spam', category: 'feedback' }))
  })
})

describe('T710 anti-spam 限流与重复', () => {
  it('小时 count 达上限 -> 立即判 spam score=1 check=rate_limit', async () => {
    dispatch([{ count: 5 }], [])
    const r = await detectSpam('u1', '这是一个完全正常且足够长的反馈内容描述问题')
    expect(r.is_spam).toBe(true)
    expect(r.score).toBe(1)
    expect(r.metadata).toEqual({ check: 'rate_limit' })
    expect(r.reason).toContain('5/5')
  })

  it('重复内容（Jaccard>=0.85）计分并出现在 reason', async () => {
    const content = 'the app crashes when i open the settings page every time'
    dispatch([{ count: 0 }], [{ description: content }])
    const r = await detectSpam('u1', content)
    expect(r.reason).toContain('Duplicate')
    expect(r.score).toBeGreaterThanOrEqual(0.6)
  })

  it('相似度低的近似内容不判重复', async () => {
    dispatch([{ count: 0 }], [{ description: 'completely different topic about billing and refunds' }])
    const r = await detectSpam('u1', 'the app crashes when i open the settings page every time')
    expect(r.reason).not.toContain('Duplicate')
  })

  it('上次提交在 60 秒内（SQLite UTC 时间戳）-> 限流等待提示', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(Date.UTC(2026, 0, 1, 12, 0, 30)))
    dispatch([{ count: 0 }], [], { created_at: '2026-01-01 12:00:00' })
    const r = await detectSpam('u1', '这是一个完全正常且足够长的反馈内容描述问题')
    expect(r.metadata).toEqual({ check: 'rate_limit' })
    expect(r.reason).toContain('wait')
    vi.useRealTimers()
  })

  it('上次提交已超过 60 秒 -> 不限流', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(Date.UTC(2026, 0, 1, 12, 5, 0)))
    dispatch([{ count: 0 }], [], { created_at: '2026-01-01 12:00:00' })
    const r = await detectSpam('u1', '这是一个完全正常且足够长的反馈内容描述问题')
    expect(r.is_spam).toBe(false)
    vi.useRealTimers()
  })

  it('无历史提交（空结果集）不限流不抛错', async () => {
    dispatch([{ count: 0 }], [], undefined)
    const r = await detectSpam('new-user', '这是一个完全正常且足够长的反馈内容描述问题')
    expect(r.is_spam).toBe(false)
  })
})

describe('T710 anti-spam.getSpamStatistics / config', () => {
  it('默认配置：5/小时 20/天 60s 间隔 0.85 阈值', async () => {
    const cfg = await getAntiSpamConfig()
    expect(cfg.max_feedback_per_hour).toBe(5)
    expect(cfg.max_feedback_per_day).toBe(20)
    expect(cfg.min_time_between_feedback).toBe(60)
    expect(cfg.duplicate_threshold).toBe(0.85)
    expect(cfg.blocked_words).toContain('spam')
  })

  it('聚合统计：total=10 spam=4 -> spam_rate=0.4 blocked 按序取第 3 次 COUNT', async () => {
    let n = 0
    mockQueryRows.mockImplementation((sql: string) => {
      const s = String(sql)
      if (/COUNT\(DISTINCT/i.test(s)) return [{ count: 3 }]
      if (/COUNT\(\*\)/i.test(s) && /is_spam = 1/.test(s)) return [{ count: 4 }]
      if (/COUNT\(\*\)/i.test(s)) return [{ count: 10 }]
      if (/FROM spam_detection_logs/i.test(s)) return [{ id: 's1', user_id: 'u9', content: 'x', reason: 'r', score: 0.9, created_at: '2026-01-01 00:00:00' }]
      n++; return []
    })
    const st = await getSpamStatistics(7)
    expect(st.total_checks).toBe(10)
    expect(st.spam_detected).toBe(4)
    expect(st.spam_rate).toBeCloseTo(0.4)
    expect(st.blocked_users).toBe(3)
    expect(st.recent_spam).toHaveLength(1)
  })

  it('空库（COUNT 空集 []）统计全 0、spam_rate=0 不除零不抛错', async () => {
    mockQueryRows.mockReturnValue([])
    const st = await getSpamStatistics()
    expect(st).toMatchObject({ total_checks: 0, spam_detected: 0, spam_rate: 0, blocked_users: 0 })
    expect(st.recent_spam).toEqual([])
  })
})

describe('T710 notifications 分发与邮件占位', () => {
  it('urgent 优先级也触发 FLAGGED 通知 + 邮件日志', async () => {
    await notifyHighPriorityFeedback({ ...(fb as object), priority: 'urgent' } as never)
    expect(mockExec.mock.calls.some(c => String((c[1] as unknown[])?.[3] ?? '') === 'flagged')).toBe(true)
    expect(mockLogger.info).toHaveBeenCalledWith('Feedback email notification queued', expect.objectContaining({ type: 'flagged' }))
  })

  it('medium 优先级不触发任何通知/邮件', async () => {
    await notifyHighPriorityFeedback({ ...(fb as object), priority: 'medium' } as never)
    expect(mockExec).not.toHaveBeenCalled()
  })

  it('notifyFeedbackResolved 有 email -> 发送 resolved 邮件日志', async () => {
    await notifyFeedbackResolved(fb)
    expect(mockLogger.info).toHaveBeenCalledWith('Feedback email notification queued', expect.objectContaining({ type: 'resolved', email: 'admin@example.com' }))
  })

  it('sendFeedbackEmail NEW 类型只写日志不抛错', async () => {
    await expect(sendFeedbackEmail(fb, FeedbackNotificationType.NEW)).resolves.toBeUndefined()
    expect(mockLogger.info).toHaveBeenCalledWith('Feedback email notification queued', expect.objectContaining({ type: 'new', feedbackId: 'fb-t710' }))
  })

  it('getUnreadFeedbackNotifications 有关联反馈时映射 feedback 对象（默认值兜底）', async () => {
    mockQueryRows.mockReturnValue([{
      id: 'n1', feedback_id: 'fb-9', type: 'resolved', created_at: '2026-01-02 03:04:05',
      feedback_type: 'bug', title: '标题', status: null, priority: null, rating: null,
    }])
    const res = await getUnreadFeedbackNotifications('u1')
    expect(res[0].feedback).toMatchObject({ id: 'fb-9', type: 'bug', title: '标题', status: 'open', priority: 'medium', rating: 0 })
  })

  it('processFeedbackNotifications: NEW 通知 -> 发邮件, 反馈缺失 -> warn 跳过', async () => {
    mockQueryRows.mockImplementation((sql: string, params?: unknown[]) => {
      const s = String(sql)
      if (/FROM feedback_notifications/.test(s) && /read_at IS NULL/.test(s)) return [
        { id: 'n1', feedback_id: 'fb-t710', type: 'new' },
        { id: 'n2', feedback_id: 'missing', type: 'new' },
      ]
      if (/FROM feedbacks WHERE id/.test(s)) return (params as string[])?.[0] === 'fb-t710' ? [fb] : []
      return []
    })
    await processFeedbackNotifications(10)
    expect(mockLogger.info).toHaveBeenCalledWith('Processing feedback notifications', expect.objectContaining({ count: 2 }))
    expect(mockLogger.warn).toHaveBeenCalledWith('Feedback not found for notification', expect.objectContaining({ notificationId: 'n2' }))
    expect(mockLogger.info).toHaveBeenCalledWith('Feedback email notification queued', expect.objectContaining({ type: 'new' }))
  })

  it('processFeedbackNotifications: 空批次只记日志不抛错', async () => {
    mockQueryRows.mockReturnValue([])
    await expect(processFeedbackNotifications()).resolves.toBeUndefined()
    expect(mockLogger.info).toHaveBeenCalledWith('Processing feedback notifications', expect.objectContaining({ count: 0 }))
  })
})

describe('T710 helpers 边界', () => {
  it('parseDbTimestamp 带 +0800 无冒号偏移按偏移解析', () => {
    expect(parseDbTimestamp('2026-10-30T12:00:00+0800')).toBe(Date.parse('2026-10-30T12:00:00+08:00'))
  })
  it('parseDbTimestamp 纯日期串走原生解析', () => {
    expect(parseDbTimestamp('2026-10-30')).toBe(Date.parse('2026-10-30'))
  })
  it('parseDbTimestamp 数字入参经 String() 转后走原生 Date.parse', () => {
    expect(parseDbTimestamp(123 as never)).toBe(Date.parse('123'))
  })
  it('extractCount 非有限/缺 count -> 0; count=0 -> 0', () => {
    expect(extractCount([{ count: 'abc' }])).toBe(0)
    expect(extractCount([{ count: Infinity }])).toBe(0)
    expect(extractCount([{}])).toBe(0)
    expect(extractCount([{ count: 0 }])).toBe(0)
    expect(extractCount(42)).toBe(0)
  })
  it('firstRow 非数组/null -> undefined; 数组取首行原样', () => {
    expect(firstRow(null)).toBeUndefined()
    expect(firstRow({ a: 1 })).toBeUndefined()
    expect(firstRow([{ a: 1 }])).toEqual({ a: 1 })
  })
  it('toSqliteUtcTimestamp 默认参数输出合法 SQLite 格式', () => {
    expect(toSqliteUtcTimestamp()).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  })
})

describe('T710 storage uploadFiles/deleteFile/扩展名', () => {
  const cleanup = () => {
    const dir = path.resolve(process.cwd(), 'public/uploads/feedback-t710-test')
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
  }
  afterAll(cleanup)

  it('MIME->扩展名全表：jpeg/jpg/png/webp/gif', async () => {
    cleanup()
    const cases: Array<[string, string]> = [['image/jpeg', '.jpg'], ['image/jpg', '.jpg'], ['image/png', '.png'], ['image/webp', '.webp'], ['image/gif', '.gif']]
    for (const [mime, ext] of cases) {
      const up = await uploadFiles([new File(['x'], 'whatever.exe', { type: mime })])
      expect(up).toHaveLength(1)
      expect(up[0].url.endsWith(ext)).toBe(true)
    }
    cleanup()
  })

  it('uploadFiles 混合合法+非法：跳过非法保留合法并记 error 日志', async () => {
    cleanup()
    const res = await uploadFiles([
      new File(['ok'], 'a.png', { type: 'image/png' }),
      new File(['bad'], 'b.txt', { type: 'text/plain' }),
    ])
    expect(res).toHaveLength(1)
    expect(res[0].filename).toBe('a.png')
    expect(mockLogger.error).toHaveBeenCalled()
    cleanup()
  })

  it('空数组 uploadFiles 返回 []', async () => {
    await expect(uploadFiles([])).resolves.toEqual([])
  })

  it('deleteFile 删除已上传文件返回 true，再删返回 false', async () => {
    cleanup()
    const [up] = await uploadFiles([new File(['data'], 'del.png', { type: 'image/png' })])
    await expect(deleteFile(up.url)).resolves.toBe(true)
    await expect(deleteFile(up.url)).resolves.toBe(false)
    cleanup()
  })

  it('文件大小边界：Infinity 拒绝、合法 MIME 大小写混合通过类型校验', () => {
    expect(isAllowedFileSize(Infinity)).toBe(false)
    expect(isAllowedFileType('Image/WebP')).toBe(true)
    expect(isAllowedFileType('image/svg+xml')).toBe(false)
    expect(getUploadConfig().uploadDir).toContain('feedback')
  })
})
