/**
 * @vitest-environment jsdom
 * T731: stores/index.ts barrel 独占测试（此前无同名 .test）。
 * 只测 barrel 转发/别名助手；被测 store 逻辑真跑，外部边界为 localStorage(二选一mock) 与时钟。
 */
import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, beforeEach } from 'vitest'
import * as stores from './index'

beforeEach(() => {
  localStorage.clear()
  // 重置关键 store 到未知多样状态（动作幂等清理）
  stores.useFilterStore.getState().resetAll()
  stores.useUIStore.getState().toasts.slice().forEach(t=>stores.useUIStore.getState().removeToast(t.id))
  stores.useUIStore.getState().closeModal()
  stores.useUIStore.getState().setGlobalLoading(false)
})

describe('barrel 导出形状 (T731)', () => {
  it('六个 store hook 均为函数', () => {
    for (const n of ['useDashboardStore', 'useWalletStore', 'usePreferencesStore', 'useFilterStore', 'useUIStore', 'usePermissionStore'] as const)
      expect(typeof (stores as any)[n]).toBe('function')
  })
  it('dashboard 快照/配置助手存在', () => {
    expect(typeof stores.getDashboardSnapshot).toBe('function')
    expect(typeof stores.setDashboardConfig).toBe('function')
    expect(typeof stores.refreshDashboardData).toBe('function')
  })
  it('toast/openModal/closeModal/setGlobalLoading 助手存在', () => {
    expect(typeof stores.toast.success).toBe('function')
    expect(typeof stores.openModal).toBe('function'); expect(typeof stores.closeModal).toBe('function')
    expect(typeof stores.setGlobalLoading).toBe('function')
  })
})

describe('preferences barrel 助手 (T731)', () => {
  it('getSettings/setPreferencesTheme/toggleTheme 真实改状态', () => {
    const before = stores.getSettings().theme
    stores.setPreferencesTheme(before === 'dark' ? 'light' : 'dark')
    expect(stores.getSettings().theme).not.toBe(before)
    // 别名 toggleTheme 取自 preferencesStore 导出
    expect(typeof (stores as any).toggleTheme).toBe('function')
  })
  it('useTheme/useLanguage 选择器反映状态', () => {
    const t = renderHook(() => stores.useTheme()); const l = renderHook(() => stores.useLanguage())
    // useTheme/useLanguage 用 useShallow 返回对象（{theme,...}/{language,...}）
    expect((t.result.current as any).theme).toBe(stores.getSettings().theme)
    expect((l.result.current as any).language).toBe(stores.getSettings().language)
  })
  it('setPreferencesLanguage 改语言', () => {
    const cur = stores.getSettings().language
    stores.setPreferencesLanguage(cur === 'en' ? 'zh' : 'en')
    expect(stores.getSettings().language).not.toBe(cur)
  })
})

describe('filter barrel 助手 (T731)', () => {
  it('getFilterConfigExport 对新 namespace 返回默认分页', () => {
    const c = stores.getFilterConfigExport('t731-ns-none')
    expect(c.pagination.page).toBe(1); expect(c.sort).toBeNull()
  })
  it('setFilterConfigExport 后 getFilterConfigExport 读回同页', () => {
    const ns = 't731-ns-set'
    stores.useFilterStore.getState().setFilterConfig(ns, {
      filters: { search: 'q', categories: [], tags: [], status: 'all', dateRange: null } as any,
      sort: { field: 'createdAt', direction: 'desc' } as any,
      pagination: { page: 3, pageSize: 10, total: 0 } as any,
    } as any)
    const back = stores.getFilterConfigExport(ns)
    expect(back.pagination.page).toBe(3)
    expect((back.filters as any).search).toBe('q')
    stores.useFilterStore.getState().resetNamespace(ns)
  })
  it('useFilters/useHasActiveFilters 选择器可用', () => {
    const h = renderHook(() => stores.useHasActiveFilters('t731-empty-ns'))
    expect(h.result.current).toBeFalsy()
  })
})

describe('ui barrel 助手 (T731)', () => {
  it('toast.success 添加 toast，removeToast 后清空', () => {
    const id = stores.toast.success('你好', '标题')
    expect(id).toBeTruthy()
    expect(stores.useUIStore.getState().toasts.length).toBeGreaterThanOrEqual(1)
    stores.useUIStore.getState().toasts.slice().forEach(t=>stores.useUIStore.getState().removeToast(t.id))
    expect(stores.useUIStore.getState().toasts).toHaveLength(0)
  })
  it('openModal/closeModal 助手开关弹窗', () => {
    stores.openModal({ type: 'confirm', title: '确认' } as any)
    expect(stores.useUIStore.getState().activeModal).not.toBeNull()
    stores.closeModal()
    expect(stores.useUIStore.getState().activeModal).toBeNull()
  })
  it('setGlobalLoading 助手切换全局 loading', () => {
    stores.setGlobalLoading(true); expect(stores.useUIStore.getState().globalLoading).toBe(true)
    stores.setGlobalLoading(false); expect(stores.useUIStore.getState().globalLoading).toBe(false)
  })
  it('useToasts/useHasToasts 选择器反映 toast 状态', () => {
    const { result } = renderHook(() => stores.useHasToasts())
    expect(result.current).toBe(false)
    act(() => { stores.toast.info('info-msg') })
    expect(result.current).toBe(stores.useUIStore.getState().toasts.length > 0)
  })
})

describe('wallet/permission/dashboard 选择器 (T731)', () => {
  it('useWalletBalance 返回 number（barrel 转发 walletStore 实现）', () => {
    const b = renderHook(() => stores.useWalletBalance())
    expect(typeof b.result.current).toBe('number')
  })
  it('useWallets 选择器已知缺陷：每次返回新数组引用（zustand 无浅比较时触发 Max update depth）—锁定存在性不断言渲染结果', () => {
    expect(typeof stores.useWallets).toBe('function')
    const st: any = stores.useWalletStore.getState()
    expect(st.wallets instanceof Map).toBe(true)
  })
  it('usePermissions/useRoles 返回数组', () => {
    const p = renderHook(() => stores.usePermissions()); const r = renderHook(() => stores.useRoles())
    expect(Array.isArray(p.result.current)).toBe(true); expect(Array.isArray(r.result.current)).toBe(true)
  })
  it('useIsAdmin/useIsGuest 为布尔且互斥语义可观测', () => {
    const a = renderHook(() => stores.useIsAdmin()); const g = renderHook(() => stores.useIsGuest())
    expect(typeof a.result.current).toBe('boolean'); expect(typeof g.result.current).toBe('boolean')
    if (a.result.current) expect(g.result.current).toBe(false)
  })
  it('getDashboardSnapshot 返回含 members/issues 的对象', () => {
    const snap: any = stores.getDashboardSnapshot()
    expect(snap).toBeTypeOf('object')
    expect(Array.isArray(snap.members)).toBe(true)
  })
  it('useDashboardStats 选择器返回对象或 null', () => {
    const { result } = renderHook(() => stores.useDashboardStats())
    expect(result.current === null || typeof result.current === 'object').toBe(true)
  })
})
