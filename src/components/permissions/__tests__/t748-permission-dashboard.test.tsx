// @vitest-environment jsdom
/**
 * T748 — PermissionManagementDashboard coverage.
 * 被测: src/components/permissions/PermissionManagementDashboard.tsx (export: PermissionManagementDashboard)
 * 真实签名: 无 props; fetch('/api/v2/permissions/roles'), fetch('/api/v2/permissions'),
 *           fetch(`/api/v2/permissions/audit?...`), PUT/POST/DELETE 同前缀。
 */
import React from 'react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { PermissionManagementDashboard } from '../PermissionManagementDashboard'

const roles = [
  { id: 'r1', name: '管理员', description: '系统管理员', permissions: ['p1', 'p2', 'p3'], computedPermissions: ['p1', 'p2', 'p3', 'p4'], isSystem: true, level: 10, inheritsFrom: [], inheritanceDepth: 0 },
  { id: 'r2', name: '编辑者', description: '内容编辑', permissions: ['p2'], computedPermissions: ['p2', 'p5'], isSystem: false, level: 5, inheritsFrom: ['r1', 'r3'], inheritanceDepth: 1 },
  { id: 'r3', name: '访客', description: '', permissions: [], isSystem: false, level: 1, inheritsFrom: undefined, inheritanceDepth: 0 },
]
const perms = [
  { id: 'p1', name: '查看用户', description: 'desc1', resourceType: 'user', action: 'read', priority: 5, isDeny: false },
  { id: 'p2', name: '删除用户', description: 'desc2', resourceType: 'user:profile', action: 'delete', priority: 0, isDeny: true },
  { id: 'p3', name: '导出报表', description: 'desc3', resourceType: 'report', action: 'export', priority: 2, isDeny: false },
  { id: 'p4', name: '创建任务', description: 'desc4', resourceType: 'task', action: 'create' },
]
const logs = [
  { id: 'l1', changeType: 'role_created', operatorId: 'op1', operatorRole: 'admin', targetType: 'role', targetId: 'r9', reason: 'init', timestamp: '2026-12-10T08:00:00.000Z' },
  { id: 'l2', changeType: 'permission_granted', operatorId: 'op2', operatorRole: 'admin', targetType: 'policy', targetId: 'pol1', timestamp: '2026-12-10T09:00:00.000Z' },
]

let fetchMock: ReturnType<typeof vi.fn>
function jsonOk(data: unknown) { return Promise.resolve({ json: () => Promise.resolve({ success: true, data }), text: () => Promise.resolve(JSON.stringify(data)) }) }
function routeFetch(opts: { rolesData?: unknown; permsData?: unknown; logsData?: unknown; fail?: boolean; onWrite?: (url: string, init?: any) => any } = {}) {
  fetchMock.mockImplementation((url: string, init?: any) => {
    const u = String(url)
    if (opts.fail) return Promise.reject(new Error('network down'))
    if (init?.method && init.method !== 'GET') {
      const r = opts.onWrite?.(u, init)
      if (r !== undefined) return r
      return jsonOk([])
    }
    if (u.startsWith('/api/v2/permissions/roles')) return jsonOk(opts.rolesData ?? roles)
    if (u.startsWith('/api/v2/permissions/audit')) return jsonOk(opts.logsData ?? logs)
    if (u.startsWith('/api/v2/permissions')) return jsonOk(opts.permsData ?? perms)
    return jsonOk({})
  })
}
const callsTo = (prefix: string) => fetchMock.mock.calls.filter((c: any) => String(c[0]).startsWith(prefix))

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  vi.spyOn(window, 'alert').mockImplementation(() => {})
  routeFetch()
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

async function gotoTab(label: string) {
  fireEvent.click(screen.getByRole('button', { name: label }))
}
async function waitList() { await waitFor(() => expect(screen.queryByText('加载中...')).not.toBeInTheDocument()) }

describe('dashboard shell & tabs', () => {
  it('renders header, subtitle and 3 tabs with roles active by default', async () => {
    render(<PermissionManagementDashboard />)
    expect(screen.getByText('权限管理系统 v1.12.0')).toBeInTheDocument()
    expect(screen.getByText('细粒度 RBAC 权限控制')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '角色管理' })).toHaveClass('active')
    expect(screen.getByRole('button', { name: '权限管理' })).not.toHaveClass('active')
    await waitList()
    expect(screen.getByText('角色列表')).toBeInTheDocument()
  })
  it('switches active class and content on tab click', async () => {
    render(<PermissionManagementDashboard />); await waitList()
    await gotoTab('权限管理')
    expect(screen.getByRole('button', { name: '权限管理' })).toHaveClass('active')
    expect(screen.queryByText('角色列表')).not.toBeInTheDocument()
    await waitList()
    expect(screen.getByPlaceholderText('筛选资源类型...')).toBeInTheDocument()
  })
  it('audit tab shows filters and table headers', async () => {
    render(<PermissionManagementDashboard />); await waitList()
    await gotoTab('审计日志'); await waitList()
    for (const h of ['时间', '变更类型', '操作者', '目标类型', '目标ID', '原因']) expect(screen.getByText(h)).toBeInTheDocument()
    expect(screen.getByText('所有变更类型')).toBeInTheDocument()
  })
  it('fetches roles endpoint on mount', async () => {
    render(<PermissionManagementDashboard />); await waitList()
    expect(callsTo('/api/v2/permissions/roles').length).toBeGreaterThanOrEqual(1)
  })
  it('shows loading then empty roles list (no detail panel)', async () => {
    routeFetch({ rolesData: [] })
    render(<PermissionManagementDashboard />); await waitList()
    expect(screen.getByText('角色列表')).toBeInTheDocument()
    expect(document.querySelectorAll('.role-item')).toHaveLength(0)
    expect(screen.queryByText(/角色详情/)).not.toBeInTheDocument()
  })
})

describe('role list rendering', () => {
  it('renders name/description/level for all roles (derived count)', async () => {
    render(<PermissionManagementDashboard />); await waitList()
    expect(document.querySelectorAll('.role-item')).toHaveLength(3)
    expect(screen.getByText('系统管理员')).toBeInTheDocument()
    expect(screen.getByText('级别: 10')).toBeInTheDocument()
    expect(screen.getByText('级别: 5')).toBeInTheDocument()
    expect(screen.getByText('级别: 1')).toBeInTheDocument()
  })
  it('system role shows 系统角色 badge and no delete button; normal roles have delete', async () => {
    render(<PermissionManagementDashboard />); await waitList()
    expect(screen.getByText('系统角色')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: '删除' })).toHaveLength(2)
  })
  it('inherits badge shows derived count only when inheritsFrom non-empty', async () => {
    render(<PermissionManagementDashboard />); await waitList()
    expect(screen.getByText('继承: 2')).toBeInTheDocument()
    expect(screen.queryByText('继承: 0')).not.toBeInTheDocument()
  })
  it('clicking a role selects it (selected class moves) and opens detail', async () => {
    render(<PermissionManagementDashboard />); await waitList()
    fireEvent.click(screen.getByText('编辑者'))
    expect(document.querySelectorAll('.role-item.selected')).toHaveLength(1)
    expect(screen.getByText('角色详情: 编辑者')).toBeInTheDocument()
  })
  it('clicking another role switches detail derived fields', async () => {
    render(<PermissionManagementDashboard />); await waitList()
    fireEvent.click(screen.getByText('访客'))
    expect(screen.getByText('角色详情: 访客')).toBeInTheDocument()
    expect(screen.getByText('直接权限: 0')).toBeInTheDocument()
    expect(screen.getByText('计算权限: 0')).toBeInTheDocument() // undefined computedPermissions -> ||0
  })
  it('detail shows direct/computed permission counts from source data', async () => {
    render(<PermissionManagementDashboard />); await waitList()
    fireEvent.click(screen.getByText('编辑者'))
    expect(screen.getByText('直接权限: 1')).toBeInTheDocument()
    expect(screen.getByText('计算权限: 2')).toBeInTheDocument()
  })
  it('system role detail: name & level inputs disabled (readonly for system)', async () => {
    render(<PermissionManagementDashboard />); await waitList()
    fireEvent.click(screen.getByText('管理员'))
    const inputs = document.querySelectorAll('.role-detail-panel input') // name, level, inherits
    expect(inputs).toHaveLength(3)
    expect(inputs[0]).toBeDisabled(); expect(inputs[1]).toBeDisabled(); expect(inputs[2]).not.toBeDisabled()
    expect(inputs[0]).toHaveValue('管理员')
  })
})

describe('role detail save / create / delete', () => {
  it('editing detail fields and 保存 sends PUT with derived payload', async () => {
    render(<PermissionManagementDashboard />); await waitList()
    fireEvent.click(screen.getByText('编辑者'))
    const panel = document.querySelector('.role-detail-panel')!
    const nameInput = panel.querySelectorAll('input')[0] as HTMLInputElement
    fireEvent.change(nameInput, { target: { value: '高级编辑' } })
    fireEvent.click(within(panel as HTMLElement).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(callsTo('/api/v2/permissions/roles/r2').some((c: any) => c[1]?.method === 'PUT')).toBe(true))
    const put = callsTo('/api/v2/permissions/roles/r2').find((c: any) => c[1]?.method === 'PUT')
    const body = JSON.parse(put![1].body)
    expect(body.name).toBe('高级编辑'); expect(body.level).toBe(5)
    expect(body.inheritsFrom).toEqual(['r1', 'r3'])
  })
  it('inheritsFrom text input splits by comma (derived array in PUT body)', async () => {
    render(<PermissionManagementDashboard />); await waitList()
    fireEvent.click(screen.getByText('访客'))
    const panel = document.querySelector('.role-detail-panel')!
    const inheritInput = panel.querySelectorAll('input')[2] as HTMLInputElement
    fireEvent.change(inheritInput, { target: { value: 'r1, r2' } })
    fireEvent.click(within(panel as HTMLElement).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(callsTo('/api/v2/permissions/roles/r3').some((c: any) => c[1]?.method === 'PUT')).toBe(true))
    const put = callsTo('/api/v2/permissions/roles/r3').find((c: any) => c[1]?.method === 'PUT')
    expect(JSON.parse(put![1].body).inheritsFrom).toEqual(['r1', 'r2'])
  })
  it('创建角色 button opens modal; close button dismisses it', async () => {
    render(<PermissionManagementDashboard />); await waitList()
    fireEvent.click(screen.getByRole('button', { name: '创建角色' }))
    expect(screen.getByText('创建角色', { selector: 'h2' })).toBeInTheDocument()
    const close = document.querySelector('.btn-close')!
    fireEvent.click(close)
    await waitFor(() => expect(screen.queryByText('角色名称 *')).not.toBeInTheDocument())
  })
  it('create modal submit POSTs payload with split inherits and refetches', async () => {
    render(<PermissionManagementDashboard />); await waitList()
    const before = callsTo('/api/v2/permissions/roles').length
    fireEvent.click(screen.getByRole('button', { name: '创建角色' }))
    const modal = document.querySelector('.modal')!
    fireEvent.change((modal as HTMLElement).querySelectorAll('input')[0], { target: { value: '新角色' } })
    const levelInput = modal.querySelectorAll('input')[1] as HTMLInputElement
    fireEvent.change(levelInput, { target: { value: '7' } })
    const inheritInput = modal.querySelectorAll('input')[2] as HTMLInputElement
    fireEvent.change(inheritInput, { target: { value: 'r1, r2,, ' } })
    fireEvent.click(within(modal as HTMLElement).getByRole('button', { name: '创建' }))
    await waitFor(() => expect(callsTo('/api/v2/permissions/roles').some((c: any) => c[1]?.method === 'POST')).toBe(true))
    const post = callsTo('/api/v2/permissions/roles').find((c: any) => c[1]?.method === 'POST')
    const body = JSON.parse(post![1].body)
    expect(body.name).toBe('新角色'); expect(body.level).toBe(7); expect(body.inheritsFrom).toEqual(['r1', 'r2'])
    await waitFor(() => expect(callsTo('/api/v2/permissions/roles').length).toBeGreaterThan(before))
  })
  it('create modal 取消 closes without POST', async () => {
    render(<PermissionManagementDashboard />); await waitList()
    fireEvent.click(screen.getByRole('button', { name: '创建角色' }))
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByText('角色名称 *')).not.toBeInTheDocument())
    expect(callsTo('/api/v2/permissions/roles').some((c: any) => c[1]?.method === 'POST')).toBe(false)
  })
  it('delete with confirm=true sends DELETE and refetch; confirm text asserted', async () => {
    render(<PermissionManagementDashboard />); await waitList()
    fireEvent.click(screen.getAllByRole('button', { name: '删除' })[0])
    expect(window.confirm).toHaveBeenCalledWith('确定要删除此角色吗？')
    await waitFor(() => expect(callsTo('/api/v2/permissions/roles/r2').some((c: any) => c[1]?.method === 'DELETE')).toBe(true))
  })
  it('delete with confirm=false sends no DELETE and does not select role (stopPropagation)', async () => {
    ;(window.confirm as any).mockReturnValue(false)
    render(<PermissionManagementDashboard />); await waitList()
    fireEvent.click(screen.getAllByRole('button', { name: '删除' })[0])
    expect(callsTo('/api/v2/permissions/roles').some((c: any) => c[1]?.method === 'DELETE')).toBe(false)
    expect(document.querySelectorAll('.role-item.selected')).toHaveLength(0)
  })
  it('success:false keeps list unchanged (no crash, roles still shown if previously loaded path n/a -> empty)', async () => {
    fetchMock.mockImplementation(() => Promise.resolve({ json: () => Promise.resolve({ success: false, data: roles }), text: () => Promise.resolve('') }))
    render(<PermissionManagementDashboard />); await waitList()
    expect(document.querySelectorAll('.role-item')).toHaveLength(0)
  })
  it('fetch rejection: logs error, loading clears, list header still rendered', async () => {
    routeFetch({ fail: true })
    render(<PermissionManagementDashboard />); await waitList()
    expect(console.error).toHaveBeenCalledWith('Failed to fetch roles:', expect.any(Error))
    expect(screen.getByText('角色列表')).toBeInTheDocument()
  })
})

describe('permission management tab', () => {
  async function openPerms() { render(<PermissionManagementDashboard />); await waitList(); await gotoTab('权限管理'); await waitList() }
  it('renders all permissions with name/desc/resource/action badges (derived count)', async () => {
    await openPerms()
    expect(document.querySelectorAll('.permission-item')).toHaveLength(4)
    expect(screen.getByText('查看用户')).toBeInTheDocument()
    expect(screen.getByText('user:profile')).toBeInTheDocument()
  })
  it('isDeny shows 拒绝 badge; priority>0 shows 优先级 badge; priority 0/undefined hides it', async () => {
    await openPerms()
    expect(screen.getByText('拒绝')).toBeInTheDocument()
    expect(screen.getByText('优先级: 5')).toBeInTheDocument()
    expect(screen.queryByText('优先级: 0')).not.toBeInTheDocument()
  })
  it('resource filter input filters client-side via refetch filter (includes match)', async () => {
    await openPerms()
    fireEvent.change(screen.getByPlaceholderText('筛选资源类型...'), { target: { value: 'user' } })
    await waitFor(() => expect(document.querySelectorAll('.permission-item')).toHaveLength(2))
    expect(screen.queryByText('导出报表')).not.toBeInTheDocument()
  })
  it('action filter narrows list further', async () => {
    await openPerms()
    fireEvent.change(screen.getByPlaceholderText('筛选资源类型...'), { target: { value: 'user' } })
    await waitFor(() => expect(document.querySelectorAll('.permission-item')).toHaveLength(2))
    fireEvent.change(screen.getByPlaceholderText('筛选操作...'), { target: { value: 'read' } })
    await waitFor(() => expect(document.querySelectorAll('.permission-item')).toHaveLength(1))
    expect(screen.getByText('查看用户')).toBeInTheDocument()
  })
  it('clicking permission opens detail with fields prefilled; 保存 sends PUT payload', async () => {
    await openPerms()
    fireEvent.click(screen.getByText('导出报表'))
    expect(screen.getByText('权限详情')).toBeInTheDocument()
    expect(screen.getByDisplayValue('导出报表')).toBeInTheDocument()
    fireEvent.click(screen.getByDisplayValue('导出报表'))
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(callsTo('/api/v2/permissions/p3').some((c: any) => c[1]?.method === 'PUT')).toBe(true))
    const put = callsTo('/api/v2/permissions/p3').find((c: any) => c[1]?.method === 'PUT')
    const body = JSON.parse(put![1].body)
    expect(body).toMatchObject({ name: '导出报表', resourceType: 'report', action: 'export', priority: 2, isDeny: false })
  })
  it('editing name + toggling isDeny checkbox reflects in PUT body (true state run)', async () => {
    await openPerms()
    fireEvent.click(screen.getByText('查看用户'))
    const panel = document.querySelector('.permission-detail-panel')!
    fireEvent.change(within(panel as HTMLElement).getByDisplayValue('查看用户'), { target: { value: '看用户(改)' } })
    const cb = panel.querySelector('input[type="checkbox"]') as HTMLInputElement
    expect(cb.checked).toBe(false); fireEvent.click(cb); expect(cb.checked).toBe(true)
    fireEvent.click(within(panel as HTMLElement).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(callsTo('/api/v2/permissions/p1').some((c: any) => c[1]?.method === 'PUT')).toBe(true))
    const put = callsTo('/api/v2/permissions/p1').find((c: any) => c[1]?.method === 'PUT')
    expect(JSON.parse(put![1].body)).toMatchObject({ name: '看用户(改)', isDeny: true })
  })
  it('clearing resourceType then 保存 alerts and sends no PUT', async () => {
    await openPerms()
    fireEvent.click(screen.getByText('查看用户'))
    const panel = document.querySelector('.permission-detail-panel')!
    const inputs = panel.querySelectorAll('input[type="text"]')
    fireEvent.change(inputs[2], { target: { value: '' } })
    fireEvent.click(within(panel as HTMLElement).getByRole('button', { name: '保存' }))
    expect(window.alert).toHaveBeenCalledWith('资源类型和操作不能为空')
    expect(callsTo('/api/v2/permissions').some((c: any) => c[1]?.method === 'PUT')).toBe(false)
  })
  it('创建权限 button clears selection (detail panel disappears)', async () => {
    await openPerms()
    fireEvent.click(screen.getByText('查看用户'))
    expect(screen.getByText('权限详情')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '创建权限' }))
    await waitFor(() => expect(screen.queryByText('权限详情')).not.toBeInTheDocument())
    expect(document.querySelectorAll('.permission-item.selected')).toHaveLength(0)
  })
  it('permission delete confirm=false blocks DELETE; true sends DELETE', async () => {
    await openPerms()
    ;(window.confirm as any).mockReturnValue(false)
    fireEvent.click(screen.getAllByRole('button', { name: '删除' })[0])
    expect(callsTo('/api/v2/permissions/p1').some((c: any) => c[1]?.method === 'DELETE')).toBe(false)
    ;(window.confirm as any).mockReturnValue(true)
    fireEvent.click(screen.getAllByRole('button', { name: '删除' })[0])
    await waitFor(() => expect(callsTo('/api/v2/permissions/p1').some((c: any) => c[1]?.method === 'DELETE')).toBe(true))
    expect(window.confirm).toHaveBeenCalledWith('确定要删除此权限吗？')
  })
  it('fetch rejection on permissions: logs and shows empty list area', async () => {
    routeFetch({ fail: true })
    render(<PermissionManagementDashboard />)
    // roles also fails; wait then switch (tab renders PermissionManagement which retries & fails)
    await waitList(); await gotoTab('权限管理'); await waitList()
    expect(console.error).toHaveBeenCalledWith('Failed to fetch permissions:', expect.any(Error))
    expect(document.querySelectorAll('.permission-item')).toHaveLength(0)
  })
})

describe('audit log tab', () => {
  async function openAudit() { render(<PermissionManagementDashboard />); await waitList(); await gotoTab('审计日志'); await waitList() }
  it('renders rows with derived reason fallback "-" for missing reason', async () => {
    await openAudit()
    const rows = document.querySelectorAll('.audit-log-list tbody tr')
    expect(rows).toHaveLength(2)
    expect(screen.getByText('op1')).toBeInTheDocument()
    expect(screen.getByText('init')).toBeInTheDocument()
    expect(screen.getByText('-')).toBeInTheDocument()
  })
  it('changeType select refetches audit with query param', async () => {
    await openAudit()
    const sel = document.querySelector('.audit-filters select') as HTMLSelectElement
    fireEvent.change(sel, { target: { value: 'role_created' } })
    await waitFor(() => expect(callsTo('/api/v2/permissions/audit?').some((c: any) => String(c[0]).includes('changeType=role_created'))).toBe(true))
  })
  it('date inputs refetch with startDate/endDate query params', async () => {
    await openAudit()
    const dates = document.querySelectorAll('.audit-filters input[type="date"]')
    fireEvent.change(dates[0], { target: { value: '2026-12-01' } })
    await waitFor(() => expect(callsTo('/api/v2/permissions/audit?').some((c: any) => String(c[0]).includes('startDate=2026-12-01'))).toBe(true))
    // 第二个 date input 重新查询(部署树 effect 同步触发, filter 状态可能被选中节点替换)
    const dates2 = document.querySelectorAll('.audit-filters input[type="date"]')
    fireEvent.change(dates2[1], { target: { value: '2026-12-31' } })
    await waitFor(() => expect(callsTo('/api/v2/permissions/audit?').some((c: any) => String(c[0]).includes('endDate=2026-12-31'))).toBe(true))
  })
  it('导出 JSON calls export endpoint with format=json and creates blob/url (桩外部边界)', async () => {
    const createSpy = vi.fn(() => 'blob:mock')
    ;(URL as any).createObjectURL = createSpy; (URL as any).revokeObjectURL = vi.fn()
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    await openAudit()
    fireEvent.click(screen.getByRole('button', { name: '导出 JSON' }))
    await waitFor(() => expect(callsTo('/api/v2/permissions/audit/export?').some((c: any) => String(c[0]).includes('format=json'))).toBe(true))
    await waitFor(() => expect(createSpy).toHaveBeenCalled())
    expect(clickSpy).toHaveBeenCalled()
  })
  it('导出 CSV uses format=csv', async () => {
    ;(URL as any).createObjectURL = vi.fn(() => 'blob:mock'); (URL as any).revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    await openAudit()
    fireEvent.click(screen.getByRole('button', { name: '导出 CSV' }))
    await waitFor(() => expect(callsTo('/api/v2/permissions/audit/export?').some((c: any) => String(c[0]).includes('format=csv'))).toBe(true))
  })
  it('fetch rejection on audit: logs error and table empty', async () => {
    routeFetch({ fail: true })
    render(<PermissionManagementDashboard />); await waitList(); await gotoTab('审计日志'); await waitList()
    expect(console.error).toHaveBeenCalledWith('Failed to fetch audit logs:', expect.any(Error))
    expect(document.querySelectorAll('.audit-log-list tbody tr')).toHaveLength(0)
  })
  it('empty logs renders table headers with zero rows', async () => {
    routeFetch({ logsData: [] })
    await openAudit()
    expect(document.querySelectorAll('.audit-log-list tbody tr')).toHaveLength(0)
    expect(screen.getByText('原因')).toBeInTheDocument()
  })
})
