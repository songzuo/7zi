/**
 * PermissionGate 组件 — 规范单元测试（R355-B）
 *
 * 被测实现：`src/lib/permissions/PermissionGate.tsx`（生产代码零改动）。
 *
 * 覆盖：
 * - 有权限 → 渲染 children
 * - 无权限 → 渲染 fallback（默认 null）
 * - 条件形态：单个权限 / 数组(AND) / {any}(OR) / {level}
 * - invert 反转
 * - 自定义 checkPermission
 * - level 属性优先级
 * - WithPermission / RoleLevelGate 包装器
 *
 * ⚠️ 说明：`PermissionGate` 的 props 里**没有** `allowPublic`（那是
 * `createPermissionMiddleware` / `RequirePermission` 的选项）。
 * 组件层的「公共可访问」等价路径是**自定义 checkPermission 恒真**
 * （公开内容不校验用户权限）；本文件按此语义覆盖，并列入报告的说明章节。
 *
 * 依赖处理：`@/stores/auth-store` 用 vi.mock 替换为可控 user 源。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'

type MockUser = { id: string; name: string; email: string; role: string } | null

let currentUser: MockUser = null

vi.mock('@/stores/auth-store', () => ({
  useAuthStore: (selector: (state: { user: MockUser }) => unknown) =>
    selector({ user: currentUser }),
}))

const { PermissionGate, WithPermission, RoleLevelGate } = await import('../PermissionGate')

function setUser(user: MockUser) {
  currentUser = user
}

const adminUser = { id: 'u-admin', name: '管理员', email: 'admin@example.com', role: 'admin' }
const normalUser = { id: 'u-user', name: '普通用户', email: 'user@example.com', role: 'user' }
const unknownUser = { id: 'u-x', name: '未知', email: 'x@example.com', role: 'not_a_role' }

// ── 基础：有权限 / 无权限 ──────────────────────────────────────────────────

describe('PermissionGate — 基础渲染', () => {
  beforeEach(() => setUser(normalUser))

  it('有权限时渲染 children', () => {
    render(
      <PermissionGate permission="user:read">
        <div>受保护的区域</div>
      </PermissionGate>
    )

    expect(screen.getByText('受保护的区域')).toBeInTheDocument()
  })

  it('无权限时渲染 fallback', () => {
    render(
      <PermissionGate permission="user:delete" fallback={<div>无权访问</div>}>
        <div>受保护的区域</div>
      </PermissionGate>
    )

    expect(screen.getByText('无权访问')).toBeInTheDocument()
    expect(screen.queryByText('受保护的区域')).not.toBeInTheDocument()
  })

  it('无权限且未传 fallback 时不渲染任何内容', () => {
    const { container } = render(
      <PermissionGate permission="user:delete">
        <div>受保护的区域</div>
      </PermissionGate>
    )

    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByText('受保护的区域')).not.toBeInTheDocument()
  })

  it('无用户时视为无权限（渲染 fallback）', () => {
    setUser(null)
    render(
      <PermissionGate permission="user:read" fallback={<div>请先登录</div>}>
        <div>受保护的区域</div>
      </PermissionGate>
    )

    expect(screen.getByText('请先登录')).toBeInTheDocument()
  })

  it('角色未知时视为无权限', () => {
    setUser(unknownUser)
    render(
      <PermissionGate permission="user:read" fallback={<div>无权访问</div>}>
        <div>受保护的区域</div>
      </PermissionGate>
    )

    expect(screen.getByText('无权访问')).toBeInTheDocument()
  })

  it('管理员拥有 user:update 权限时渲染 children', () => {
    setUser(adminUser)
    render(
      <PermissionGate permission="user:update">
        <div>管理面板</div>
      </PermissionGate>
    )

    expect(screen.getByText('管理面板')).toBeInTheDocument()
  })
})

// ── 条件形态 ───────────────────────────────────────────────────────────────

describe('PermissionGate — 条件形态', () => {
  beforeEach(() => setUser(normalUser))

  it('数组条件为 AND 关系：全部满足才放行', () => {
    const { rerender } = render(
      <PermissionGate permission={['user:read', 'project:read']}>
        <div>全部满足</div>
      </PermissionGate>
    )
    expect(screen.getByText('全部满足')).toBeInTheDocument()

    rerender(
      <PermissionGate permission={['user:read', 'user:delete']} fallback={<div>缺一个</div>}>
        <div>全部满足</div>
      </PermissionGate>
    )
    expect(screen.getByText('缺一个')).toBeInTheDocument()
  })

  it('{any} 条件为 OR 关系：命中其一即放行', () => {
    render(
      <PermissionGate permission={{ any: ['user:delete', 'project:read'] }}>
        <div>任一满足</div>
      </PermissionGate>
    )

    expect(screen.getByText('任一满足')).toBeInTheDocument()
  })

it('数组条件配合 invert：满足时反转渲染 fallback', () => {
    render(
      <PermissionGate
        permission={['user:read', 'project:read']}
        invert
        fallback={<div>反转分支</div>}
      >
        <div>全部满足</div>
      </PermissionGate>
    )

    expect(screen.getByText('反转分支')).toBeInTheDocument()
  })

  it('数组条件配合 invert：不满足时渲染 children', () => {
    render(
      <PermissionGate permission={['user:read', 'user:delete']} invert>
        <div>全部满足</div>
      </PermissionGate>
    )

    expect(screen.getByText('全部满足')).toBeInTheDocument()
  })

  it('permission 既非字符串/数组/对象时一律拒绝（渲染 fallback）', () => {
    render(
      <PermissionGate
        permission={42 as unknown as string}
        fallback={<div>条件非法</div>}
      >
        <div>受保护的区域</div>
      </PermissionGate>
    )

    expect(screen.getByText('条件非法')).toBeInTheDocument()
    expect(screen.queryByText('受保护的区域')).not.toBeInTheDocument()
  })

  it('{any} 字段存在但不是数组时按条件不完整处理（渲染 fallback）', () => {
    render(
      <PermissionGate
        permission={{ any: 'user:read' } as unknown as { any: string[] }}
        fallback={<div>条件不完整</div>}
      >
        <div>受保护的区域</div>
      </PermissionGate>
    )

    expect(screen.getByText('条件不完整')).toBeInTheDocument()
  })

  it('{any} 条件配合 invert：命中时反转渲染 fallback', () => {
    render(
      <PermissionGate
        permission={{ any: ['user:delete', 'project:read'] }}
        invert
        fallback={<div>反转分支</div>}
      >
        <div>任一满足</div>
      </PermissionGate>
    )

    expect(screen.getByText('反转分支')).toBeInTheDocument()
  })

  it('{level} 条件配合 invert：满足时反转渲染 fallback', () => {
    render(
      <PermissionGate permission={{ level: 10 }} invert fallback={<div>反转分支</div>}>
        <div>等级足够</div>
      </PermissionGate>
    )

    expect(screen.getByText('反转分支')).toBeInTheDocument()
  })

  it('{any} 全部不命中时渲染 fallback', () => {
    render(
      <PermissionGate permission={{ any: ['user:delete', 'team:delete'] }} fallback={<div>都不满足</div>}>
        <div>任一满足</div>
      </PermissionGate>
    )

    expect(screen.getByText('都不满足')).toBeInTheDocument()
  })

  it('{level} 条件：等级足够时放行', () => {
    render(
      <PermissionGate permission={{ level: 10 }}>
        <div>等级足够</div>
      </PermissionGate>
    )

    expect(screen.getByText('等级足够')).toBeInTheDocument()
  })

  it('{level} 条件：等级不足时渲染 fallback', () => {
    render(
      <PermissionGate permission={{ level: 100 }} fallback={<div>等级不足</div>}>
        <div>等级足够</div>
      </PermissionGate>
    )

    expect(screen.getByText('等级不足')).toBeInTheDocument()
  })
})

// ── invert / 自定义检查 / level 属性 ──────────────────────────────────────

describe('PermissionGate — invert、自定义检查与 level 属性', () => {
  beforeEach(() => setUser(normalUser))

  it('invert=true 时语义反转：有权限渲染 fallback', () => {
    render(
      <PermissionGate permission="user:read" invert fallback={<div>反转分支</div>}>
        <div>受保护的区域</div>
      </PermissionGate>
    )

    expect(screen.getByText('反转分支')).toBeInTheDocument()
  })

  it('invert=true 且原本无权限时渲染 children', () => {
    render(
      <PermissionGate permission="user:delete" invert>
        <div>受保护的区域</div>
      </PermissionGate>
    )

    expect(screen.getByText('受保护的区域')).toBeInTheDocument()
  })

  it('自定义 checkPermission 恒真时放行（公共内容路径）', () => {
    render(
      <PermissionGate permission="user:delete" checkPermission={() => true}>
        <div>公开内容</div>
      </PermissionGate>
    )

    expect(screen.getByText('公开内容')).toBeInTheDocument()
  })

  it('自定义 checkPermission 恒假时渲染 fallback', () => {
    render(
      <PermissionGate
        permission="user:read"
        checkPermission={() => false}
        fallback={<div>自定义拒绝</div>}
      >
        <div>公开内容</div>
      </PermissionGate>
    )

    expect(screen.getByText('自定义拒绝')).toBeInTheDocument()
  })

  it('level 属性优先于 permission 条件', () => {
    setUser(adminUser)
    render(
      <PermissionGate permission="user:delete" level={80}>
        <div>按等级放行</div>
      </PermissionGate>
    )

    expect(screen.getByText('按等级放行')).toBeInTheDocument()
  })

  it('对象条件既无 any 也无 level 时一律拒绝（渲染 fallback）', () => {
    render(
      <PermissionGate
        permission={{ any: undefined }}
        fallback={<div>条件不完整</div>}
      >
        <div>受保护的区域</div>
      </PermissionGate>
    )

    expect(screen.getByText('条件不完整')).toBeInTheDocument()
    expect(screen.queryByText('受保护的区域')).not.toBeInTheDocument()
  })

  it('level 属性不满足时渲染 fallback', () => {
    setUser(adminUser)
    render(
      <PermissionGate permission="user:read" level={100} fallback={<div>等级不足</div>}>
        <div>按等级放行</div>
      </PermissionGate>
    )

    expect(screen.getByText('等级不足')).toBeInTheDocument()
  })

  it('level 属性配合 invert：满足时反转渲染 fallback', () => {
    setUser(adminUser)
    render(
      <PermissionGate permission="user:read" level={80} invert fallback={<div>反转分支</div>}>
        <div>按等级放行</div>
      </PermissionGate>
    )

    expect(screen.getByText('反转分支')).toBeInTheDocument()
  })

  it('自定义 checkPermission 配合 invert：命中时反转渲染 fallback', () => {
    render(
      <PermissionGate
        permission="user:read"
        checkPermission={() => true}
        invert
        fallback={<div>反转分支</div>}
      >
        <div>自定义分支</div>
      </PermissionGate>
    )

    expect(screen.getByText('反转分支')).toBeInTheDocument()
  })

  it('自定义 checkPermission 配合 invert：未命中时渲染 children', () => {
    render(
      <PermissionGate permission="user:read" checkPermission={() => false} invert>
        <div>自定义分支</div>
      </PermissionGate>
    )

    expect(screen.getByText('自定义分支')).toBeInTheDocument()
  })
})

// ── 包装器组件 ─────────────────────────────────────────────────────────────

describe('WithPermission / RoleLevelGate', () => {
  beforeEach(() => setUser(normalUser))

  it('WithPermission：有权限时渲染 children', () => {
    render(
      <WithPermission permission="user:read">
        <div>包装器内容</div>
      </WithPermission>
    )

    expect(screen.getByText('包装器内容')).toBeInTheDocument()
  })

  it('WithPermission：无权限时渲染 fallback', () => {
    render(
      <WithPermission permission="user:delete" fallback={<div>无权访问</div>}>
        <div>包装器内容</div>
      </WithPermission>
    )

    expect(screen.getByText('无权访问')).toBeInTheDocument()
  })

  it('WithPermission 支持权限数组（AND）', () => {
    render(
      <WithPermission permission={['user:read', 'project:read']}>
        <div>数组包装器</div>
      </WithPermission>
    )

    expect(screen.getByText('数组包装器')).toBeInTheDocument()
  })

  it('RoleLevelGate：等级足够时渲染 children', () => {
    render(
      <RoleLevelGate minLevel={10}>
        <div>等级门</div>
      </RoleLevelGate>
    )

    expect(screen.getByText('等级门')).toBeInTheDocument()
  })

  it('RoleLevelGate：等级不足时渲染 fallback', () => {
    render(
      <RoleLevelGate minLevel={100} fallback={<div>等级不足</div>}>
        <div>等级门</div>
      </RoleLevelGate>
    )

    expect(screen.getByText('等级不足')).toBeInTheDocument()
  })
})
