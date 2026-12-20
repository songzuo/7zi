/**
 * R299-C · notifications DB 层边界 / 回归测试
 *
 * 与既有 `notifications-db.test.ts` / `notifications-update-db.test.ts` 的分工：
 * 那两个文件覆盖「正常路径」，本文件专门钉住**边界与防越权**语义：
 * - 分页边界（limit=0 / 负数 / 超大值、offset 负数 / 超大值）
 * - search 的 LIKE 过滤边界（title / content / 空串 / 空白）
 * - user_id 隔离（A 用户看不到 B 用户的任何记录）
 * - updateNotification 空 updates / 非法字段 → 不改动原记录
 * - updateNotification status=read 写 read_at、status=unread 的 read_at 处理
 * - deleteNotification 传别人的 id → false 且记录仍在
 * - markNotificationRead 对已读记录 → false
 * - getNotificationStats 空 user / 无数据用户 → 计数全 0
 *
 * 跑的是**真实 better-sqlite3 内存库**（DATABASE_PATH=':memory:'）——
 * 断言的是真实 SQL 行为，不是替身库的行为。
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

// 全局 setup（src/test/vi-mocks.ts）把 '@/lib/db/connection' 换成了假库 ——
// 本用例要跑**真实** better-sqlite3（内存库）验证真实 SQL 行为，必须解除。
vi.unmock('@/lib/db/connection')
vi.unmock('@/lib/db')

import { closeDatabase } from '@/lib/db/connection'
import {
  initializeNotificationsTable,
  createNotification,
  listNotifications,
  getNotification,
  updateNotification,
  markNotificationRead,
  deleteNotification,
  getNotificationStats,
  bulkMarkNotifications,
} from '../notifications'
import { NotificationPriority, NotificationStatus, NotificationType } from '@/types/notifications'

const USER_A = 'user-a'
const USER_B = 'user-b'

beforeAll(async () => {
  closeDatabase()
  process.env.DATABASE_PATH = ':memory:'
  await initializeNotificationsTable()
})

afterAll(() => {
  closeDatabase()
  delete process.env.DATABASE_PATH
})

/**
 * 每个用例用独立 user_id，避免用例之间互相污染（列表按 user_id 隔离，
 * 隔离 user 天然互不影响）。
 */
let seq = 0
function isolated(prefix: string): string {
  seq += 1
  return `${prefix}-${seq}-${Math.random().toString(36).slice(2, 10)}`
}

async function seed(
  userId: string,
  overrides: Partial<{
    type: NotificationType
    title: string
    content: string
    priority: NotificationPriority
    metadata: Record<string, unknown> | null
  }> = {}
) {
  return createNotification({
    user_id: userId,
    type: overrides.type ?? NotificationType.TASK_ASSIGNED,
    title: overrides.title ?? '标题',
    content: overrides.content ?? '内容',
    priority: overrides.priority ?? NotificationPriority.NORMAL,
    metadata: overrides.metadata ?? null,
  })
}

// ============================================================================
// listNotifications —— 分页边界
// ============================================================================

describe('listNotifications 分页边界', () => {
  it('limit=0 → 返回空数组但 total 仍是过滤后的总数', async () => {
    const user = isolated('limit0')
    await seed(user, { title: 'A' })
    await seed(user, { title: 'B' })

    const res = await listNotifications(user, { limit: 0, offset: 0 })
    expect(res.notifications).toHaveLength(0)
    expect(res.total).toBe(2)
  })

  it('limit 为负数 → 被钳制到 0（不报错、不返回负数行）', async () => {
    const user = isolated('limitneg')
    await seed(user, { title: 'A' })
    await seed(user, { title: 'B' })

    const res = await listNotifications(user, { limit: -5, offset: 0 })
    expect(res.notifications).toHaveLength(0)
    expect(res.total).toBe(2)
  })

  it('limit 为小数 → 向零截断（limit=2.9 等价 limit=2）', async () => {
    const user = isolated('limitfrac')
    for (let i = 0; i < 4; i++) await seed(user, { title: `T${i}` })

    const res = await listNotifications(user, { limit: 2.9, offset: 0 })
    expect(res.notifications).toHaveLength(2)
    expect(res.total).toBe(4)
  })

  it('limit 为非有限数（Infinity）→ 回退默认 20', async () => {
    const user = isolated('limitinf')
    for (let i = 0; i < 3; i++) await seed(user, { title: `T${i}` })

    const res = await listNotifications(user, {
      limit: Number.POSITIVE_INFINITY,
      offset: 0,
    })
    expect(res.notifications).toHaveLength(3)
    expect(res.total).toBe(3)
  })

  it('limit 超出实际行数 → 返回全部（DB 层不额外截断，total 不受影响）', async () => {
    const user = isolated('limitbig')
    for (let i = 0; i < 3; i++) await seed(user, { title: `T${i}` })

    const res = await listNotifications(user, { limit: 5000, offset: 0 })
    expect(res.notifications).toHaveLength(3)
    expect(res.total).toBe(3)
  })

  it('offset 为负数 → 被钳制到 0（第一页数据仍然可读）', async () => {
    const user = isolated('offsetneg')
    for (let i = 0; i < 3; i++) await seed(user, { title: `T${i}` })

    const res = await listNotifications(user, { limit: 10, offset: -10 })
    expect(res.notifications).toHaveLength(3)
    expect(res.total).toBe(3)
  })

  it('offset 为小数 → 向零截断（offset=1.9 等价 offset=1）', async () => {
    const user = isolated('offsetfrac')
    for (let i = 0; i < 3; i++) await seed(user, { title: `T${i}` })

    const all = await listNotifications(user, { limit: 10, offset: 0 })
    const res = await listNotifications(user, { limit: 10, offset: 1.9 })
    expect(res.notifications).toHaveLength(2)
    expect(res.total).toBe(all.total)
  })

  it('offset 超出总数 → 空数组但 total 仍为总数', async () => {
    const user = isolated('offsetbig')
    await seed(user, { title: 'A' })

    const res = await listNotifications(user, { limit: 10, offset: 999999 })
    expect(res.notifications).toHaveLength(0)
    expect(res.total).toBe(1)
  })

  it('分页不重复不丢行：两页拼起来 = 全部（limit=2, offset=0/2/4）', async () => {
    const user = isolated('pageround')
    for (let i = 0; i < 5; i++) await seed(user, { title: `T${i}` })

    const p1 = await listNotifications(user, { limit: 2, offset: 0 })
    const p2 = await listNotifications(user, { limit: 2, offset: 2 })
    const p3 = await listNotifications(user, { limit: 2, offset: 4 })

    const ids = [...p1.notifications, ...p2.notifications, ...p3.notifications].map((n) => n.id)
    expect(ids).toHaveLength(5)
    expect(new Set(ids).size).toBe(5)
    expect(p1.total).toBe(5)
  })

  it('limit/offset 为 undefined → 回退默认（limit=20, offset=0）', async () => {
    const user = isolated('limitundef')
    for (let i = 0; i < 3; i++) await seed(user, { title: `T${i}` })

    const res = await listNotifications(user, {
      limit: undefined as unknown as number,
      offset: undefined as unknown as number,
    })
    expect(res.notifications).toHaveLength(3)
    expect(res.total).toBe(3)
  })
})

// ============================================================================
// listNotifications —— search 过滤
// ============================================================================

describe('listNotifications search 过滤', () => {
  it('search 只命中 title 时过滤生效', async () => {
    const user = isolated('search-title')
    await seed(user, { title: '季度报告', content: '无关内容' })
    await seed(user, { title: '别的标题', content: '无关内容' })

    const res = await listNotifications(user, { limit: 50, offset: 0, search: '季度报告' })
    expect(res.total).toBe(1)
    expect(res.notifications[0].title).toBe('季度报告')
  })

  it('search 只命中 content 时过滤同样生效', async () => {
    const user = isolated('search-content')
    await seed(user, { title: '无关标题', content: '提到季度报告' })
    await seed(user, { title: '别的标题', content: '无关内容' })

    const res = await listNotifications(user, { limit: 50, offset: 0, search: '季度报告' })
    expect(res.total).toBe(1)
    expect(res.notifications[0].content).toBe('提到季度报告')
  })

  it('search 是子串匹配（非前缀）', async () => {
    const user = isolated('search-sub')
    await seed(user, { title: '前缀-中间-后缀', content: 'x' })

    const res = await listNotifications(user, { limit: 50, offset: 0, search: '中间' })
    expect(res.total).toBe(1)
  })

  it('search 为空串 → 不加过滤条件（返回全部）', async () => {
    const user = isolated('search-empty')
    await seed(user, { title: 'A' })
    await seed(user, { title: 'B' })

    const res = await listNotifications(user, { limit: 50, offset: 0, search: '' })
    expect(res.total).toBe(2)
  })

  it('search 为纯空白 → trim 后为空 → 不加过滤条件（返回全部）', async () => {
    const user = isolated('search-blank')
    await seed(user, { title: 'A' })
    await seed(user, { title: 'B' })

    const res = await listNotifications(user, { limit: 50, offset: 0, search: '   ' })
    expect(res.total).toBe(2)
  })

  it('search 前后空白被 trim（"  报告  " → "报告"）', async () => {
    const user = isolated('search-trim')
    await seed(user, { title: '报告', content: 'x' })
    await seed(user, { title: '其它', content: 'y' })

    const res = await listNotifications(user, { limit: 50, offset: 0, search: '  报告  ' })
    expect(res.total).toBe(1)
  })

  it('search 无命中 → 空数组 + total=0', async () => {
    const user = isolated('search-none')
    await seed(user, { title: 'A', content: 'B' })

    const res = await listNotifications(user, { limit: 50, offset: 0, search: '绝对不存在的词' })
    expect(res.notifications).toHaveLength(0)
    expect(res.total).toBe(0)
  })

  it('search 与其它过滤条件（type）叠加生效', async () => {
    const user = isolated('search-combo')
    await seed(user, { type: NotificationType.REPORT_READY, title: '报告', content: 'x' })
    await seed(user, { type: NotificationType.USER_MENTION, title: '报告', content: 'y' })

    const res = await listNotifications(user, {
      limit: 50,
      offset: 0,
      search: '报告',
      type: NotificationType.REPORT_READY,
    })
    expect(res.total).toBe(1)
    expect(res.notifications[0].type).toBe(NotificationType.REPORT_READY)
  })

  it('search 含 LIKE 通配符 % 时按字面量匹配（不匹配全部）', async () => {
    // R300-A 修复：search 必须按**字面量**匹配 —— '%' 是普通字符，
    // 不能被当成「匹配任意字符」的通配符。
    const user = isolated('search-wild')
    await seed(user, { title: 'abc', content: 'c' })
    await seed(user, { title: 'xyz', content: 'c' })

    const res = await listNotifications(user, { limit: 50, offset: 0, search: '%' })
    expect(res.total).toBe(0)
  })

  it('search 含 LIKE 通配符 % 时能命中真正含该字符的记录', async () => {
    const user = isolated('search-wild-pct-hit')
    await seed(user, { title: '折扣 100%', content: 'x' })
    await seed(user, { title: '折扣 50%', content: 'y' })
    await seed(user, { title: '无折扣', content: 'z' })

    const res = await listNotifications(user, { limit: 50, offset: 0, search: '100%' })
    expect(res.total).toBe(1)
    expect(res.notifications[0].title).toBe('折扣 100%')
  })

  it('search 含 LIKE 通配符 _ 时按字面量匹配（_ 不是单字符通配）', async () => {
    const user = isolated('search-wild2')
    await seed(user, { title: 'abc', content: 'c' })
    await seed(user, { title: 'a_c', content: 'c' })

    const res = await listNotifications(user, { limit: 50, offset: 0, search: 'a_c' })
    expect(res.total).toBe(1)
    expect(res.notifications[0].title).toBe('a_c')
  })

  it('search 含反斜杠 \\ 时按字面量匹配', async () => {
    const user = isolated('search-wild3')
    await seed(user, { title: 'C:\\Users\\7zi', content: 'x' })
    await seed(user, { title: 'CUUsers7zi', content: 'y' })

    const res = await listNotifications(user, { limit: 50, offset: 0, search: '\\Users\\' })
    expect(res.total).toBe(1)
    expect(res.notifications[0].title).toBe('C:\\Users\\7zi')
  })

  it('search 中的 % / _ / \\ 混合时仍按字面量匹配', async () => {
    const user = isolated('search-wild4')
    await seed(user, { title: '50%_off\\now', content: 'x' })
    await seed(user, { title: '500 off now', content: 'y' })

    const res = await listNotifications(user, { limit: 50, offset: 0, search: '50%_off\\now' })
    expect(res.total).toBe(1)
    expect(res.notifications[0].title).toBe('50%_off\\now')
  })

  it('search 转义后仍是子串匹配（前后有别的字符也能命中）', async () => {
    const user = isolated('search-wild5')
    await seed(user, { title: '前缀-50%-后缀', content: 'x' })
    await seed(user, { title: '无关', content: 'y' })

    const res = await listNotifications(user, { limit: 50, offset: 0, search: '50%' })
    expect(res.total).toBe(1)
    expect(res.notifications[0].title).toBe('前缀-50%-后缀')
  })

  it('非法枚举过滤值（status/type/priority）在 DB 层被忽略 —— 不报错、不透传', async () => {
    const user = isolated('bad-enum')
    await seed(user, { title: 'A' })

    const res = await listNotifications(user, {
      limit: 50,
      offset: 0,
      status: 'not-a-status',
      type: 'not-a-type',
      priority: 'not-a-priority',
    })
    expect(res.total).toBe(1)
    expect(res.notifications).toHaveLength(1)
  })
})

// ============================================================================
// user_id 隔离
// ============================================================================

describe('user_id 隔离', () => {
  it('B 用户看不到 A 用户的通知（列表与 total 都被隔离）', async () => {
    const a = isolated('iso-a')
    const b = isolated('iso-b')
    const a1 = await seed(a, { title: 'A 的 1' })
    await seed(a, { title: 'A 的 2' })
    const b1 = await seed(b, { title: 'B 的 1' })

    const listB = await listNotifications(b, { limit: 100, offset: 0 })
    expect(listB.total).toBe(1)
    expect(listB.notifications.map((n) => n.id)).toEqual([b1.id])
    expect(listB.notifications.some((n) => n.id === a1.id)).toBe(false)
    expect(listB.notifications.every((n) => n.user_id === b)).toBe(true)
  })

  it('A 用户的列表里不出现 B 用户的通知', async () => {
    const a = isolated('iso2-a')
    const b = isolated('iso2-b')
    await seed(a, { title: 'A 的' })
    await seed(b, { title: 'B 的' })

    const listA = await listNotifications(a, { limit: 100, offset: 0 })
    expect(listA.total).toBe(1)
    expect(listA.notifications[0].title).toBe('A 的')
    expect(listA.notifications[0].user_id).toBe(a)
  })

  it('getNotification 传别人的 id → null（防越权）', async () => {
    const a = isolated('iso3-a')
    const b = isolated('iso3-b')
    const created = await seed(a, { title: '私密' })

    expect(await getNotification(created.id, a)).not.toBeNull()
    expect(await getNotification(created.id, b)).toBeNull()
  })

  it('getNotificationStats 只统计本人（他人数据不计入）', async () => {
    const a = isolated('iso4-a')
    const b = isolated('iso4-b')
    await seed(a, { title: 'A1' })
    await seed(a, { title: 'A2' })
    await seed(b, { title: 'B1' })

    const statsA = await getNotificationStats(a)
    expect(statsA.total).toBe(2)
    expect(statsA.unread).toBe(2)
  })
})

// ============================================================================
// updateNotification 边界
// ============================================================================

describe('updateNotification 边界', () => {
  it('空 updates {} → 返回原记录且不改动任何字段', async () => {
    const user = isolated('upd-empty')
    const created = await seed(user, { title: '原标题', content: '原内容' })

    const updated = await updateNotification(created.id, user, {})
    expect(updated).not.toBeNull()
    expect(updated!.title).toBe('原标题')
    expect(updated!.content).toBe('原内容')
    expect(updated!.status).toBe(NotificationStatus.UNREAD)
    expect(updated!.updated_at).toBe(created.updated_at)
  })

  it('updates 里字段类型非法（title 为数字）→ 等价于无可更新字段，不改动', async () => {
    const user = isolated('upd-badtype')
    const created = await seed(user, { title: '原标题' })

    const updated = await updateNotification(created.id, user, {
      title: 123 as unknown as string,
    })
    expect(updated).not.toBeNull()
    expect(updated!.title).toBe('原标题')
    expect(updated!.updated_at).toBe(created.updated_at)
  })

  it('updates 里 status 非法 → 等价于无可更新字段，不改动', async () => {
    const user = isolated('upd-badstatus')
    const created = await seed(user, { title: '原标题' })

    const updated = await updateNotification(created.id, user, { status: 'not-a-status' })
    expect(updated).not.toBeNull()
    expect(updated!.status).toBe(NotificationStatus.UNREAD)
    expect(updated!.updated_at).toBe(created.updated_at)
  })

  it('status=read → 自动写入 read_at', async () => {
    const user = isolated('upd-read')
    const created = await seed(user, { title: '待读' })
    expect(created.read_at).toBeUndefined()

    const updated = await updateNotification(created.id, user, { status: NotificationStatus.READ })
    expect(updated!.status).toBe(NotificationStatus.READ)
    expect(updated!.read_at).toBeTruthy()
    expect(new Date(updated!.read_at!).getTime()).toBeGreaterThan(0)
  })

  it('status=read 重复执行 → read_at 被刷新（仍是 read）', async () => {
    const user = isolated('upd-read2')
    const created = await seed(user, { title: '待读' })

    const first = await updateNotification(created.id, user, { status: NotificationStatus.READ })
    await new Promise((r) => setTimeout(r, 5))
    const second = await updateNotification(created.id, user, { status: NotificationStatus.READ })

    expect(second!.status).toBe(NotificationStatus.READ)
    expect(second!.read_at).toBeTruthy()
    expect(new Date(second!.read_at!).getTime()).toBeGreaterThanOrEqual(
      new Date(first!.read_at!).getTime()
    )
  })

  it('status=unread 时 read_at 不会被写入（未读记录没有 read_at）', async () => {
    const user = isolated('upd-unread')
    const created = await seed(user, { title: '未读' })

    const updated = await updateNotification(created.id, user, {
      status: NotificationStatus.UNREAD,
    })
    expect(updated!.status).toBe(NotificationStatus.UNREAD)
    expect(updated!.read_at).toBeUndefined()
  })

  it('status=archived 时不写 read_at', async () => {
    const user = isolated('upd-archived')
    const created = await seed(user, { title: '归档' })

    const updated = await updateNotification(created.id, user, {
      status: NotificationStatus.ARCHIVED,
    })
    expect(updated!.status).toBe(NotificationStatus.ARCHIVED)
    expect(updated!.read_at).toBeUndefined()
  })

  it('status=unread 作用于「已读」记录时：status 变回 unread 且 read_at 被清空', async () => {
    // R300-A 修复：单条 update 必须与批量层 bulkMarkNotifications 语义对齐 ——
    // unread / archived 一律 read_at = NULL（不再是已读态，不留陈旧值）。
    const user = isolated('upd-unread-stale')
    const created = await seed(user, { title: '来回切换' })

    const read = await updateNotification(created.id, user, { status: NotificationStatus.READ })
    expect(read!.read_at).toBeTruthy()

    const back = await updateNotification(created.id, user, { status: NotificationStatus.UNREAD })
    expect(back!.status).toBe(NotificationStatus.UNREAD)
    expect(back!.read_at).toBeUndefined()
  })

  it('status=archived 作用于「已读」记录时：read_at 被清空', async () => {
    const user = isolated('upd-archived-stale')
    const created = await seed(user, { title: '读过再归档' })

    const read = await updateNotification(created.id, user, { status: NotificationStatus.READ })
    expect(read!.read_at).toBeTruthy()

    const archived = await updateNotification(created.id, user, {
      status: NotificationStatus.ARCHIVED,
    })
    expect(archived!.status).toBe(NotificationStatus.ARCHIVED)
    expect(archived!.read_at).toBeUndefined()
  })

  it('单条 update 与批量 update 的 read_at 语义一致（unread/archived 均清空）', async () => {
    // 同一份语义，两条路径必须给出相同结果 —— 层间一致性回归钉子。
    const user = isolated('upd-vs-bulk')
    const single = await seed(user, { title: '单条' })
    const bulk = await seed(user, { title: '批量' })

    await updateNotification(single.id, user, { status: NotificationStatus.READ })
    await bulkMarkNotifications([bulk.id], user, NotificationStatus.READ)

    const singleAfter = await updateNotification(single.id, user, {
      status: NotificationStatus.UNREAD,
    })
    const bulkAfter = await bulkMarkNotifications([bulk.id], user, NotificationStatus.UNREAD)
    expect(bulkAfter).toBe(1)

    expect(singleAfter!.status).toBe(NotificationStatus.UNREAD)
    expect(singleAfter!.read_at).toBeUndefined()

    const bulkLoaded = await getNotification(bulk.id, user)
    expect(bulkLoaded!.read_at).toBeUndefined()
  })

  it('metadata 显式置 null → 落库为 null，读出为 {}', async () => {
    const user = isolated('upd-metadata-null')
    const created = await seed(user, { title: 'x', metadata: { a: 1 } })

    const updated = await updateNotification(created.id, user, { metadata: null })
    expect(updated).not.toBeNull()
    expect(updated!.metadata).toEqual({})
  })

  it('metadata 传数组 → 落库 null（不抛错）', async () => {
    const user = isolated('upd-metadata-array')
    const created = await seed(user, { title: 'x' })

    const updated = await updateNotification(created.id, user, {
      metadata: [1, 2] as unknown as Record<string, unknown>,
    })
    expect(updated).not.toBeNull()
    expect(updated!.metadata).toEqual({})
  })

  it('跨用户更新 → 返回 null 且原记录不变（防越权）', async () => {
    const a = isolated('upd-cross-a')
    const b = isolated('upd-cross-b')
    const created = await seed(a, { title: '原标题' })

    const updated = await updateNotification(created.id, b, { title: '越权改写' })
    expect(updated).toBeNull()

    const still = await getNotification(created.id, a)
    expect(still!.title).toBe('原标题')
  })

  it('记录不存在 → 返回 null', async () => {
    const user = isolated('upd-missing')
    expect(await updateNotification('does-not-exist', user, { title: 'x' })).toBeNull()
  })
})

// ============================================================================
// deleteNotification 边界
// ============================================================================

describe('deleteNotification 边界', () => {
  it('删除别人的通知 → 返回 false 且记录仍在（防越权）', async () => {
    const a = isolated('del-a')
    const b = isolated('del-b')
    const created = await seed(a, { title: 'A 的通知' })

    const deleted = await deleteNotification(created.id, b)
    expect(deleted).toBe(false)

    const still = await getNotification(created.id, a)
    expect(still).not.toBeNull()
    expect(still!.title).toBe('A 的通知')
  })

  it('删除自己的通知 → 返回 true 且记录消失', async () => {
    const user = isolated('del-own')
    const created = await seed(user, { title: '待删' })

    expect(await deleteNotification(created.id, user)).toBe(true)
    expect(await getNotification(created.id, user)).toBeNull()
  })

  it('删除不存在的 id → 返回 false', async () => {
    const user = isolated('del-missing')
    expect(await deleteNotification('does-not-exist', user)).toBe(false)
  })

  it('空 id / 空 userId → 返回 false 且不查库', async () => {
    const user = isolated('del-empty')
    const created = await seed(user, { title: '还在' })

    expect(await deleteNotification('', user)).toBe(false)
    expect(await deleteNotification(created.id, '')).toBe(false)
    expect(await getNotification(created.id, user)).not.toBeNull()
  })
})

// ============================================================================
// markNotificationRead 边界
// ============================================================================

describe('markNotificationRead 边界', () => {
  it('对已读记录调用 → 返回 false（不重复改写 read_at）', async () => {
    const user = isolated('read-twice')
    const created = await seed(user, { title: '待读' })

    expect(await markNotificationRead(created.id, user)).toBe(true)
    const afterFirst = await getNotification(created.id, user)
    expect(afterFirst!.status).toBe(NotificationStatus.READ)

    expect(await markNotificationRead(created.id, user)).toBe(false)

    const afterSecond = await getNotification(created.id, user)
    expect(afterSecond!.status).toBe(NotificationStatus.READ)
    expect(afterSecond!.read_at).toBe(afterFirst!.read_at)
  })

  it('对已 archived 的记录调用 → 返回 true 并被改写成 read（显式钉死的语义，见 R300-A 报告 A-3 论证）', async () => {
    // R300-A 结论：**不改生产代码**。理由（详见报告 §A-3）：
    // `status` 是单列互斥状态（unread / read / archived），archived 不是锁而是过滤类别。
    // 用户显式执行「标记已读」时，唯一能表达「已读」的状态就是 read；
    // 且批量层 bulkMarkNotifications(ids, user, READ) 同样会把 archived 行改成 read，
    // 单条路径若排除 archived 反而会造成层间语义漂移。
    const user = isolated('read-archived')
    const created = await seed(user, { title: '已归档' })
    await updateNotification(created.id, user, { status: NotificationStatus.ARCHIVED })

    const result = await markNotificationRead(created.id, user)
    const after = await getNotification(created.id, user)

    expect(result).toBe(true)
    expect(after!.status).toBe(NotificationStatus.READ)
    expect(after!.read_at).toBeTruthy()
  })

  it('archived → read 的语义与批量层 bulkMarkNotifications(READ) 一致', async () => {
    // 层间一致性钉子：单条与批量对 archived 行的处理必须一致。
    const user = isolated('read-archived-bulk')
    const single = await seed(user, { title: '单条归档' })
    const bulk = await seed(user, { title: '批量归档' })

    await updateNotification(single.id, user, { status: NotificationStatus.ARCHIVED })
    await updateNotification(bulk.id, user, { status: NotificationStatus.ARCHIVED })

    expect(await markNotificationRead(single.id, user)).toBe(true)
    expect(await bulkMarkNotifications([bulk.id], user, NotificationStatus.READ)).toBe(1)

    const singleAfter = await getNotification(single.id, user)
    const bulkAfter = await getNotification(bulk.id, user)

    expect(singleAfter!.status).toBe(NotificationStatus.READ)
    expect(bulkAfter!.status).toBe(NotificationStatus.READ)
    expect(singleAfter!.read_at).toBeTruthy()
    expect(bulkAfter!.read_at).toBeTruthy()
  })

  it('标记别人的通知 → 返回 false 且状态不变（防越权）', async () => {
    const a = isolated('read-a')
    const b = isolated('read-b')
    const created = await seed(a, { title: 'A 的未读' })

    expect(await markNotificationRead(created.id, b)).toBe(false)

    const still = await getNotification(created.id, a)
    expect(still!.status).toBe(NotificationStatus.UNREAD)
    expect(still!.read_at).toBeUndefined()
  })

  it('不存在的 id → 返回 false', async () => {
    const user = isolated('read-missing')
    expect(await markNotificationRead('does-not-exist', user)).toBe(false)
  })

  it('空 id / 空 userId → 返回 false', async () => {
    const user = isolated('read-empty')
    const created = await seed(user, { title: '还在' })

    expect(await markNotificationRead('', user)).toBe(false)
    expect(await markNotificationRead(created.id, '')).toBe(false)
    expect((await getNotification(created.id, user))!.status).toBe(NotificationStatus.UNREAD)
  })
})

// ============================================================================
// getNotificationStats 边界
// ============================================================================

describe('getNotificationStats 边界', () => {
  it('空 userId → 计数全 0 且分组为空', async () => {
    const stats = await getNotificationStats('')
    expect(stats.total).toBe(0)
    expect(stats.unread).toBe(0)
    expect(stats.by_type).toEqual({})
    expect(stats.by_priority).toEqual({})
  })

  it('该用户没有任何通知 → 计数全 0 且分组为空', async () => {
    const user = isolated('stats-empty')
    const stats = await getNotificationStats(user)
    expect(stats.total).toBe(0)
    expect(stats.unread).toBe(0)
    expect(stats.by_type).toEqual({})
    expect(stats.by_priority).toEqual({})
  })

  it('已读通知不计入 unread，但计入 total', async () => {
    const user = isolated('stats-read')
    const a = await seed(user, { title: 'A' })
    await seed(user, { title: 'B' })
    await markNotificationRead(a.id, user)

    const stats = await getNotificationStats(user)
    expect(stats.total).toBe(2)
    expect(stats.unread).toBe(1)
  })

  it('全部已读 → unread=0、total 不变', async () => {
    const user = isolated('stats-allread')
    const a = await seed(user, { title: 'A' })
    const b = await seed(user, { title: 'B' })
    await markNotificationRead(a.id, user)
    await markNotificationRead(b.id, user)

    const stats = await getNotificationStats(user)
    expect(stats.total).toBe(2)
    expect(stats.unread).toBe(0)
  })

  it('by_type / by_priority 的键是枚举值，计数正确', async () => {
    const user = isolated('stats-groups')
    await seed(user, { type: NotificationType.TASK_ASSIGNED, priority: NotificationPriority.HIGH })
    await seed(user, { type: NotificationType.TASK_ASSIGNED, priority: NotificationPriority.LOW })
    await seed(user, { type: NotificationType.REPORT_READY, priority: NotificationPriority.HIGH })

    const stats = await getNotificationStats(user)
    expect(stats.by_type[NotificationType.TASK_ASSIGNED]).toBe(2)
    expect(stats.by_type[NotificationType.REPORT_READY]).toBe(1)
    expect(stats.by_priority[NotificationPriority.HIGH]).toBe(2)
    expect(stats.by_priority[NotificationPriority.LOW]).toBe(1)
    expect(Object.keys(stats.by_type)).toHaveLength(2)
  })

  it('统计只认自己的通知（他人在别的用户下，不影响本用户计数）', async () => {
    const a = isolated('stats-iso-a')
    const b = isolated('stats-iso-b')
    await seed(a, { title: 'A' })
    await seed(b, { title: 'B1' })
    await seed(b, { title: 'B2' })

    expect((await getNotificationStats(a)).total).toBe(1)
    expect((await getNotificationStats(b)).total).toBe(2)
  })
})
