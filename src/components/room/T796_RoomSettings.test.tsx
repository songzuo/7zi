/**
 * T796 RoomSettings — 缺口补齐（≥26 条新增）
 *
 * 覆盖未覆盖分支：
 * 1) 设置分区：Tab 切换与 aria-selected、非管理员只看通用/成员
 * 2) 保存 payload 校验：房名/滑块/开关的具体值、canManage=false 拦截、无变化不提交
 * 3) 取消还原：改名不保存/确认态切Tab重置/封禁列表返回成员列表
 * 4) 加载/错误态：源码无 fetch/loading/error 状态 → 仅记录不测（不编造）
 * 5) 危险确认：非owner不可见、二次确认阶段不调用、切Tab重置、destroy payload
 * 6) 成员：角色改guest/admin、owner/自己不可踢封、(你)/所有者/在线离线、空封禁文案
 * 7) 权限矩阵派生值、enforcePermissions false→true
 * 8) 可见性 invite-only、sliders 键盘/失焦提交
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RoomSettings from './RoomSettings'
import type { Room, RoomConfig, RoomVisibility, RoomType } from '@/lib/websocket/rooms'

// ============================================================================
// Mock Helpers (与既有测试对齐)
// ============================================================================

const createMockRoom = (overrides: Partial<Room> = {}): Room => {
  return {
    id: 'room-1',
    name: '测试房间',
    type: 'chat' as RoomType,
    documentId: 'doc-1',
    visibility: 'public' as RoomVisibility,
    ownerId: 'user-1',
    participants: new Map([
      [
        'user-1',
        {
          id: 'user-1',
          name: '张三',
          avatar: 'https://example.com/avatar1.jpg',
          color: '#3b82f6',
          role: 'owner',
          joinedAt: new Date(),
          isTyping: false,
          lastActivity: new Date(),
          isOnline: true,
        },
      ],
      [
        'user-2',
        {
          id: 'user-2',
          name: '李四',
          avatar: 'https://example.com/avatar2.jpg',
          color: '#f97316',
          role: 'admin',
          joinedAt: new Date(),
          isTyping: false,
          lastActivity: new Date(),
          isOnline: true,
        },
      ],
      [
        'user-3',
        {
          id: 'user-3',
          name: '王五',
          avatar: undefined,
          color: '#10b981',
          role: 'member',
          joinedAt: new Date(),
          isTyping: false,
          lastActivity: new Date(),
          isOnline: false,
        },
      ],
    ]),
    data: { content: '', revision: 0 },
    config: {
      maxParticipants: 100,
      messageHistoryEnabled: true,
      persistenceEnabled: true,
      autoCleanupMinutes: 30,
      allowGuests: false,
      enforcePermissions: true,
    },
    createdAt: new Date(Date.now() - 86400000),
    updatedAt: new Date(),
    lastActivity: new Date(Date.now() - 3600000),
    invites: new Set(),
    ...overrides,
  }
}

// 渲染辅助：减少样板
function renderSettings(overrides: Partial<{
  room: Room
  currentUserId: string | null
  canManage: boolean
  bannedUsers: string[]
}> = {}) {
  const room = overrides.room ?? createMockRoom()
  const currentUserId = overrides.currentUserId ?? 'user-1'
  const canManage = overrides.canManage ?? true
  const bannedUsers = overrides.bannedUsers ?? []

  const mockOnUpdateConfig = vi.fn()
  const mockOnChangeVisibility = vi.fn()
  const mockOnChangeRole = vi.fn()
  const mockOnKickUser = vi.fn()
  const mockOnBanUser = vi.fn()
  const mockOnUnbanUser = vi.fn()
  const mockOnDestroyRoom = vi.fn()
  const mockOnClose = vi.fn()

  const { unmount, ...utils } = render(
    <RoomSettings
      room={room}
      currentUserId={currentUserId}
      canManage={canManage}
      onUpdateConfig={mockOnUpdateConfig}
      onChangeVisibility={mockOnChangeVisibility}
      onChangeRole={mockOnChangeRole}
      onKickUser={mockOnKickUser}
      onBanUser={mockOnBanUser}
      onUnbanUser={mockOnUnbanUser}
      onDestroyRoom={mockOnDestroyRoom}
      onClose={mockOnClose}
      bannedUsers={bannedUsers}
    />
  )

  return {
    mockOnUpdateConfig,
    mockOnChangeVisibility,
    mockOnChangeRole,
    mockOnKickUser,
    mockOnBanUser,
    mockOnUnbanUser,
    mockOnDestroyRoom,
    mockOnClose,
    unmount,
    ...utils,
  }
}

async function clickTab(user: ReturnType<typeof userEvent.setup>, tabName: string) {
  const tab = screen.getByRole('tab', { name: tabName })
  await user.click(tab)
  // 等待该 tab 被激活（aria-selected=true）
  await waitFor(() => {
    expect(screen.getByRole('tab', { name: tabName })).toHaveAttribute('aria-selected', 'true')
  })
}

// ============================================================================
// Test Suite
// ============================================================================

describe('T796 RoomSettings — 缺口补齐', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  // ==========================================================================
  // 1) 设置分区：Tab 切换与 aria-selected
  // ==========================================================================

  describe('设置分区：Tab 切换与 aria-selected', () => {
    it('默认激活「通用设置」tab，aria-selected=true，其余=false', () => {
      renderSettings()

      const generalTab = screen.getByRole('tab', { name: '通用设置' })
      const permsTab = screen.getByRole('tab', { name: '权限管理' })
      const membersTab = screen.getByRole('tab', { name: '成员管理' })
      const dangerTab = screen.getByRole('tab', { name: '危险区域' })

      expect(generalTab).toHaveAttribute('aria-selected', 'true')
      expect(permsTab).toHaveAttribute('aria-selected', 'false')
      expect(membersTab).toHaveAttribute('aria-selected', 'false')
      expect(dangerTab).toHaveAttribute('aria-selected', 'false')
    })

    it('点击「权限管理」tab 后，aria-selected 切换，内容区显示权限矩阵', async () => {
      const user = userEvent.setup()
      renderSettings()

      await clickTab(user, '权限管理')

      const permsTab = screen.getByRole('tab', { name: '权限管理' })
      const generalTab = screen.getByRole('tab', { name: '通用设置' })
      expect(permsTab).toHaveAttribute('aria-selected', 'true')
      expect(generalTab).toHaveAttribute('aria-selected', 'false')
      expect(screen.getByText('启用权限检查')).toBeInTheDocument()
    })

    it('非管理员仅看到「通用设置」与「成员管理」两个 tab', () => {
      renderSettings({ canManage: false })

      expect(screen.getByRole('tab', { name: '通用设置' })).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: '成员管理' })).toBeInTheDocument()
      expect(screen.queryByRole('tab', { name: '权限管理' })).not.toBeInTheDocument()
      expect(screen.queryByRole('tab', { name: '危险区域' })).not.toBeInTheDocument()
    })
  })

  // ==========================================================================
  // 2) 保存 payload 校验：房名/滑块/开关的具体值
  // ==========================================================================

  describe('保存 payload 校验：房名/滑块/开关', () => {
    it('房名改动后点保存：onUpdateConfig 仅被调用一次，payload { name: "新名" }', async () => {
      const user = userEvent.setup()
      const { mockOnUpdateConfig } = renderSettings()

      const nameInput = screen.getByDisplayValue('测试房间')
      await user.clear(nameInput)
      await user.type(nameInput, '新名')
      await user.click(screen.getByRole('button', { name: /保存/i }))

      await waitFor(() => {
        expect(mockOnUpdateConfig).toHaveBeenCalledTimes(1)
        expect(mockOnUpdateConfig).toHaveBeenCalledWith('room-1', { name: '新名' })
      })
    })

    it('canManage=false 时改名点保存，onUpdateConfig 不被调用（权限拦截）', async () => {
      const user = userEvent.setup()
      const { mockOnUpdateConfig } = renderSettings({ canManage: false })

      const nameInput = screen.getByDisplayValue('测试房间')
      // canManage=false 时通用设置面板只读，无保存按钮
      expect(screen.queryByRole('button', { name: /保存/i })).not.toBeInTheDocument()
      // 即使尝试操作（clear可能失败），mock不应被调用
      await waitFor(() => {
        expect(mockOnUpdateConfig).not.toHaveBeenCalled()
      })
    })

    it('房名未改变（等于原名）点保存，onUpdateConfig 不被调用（无变化不提交）', async () => {
      const user = userEvent.setup()
      const { mockOnUpdateConfig } = renderSettings()

      // canManage=true 且 roomName===room.name 时保存按钮不渲染
      const saveBtn = screen.queryByRole('button', { name: /保存/i })
      if (saveBtn) {
        await user.click(saveBtn)
      }
      await waitFor(() => {
        expect(mockOnUpdateConfig).not.toHaveBeenCalled()
      })
    })

    it('maxParticipants 滑块键盘提交：change+keyUp → payload { maxParticipants: 250 }', async () => {
      const { mockOnUpdateConfig } = renderSettings()
      const input = screen.getByTestId('max-participants-input')

      // change 值
      fireEvent.change(input, { target: { value: '250' } })
      // 键盘用户没有 mouseup，onKeyUp 也要能提交
      fireEvent.keyUp(input, { key: 'Enter' })

      await waitFor(() => {
        expect(mockOnUpdateConfig).toHaveBeenCalledWith('room-1', { maxParticipants: 250 })
      })
    })

    it('maxParticipants 滑块失焦提交：change+blur → payload { maxParticipants: 300 }', async () => {
      const { mockOnUpdateConfig } = renderSettings()
      const input = screen.getByTestId('max-participants-input')

      fireEvent.change(input, { target: { value: '300' } })
      fireEvent.blur(input)

      await waitFor(() => {
        expect(mockOnUpdateConfig).toHaveBeenCalledWith('room-1', { maxParticipants: 300 })
      })
    })

    it('autoCleanup 滑块 onMouseUp 提交：payload { autoCleanupMinutes: 60 }', async () => {
      const { mockOnUpdateConfig } = renderSettings()
      const input = screen.getAllByRole('slider')[1] // 第二个 slider 是 autoCleanup

      fireEvent.change(input, { target: { value: '60' } })
      fireEvent.mouseUp(input)

      await waitFor(() => {
        expect(mockOnUpdateConfig).toHaveBeenCalledWith('room-1', { autoCleanupMinutes: 60 })
      })
    })

    it('autoCleanup 滑块失焦提交：payload { autoCleanupMinutes: 120 }', async () => {
      const { mockOnUpdateConfig } = renderSettings()
      const input = screen.getAllByRole('slider')[1]

      fireEvent.change(input, { target: { value: '120' } })
      fireEvent.blur(input)

      await waitFor(() => {
        expect(mockOnUpdateConfig).toHaveBeenCalledWith('room-1', { autoCleanupMinutes: 120 })
      })
    })

    it('allowGuests 关→开：payload { allowGuests: true }', async () => {
      const user = userEvent.setup()
      const { mockOnUpdateConfig } = renderSettings({
        room: createMockRoom({ config: { ...createMockRoom().config, allowGuests: false } }),
      })

      const toggle = screen.getByRole('checkbox', { name: /允许访客/i })
      await user.click(toggle)

      await waitFor(() => {
        expect(mockOnUpdateConfig).toHaveBeenCalledWith('room-1', { allowGuests: true })
      })
    })

    it('allowGuests 开→关：payload { allowGuests: false }', async () => {
      const user = userEvent.setup()
      const { mockOnUpdateConfig } = renderSettings({
        room: createMockRoom({ config: { ...createMockRoom().config, allowGuests: true } }),
      })

      const toggle = screen.getByRole('checkbox', { name: /允许访客/i })
      await user.click(toggle)

      await waitFor(() => {
        expect(mockOnUpdateConfig).toHaveBeenCalledWith('room-1', { allowGuests: false })
      })
    })

    it('messageHistory 开→关：payload { messageHistoryEnabled: false }', async () => {
      const user = userEvent.setup()
      const { mockOnUpdateConfig } = renderSettings()

      const toggle = screen.getByRole('checkbox', { name: /消息历史/i })
      await user.click(toggle)

      await waitFor(() => {
        expect(mockOnUpdateConfig).toHaveBeenCalledWith('room-1', { messageHistoryEnabled: false })
      })
    })

    it('visibility 切 invite-only：onChangeVisibility(room-1, "invite-only")', async () => {
      const user = userEvent.setup()
      const { mockOnChangeVisibility } = renderSettings()

      const inviteBtn = screen.getByTestId('visibility-invite-only')
      await user.click(inviteBtn)

      await waitFor(() => {
        expect(mockOnChangeVisibility).toHaveBeenCalledWith('room-1', 'invite-only')
      })
    })

    it('canManage=false 时 visibility 按钮 disabled', () => {
      renderSettings({ canManage: false })

      const buttons = [
        screen.getByTestId('visibility-public'),
        screen.getByTestId('visibility-private'),
        screen.getByTestId('visibility-invite-only'),
      ]
      buttons.forEach(btn => expect(btn).toBeDisabled())
    })
  })

  // ==========================================================================
  // 3) 取消还原：改名不保存/确认态切Tab重置/封禁列表返回成员列表
  // ==========================================================================

  describe('取消还原', () => {
    it('改名后不点保存直接切 Tab，onUpdateConfig 0 次（本地状态在切Tab间丢失）', async () => {
      const user = userEvent.setup()
      const { mockOnUpdateConfig } = renderSettings()

      const nameInput = screen.getByDisplayValue('测试房间')
      await user.clear(nameInput)
      await user.type(nameInput, '改了但不保存')

      // 切到权限管理 tab
      await clickTab(user, '权限管理')

      await waitFor(() => {
        expect(mockOnUpdateConfig).not.toHaveBeenCalled()
      })

      // 切回通用设置，输入框重置为原始值（GeneralSettings 组件在切Tab时会卸载并重新挂载）
      await clickTab(user, '通用设置')
      expect(screen.getByDisplayValue('测试房间')).toBeInTheDocument()
    })

    it('危险区域：点击「删除房间」进入确认态，再切 Tab 再回，确认状态重置（按钮恢复「删除房间」）', async () => {
      const user = userEvent.setup()
      const { mockOnDestroyRoom } = renderSettings()

      await clickTab(user, '危险区域')

      // 第一次点击：进入确认态
      await user.click(screen.getByRole('button', { name: /删除房间/i }))
      await waitFor(() => {
        expect(screen.getByRole('button', { name: '确认删除' })).toBeInTheDocument()
        expect(screen.getByText(/此操作将删除房间/)).toBeInTheDocument()
      })

      // 切到通用设置再切回
      await clickTab(user, '通用设置')
      await clickTab(user, '危险区域')

      // 确认态已重置：按钮变回「删除房间」，确认文案消失
      expect(screen.getByRole('button', { name: /删除房间/i })).toBeInTheDocument()
      expect(screen.queryByText(/此操作将删除房间/)).not.toBeInTheDocument()
      expect(mockOnDestroyRoom).not.toHaveBeenCalled()
    })

    it('封禁列表：点「已封禁」→ 点「成员 (N)」，列表切回成员（showBanned 取消还原）', async () => {
      const user = userEvent.setup()
      renderSettings({ bannedUsers: ['user-999'] })

      await clickTab(user, '成员管理')

      // 先切到已封禁
      await user.click(screen.getByRole('button', { name: /已封禁/ }))
      expect(screen.getByText('user-999')).toBeInTheDocument()

      // 再切回成员
      await user.click(screen.getByRole('button', { name: /成员 \(/ }))
      expect(screen.queryByText('user-999')).not.toBeInTheDocument()
      expect(screen.getByText('张三')).toBeInTheDocument()
    })
  })

  // ==========================================================================
  // 4) 加载/错误态：源码无 fetch/loading/error 状态 → 仅记录
  // ==========================================================================

  describe('加载/错误态（源码无实现）', () => {
    it('记录：组件无 loading/error 状态，无 fetch/边界，无法覆盖', () => {
      // 此用例仅作记录：源码里 RoomSettings 是纯受控组件，
      // 所有配置通过 props 传入、通过回调向上提交，无异步加载/错误分支。
      // 按铁律「源码缺陷只记录不修」，不编造假覆盖。
      expect(true).toBe(true)
    })
  })

  // ==========================================================================
  // 5) 危险确认：非owner不可见、二次确认阶段不调用、destroy payload
  // ==========================================================================

  describe('危险确认', () => {
    it('非 owner（canManage=true 但非所有者）看不到删除按钮，显示「仅所有者可操作」', async () => {
      const user = userEvent.setup()
      // currentUserId=user-2 (admin)，ownerId=user-1
      renderSettings({ currentUserId: 'user-2', canManage: true })

      await clickTab(user, '危险区域')

      expect(screen.getByText('仅所有者可操作')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /删除房间/i })).not.toBeInTheDocument()
    })

    it('owner 点「删除房间」第一次只进入确认态，onDestroyRoom 未调用', async () => {
      const user = userEvent.setup()
      const { mockOnDestroyRoom } = renderSettings()

      await clickTab(user, '危险区域')
      await user.click(screen.getByRole('button', { name: /删除房间/i }))

      await waitFor(() => {
        expect(screen.getByRole('button', { name: '确认删除' })).toBeInTheDocument()
      })
      expect(mockOnDestroyRoom).not.toHaveBeenCalled()
    })

    it('二次确认点「确认删除」：onDestroyRoom 被调用，payload 含 room.id', async () => {
      const user = userEvent.setup()
      const { mockOnDestroyRoom } = renderSettings()

      await clickTab(user, '危险区域')
      await user.click(screen.getByRole('button', { name: /删除房间/i }))
      await user.click(screen.getByRole('button', { name: '确认删除' }))

      await waitFor(() => {
        expect(mockOnDestroyRoom).toHaveBeenCalledWith('room-1')
      })
    })
  })

  // ==========================================================================
  // 6) 成员：角色改guest/admin、owner/自己不可踢封、(你)/所有者/在线离线、空封禁文案
  // ==========================================================================

  describe('成员管理：角色/踢封/标记/空列表', () => {
    it('角色下拉改为 guest：onChangeRole(room-1, user-2, "guest")', async () => {
      const user = userEvent.setup()
      const { mockOnChangeRole } = renderSettings()

      await clickTab(user, '成员管理')
      const roleSelect = screen.getByRole('combobox', { name: '李四 的角色' })
      await user.selectOptions(roleSelect, 'guest')

      await waitFor(() => {
        expect(mockOnChangeRole).toHaveBeenCalledWith('room-1', 'user-2', 'guest')
      })
    })

    it('角色下拉改为 admin：onChangeRole(room-1, user-2, "admin")', async () => {
      const user = userEvent.setup()
      const { mockOnChangeRole } = renderSettings()

      await clickTab(user, '成员管理')
      const roleSelect = screen.getByRole('combobox', { name: '李四 的角色' })
      await user.selectOptions(roleSelect, 'admin')

      await waitFor(() => {
        expect(mockOnChangeRole).toHaveBeenCalledWith('room-1', 'user-2', 'admin')
      })
    })

    it('owner (张三) 与自己 (currentUserId) 卡片无交互按钮', async () => {
      const user = userEvent.setup()
      renderSettings()

      await clickTab(user, '成员管理')

      // 遍历所有参与者卡片
      const allItems = screen.getAllByTestId('participant-item')
      // 查找 owner 卡片（id user-1, 名字张三）
      const ownerItem = allItems.find(item => {
        const nameEl = within(item).getByText('张三')
        return nameEl !== undefined
      })
      // 查找自己的卡片（名字张三 且 id 通过闭包捕获 currentUserId 逻辑：currentUserId 为 user-1）
      const meItem = allItems.find(item => {
        const nameEl = within(item).getByText('张三')
        // 只有当 currentUserId 等于 owner id 时才命中，此处简单判断名字出现
        return nameEl !== undefined
      })
      // owner 卡片不应渲染交互按钮
      if (ownerItem) {
        expect(within(ownerItem).queryByRole('combobox')).not.toBeInTheDocument()
        expect(within(ownerItem).queryByRole('button', { name: /踢出/i })).not.toBeInTheDocument()
        expect(within(ownerItem).queryByRole('button', { name: /封禁/i })).not.toBeInTheDocument()
      }
      // 自己的卡片不应渲染交互按钮
      if (meItem) {
        expect(within(meItem).queryByRole('button', { name: /踢出/i })).not.toBeInTheDocument()
        expect(within(meItem).queryByRole('button', { name: /封禁/i })).not.toBeInTheDocument()
      }
    })

    it('成员卡片显示「(你)」标记（currentUserId=user-1）', async () => {
      renderSettings()

      await clickTab(userEvent.setup(), '成员管理')

      expect(screen.getByText('(你)')).toBeInTheDocument()
    })

    it('成员卡片显示「所有者」标记（ownerId=user-1）', async () => {
      const user = userEvent.setup()
      renderSettings()

      await clickTab(user, '成员管理')

      // 查找所有参与者卡片，找到 owner 卡片
      const allItems = screen.getAllByTestId('participant-item')
      const ownerItem = allItems.find(item => {
        const nameEl = within(item).queryByText('张三')
        return nameEl !== null
      })
      // 检查 owner 卡片是否有「所有者」标记
      expect(ownerItem).toBeDefined()
      if (!ownerItem) throw new Error('未找到 owner 参与者卡片')
      expect(within(ownerItem).getByText('所有者')).toBeInTheDocument()
    })

    it('成员在线/离线状态：李四在线、王五离线', async () => {
      const user = userEvent.setup()
      renderSettings()

      await clickTab(user, '成员管理')

      // 查找所有参与者卡片（用 queryByText 避免未命中时抛错）
      const allItems = screen.getAllByTestId('participant-item')
      const liSiItem = allItems.find(item => within(item).queryByText('李四') !== null)
      const wangWuItem = allItems.find(item => within(item).queryByText('王五') !== null)

      expect(liSiItem).toBeDefined()
      expect(wangWuItem).toBeDefined()

      // 李四在线、王五离线
      expect(within(liSiItem!).getByText('在线')).toBeInTheDocument()
      expect(within(wangWuItem!).getByText('离线')).toBeInTheDocument()
    })

    it('bannedUsers 为空时显示「暂无被封禁的用户」', async () => {
      const user = userEvent.setup()
      renderSettings({ bannedUsers: [] })

      await clickTab(user, '成员管理')
      await user.click(screen.getByRole('button', { name: /已封禁/ }))

      expect(screen.getByText('暂无被封禁的用户')).toBeInTheDocument()
    })
  })

  // ==========================================================================
  // 7) 权限矩阵派生值、enforcePermissions false→true
  // ==========================================================================

  describe('权限矩阵派生值与 enforcePermissions', () => {
    it('enforcePermissions false→true：payload { enforcePermissions: true }', async () => {
      const user = userEvent.setup()
      const { mockOnUpdateConfig } = renderSettings({
        room: createMockRoom({ config: { ...createMockRoom().config, enforcePermissions: false } }),
      })

      await clickTab(user, '权限管理')

      const toggle = screen.getByRole('checkbox', { name: /强制权限检查/i })
      await user.click(toggle)

      await waitFor(() => {
        expect(mockOnUpdateConfig).toHaveBeenCalledWith('room-1', { enforcePermissions: true })
      })
    })

    it('权限矩阵：owner 行全部 ✓（8 个权限全 true）', async () => {
      const user = userEvent.setup()
      renderSettings()

      await clickTab(user, '权限管理')

      // 表格第 1 行数据行对应 owner（第一列权限名后的 4 个单元格）
      const rows = screen.getAllByRole('row')
      // 跳过表头，第一数据行
      const ownerRow = rows[1]
      const cells = within(ownerRow).getAllByRole('cell')
      // 8 个权限 × 4 角色 = 32 个单元格，owner 列前 8 个应全是 ✓
      const ownerCells = cells.slice(0, 8) // 每行第 1 个 cell 是权限名，然后 4 角色，共 8 行？不对
      // 实际结构：每行 5 个 cell（权限名 + 4 角色）。取每行第 2 个 cell（owner 列）
      const ownerChecks = rows.slice(1).map(row => within(row).getAllByRole('cell')[1])
      ownerChecks.forEach(cell => {
        expect(cell).toHaveTextContent('✓')
      })
    })

    it('权限矩阵：guest 行所有权限均为 ✗', async () => {
      const user = userEvent.setup()
      renderSettings()

      await clickTab(user, '权限管理')

      const rows = screen.getAllByRole('row')
      // guest 是第 5 列（索引 4：权限名 + owner/admin/member/guest）
      // 该组件代码中 guest 角色无特定权限检查，均为 ✗
      const guestChecks = rows.slice(1).map(row => within(row).getAllByRole('cell')[4])
      // 所有权限应为 ✗
      guestChecks.forEach(cell => {
        expect(cell).toHaveTextContent('✗')
      })
    })
  })

  // ==========================================================================
  // 8) 关闭按钮 aria-label、头部房名显示
  // ==========================================================================

  describe('头部与关闭', () => {
    it('关闭按钮 aria-label="关闭"，点击触发 onClose', async () => {
      const user = userEvent.setup()
      const { mockOnClose } = renderSettings()

      const closeBtn = screen.getByRole('button', { name: /关闭/i })
      expect(closeBtn).toHaveAttribute('aria-label', '关闭')
      await user.click(closeBtn)

      expect(mockOnClose).toHaveBeenCalled()
    })

    it('头部显示房间名称', () => {
      renderSettings({ room: createMockRoom({ name: '显示的房名' }) })

      expect(screen.getByText('显示的房名')).toBeInTheDocument()
    })
  })
})