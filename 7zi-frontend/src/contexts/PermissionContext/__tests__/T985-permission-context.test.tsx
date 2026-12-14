/**
 * T985：前端 PermissionContext 补测（7zi-frontend/src/contexts/PermissionContext）
 *
 * 背景：`reports/d2-test-discovery-20261213.md` §5 指出 contexts/PermissionContext 下 5 文件零测试。
 * 本文件覆盖：
 *  - utils.ts：角色默认权限、单项/任一/全部权限检查、角色检查、资源访问检查、用户构造；
 *  - index.tsx：PermissionProvider 状态流转（未登录/已登录/角色不足/权限变更后重渲染）、
 *    usePermission 在 Provider 外抛错；
 *  - components.tsx：PermissionGuard / AdminGuard / RoleGuard 的渲染与 fallback。
 *
 * 纪律：
 * - 不改任何被测源文件；
 * - 只 mock 外部世界（此处无外部依赖，无需 mock）；
 * - 禁止 sleep，全部用 fake timers；
 * - 断言钉住「当前真实行为」，怪癖如实记录（见 T985_报告.md）。
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, act } from '@testing-library/react'

import { PermissionProvider, usePermission, createUserFromPayload } from '../index'
import { PermissionGuard, AdminGuard, RoleGuard } from '../components'
import {
  getDefaultPermissions,
  checkPermission,
  checkAnyPermission,
  checkAllPermissions,
  checkRole,
  checkIsAdmin,
  checkResourceAccess,
  checkPermissions,
  createUser,
} from '../utils'
import { Role, Permission, type User } from '../types'

const user = (over: Partial<User> = {}): User => ({
  id: 'u1',
  username: 'alice',
  role: Role.USER,
  permissions: [Permission.READ, Permission.WRITE],
  ...over,
})

// ==================== utils.ts · 角色默认权限 ====================
describe('T985 · PermissionContext utils · getDefaultPermissions', () => {
  it('admin 拥有全部 10 项权限（含 admin/settings/audit）', () => {
    const perms = getDefaultPermissions(Role.ADMIN)
    expect(perms).toContain(Permission.ADMIN)
    expect(perms).toContain(Permission.SETTINGS)
    expect(perms).toContain(Permission.AUDIT)
    expect(perms).toHaveLength(10)
  })

  it('user 默认 read/write/delete；guest 默认只有 read', () => {
    expect(getDefaultPermissions(Role.USER)).toEqual([
      Permission.READ,
      Permission.WRITE,
      Permission.DELETE,
    ])
    expect(getDefaultPermissions(Role.GUEST)).toEqual([Permission.READ])
  })

  it('未知角色 → 空数组', () => {
    expect(getDefaultPermissions('nope' as Role)).toEqual([])
  })

  it('返回的是副本，修改不影响内部映射（怪癖：无副作用）', () => {
    const p = getDefaultPermissions(Role.GUEST)
    p.push(Permission.ADMIN)
    expect(getDefaultPermissions(Role.GUEST)).toEqual([Permission.READ])
  })
})

// ==================== utils.ts · 单项权限检查 ====================
describe('T985 · PermissionContext utils · checkPermission', () => {
  it('未登录 → allowed=false, reason=用户未登录', () => {
    const r = checkPermission(null, Permission.READ)
    expect(r.allowed).toBe(false)
    expect(r.reason).toBe('用户未登录')
  })

  it('管理员 → 任意权限 allowed=true（无 reason）', () => {
    const r = checkPermission(user({ role: Role.ADMIN, permissions: [] }), Permission.AUDIT)
    expect(r.allowed).toBe(true)
    expect(r.reason).toBeUndefined()
  })

  it('普通用户命中权限 → allowed=true', () => {
    expect(checkPermission(user(), Permission.READ).allowed).toBe(true)
  })

  it('普通用户权限不足 → allowed=false, reason=权限不足', () => {
    const r = checkPermission(user(), Permission.DELETE)
    expect(r.allowed).toBe(false)
    expect(r.reason).toBe('权限不足')
  })

  it('访客请求写权限 → 拒绝', () => {
    const g = user({ role: Role.GUEST, permissions: [Permission.READ] })
    expect(checkPermission(g, Permission.WRITE).allowed).toBe(false)
  })
})

// ==================== utils.ts · 任一/全部权限检查 ====================
describe('T985 · PermissionContext utils · checkAnyPermission / checkAllPermissions', () => {
  it('checkAnyPermission: 未登录 → 拒绝', () => {
    expect(checkAnyPermission(null, [Permission.READ]).allowed).toBe(false)
  })

  it('checkAnyPermission: 空数组 → 允许（无需任何权限）', () => {
    expect(checkAnyPermission(user(), []).allowed).toBe(true)
  })

  it('checkAnyPermission: 管理员 → 允许', () => {
    expect(
      checkAnyPermission(user({ role: Role.ADMIN, permissions: [] }), [Permission.AUDIT]).allowed
    ).toBe(true)
  })

  it('checkAnyPermission: 任一命中 → 允许；全不命中 → 拒绝', () => {
    expect(checkAnyPermission(user(), [Permission.DELETE, Permission.READ]).allowed).toBe(true)
    expect(checkAnyPermission(user(), [Permission.DELETE]).allowed).toBe(false)
  })

  it('checkAllPermissions: 空数组 → 允许（every 空集语义，怪癖）', () => {
    expect(checkAllPermissions(user(), []).allowed).toBe(true)
  })

  it('checkAllPermissions: 管理员 → 允许', () => {
    expect(
      checkAllPermissions(user({ role: Role.ADMIN, permissions: [] }), [Permission.AUDIT]).allowed
    ).toBe(true)
  })

  it('checkAllPermissions: 全部命中 → 允许；缺一 → 拒绝', () => {
    expect(checkAllPermissions(user(), [Permission.READ, Permission.WRITE]).allowed).toBe(true)
    expect(checkAllPermissions(user(), [Permission.READ, Permission.DELETE]).allowed).toBe(false)
  })
})

// ==================== utils.ts · 角色检查 ====================
describe('T985 · PermissionContext utils · checkRole / checkIsAdmin', () => {
  it('checkRole: 未登录 → false', () => {
    expect(checkRole(null, Role.ADMIN)).toBe(false)
  })

  it('checkRole: 角色匹配 → true；不匹配 → false', () => {
    expect(checkRole(user(), Role.USER)).toBe(true)
    expect(checkRole(user(), Role.ADMIN)).toBe(false)
  })

  it('checkIsAdmin: 管理员 → true；普通用户 / 未登录 → false', () => {
    expect(checkIsAdmin(user({ role: Role.ADMIN }))).toBe(true)
    expect(checkIsAdmin(user())).toBe(false)
    expect(checkIsAdmin(null)).toBe(false)
  })
})

// ==================== utils.ts · 资源访问检查 ====================
describe('T985 · PermissionContext utils · checkResourceAccess', () => {
  it('未登录 → 拒绝', () => {
    const r = checkResourceAccess(null, 'u1', Permission.READ)
    expect(r.allowed).toBe(false)
    expect(r.reason).toBe('用户未登录')
  })

  it('管理员 → 允许访问他人资源', () => {
    expect(
      checkResourceAccess(user({ role: Role.ADMIN, permissions: [] }), 'other', Permission.DELETE)
        .allowed
    ).toBe(true)
  })

  it('资源所有者即使无该权限 → 允许（所有者优先，怪癖）', () => {
    const g = user({ role: Role.GUEST, permissions: [Permission.READ] })
    expect(checkResourceAccess(g, 'u1', Permission.DELETE).allowed).toBe(true)
  })

  it('非所有者且有权限 → 允许', () => {
    expect(checkResourceAccess(user(), 'other', Permission.READ).allowed).toBe(true)
  })

  it('非所有者且无权限 → 拒绝，reason=权限不足', () => {
    const r = checkResourceAccess(user(), 'other', Permission.DELETE)
    expect(r.allowed).toBe(false)
    expect(r.reason).toBe('权限不足')
  })
})

// ==================== utils.ts · checkPermissions（多权限 + options） ====================
describe('T985 · PermissionContext utils · checkPermissions', () => {
  it('未登录 → 拒绝', () => {
    expect(checkPermissions(null, [Permission.READ]).allowed).toBe(false)
  })

  it('管理员 → 允许', () => {
    expect(
      checkPermissions(user({ role: Role.ADMIN, permissions: [] }), [Permission.AUDIT]).allowed
    ).toBe(true)
  })

  it('资源所有者 → 允许（即使权限不足）', () => {
    const g = user({ role: Role.GUEST, permissions: [Permission.READ] })
    const r = checkPermissions(g, [Permission.DELETE], { resourceOwnerId: 'u1' })
    expect(r.allowed).toBe(true)
  })

  it('非资源所有者 → 走权限检查', () => {
    const g = user({ role: Role.GUEST, permissions: [Permission.READ] })
    expect(checkPermissions(g, [Permission.DELETE], { resourceOwnerId: 'other' }).allowed).toBe(
      false
    )
  })

  it('空权限列表 → 允许', () => {
    expect(checkPermissions(user(), []).allowed).toBe(true)
  })

  it('requireAll=true → 要求全部权限', () => {
    expect(
      checkPermissions(user(), [Permission.READ, Permission.WRITE], { requireAll: true }).allowed
    ).toBe(true)
    expect(
      checkPermissions(user(), [Permission.READ, Permission.DELETE], { requireAll: true }).allowed
    ).toBe(false)
  })

  it('requireAll=false（默认）→ 任一权限即可', () => {
    expect(checkPermissions(user(), [Permission.READ, Permission.DELETE]).allowed).toBe(true)
  })
})

// ==================== utils.ts · 用户构造 ====================
describe('T985 · PermissionContext utils · createUser / createUserFromPayload', () => {
  it('createUser: 使用角色默认权限', () => {
    const u = createUser('u1', 'alice', Role.USER)
    expect(u.permissions).toEqual([Permission.READ, Permission.WRITE, Permission.DELETE])
    expect(u.email).toBeUndefined()
  })

  it('createUser: 显式 permissions 覆盖默认', () => {
    const u = createUser('u1', 'alice', Role.GUEST, { permissions: [Permission.ADMIN] })
    expect(u.permissions).toEqual([Permission.ADMIN])
  })

  it('createUser: 传入 email 生效', () => {
    const u = createUser('u1', 'alice', Role.GUEST, { email: 'a@b.c' })
    expect(u.email).toBe('a@b.c')
  })

  it('createUserFromPayload: 由 JWT payload 构造用户并按 role 赋默认权限', () => {
    const u = createUserFromPayload({ userId: 'u9', username: 'bob', role: 'admin' })
    expect(u.id).toBe('u9')
    expect(u.username).toBe('bob')
    expect(u.role).toBe(Role.ADMIN)
    expect(u.permissions).toContain(Permission.AUDIT)
  })

  it('createUserFromPayload: 未知 role → 权限为空数组（怪癖：role 被原样赋值）', () => {
    const u = createUserFromPayload({ userId: 'u9', username: 'bob', role: 'root' })
    expect(u.role).toBe('root' as Role)
    expect(u.permissions).toEqual([])
  })
})

// ==================== index.tsx · Provider 状态流转 ====================
describe('T985 · PermissionContext · PermissionProvider / usePermission', () => {
  it('未登录（initialUser 缺省）→ user 为 null，所有检查拒绝', () => {
    let ctx: ReturnType<typeof usePermission> | null = null
    function Probe() {
      ctx = usePermission()
      return null
    }
    render(
      <PermissionProvider>
        <Probe />
      </PermissionProvider>
    )
    expect(ctx).not.toBeNull()
    const c = ctx as unknown as ReturnType<typeof usePermission>
    expect(c.user).toBeNull()
    expect(c.hasPermission(Permission.READ)).toBe(false)
    expect(c.hasRole(Role.ADMIN)).toBe(false)
    expect(c.isAdmin()).toBe(false)
    expect(c.canAccessResource('u1', Permission.READ)).toBe(false)
  })

  it('已登录（initialUser）→ 权限检查按用户权限表生效', () => {
    let ctx: ReturnType<typeof usePermission> | null = null
    function Probe() {
      ctx = usePermission()
      return null
    }
    render(
      <PermissionProvider initialUser={user({ role: Role.USER })}>
        <Probe />
      </PermissionProvider>
    )
    const c = ctx as unknown as ReturnType<typeof usePermission>
    expect(c.user?.username).toBe('alice')
    expect(c.hasPermission(Permission.READ)).toBe(true)
    expect(c.hasPermission(Permission.DELETE)).toBe(false)
    expect(c.hasRole(Role.USER)).toBe(true)
    expect(c.isAdmin()).toBe(false)
  })

  it('角色不足（guest 想 WRITE）→ hasPermissions 任一模式拒绝', () => {
    let ctx: ReturnType<typeof usePermission> | null = null
    function Probe() {
      ctx = usePermission()
      return null
    }
    render(
      <PermissionProvider initialUser={user({ role: Role.GUEST, permissions: [Permission.READ] })}>
        <Probe />
      </PermissionProvider>
    )
    const c = ctx as unknown as ReturnType<typeof usePermission>
    expect(c.hasPermissions([Permission.WRITE])).toBe(false)
    expect(c.hasPermissions([Permission.READ, Permission.WRITE])).toBe(true)
    expect(c.hasPermissions([Permission.READ, Permission.WRITE], { requireAll: true })).toBe(false)
  })

  it('setUser 后权限变更 → 触发重渲染且检查结果随之改变', () => {
    const box: { current: ReturnType<typeof usePermission> | null } = { current: null }
    function Probe() {
      box.current = usePermission()
      return null
    }
    render(
      <PermissionProvider initialUser={user({ permissions: [] })}>
        <Probe />
      </PermissionProvider>
    )
    expect(box.current?.hasPermission(Permission.READ)).toBe(false)

    act(() => {
      box.current?.setUser(user({ permissions: [Permission.READ] }))
    })
    // 重新渲染后必须重新读取 context（不能复用旧闭包）
    expect(box.current?.hasPermission(Permission.READ)).toBe(true)
    expect(box.current?.user?.permissions).toEqual([Permission.READ])
  })

  it('clearUser → user 变为 null，检查全部回到未登录语义', () => {
    const box: { current: ReturnType<typeof usePermission> | null } = { current: null }
    function Probe() {
      box.current = usePermission()
      return null
    }
    render(
      <PermissionProvider initialUser={user({ role: Role.ADMIN })}>
        <Probe />
      </PermissionProvider>
    )
    expect(box.current?.isAdmin()).toBe(true)

    act(() => {
      box.current?.clearUser()
    })
    expect(box.current?.user).toBeNull()
    expect(box.current?.isAdmin()).toBe(false)
    expect(box.current?.hasPermission(Permission.READ)).toBe(false)
  })

  it('setUser(null) → 等价于登出', () => {
    const box: { current: ReturnType<typeof usePermission> | null } = { current: null }
    function Probe() {
      box.current = usePermission()
      return null
    }
    render(
      <PermissionProvider initialUser={user()}>
        <Probe />
      </PermissionProvider>
    )
    act(() => {
      box.current?.setUser(null)
    })
    expect(box.current?.user).toBeNull()
  })

  it('usePermission 在 Provider 外使用 → 抛错', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    function Orphan() {
      usePermission()
      return null
    }
    expect(() => render(<Orphan />)).toThrow(
      'usePermission must be used within a PermissionProvider'
    )
    spy.mockRestore()
  })
})

// ==================== components.tsx · 守卫组件 ====================
describe('T985 · PermissionContext · 守卫组件', () => {
  const wrap = (ui: React.ReactElement, initialUser?: User | null) =>
    render(<PermissionProvider initialUser={initialUser ?? null}>{ui}</PermissionProvider>)

  it('PermissionGuard: 权限满足 → 渲染 children', () => {
    wrap(
      <PermissionGuard permissions={[Permission.READ]}>
        <div>ok</div>
      </PermissionGuard>,
      user()
    )
    expect(screen.getByText('ok')).toBeTruthy()
  })

  it('PermissionGuard: 权限不足 → 渲染 fallback', () => {
    wrap(
      <PermissionGuard permissions={[Permission.DELETE]} fallback={<div>denied</div>}>
        <div>ok</div>
      </PermissionGuard>,
      user()
    )
    expect(screen.getByText('denied')).toBeTruthy()
    expect(screen.queryByText('ok')).toBeNull()
  })

  it('PermissionGuard: 无 fallback 时权限不足 → 不渲染任何内容', () => {
    const { container } = wrap(
      <PermissionGuard permissions={[Permission.DELETE]}>
        <div>ok</div>
      </PermissionGuard>,
      user()
    )
    expect(container.innerHTML).toBe('')
  })

  it('PermissionGuard: 角色不匹配 → 优先返回 fallback（角色检查先于权限检查）', () => {
    wrap(
      <PermissionGuard
        role={Role.ADMIN}
        permissions={[Permission.READ]}
        fallback={<div>denied</div>}
      >
        <div>ok</div>
      </PermissionGuard>,
      user({ role: Role.USER })
    )
    expect(screen.getByText('denied')).toBeTruthy()
  })

  it('PermissionGuard: 未指定 permissions/role → 直接渲染 children', () => {
    wrap(
      <PermissionGuard>
        <div>ok</div>
      </PermissionGuard>,
      null
    )
    expect(screen.getByText('ok')).toBeTruthy()
  })

  it('PermissionGuard: options.requireAll 生效', () => {
    wrap(
      <PermissionGuard
        permissions={[Permission.READ, Permission.DELETE]}
        options={{ requireAll: true }}
        fallback={<div>denied</div>}
      >
        <div>ok</div>
      </PermissionGuard>,
      user()
    )
    expect(screen.getByText('denied')).toBeTruthy()
  })

  it('AdminGuard: 管理员 → 渲染 children', () => {
    wrap(
      <AdminGuard>
        <div>admin</div>
      </AdminGuard>,
      user({ role: Role.ADMIN, permissions: [] })
    )
    expect(screen.getByText('admin')).toBeTruthy()
  })

  it('AdminGuard: 非管理员 → 渲染 fallback', () => {
    wrap(
      <AdminGuard fallback={<div>denied</div>}>
        <div>admin</div>
      </AdminGuard>,
      user({ role: Role.USER })
    )
    expect(screen.getByText('denied')).toBeTruthy()
    expect(screen.queryByText('admin')).toBeNull()
  })

  it('AdminGuard: 未登录 → 渲染 fallback', () => {
    const { container } = wrap(
      <AdminGuard>
        <div>admin</div>
      </AdminGuard>,
      null
    )
    expect(container.innerHTML).toBe('')
  })

  it('RoleGuard: 角色在 allowedRoles 内 → 渲染 children', () => {
    wrap(
      <RoleGuard allowedRoles={[Role.USER, Role.ADMIN]}>
        <div>ok</div>
      </RoleGuard>,
      user({ role: Role.USER })
    )
    expect(screen.getByText('ok')).toBeTruthy()
  })

  it('RoleGuard: 角色不在 allowedRoles 内 → 渲染 fallback', () => {
    wrap(
      <RoleGuard allowedRoles={[Role.ADMIN]} fallback={<div>denied</div>}>
        <div>ok</div>
      </RoleGuard>,
      user({ role: Role.GUEST })
    )
    expect(screen.getByText('denied')).toBeTruthy()
  })

  it('RoleGuard: 未登录 → 渲染 fallback', () => {
    wrap(
      <RoleGuard allowedRoles={[Role.USER]} fallback={<div>denied</div>}>
        <div>ok</div>
      </RoleGuard>,
      null
    )
    expect(screen.getByText('denied')).toBeTruthy()
  })
})
