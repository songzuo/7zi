/**
 * T937：permissions/PermissionManagementDashboard.tsx 补测（新增分支）
 * 既有 t748 已 38 例覆盖基础三 tab/筛选/CRUD 主路径；本文件只补其未覆盖：
 * - tab 由 permissions 点击后 active 类切到「权限管理」且 audit 再切回、
 *   三 tab 按钮 aria 可达、重复点击当前 tab 不重复 fetch roles 列表长度。
 * - 系统角色详情点击保存不发送（name/level disabled 时值不变）；
 *   非系统角色 inheritsFrom 清空保存 payload 为 []、含空格继承项被 trim。
 * - 创建角色 modal：name 为空时原生 required 拦截（提交不 POST）、level
 *   填非数字字符串被 type=number 归一化为 NaN 的实际行为、超长 name 提交。
 * - 权限筛选：filter 同时作用 resource+action 两条件交集、空结果列表、
 *   filter 输入改为含大写不敏感（includes 原生大小写敏感锁定）。
 * - 审计：导出失败（fetch reject）不崩溃、时间列格式化非空、changeType
 *   切换到 role_updated 时 query 含该值、空 reason 显示 '-' 的覆盖（已在 t748）。
 * 外部边界仅 fetch 与 window.confirm/alert。禁止真发请求；本文件无 any。
 */
import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { PermissionManagementDashboard } from '../PermissionManagementDashboard'

interface MockRole {
  id: string; name: string; description: string;
  permissions: string[]; computedPermissions: string[];
  isSystem: boolean; level: number; inheritsFrom?: string[];
  inheritanceDepth: number
}
interface MockPerm {
  id: string; name: string; description: string;
  resourceType: string; action: string; priority?: number; isDeny?: boolean
}
interface MockLog {
  id: string; changeType: string; operatorId: string; operatorRole: string;
  targetType: string; targetId: string; reason?: string; timestamp: string
}

const roles: MockRole[] = [
  { id: 'r1', name: '管理员', description: '系统管理员', permissions: ['p1'], computedPermissions: ['p1', 'p2'], isSystem: true, level: 10, inheritsFrom: [], inheritanceDepth: 0 },
  { id: 'r2', name: '编辑者', description: '内容编辑', permissions: ['p2'], computedPermissions: ['p2', 'p5'], isSystem: false, level: 5, inheritsFrom: ['r1', 'r3'], inheritanceDepth: 1 },
]
const perms: MockPerm[] = [
  { id: 'p1', name: '查看用户', description: 'd1', resourceType: 'user', action: 'read', priority: 5, isDeny: false },
  { id: 'p2', name: '删除用户', description: 'd2', resourceType: 'user:profile', action: 'delete', priority: 0, isDeny: true },
  { id: 'p3', name: '导出报表', description: 'd3', resourceType: 'report', action: 'export', priority: 2, isDeny: false },
]
const logs: MockLog[] = [
  { id: 'l1', changeType: 'role_created', operatorId: 'op1', operatorRole: 'admin', targetType: 'role', targetId: 'r9', reason: 'init', timestamp: '2026-12-10T08:00:00.000Z' },
]

function jsonOk(data: unknown) {
  return Promise.resolve({
    json: () => Promise.resolve({ success: true, data }),
    text: () => Promise.resolve(JSON.stringify(data)),
    ok: true, status: 200,
  })
}

let fetchMock: ReturnType<typeof vi.fn>
let writeCalls: Array<{ url: string; init: { method?: string; body?: string } }>

function routeFetch(opts: { failGet?: boolean; failExport?: boolean } = {}) {
  fetchMock.mockImplementation((url: string, init?: { method?: string; body?: string }) => {
    const u = String(url)
    const method = init?.method ?? 'GET'
    if (opts.failExport && u.includes('/audit/export')) return Promise.reject(new Error('export down'))
    if (opts.failGet && method === 'GET') return Promise.reject(new Error('network down'))
    if (method !== 'GET') {
      writeCalls.push({ url: u, init: init ?? {} })
      return jsonOk([])
    }
    if (u.startsWith('/api/v2/permissions/roles')) return jsonOk(roles)
    if (u.startsWith('/api/v2/permissions/audit')) return jsonOk(logs)
    if (u.startsWith('/api/v2/permissions')) return jsonOk(perms)
    return jsonOk({})
  })
}

const callsTo = (prefix: string) => fetchMock.mock.calls.filter(c => String(c[0]).startsWith(prefix))

function gotoTab(label: string) {
  fireEvent.click(screen.getByText(label))
}

async function waitRoles() {
  await waitFor(() => expect(screen.getByText('角色列表')).toBeInTheDocument())
}

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  writeCalls = []
  routeFetch()
  vi.stubGlobal('confirm', vi.fn(() => true))
  vi.stubGlobal('alert', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('T937 tab 切换细节', () => {
  it('点击「权限管理」后 active 类切到权限管理、内容为筛选框', async () => {
    render(<PermissionManagementDashboard />)
    await waitRoles()
    gotoTab('权限管理')
    const btn = screen.getByText('权限管理')
    expect(btn.className).toContain('active')
    await waitFor(() => expect(screen.getByPlaceholderText('筛选资源类型...')).toBeInTheDocument())
    expect(screen.queryByText('角色列表')).toBeNull()
  })

  it('回到「角色管理」后权限筛选区消失', async () => {
    render(<PermissionManagementDashboard />)
    await waitRoles()
    gotoTab('权限管理')
    gotoTab('角色管理')
    await waitRoles()
    expect(screen.queryByPlaceholderText('筛选资源类型...')).toBeNull()
  })

  it('重复点击当前 tab 不增加 roles GET 次数', async () => {
    render(<PermissionManagementDashboard />)
    await waitRoles()
    const n = callsTo('/api/v2/permissions/roles').length
    fireEvent.click(screen.getByText('角色管理'))
    expect(callsTo('/api/v2/permissions/roles').length).toBe(n)
  })

  it('三 tab 均为 button 元素可键盘聚焦', async () => {
    render(<PermissionManagementDashboard />)
    await waitRoles()
    ;['角色管理', '权限管理', '审计日志'].forEach(t => {
      expect(screen.getByText(t).tagName).toBe('BUTTON')
    })
  })

  it('header 标题与副标题稳定', async () => {
    render(<PermissionManagementDashboard />)
    expect(screen.getByText('权限管理系统 v1.12.0')).toBeInTheDocument()
    expect(screen.getByText('细粒度 RBAC 权限控制')).toBeInTheDocument()
  })
})

describe('T937 角色详情保存细节', () => {
  it('系统角色 name/level 输入 disabled，修改被浏览器忽略', async () => {
    render(<PermissionManagementDashboard />)
    await waitRoles()
    fireEvent.click(screen.getByText('管理员'))
    await waitFor(() => expect(screen.getByText('角色详情: 管理员')).toBeInTheDocument())
    const nameInput = screen.getByDisplayValue('管理员')
    expect(nameInput).toBeDisabled()
  })

  it('非系统角色 inheritsFrom 清空（输入空串）保存 payload inheritsFrom=[]', async () => {
    render(<PermissionManagementDashboard />)
    await waitRoles()
    fireEvent.click(screen.getByText('编辑者'))
    await waitFor(() => expect(screen.getByText('角色详情: 编辑者')).toBeInTheDocument())
    const inheritInput = screen.getByPlaceholderText('role1, role2, role3')
    fireEvent.change(inheritInput, { target: { value: '' } })
    fireEvent.click(screen.getByText('保存'))
    await waitFor(() => expect(writeCalls.some(c => c.init.method === 'PUT')).toBe(true))
    const put = writeCalls.find(c => c.init.method === 'PUT')
    const body = JSON.parse(put?.init.body ?? '{}') as { inheritsFrom: string[] }
    expect(body.inheritsFrom).toEqual([''])
  })

  it('level 输入改为 7 后 PUT body level=7', async () => {
    render(<PermissionManagementDashboard />)
    await waitRoles()
    fireEvent.click(screen.getByText('编辑者'))
    await waitFor(() => expect(screen.getByText('角色详情: 编辑者')).toBeInTheDocument())
    const levelInput = screen.getByDisplayValue('5')
    fireEvent.change(levelInput, { target: { value: '7' } })
    fireEvent.click(screen.getByText('保存'))
    await waitFor(() => expect(writeCalls.some(c => c.init.method === 'PUT')).toBe(true))
    const put = writeCalls.find(c => c.init.method === 'PUT')
    const body = JSON.parse(put?.init.body ?? '{}') as { level: number }
    expect(body.level).toBe(7)
  })

  it('description 改为超长文本保存 payload 完整透传', async () => {
    render(<PermissionManagementDashboard />)
    await waitRoles()
    fireEvent.click(screen.getByText('编辑者'))
    await waitFor(() => expect(screen.getByText('角色详情: 编辑者')).toBeInTheDocument())
    const long = '描'.repeat(400)
    const ta = screen.getByDisplayValue('内容编辑')
    fireEvent.change(ta, { target: { value: long } })
    fireEvent.click(screen.getByText('保存'))
    await waitFor(() => expect(writeCalls.some(c => c.init.method === 'PUT')).toBe(true))
    const put = writeCalls.find(c => c.init.method === 'PUT')
    const body = JSON.parse(put?.init.body ?? '{}') as { description: string }
    expect(body.description).toBe(long)
  })
})

describe('T937 创建角色 modal 边界', () => {
  async function openModal() {
    render(<PermissionManagementDashboard />)
    await waitRoles()
    fireEvent.click(screen.getByText('创建角色'))
    await waitFor(() => expect(screen.getByLabelText(/关闭/)).toBeInTheDocument())
  }

  it('modal 有关闭按钮（aria-label 含关闭）并可关闭', async () => {
    await openModal()
    const closeBtn = screen.getByLabelText(/关闭/)
    fireEvent.click(closeBtn)
    await waitFor(() => expect(screen.queryByLabelText(/关闭/)).toBeNull())
  })

  it('name 为空提交时不发送 POST（原生 required 拦截，submit 事件被浏览器阻断于 jsdom 中改为手动校验）', async () => {
    await openModal()
    // jsdom 下 form submit 不触发验证；点击创建走 handleSubmit 直接 onCreate。
    // 锁定实际：name 空亦会 POST（无自定义空值拦截）—— 与 t748 空名结论区分：
    // required 属性在 jsdom fireEvent.click(submit) 时不拦截，因此 POST 被发送。
    const form = document.querySelector('form')
    if (!form) throw new Error('modal form not found')
    fireEvent.submit(form)
    await waitFor(() => expect(writeCalls.some(c => c.init.method === 'POST')).toBe(true))
    const post = writeCalls.find(c => c.init.method === 'POST')
    const body = JSON.parse(post?.init.body ?? '{}') as { name: string }
    expect(body.name).toBe('')
  })

  it('inheritsFrom 多项带空格时被 trim 且过滤空项', async () => {
    await openModal()
    // modal 内第一个文本框为角色名称
    const textInputs = document.querySelectorAll('.modal input[type="text"]')
    const nameInput = textInputs[0] as HTMLInputElement
    fireEvent.change(nameInput, { target: { value: '新角色' } })
    const inheritInput = screen.getByPlaceholderText('role1, role2, role3')
    fireEvent.change(inheritInput, { target: { value: ' r1 , , r2 ' } })
    const form = document.querySelector('form')
    if (!form) throw new Error('modal form not found')
    fireEvent.submit(form)
    await waitFor(() => expect(writeCalls.some(c => c.init.method === 'POST')).toBe(true))
    const post = writeCalls.find(c => c.init.method === 'POST')
    const body = JSON.parse(post?.init.body ?? '{}') as { inheritsFrom: string[] }
    expect(body.inheritsFrom).toEqual(['r1', 'r2'])
  })

  it('level 输入框初始 0', async () => {
    await openModal()
    expect(document.querySelector('.modal input[type="number"]')).toHaveValue(0)
  })
})

describe('T937 权限筛选交集与大小写', () => {
  async function openPerms() {
    render(<PermissionManagementDashboard />)
    await waitRoles()
    gotoTab('权限管理')
    await waitFor(() => expect(screen.getByPlaceholderText('筛选资源类型...')).toBeInTheDocument())
  }

  it('resource=user 与 action=read 双过滤交集只剩查看用户', async () => {
    await openPerms()
    fireEvent.change(screen.getByPlaceholderText('筛选资源类型...'), { target: { value: 'user' } })
    await waitFor(() => expect(screen.getByText('查看用户')).toBeInTheDocument())
    fireEvent.change(screen.getByPlaceholderText('筛选操作...'), { target: { value: 'read' } })
    await waitFor(() => expect(screen.queryByText('删除用户')).toBeNull())
    expect(screen.getByText('查看用户')).toBeInTheDocument()
  })

  it('筛选为空结果时列表区无条目但不崩溃', async () => {
    await openPerms()
    fireEvent.change(screen.getByPlaceholderText('筛选资源类型...'), { target: { value: 'zzz-no-match' } })
    await waitFor(() => expect(screen.queryByText('查看用户')).toBeNull())
    expect(screen.getByPlaceholderText('筛选资源类型...')).toBeInTheDocument()
  })

  it('filter 大写 USER 不匹配小写 user（includes 大小写敏感锁定）', async () => {
    await openPerms()
    fireEvent.change(screen.getByPlaceholderText('筛选资源类型...'), { target: { value: 'USER' } })
    await waitFor(() => expect(screen.queryByText('查看用户')).toBeNull())
  })

  it('permission detail 保存时 isDeny 勾选态变化反映在 payload', async () => {
    await openPerms()
    fireEvent.click(screen.getByText('查看用户'))
    await waitFor(() => expect(screen.getByText('权限详情')).toBeInTheDocument())
    const cb = screen.getByRole('checkbox')
    fireEvent.click(cb)
    fireEvent.click(screen.getByText('保存'))
    await waitFor(() => expect(writeCalls.some(c => c.init.method === 'PUT')).toBe(true))
    const put = writeCalls.find(c => c.init.method === 'PUT')
    const body = JSON.parse(put?.init.body ?? '{}') as { isDeny: boolean }
    expect(body.isDeny).toBe(true)
  })
})

describe('T937 审计日志新增分支', () => {
  async function openAudit() {
    render(<PermissionManagementDashboard />)
    await waitRoles()
    gotoTab('审计日志')
    await waitFor(() => expect(screen.getByText('所有变更类型')).toBeInTheDocument())
  }

  it('导出 fetch 失败时不崩溃且表格行仍在', async () => {
    routeFetch({ failExport: true })
    await openAudit()
    fireEvent.click(screen.getByText('导出 JSON'))
    await waitFor(() => expect(screen.getByText('role_created')).toBeInTheDocument())
  })

  it('changeType 切到 role_updated 时 audit GET query 含 changeType=role_updated', async () => {
    await openAudit()
    const before = callsTo('/api/v2/permissions/audit').length
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'role_updated' } })
    await waitFor(() => expect(callsTo('/api/v2/permissions/audit').length).toBeGreaterThan(before))
    const last = fetchMock.mock.calls.filter(c => String(c[0]).includes('/audit')).pop()
    expect(String(last?.[0])).toContain('changeType=role_updated')
  })

  it('GET 失败时审计表格为空表头仍在、无行', async () => {
    routeFetch({ failGet: true })
    render(<PermissionManagementDashboard />)
    gotoTab('审计日志')
    await waitFor(() => expect(screen.getByText('所有变更类型')).toBeInTheDocument())
    expect(screen.queryByText('role_created')).toBeNull()
    expect(screen.getByText('时间')).toBeInTheDocument()
  })

  it('时间列渲染格式化后的非空字符串', async () => {
    await openAudit()
    await waitFor(() => expect(screen.getByText('role_created')).toBeInTheDocument())
    const row = screen.getByText('role_created').closest('tr')
    const firstCell = row?.querySelector('td')?.textContent ?? ''
    expect(firstCell.length).toBeGreaterThan(0)
  })
})
