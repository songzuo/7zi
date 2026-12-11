/**
 * @fileoverview T854 — useNotifications 未覆盖面补测
 * 分工：既有 useNotifications.test.ts 已覆盖基本增删改、快捷类型、
 * max 上限(3)、persist 开关保存、读写错误宽容。本文件聚焦：
 * 默认导出/默认选项、id 与时间戳生成形态、字段默认值与透传、
 * 顺序与 slice 细节、不存在 id 的 no-op、引用/回调稳定性、
 * jsdom 真实 localStorage 的序列化往返与损坏数据、options 覆盖类型 quirk。
 * 存储面：jsdom 真实 localStorage（非 mock），每例 clear。
 * 计时：被测源码无 setTimeout，仅 Date.now()/new Date()/queueMicrotask；
 * 时间戳确定性用例用 fake timers(setSystemTime)+runAllTicks，其余用 Date.now spy。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useNotifications } from '../useNotifications'
import def from '../useNotifications'
import { logger } from '@/lib/logger'

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}))

const KEY = '7zi_notifications'
const errMock = vi.mocked(logger.error)

function seedStored(items: any[]) {
  localStorage.setItem(KEY, JSON.stringify(items))
}
const stored1 = (over: any = {}) => ({
  id: 'stored-1', title: 'Stored', message: 'm', type: 'info',
  priority: 'medium', read: false, createdAt: '2024-01-01T00:00:00.000Z', ...over,
})

describe('T854 useNotifications uncovered surfaces', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
  })
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

  it('default export is the same function as named export', () => {
    expect(def).toBe(useNotifications)
  })

  it('defaults: persist=true (reads storage) when no options passed', async () => {
    seedStored([stored1()])
    const { result } = renderHook(() => useNotifications())
    await waitFor(() => expect(result.current.isLoaded).toBe(true))
    expect(result.current.notifications).toHaveLength(1)
    expect(result.current.notifications[0].id).toBe('stored-1')
  })

  it('exitance shape: exact returned keys', async () => {
    const { result } = renderHook(() => useNotifications({ persist: false }))
    await waitFor(() => expect(result.current.isLoaded).toBe(true))
    expect(Object.keys(result.current).sort()).toEqual(
      ['addNotification','clearAll','deleteNotification','error','info','isLoaded','markAllAsRead','markAsRead','notifications','success','unreadCount','warning'])
  })

  it('defaults type=info priority=medium read=false when omitted', () => {
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => result.current.addNotification({ title: 't', message: 'm' }))
    const n = result.current.notifications[0]
    expect(n.type).toBe('info'); expect(n.priority).toBe('medium'); expect(n.read).toBe(false)
    expect(n.link).toBeUndefined(); expect(n.icon).toBeUndefined()
  })

  it('empty-string type/priority fall back via || (falsy quirk)', () => {
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => result.current.addNotification({ title: 't', message: 'm', type: '' as any, priority: '' as any }))
    expect(result.current.notifications[0].type).toBe('info')
    expect(result.current.notifications[0].priority).toBe('medium')
  })

  it('id determinism with mocked Date.now + Math.random', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1700000000000)
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => result.current.addNotification({ title: 't', message: 'm' }))
    // (0.5).toString(36) === '0.i'; substr(2,9) -> 'i'
    expect(result.current.notifications[0].id).toBe('notif-1700000000000-i')
  })

  it('id shape regex: notif-<digits>-<base36>', () => {
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => result.current.addNotification({ title: 't', message: 'm' }))
    expect(result.current.notifications[0].id).toMatch(/^notif-\d+-[0-9a-z]+$/)
  })

  it('createdAt is a Date close to now (no sleep: bracketed)', () => {
    const before = Date.now()
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => result.current.addNotification({ title: 't', message: 'm' }))
    const after = Date.now()
    const c = result.current.notifications[0].createdAt
    expect(c).toBeInstanceOf(Date)
    expect(c.getTime()).toBeGreaterThanOrEqual(before)
    expect(c.getTime()).toBeLessThanOrEqual(after)
  })

  it('fake-timers setSystemTime pins both id timestamp and createdAt', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2030-05-06T07:08:09.000Z'))
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const { result } = renderHook(() => useNotifications({ persist: false }))
    await act(async () => { vi.runAllTicks() })
    act(() => result.current.addNotification({ title: 't', message: 'm' }))
    const n = result.current.notifications[0]
    expect(n.id).toBe(`notif-${Date.UTC(2030,4,6,7,8,9)}-i`)
    expect(n.createdAt.toISOString()).toBe('2030-05-06T07:08:09.000Z')
  })

  it('multiple adds: two ids distinct under sequential random values', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1000)
    vi.spyOn(Math, 'random').mockReturnValueOnce(0.1).mockReturnValueOnce(0.9)
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => result.current.addNotification({ title: 'a', message: 'a' }))
    act(() => result.current.addNotification({ title: 'b', message: 'b' }))
    const ids = result.current.notifications.map(n => n.id)
    expect(new Set(ids).size).toBe(2)
  })

  it('prepend order: newest first across 3 adds', () => {
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => {
      result.current.addNotification({ title: '1', message: '1' })
      result.current.addNotification({ title: '2', message: '2' })
      result.current.addNotification({ title: '3', message: '3' })
    })
    expect(result.current.notifications.map(n => n.title)).toEqual(['3','2','1'])
  })

  it('default maxNotifications=50: 55 adds -> 50, newest kept, oldest dropped', () => {
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => { for (let i = 0; i < 55; i++) result.current.addNotification({ title: `n${i}`, message: 'm' }) })
    expect(result.current.notifications).toHaveLength(50)
    expect(result.current.notifications[0].title).toBe('n54')
    expect(result.current.notifications[49].title).toBe('n5')
  })

  it('maxNotifications=1 keeps only newest', () => {
    const { result } = renderHook(() => useNotifications({ persist: false, maxNotifications: 1 }))
    act(() => { result.current.addNotification({title:'a',message:'a'}); result.current.addNotification({title:'b',message:'b'}) })
    expect(result.current.notifications.map(n => n.title)).toEqual(['b'])
  })

  it('maxNotifications=0 always slices to empty (slice quirk)', () => {
    const { result } = renderHook(() => useNotifications({ persist: false, maxNotifications: 0 }))
    act(() => result.current.addNotification({ title: 'a', message: 'a' }))
    expect(result.current.notifications).toHaveLength(0)
    expect(result.current.unreadCount).toBe(0)
  })

  it('changing maxNotifications via rerender does NOT truncate until next add', async () => {
    const { result, rerender } = renderHook(({ max }: any) => useNotifications({ persist: false, maxNotifications: max }), { initialProps: { max: 50 } })
    act(() => { for (let i=0;i<3;i++) result.current.addNotification({title:`n${i}`,message:'m'}) })
    rerender({ max: 1 })
    expect(result.current.notifications).toHaveLength(3)
    act(() => result.current.addNotification({ title: 'new', message: 'm' }))
    expect(result.current.notifications.map(n=>n.title)).toEqual(['new'])
  })

  it('markAsRead nonexistent id is a no-op (contents + unread unchanged)', () => {
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => result.current.addNotification({ title: 'a', message: 'a' }))
    const before = result.current.notifications
    act(() => result.current.markAsRead('does-not-exist'))
    expect(result.current.notifications).toEqual(before)
    expect(result.current.unreadCount).toBe(1)
  })

  it('markAsRead already-read id is idempotent', () => {
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => result.current.addNotification({ title: 'a', message: 'a' }))
    const id = result.current.notifications[0].id
    act(() => result.current.markAsRead(id)); act(() => result.current.markAsRead(id))
    expect(result.current.notifications[0].read).toBe(true)
    expect(result.current.unreadCount).toBe(0)
  })

  it('markAsRead preserves other fields and untouched items keep identity', () => {
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => { result.current.addNotification({title:'a',message:'ma',priority:'high'}); result.current.addNotification({title:'b',message:'mb'}) })
    const [bItem, aItem] = result.current.notifications
    act(() => result.current.markAsRead(aItem.id))
    const after = result.current.notifications
    expect(after[1]).toMatchObject({ title:'a', message:'ma', priority:'high', read:true })
    expect(after[1]).not.toBe(aItem)      // changed item is a new object
    expect(after[0]).toBe(bItem)          // untouched item same reference (map passthrough)
  })

  it('deleteNotification nonexistent id no-op; deleting middle keeps order of rest', () => {
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => { ['1','2','3'].forEach(t=>result.current.addNotification({title:t,message:t})) })
    act(() => result.current.deleteNotification('nope'))
    expect(result.current.notifications.map(n=>n.title)).toEqual(['3','2','1'])
    const mid = result.current.notifications[1]
    act(() => result.current.deleteNotification(mid.id))
    expect(result.current.notifications.map(n=>n.title)).toEqual(['3','1'])
  })

  it('deleting a read notification leaves unreadCount unchanged', () => {
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => { result.current.addNotification({title:'a',message:'a'}); result.current.addNotification({title:'b',message:'b'}) })
    act(() => result.current.markAsRead(result.current.notifications[0].id))
    expect(result.current.unreadCount).toBe(1)
    act(() => result.current.deleteNotification(result.current.notifications[0].id))
    expect(result.current.unreadCount).toBe(1)
    expect(result.current.notifications).toHaveLength(1)
  })

  it('markAllAsRead on empty and clearAll on empty are safe no-ops', () => {
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => result.current.markAllAsRead()); act(() => result.current.clearAll())
    expect(result.current.notifications).toEqual([]); expect(result.current.unreadCount).toBe(0)
  })

  it('markAllAsRead preserves fields/order, only flips read', () => {
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => { result.current.success('s','ms'); result.current.error('e','me') })
    act(() => result.current.markAllAsRead())
    expect(result.current.notifications.map(n=>n.title)).toEqual(['e','s'])
    expect(result.current.notifications.every(n=>n.read)).toBe(true)
  })

  it('add after clearAll works fresh', () => {
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => result.current.addNotification({title:'a',message:'a'}))
    act(() => result.current.clearAll())
    act(() => result.current.addNotification({title:'b',message:'b'}))
    expect(result.current.notifications.map(n=>n.title)).toEqual(['b'])
  })

  it('stored read notifications excluded from unread; createdAt revived to Date', async () => {
    seedStored([stored1({id:'r',read:true}), stored1({id:'u',read:false})])
    const { result } = renderHook(() => useNotifications({ persist: true }))
    await waitFor(() => expect(result.current.notifications).toHaveLength(2))
    expect(result.current.unreadCount).toBe(1)
    const c = result.current.notifications[0].createdAt
    expect(c).toBeInstanceOf(Date)
    expect(c.toISOString()).toBe('2024-01-01T00:00:00.000Z')
  })

  it('stored order and extra unknown fields preserved verbatim (spread)', async () => {
    seedStored([stored1({id:'first', extraField:'keep-me'}), stored1({id:'second'})])
    const { result } = renderHook(() => useNotifications({ persist: true }))
    await waitFor(() => expect(result.current.notifications).toHaveLength(2))
    expect(result.current.notifications.map(n=>n.id)).toEqual(['first','second'])
    expect((result.current.notifications[0] as any).extraField).toBe('keep-me')
  })

  it('corrupt JSON in storage: logs error, empty list, isLoaded true', async () => {
    localStorage.setItem(KEY, '{not json!!')
    const { result } = renderHook(() => useNotifications({ persist: true }))
    await waitFor(() => expect(result.current.isLoaded).toBe(true))
    expect(result.current.notifications).toEqual([])
    expect(errMock).toHaveBeenCalledWith('Failed to load notifications', expect.anything())
  })

  it('non-array JSON in storage: parsed.map throws -> caught, logged, empty', async () => {
    localStorage.setItem(KEY, JSON.stringify({ bogus: 1 }))
    const { result } = renderHook(() => useNotifications({ persist: true }))
    await waitFor(() => expect(result.current.isLoaded).toBe(true))
    expect(result.current.notifications).toEqual([])
    expect(errMock).toHaveBeenCalledWith('Failed to load notifications', expect.anything())
  })

  it('empty-string stored value is falsy: no parse, no error, loaded', async () => {
    localStorage.setItem(KEY, '')
    const { result } = renderHook(() => useNotifications({ persist: true }))
    await waitFor(() => expect(result.current.isLoaded).toBe(true))
    expect(result.current.notifications).toEqual([])
    expect(errMock).not.toHaveBeenCalled()
  })

  it('persist=false ignores pre-seeded storage entirely', async () => {
    seedStored([stored1()])
    const { result } = renderHook(() => useNotifications({ persist: false }))
    await waitFor(() => expect(result.current.isLoaded).toBe(true))
    expect(result.current.notifications).toEqual([])
  })

  it('persist=true round-trip: add -> serialized ISO dates in real localStorage -> remount revives', async () => {
    const h1 = renderHook(() => useNotifications({ persist: true }))
    await waitFor(() => expect(h1.result.current.isLoaded).toBe(true))
    act(() => h1.result.current.addNotification({ title:'Persisted', message:'pm', priority:'low' }))
    await waitFor(() => {
      const raw = localStorage.getItem(KEY)
      expect(raw).toContain('Persisted')
      const parsed = JSON.parse(raw!)
      expect(typeof parsed[0].createdAt).toBe('string')
    })
    const id = h1.result.current.notifications[0].id
    h1.unmount()
    const h2 = renderHook(() => useNotifications({ persist: true }))
    await waitFor(() => expect(h2.result.current.notifications).toHaveLength(1))
    expect(h2.result.current.notifications[0].id).toBe(id)
    expect(h2.result.current.notifications[0].createdAt).toBeInstanceOf(Date)
    expect(h2.result.current.unreadCount).toBe(1)
  })

  it('persist=true saves cleared state (empty array) after clearAll', async () => {
    seedStored([stored1()])
    const { result } = renderHook(() => useNotifications({ persist: true }))
    await waitFor(() => expect(result.current.notifications).toHaveLength(1))
    act(() => result.current.clearAll())
    await waitFor(() => expect(localStorage.getItem(KEY)).toBe('[]'))
  })

  it('convenience fns pass through options priority/link/icon, default priority medium', () => {
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => result.current.warning('W','mw', { priority:'high', link:'/x', icon:'alert' }))
    const n = result.current.notifications[0]
    expect(n).toMatchObject({ type:'warning', priority:'high', link:'/x', icon:'alert', read:false })
    act(() => result.current.info('I','mi'))
    expect(result.current.notifications[0].priority).toBe('medium')
    expect(result.current.notifications[0].link).toBeUndefined()
  })

  it('QUIRK: runtime options.type overrides convenience type (spread after type literal)', () => {
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => (result.current.error as any)('E','me', { type:'success' }))
    expect(result.current.notifications[0].type).toBe('success')
  })

  it('callback stability: markAsRead/delete/clear stable across rerenders; addNotification stable when max unchanged', () => {
    const { result, rerender } = renderHook(() => useNotifications({ persist: false }))
    const first = { ...result.current }
    rerender()
    expect(result.current.markAsRead).toBe(first.markAsRead)
    expect(result.current.markAllAsRead).toBe(first.markAllAsRead)
    expect(result.current.deleteNotification).toBe(first.deleteNotification)
    expect(result.current.clearAll).toBe(first.clearAll)
    expect(result.current.addNotification).toBe(first.addNotification)
    expect(result.current.success).toBe(first.success)
  })

  it('addNotification identity changes when maxNotifications changes; success follows', () => {
    const { result, rerender } = renderHook(({max}:any)=>useNotifications({persist:false,maxNotifications:max}), { initialProps:{max:50} })
    const a1 = result.current.addNotification, s1 = result.current.success
    rerender({ max: 7 })
    expect(result.current.addNotification).not.toBe(a1)
    expect(result.current.success).not.toBe(s1)
    const a2 = result.current.addNotification
    rerender({ max: 7 })
    expect(result.current.addNotification).toBe(a2)
  })

  it('empty title/message strings preserved as-is', () => {
    const { result } = renderHook(() => useNotifications({ persist: false }))
    act(() => result.current.addNotification({ title:'', message:'' }))
    expect(result.current.notifications[0]).toMatchObject({ title:'', message:'' })
  })

  it('write-error path: setItem throwing is caught/logged, state still updates', async () => {
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('quota') })
    const { result } = renderHook(() => useNotifications({ persist: true }))
    await waitFor(() => expect(result.current.isLoaded).toBe(true))
    act(() => result.current.addNotification({ title:'x', message:'x' }))
    expect(result.current.notifications).toHaveLength(1)
    await waitFor(() => expect(errMock).toHaveBeenCalledWith('Failed to save notifications', expect.anything()))
    spy.mockRestore()
  })
})
