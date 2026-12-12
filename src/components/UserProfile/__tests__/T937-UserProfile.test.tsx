/**
 * T937：UserProfile 组件零覆盖补测
 * 测试文件：src/components/UserProfile/__tests__/T937-UserProfile.test.tsx
 * 用例数：≥8（渲染、props 边界、交互与回调、加载/空/错误态、无障碍）
 * Mock：next/navigation、next/image、全局 fetch；禁止真发请求。
 */

import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import UserProfile from '../UserProfile'

// --- Mock next/navigation ---
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
  }),
}))

// --- Mock next/image ---
vi.mock('next/image', () => ({
  default: (props) => {
    const { src, alt, width, height, className } = props as {
      src?: string; alt?: string; width?: number; height?: number; className?: string
    }
    return <img
      src={typeof src === 'string' ? src : ''}
      alt={alt}
      width={width}
      height={height}
      className={className}
      style={{ display: 'block' }}
    />
  },
}))

// --- Global fetch mock ---
const fetchMock = vi.fn()
global.fetch = fetchMock

const baseUser = {
  id: 'user-123',
  email: 'alice@example.com',
  name: 'Alice',
  avatar: 'https://example.com/avatar.png',
  role: 'admin',
  status: 'active',
  createdAt: new Date('2024-01-15T00:00:00Z'),
  lastLoginAt: new Date('2024-12-10T08:30:00Z'),
}

function okResponse(data: typeof baseUser) {
  return {
    ok: true,
    status: 200,
    // /api/auth/me 的真实包裹是 { success, data: { user } }
    json: async () => ({ success: true, data: { user: data } }),
  }
}

function renderUserProfile(userId = 'user-123') {
  return render(<UserProfile userId={userId} />)
}

beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockResolvedValue(okResponse(baseUser))
})

describe('UserProfile 基本渲染', () => {
  it('加载态先显示 Loading...，成功后渲染用户姓名/邮箱/角色', async () => {
    const { container } = renderUserProfile()
    expect(screen.getByText('Loading...')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument())
    expect(screen.getByText('alice@example.com')).toBeInTheDocument()
    expect(screen.getByText('admin')).toBeInTheDocument()
  })

  it('读取当前用户走真实端点 /api/auth/me', async () => {
    renderUserProfile('user-999')
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument())
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/auth/me'))
  })

  it('头像缺省时渲染姓名首字母大写，无 next/image 真图', async () => {
    fetchMock.mockResolvedValueOnce(okResponse({ ...baseUser, avatar: undefined }))
    renderUserProfile()
    await waitFor(() => expect(screen.getByText('A')).toBeInTheDocument())
    expect(screen.queryByAltText('Alice')).toBeNull()
  })
})

describe('UserProfile props 边界', () => {
  it('超长 userId 不崩溃，仍发起请求', async () => {
    const longId = 'a'.repeat(500)
    renderUserProfile(longId)
    await waitFor(() => expect(screen.getByText('Loading...')).toBeInTheDocument())
    expect(fetchMock).toHaveBeenCalled()
  })

  it('特殊字符 userId 不产生非法请求路径', async () => {
    renderUserProfile('user/with#special')
    await waitFor(() => expect(screen.getByText('Loading...')).toBeInTheDocument())
    // 端点已固定为 /api/auth/me，userId 不再拼接进路径，避免路径注入
    for (const call of fetchMock.mock.calls) {
      expect(String(call[0])).not.toContain('user/with#special')
    }
  })
})

describe('UserProfile 交互与回调', () => {
  it('点击 Edit Profile 进入编辑态，名称输入框可编辑', async () => {
    renderUserProfile()
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument())
    fireEvent.click(screen.getByText('Edit Profile'))
    const nameInput = screen.getByPlaceholderText('Your name')
    expect(nameInput).toBeInTheDocument()
    fireEvent.change(nameInput, { target: { value: 'Alice Updated' } })
    expect(nameInput).toHaveValue('Alice Updated')
  })

  it('保存空名显示 Name is required 错误，不发 PATCH 请求', async () => {
    renderUserProfile()
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument())
    fireEvent.click(screen.getByText('Edit Profile'))
    const nameInput = screen.getByPlaceholderText('Your name')
    fireEvent.change(nameInput, { target: { value: '' } })
    fireEvent.click(screen.getByText('Save Changes'))
    expect(screen.getByText('Name is required')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining('/api/user/settings'),
      expect.objectContaining({ method: 'PATCH' })
    )
  })

  it('保存成功后退出编辑态并显示更新后姓名', async () => {
    fetchMock.mockResolvedValueOnce(okResponse(baseUser))
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      // /api/user/settings 的 PATCH 返回 { success, settings }
      json: async () => ({ success: true, settings: { ...baseUser, name: 'Alice Updated' } }),
    })
    renderUserProfile()
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument())
    fireEvent.click(screen.getByText('Edit Profile'))
    const nameInput = screen.getByPlaceholderText('Your name')
    fireEvent.change(nameInput, { target: { value: 'Alice Updated' } })
    fireEvent.click(screen.getByText('Save Changes'))
    await waitFor(() => expect(screen.getByText('Alice Updated')).toBeInTheDocument())
  })
})

describe('UserProfile 加载/空/错误态', () => {
  it('fetch 非 ok 时展示 Failed to load user profile 错误态', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({}) })
    renderUserProfile()
    await waitFor(() => expect(screen.getByText('Failed to load user profile')).toBeInTheDocument())
  })

  it('fetch 抛错时展示错误态而非加载态卡住', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network down'))
    renderUserProfile()
    await waitFor(() => expect(screen.getByText('Failed to load user profile')).toBeInTheDocument())
  })

  it('lastLoginAt 缺失时显示 Never', async () => {
    fetchMock.mockResolvedValueOnce(okResponse({ ...baseUser, lastLoginAt: undefined }))
    renderUserProfile()
    await waitFor(() => expect(screen.getByText('Never')).toBeInTheDocument())
  })
})

describe('UserProfile 无障碍', () => {
  it('移除头像按钮带 title 与可访问的 svg', async () => {
    renderUserProfile()
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument())
    const removeBtn = screen.getByTitle('Remove avatar')
    expect(removeBtn).toBeInTheDocument()
    expect(removeBtn.querySelector('svg')).not.toBeNull()
  })

  it('头像图片带 alt 属性等于用户名', async () => {
    renderUserProfile()
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument())
    const avatarImg = screen.getByAltText('Alice')
    expect(avatarImg).toBeInTheDocument()
  })
})
