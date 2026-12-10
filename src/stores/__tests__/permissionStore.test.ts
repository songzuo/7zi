/**
 * T716 - permissionStore 单元测试
 *
 * 被测：src/stores/permissionStore.ts（zustand + persist middleware）
 *
 * 覆盖要点：
 *  - 初始状态与基础 setter（permissions / roles / userId）
 *  - legacy -> 新权限枚举映射、已枚举权限直通、非法权限丢弃、归一化不去重（真实语义）
 *  - initializeFromAuth / initializeFromAuthData（角色对象/字符串/默认 GUEST/缺失 user）
 *  - hasPermission / hasAnyPermission / hasAllPermissions 三个分支
 *  - hasRole / hasAnyRole / hasAllRoles、isAdmin / isManagerOrAdmin / isMemberOrHigher / isGuest
 *  - getContext（有/无 userId）
 *  - loading / error / reset
 *  - persist 写入键名与 partialize 白名单、rehydrate 还原
 *
 * 仅 mock 外部边界（localStorage 清空），被测逻辑全部真实执行。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { Permission, Role } from '@/lib/permissions/types'
import {
  usePermissionStore,
  usePermissions,
  useRoles,
  useUserId,
  usePermissionLoading,
  usePermissionError,
  usePermissionInitialized,
  useIsAdmin,
  useIsManagerOrAdmin,
  useIsMemberOrHigher,
  useIsGuest,
  usePermissionActions,
  usePermissionHelpers,
} from '@/stores/permissionStore'

const STORAGE_KEY = 'permission-storage'

/** 读取 store 当前状态（非 hook） */
const state = () => usePermissionStore.getState()

/** 构造 persist 落到 localStorage 的载荷格式 */
const persistedPayload = (partial: Record<string, unknown>) =>
  JSON.stringify({ state: partial, version: 0 })

beforeEach(() => {
  localStorage.clear()
  usePermissionStore.setState({
    userId: null,
    permissions: [],
    roles: [],
    customPermissions: null,
    loading: false,
    error: null,
    initialized: false,
  })
})

describe('permissionStore 初始状态与基础 setter', () => {
  it('初始状态全部为默认值', () => {
    const s = state()
    expect(s.userId).toBeNull()
    expect(s.permissions).toEqual([])
    expect(s.roles).toEqual([])
    expect(s.customPermissions).toBeNull()
    expect(s.loading).toBe(false)
    expect(s.error).toBeNull()
    expect(s.initialized).toBe(false)
  })

  it('setPermissions 整体替换权限数组', () => {
    state().setPermissions([Permission.USER_READ, Permission.TASK_CREATE])
    expect(state().permissions).toEqual([Permission.USER_READ, Permission.TASK_CREATE])
  })

  it('addPermission 追加权限', () => {
    state().addPermission(Permission.USER_READ)
    state().addPermission(Permission.TASK_CREATE)
    expect(state().permissions).toEqual([Permission.USER_READ, Permission.TASK_CREATE])
  })

  it('addPermission 对重复权限去重', () => {
    state().addPermission(Permission.USER_READ)
    state().addPermission(Permission.USER_READ)
    expect(state().permissions).toEqual([Permission.USER_READ])
  })

  it('removePermission 移除指定权限并保留其它权限', () => {
    state().setPermissions([Permission.USER_READ, Permission.TASK_CREATE])
    state().removePermission(Permission.USER_READ)
    expect(state().permissions).toEqual([Permission.TASK_CREATE])
  })

  it('removePermission 移除不存在的权限为空操作', () => {
    state().setPermissions([Permission.USER_READ])
    state().removePermission(Permission.SYSTEM_MANAGE)
    expect(state().permissions).toEqual([Permission.USER_READ])
  })

  it('clearPermissions 清空权限但不影响角色', () => {
    state().setPermissions([Permission.USER_READ])
    state().setRoles([Role.MEMBER])
    state().clearPermissions()
    expect(state().permissions).toEqual([])
    expect(state().roles).toEqual([Role.MEMBER])
  })

  it('setRoles 整体替换角色数组', () => {
    state().setRoles([Role.ADMIN, Role.MEMBER])
    expect(state().roles).toEqual([Role.ADMIN, Role.MEMBER])
  })

  it('addRole 追加角色且对重复角色去重', () => {
    state().addRole(Role.MANAGER)
    state().addRole(Role.MANAGER)
    state().addRole(Role.MEMBER)
    expect(state().roles).toEqual([Role.MANAGER, Role.MEMBER])
  })

  it('removeRole 移除指定角色', () => {
    state().setRoles([Role.ADMIN, Role.MEMBER])
    state().removeRole(Role.ADMIN)
    expect(state().roles).toEqual([Role.MEMBER])
  })

  it('clearRoles 清空角色但不影响权限', () => {
    state().setRoles([Role.ADMIN])
    state().setPermissions([Permission.USER_READ])
    state().clearRoles()
    expect(state().roles).toEqual([])
    expect(state().permissions).toEqual([Permission.USER_READ])
  })

  it('setUserId 设置与清空用户 ID', () => {
    state().setUserId('user-1')
    expect(state().userId).toBe('user-1')
    state().setUserId(null)
    expect(state().userId).toBeNull()
  })
})

describe('permissionStore initializeFromAuth', () => {
  it('写入 userId / permissions / roles 并置 initialized', () => {
    state().initializeFromAuth({
      userId: 'user-42',
      permissions: [Permission.USER_READ],
      roles: [Role.MANAGER],
    })
    const s = state()
    expect(s.userId).toBe('user-42')
    expect(s.permissions).toEqual([Permission.USER_READ])
    expect(s.roles).toEqual([Role.MANAGER])
    expect(s.initialized).toBe(true)
    expect(s.loading).toBe(false)
    expect(s.error).toBeNull()
  })

  it('customPermissions 为空数组时保留为空数组（空数组为 truthy，真实语义）', () => {
    state().initializeFromAuth({
      userId: 'u',
      permissions: [],
      roles: [],
      customPermissions: [],
    })
    expect(state().customPermissions).toEqual([])
  })

  it('customPermissions 缺省时归一为 null', () => {
    state().initializeFromAuth({
      userId: 'u',
      permissions: [],
      roles: [],
    })
    expect(state().customPermissions).toBeNull()
  })

  it('customPermissions 有值时原样保留（含原始字符串）', () => {
    state().initializeFromAuth({
      userId: 'u',
      permissions: [],
      roles: [],
      customPermissions: [Permission.USER_READ, 'custom:raw'],
    })
    expect(state().customPermissions).toEqual([Permission.USER_READ, 'custom:raw'])
  })

  it('初始化会清除既有错误并结束 loading', () => {
    state().setError('boom')
    state().setLoading(true)
    state().initializeFromAuth({ userId: 'u', permissions: [], roles: [] })
    expect(state().error).toBeNull()
    expect(state().loading).toBe(false)
  })
})

describe('permissionStore initializeFromAuthData 权限归一化', () => {
  it('legacy 权限串映射到新权限枚举', () => {
    state().initializeFromAuthData({
      user: { id: 'u1', permissions: ['read:profile', 'write:tasks', 'access:logs'] },
    })
    expect(state().permissions).toEqual([
      Permission.USER_READ,
      Permission.TASK_CREATE,
      Permission.LOGS_READ,
    ])
  })

  it('完整 legacy 映射表逐项生效', () => {
    const pairs: Array<[string, Permission]> = [
      ['read:profile', Permission.USER_READ],
      ['write:users', Permission.USER_CREATE],
      ['delete:users', Permission.USER_DELETE],
      ['manage:team', Permission.TEAM_MANAGE],
      ['read:tasks', Permission.TASK_READ],
      ['write:tasks', Permission.TASK_CREATE],
      ['update:tasks', Permission.TASK_UPDATE],
      ['delete:tasks', Permission.TASK_DELETE],
      ['access:reports', Permission.REPORTS_VIEW],
      ['manage:system', Permission.SYSTEM_MANAGE],
      ['access:logs', Permission.LOGS_READ],
    ]
    state().initializeFromAuthData({
      user: { id: 'u1', permissions: pairs.map(p => p[0]) },
    })
    expect(state().permissions).toEqual(pairs.map(p => p[1]))
  })

  it('已是新枚举值的权限原样直通', () => {
    state().initializeFromAuthData({
      user: { id: 'u1', permissions: [Permission.WALLET_TRANSFER, Permission.SETTINGS_MANAGE] },
    })
    expect(state().permissions).toEqual([Permission.WALLET_TRANSFER, Permission.SETTINGS_MANAGE])
  })

  it('非法或未知权限被丢弃', () => {
    state().initializeFromAuthData({
      user: { id: 'u1', permissions: ['not:a:permission', '', 'read:profile'] },
    })
    expect(state().permissions).toEqual([Permission.USER_READ])
  })

  it('legacy 与新枚举混排时按各自规则处理', () => {
    state().initializeFromAuthData({
      user: { id: 'u1', permissions: ['read:profile', Permission.TASK_READ, 'bogus'] },
    })
    expect(state().permissions).toEqual([Permission.USER_READ, Permission.TASK_READ])
  })

  it('legacy 与其等价新枚举同时出现时保留重复项（归一化不去重，真实语义）', () => {
    state().initializeFromAuthData({
      user: { id: 'u1', permissions: ['read:profile', Permission.USER_READ] },
    })
    expect(state().permissions).toEqual([Permission.USER_READ, Permission.USER_READ])
  })

  it('customPermissions 同样走归一化', () => {
    state().initializeFromAuthData({
      user: { id: 'u1', permissions: [], customPermissions: ['read:profile', 'bogus'] },
    })
    expect(state().customPermissions).toEqual([Permission.USER_READ])
  })

  it('customPermissions 缺省时为 null', () => {
    state().initializeFromAuthData({ user: { id: 'u1', permissions: [] } })
    expect(state().customPermissions).toBeNull()
  })
})

describe('permissionStore initializeFromAuthData 角色归一化', () => {
  it('roles 为字符串数组时直接使用', () => {
    state().initializeFromAuthData({ user: { id: 'u1', roles: [Role.ADMIN] } })
    expect(state().roles).toEqual([Role.ADMIN])
  })

  it('roles 为对象数组时取其 id', () => {
    state().initializeFromAuthData({ user: { id: 'u1', roles: [{ id: Role.MANAGER }] } })
    expect(state().roles).toEqual([Role.MANAGER])
  })

  it('roles 为空数组时回退到单数 role 字段', () => {
    state().initializeFromAuthData({ user: { id: 'u1', roles: [], role: Role.MEMBER } })
    expect(state().roles).toEqual([Role.MEMBER])
  })

  it('既无 roles 也无 role 时默认 GUEST', () => {
    state().initializeFromAuthData({ user: { id: 'u1' } })
    expect(state().roles).toEqual([Role.GUEST])
  })

  it('roles 非空时忽略单数 role 字段', () => {
    state().initializeFromAuthData({
      user: { id: 'u1', roles: [Role.ADMIN], role: Role.GUEST },
    })
    expect(state().roles).toEqual([Role.ADMIN])
  })

  it('写入 userId 并置 initialized=true / loading=false / error=null', () => {
    state().setError('old')
    state().initializeFromAuthData({ user: { id: 'u-7', permissions: ['read:profile'] } })
    const s = state()
    expect(s.userId).toBe('u-7')
    expect(s.initialized).toBe(true)
    expect(s.loading).toBe(false)
    expect(s.error).toBeNull()
  })

  it('缺少 user 数据时报错并保持未初始化', () => {
    state().initializeFromAuthData({ user: undefined as unknown as { id: string } })
    expect(state().error).toBe('User data is missing')
    expect(state().initialized).toBe(false)
  })
})

describe('permissionStore 权限判定', () => {
  it('hasPermission 对普通权限命中返回 true', () => {
    state().setPermissions([Permission.USER_READ])
    expect(state().hasPermission(Permission.USER_READ)).toBe(true)
  })

  it('hasPermission 未授予返回 false', () => {
    state().setPermissions([Permission.USER_READ])
    expect(state().hasPermission(Permission.SYSTEM_MANAGE)).toBe(false)
  })

  it('hasPermission 对 customPermissions 中的权限返回 true', () => {
    state().initializeFromAuth({
      userId: 'u',
      permissions: [],
      roles: [],
      customPermissions: [Permission.TASK_BATCH],
    })
    expect(state().hasPermission(Permission.TASK_BATCH)).toBe(true)
  })

  it('hasPermission 在 customPermissions 为 null 时返回 false', () => {
    state().setPermissions([])
    expect(state().hasPermission(Permission.TASK_BATCH)).toBe(false)
  })

  it('hasAnyPermission 命中任一即 true', () => {
    state().setPermissions([Permission.TASK_READ])
    expect(state().hasAnyPermission([Permission.USER_READ, Permission.TASK_READ])).toBe(true)
  })

  it('hasAnyPermission 全不命中返回 false', () => {
    state().setPermissions([Permission.TASK_READ])
    expect(state().hasAnyPermission([Permission.USER_READ, Permission.USER_DELETE])).toBe(false)
  })

  it('hasAnyPermission 空数组返回 false', () => {
    state().setPermissions([Permission.TASK_READ])
    expect(state().hasAnyPermission([])).toBe(false)
  })

  it('hasAnyPermission 也能命中 customPermissions', () => {
    state().initializeFromAuth({
      userId: 'u',
      permissions: [],
      roles: [],
      customPermissions: [Permission.TASK_BATCH],
    })
    expect(state().hasAnyPermission([Permission.TASK_BATCH])).toBe(true)
  })

  it('hasAllPermissions 全部命中返回 true', () => {
    state().setPermissions([Permission.TASK_READ, Permission.TASK_CREATE])
    expect(state().hasAllPermissions([Permission.TASK_READ, Permission.TASK_CREATE])).toBe(true)
  })

  it('hasAllPermissions 缺一个返回 false', () => {
    state().setPermissions([Permission.TASK_READ])
    expect(state().hasAllPermissions([Permission.TASK_READ, Permission.TASK_DELETE])).toBe(false)
  })

  it('hasAllPermissions 空数组返回 true（every 语义）', () => {
    expect(state().hasAllPermissions([])).toBe(true)
  })

  it('hasAllPermissions 混合普通权限与 customPermissions 时同样成立', () => {
    state().initializeFromAuth({
      userId: 'u',
      permissions: [Permission.TASK_READ],
      roles: [],
      customPermissions: [Permission.TASK_BATCH],
    })
    expect(state().hasAllPermissions([Permission.TASK_READ, Permission.TASK_BATCH])).toBe(true)
  })
})

describe('permissionStore 角色判定', () => {
  it('hasRole 命中返回 true，未命中返回 false', () => {
    state().setRoles([Role.ADMIN])
    expect(state().hasRole(Role.ADMIN)).toBe(true)
    expect(state().hasRole(Role.GUEST)).toBe(false)
  })

  it('hasAnyRole 命中任一即 true，全不命中为 false', () => {
    state().setRoles([Role.MEMBER])
    expect(state().hasAnyRole([Role.ADMIN, Role.MEMBER])).toBe(true)
    expect(state().hasAnyRole([Role.ADMIN, Role.MANAGER])).toBe(false)
  })

  it('hasAnyRole 空数组返回 false', () => {
    state().setRoles([Role.MEMBER])
    expect(state().hasAnyRole([])).toBe(false)
  })

  it('hasAllRoles 全部命中返回 true，缺一为 false', () => {
    state().setRoles([Role.ADMIN, Role.MANAGER])
    expect(state().hasAllRoles([Role.ADMIN, Role.MANAGER])).toBe(true)
    expect(state().hasAllRoles([Role.ADMIN, Role.MEMBER])).toBe(false)
  })

  it('hasAllRoles 空数组返回 true（every 语义）', () => {
    expect(state().hasAllRoles([])).toBe(true)
  })

  it('isAdmin 仅在含 ADMIN 角色时为 true', () => {
    state().setRoles([Role.MANAGER])
    expect(state().isAdmin()).toBe(false)
    state().setRoles([Role.ADMIN])
    expect(state().isAdmin()).toBe(true)
  })

  it('isManagerOrAdmin 对 ADMIN/MANAGER 为 true，其它为 false', () => {
    state().setRoles([Role.MANAGER])
    expect(state().isManagerOrAdmin()).toBe(true)
    state().setRoles([Role.ADMIN])
    expect(state().isManagerOrAdmin()).toBe(true)
    state().setRoles([Role.MEMBER])
    expect(state().isManagerOrAdmin()).toBe(false)
  })

  it('isMemberOrHigher 对 ADMIN/MANAGER/MEMBER 为 true，其它为 false', () => {
    for (const role of [Role.ADMIN, Role.MANAGER, Role.MEMBER]) {
      state().setRoles([role])
      expect(state().isMemberOrHigher()).toBe(true)
    }
    state().setRoles([Role.GUEST])
    expect(state().isMemberOrHigher()).toBe(false)
    state().setRoles([Role.VIEWER])
    expect(state().isMemberOrHigher()).toBe(false)
  })

  it('isGuest 仅在含 GUEST 角色时为 true', () => {
    state().setRoles([Role.MEMBER])
    expect(state().isGuest()).toBe(false)
    state().setRoles([Role.GUEST])
    expect(state().isGuest()).toBe(true)
  })
})

describe('permissionStore getContext', () => {
  it('无 userId 时返回 null', () => {
    state().setPermissions([Permission.USER_READ])
    expect(state().getContext()).toBeNull()
  })

  it('有 userId 时返回上下文快照', () => {
    state().initializeFromAuth({
      userId: 'user-9',
      permissions: [Permission.USER_READ],
      roles: [Role.MANAGER],
    })
    expect(state().getContext()).toEqual({
      userId: 'user-9',
      roles: [Role.MANAGER],
      permissions: [Permission.USER_READ],
      customPermissions: undefined,
    })
  })

  it('customPermissions 非空时写入上下文', () => {
    state().initializeFromAuth({
      userId: 'user-9',
      permissions: [],
      roles: [],
      customPermissions: [Permission.TASK_BATCH],
    })
    expect(state().getContext()?.customPermissions).toEqual([Permission.TASK_BATCH])
  })
})

describe('permissionStore loading / error / reset', () => {
  it('setLoading 切换 loading 标志', () => {
    state().setLoading(true)
    expect(state().loading).toBe(true)
    state().setLoading(false)
    expect(state().loading).toBe(false)
  })

  it('setError 写入错误并强制结束 loading', () => {
    state().setLoading(true)
    state().setError('network down')
    expect(state().error).toBe('network down')
    expect(state().loading).toBe(false)
  })

  it('setError(null) 可清空错误', () => {
    state().setError('x')
    state().setError(null)
    expect(state().error).toBeNull()
  })

  it('clearError 清空错误但不影响 loading 状态', () => {
    state().setError('boom')
    state().setLoading(true)
    state().clearError()
    expect(state().error).toBeNull()
    expect(state().loading).toBe(true)
  })

  it('reset 恢复全部初始状态', () => {
    state().initializeFromAuth({
      userId: 'u',
      permissions: [Permission.USER_READ],
      roles: [Role.ADMIN],
      customPermissions: [Permission.TASK_BATCH],
    })
    state().setLoading(true)
    state().setError('boom')
    state().reset()
    const s = state()
    expect(s.userId).toBeNull()
    expect(s.permissions).toEqual([])
    expect(s.roles).toEqual([])
    expect(s.customPermissions).toBeNull()
    expect(s.loading).toBe(false)
    expect(s.error).toBeNull()
    expect(s.initialized).toBe(false)
  })

  it('reset 之后判定函数回到否定分支', () => {
    state().setRoles([Role.ADMIN])
    state().setPermissions([Permission.USER_READ])
    state().reset()
    expect(state().isAdmin()).toBe(false)
    expect(state().hasPermission(Permission.USER_READ)).toBe(false)
  })
})

describe('permissionStore 持久化 persist partialize', () => {
  it('以 permission-storage 为键写入 localStorage', () => {
    state().setUserId('persist-user')
    expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull()
  })

  it('持久化载荷只包含白名单字段（不含 loading/error）', () => {
    state().setLoading(true)
    state().setError('boom')
    state().initializeFromAuth({
      userId: 'persist-user',
      permissions: [Permission.USER_READ],
      roles: [Role.MEMBER],
      customPermissions: [Permission.TASK_BATCH],
    })

    const raw = localStorage.getItem(STORAGE_KEY)
    expect(raw).not.toBeNull()
    const parsed = JSON.parse(raw as string) as { state: Record<string, unknown> }
    expect(Object.keys(parsed.state).sort()).toEqual([
      'customPermissions',
      'initialized',
      'permissions',
      'roles',
      'userId',
    ])
    expect(parsed.state).not.toHaveProperty('loading')
    expect(parsed.state).not.toHaveProperty('error')
  })

  it('持久化的 permissions / roles / customPermissions 值与当前状态一致', () => {
    state().initializeFromAuth({
      userId: 'persist-user',
      permissions: [Permission.USER_READ, Permission.TASK_CREATE],
      roles: [Role.ADMIN],
      customPermissions: [Permission.TASK_BATCH],
    })
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) as string) as {
      state: Record<string, unknown>
    }
    expect(parsed.state.userId).toBe('persist-user')
    expect(parsed.state.permissions).toEqual([Permission.USER_READ, Permission.TASK_CREATE])
    expect(parsed.state.roles).toEqual([Role.ADMIN])
    expect(parsed.state.customPermissions).toEqual([Permission.TASK_BATCH])
    expect(parsed.state.initialized).toBe(true)
  })

  it('rehydrate 能从 localStorage 还原状态', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      persistedPayload({
        userId: 'restored',
        permissions: [Permission.SYSTEM_MANAGE],
        roles: [Role.ADMIN],
        customPermissions: null,
        initialized: true,
      })
    )
    await usePermissionStore.persist.rehydrate()
    const s = state()
    expect(s.userId).toBe('restored')
    expect(s.permissions).toEqual([Permission.SYSTEM_MANAGE])
    expect(s.roles).toEqual([Role.ADMIN])
    expect(s.initialized).toBe(true)
  })

  it('rehydrate 后判定函数基于还原出来的数据', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      persistedPayload({
        userId: 'restored',
        permissions: [Permission.SYSTEM_MANAGE],
        roles: [Role.ADMIN],
        customPermissions: null,
        initialized: true,
      })
    )
    await usePermissionStore.persist.rehydrate()
    expect(state().isAdmin()).toBe(true)
    expect(state().hasPermission(Permission.SYSTEM_MANAGE)).toBe(true)
  })

  it('persist.clearStorage 可清空已持久化的键', () => {
    state().setUserId('persist-user')
    expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull()
    usePermissionStore.persist.clearStorage()
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
  })
})

describe('permissionStore 选择器 hook', () => {
  it('usePermissions / useRoles / useUserId 返回最新状态', () => {
    state().setUserId('hook-user')
    state().setPermissions([Permission.USER_READ])
    state().setRoles([Role.MEMBER])

    const permissions = renderHook(() => usePermissions())
    const roles = renderHook(() => useRoles())
    const userId = renderHook(() => useUserId())

    expect(permissions.result.current).toEqual([Permission.USER_READ])
    expect(roles.result.current).toEqual([Role.MEMBER])
    expect(userId.result.current).toBe('hook-user')
  })

  it('usePermissionLoading / usePermissionError / usePermissionInitialized 返回最新状态', () => {
    state().setLoading(true)
    state().setError('hook-error')
    state().initializeFromAuth({ userId: 'u', permissions: [], roles: [] })

    const loading = renderHook(() => usePermissionLoading())
    const error = renderHook(() => usePermissionError())
    const initialized = renderHook(() => usePermissionInitialized())

    expect(loading.result.current).toBe(false)
    expect(error.result.current).toBeNull()
    expect(initialized.result.current).toBe(true)
  })

  it('useIsAdmin / useIsManagerOrAdmin / useIsMemberOrHigher / useIsGuest 反映角色', () => {
    state().setRoles([Role.MANAGER])

    const isAdmin = renderHook(() => useIsAdmin())
    const isManagerOrAdmin = renderHook(() => useIsManagerOrAdmin())
    const isMemberOrHigher = renderHook(() => useIsMemberOrHigher())
    const isGuest = renderHook(() => useIsGuest())

    expect(isAdmin.result.current).toBe(false)
    expect(isManagerOrAdmin.result.current).toBe(true)
    expect(isMemberOrHigher.result.current).toBe(true)
    expect(isGuest.result.current).toBe(false)
  })

  it('角色变化后 hook 重新渲染出新的判定结果', () => {
    const isAdmin = renderHook(() => useIsAdmin())
    expect(isAdmin.result.current).toBe(false)
    act(() => {
      state().setRoles([Role.ADMIN])
    })
    expect(isAdmin.result.current).toBe(true)
  })

  it('usePermissionActions 返回全部 action 引用', () => {
    const actions = renderHook(() => usePermissionActions())
    const a = actions.result.current
    expect(typeof a.setPermissions).toBe('function')
    expect(typeof a.addPermission).toBe('function')
    expect(typeof a.removePermission).toBe('function')
    expect(typeof a.clearPermissions).toBe('function')
    expect(typeof a.setRoles).toBe('function')
    expect(typeof a.addRole).toBe('function')
    expect(typeof a.removeRole).toBe('function')
    expect(typeof a.clearRoles).toBe('function')
    expect(typeof a.initializeFromAuth).toBe('function')
    expect(typeof a.initializeFromAuthData).toBe('function')
    expect(typeof a.setLoading).toBe('function')
    expect(typeof a.setError).toBe('function')
    expect(typeof a.clearError).toBe('function')
    expect(typeof a.reset).toBe('function')
  })

  it('usePermissionActions 暴露的 action 可直接驱动 store', () => {
    const actions = renderHook(() => usePermissionActions())
    act(() => {
      actions.result.current.addPermission(Permission.USER_READ)
    })
    expect(state().permissions).toEqual([Permission.USER_READ])
  })

  it('usePermissionHelpers 返回全部 helper 引用且可调用', () => {
    state().setUserId('helper-user')
    state().setPermissions([Permission.USER_READ])
    state().setRoles([Role.ADMIN])

    const helpers = renderHook(() => usePermissionHelpers())
    const h = helpers.result.current
    expect(typeof h.hasPermission).toBe('function')
    expect(typeof h.hasAnyPermission).toBe('function')
    expect(typeof h.hasAllPermissions).toBe('function')
    expect(typeof h.hasRole).toBe('function')
    expect(typeof h.hasAnyRole).toBe('function')
    expect(typeof h.hasAllRoles).toBe('function')
    expect(typeof h.isAdmin).toBe('function')
    expect(typeof h.isManagerOrAdmin).toBe('function')
    expect(typeof h.isMemberOrHigher).toBe('function')
    expect(typeof h.isGuest).toBe('function')
    expect(typeof h.getContext).toBe('function')
    expect(h.hasPermission(Permission.USER_READ)).toBe(true)
    expect(h.isAdmin()).toBe(true)
    expect(h.getContext()?.userId).toBe('helper-user')
  })
})

describe('permissionStore 订阅行为', () => {
  it('订阅者在权限变更时收到通知', () => {
    const listener = vi.fn()
    const unsubscribe = usePermissionStore.subscribe(listener)
    state().addPermission(Permission.USER_READ)
    expect(listener).toHaveBeenCalled()
    unsubscribe()
  })

  it('取消订阅后不再收到通知', () => {
    const listener = vi.fn()
    const unsubscribe = usePermissionStore.subscribe(listener)
    unsubscribe()
    state().addPermission(Permission.USER_READ)
    expect(listener).not.toHaveBeenCalled()
  })
})
