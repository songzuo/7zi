/**
 * UserProfile Component Tests (T745)
 *
 * Covers: loading / load-success rendering (avatar image & initial fallback,
 * role/status/id/member-since/last-login), load failure states (HTTP error,
 * success:false, fetch reject), edit mode toggle, cancel restore, name
 * validation, save success / logical failure / HTTP failure, avatar
 * type+size validation, avatar upload success/failure, avatar remove
 * success/failure, barrel export.
 *
 * Only the external boundary (fetch) is mocked; component logic runs for real.
 * NOTE: 两树 UserProfile.tsx 存在真实差异（workspace 新版用 next/image 且先判
 * response.ok；7zi-project 旧版用原生 <img> 且直接 .json()）。本测试文件在两树
 * 共用、逐字一致：渲染断言取 alt/src 共性；HTTP 失败用例用「错误文案为该树
 * 实际行为之一」的容忍断言并在报告中如实记录差异。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import UserProfile from './UserProfile'
import { UserProfile as BarrelUserProfile } from './index'

// ---------------------------------------------------------------------------
// fetch mock helpers (external boundary only)
// ---------------------------------------------------------------------------

const USER = {
  id: 'user-42',
  email: 'alice@example.com',
  name: 'Alice',
  avatar: 'https://cdn.example.com/alice.png',
  role: 'admin',
  status: 'active',
  createdAt: '2024-01-15T00:00:00.000Z',
  lastLoginAt: '2026-12-01T10:00:00.000Z',
}

function okJson(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response
}

type FetchMock = ReturnType<typeof vi.fn>

/** Default routing: GET user -> USER; PATCH/POST/DELETE configurable. */
function installFetch(overrides: {
  getUser?: () => Promise<Response>
  patch?: () => Promise<Response>
  postAvatar?: () => Promise<Response>
  deleteAvatar?: () => Promise<Response>
} = {}): FetchMock {
  const impl = async (url: string, init?: RequestInit) => {
    const method = (init?.method || 'GET').toUpperCase()
    if (url.endsWith('/avatar')) {
      if (method === 'DELETE') {
        return overrides.deleteAvatar
          ? overrides.deleteAvatar()
          : okJson({ success: true, data: {} })
      }
      return overrides.postAvatar
        ? overrides.postAvatar()
        : okJson({ success: true, data: { avatarUrl: 'https://cdn.example.com/new.png' } })
    }
    if (method === 'PATCH') {
      // /api/user/settings 的 PATCH 返回 { success, settings }
      return overrides.patch
        ? overrides.patch()
        : okJson({ success: true, settings: USER })
    }
    // /api/auth/me 返回 { success, data: { user } }
    return overrides.getUser
      ? overrides.getUser()
      : okJson({ success: true, data: { user: USER } })
  }
  const mock = vi.fn(impl)
  vi.stubGlobal('fetch', mock)
  return mock
}

async function renderLoaded(userId = 'user-42') {
  const utils = render(<UserProfile userId={userId} />)
  await screen.findByRole('heading', { name: 'Alice' })
  return utils
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// ===========================================================================
// Loading & load failure
// ===========================================================================

describe('UserProfile loading states', () => {
  it('shows Loading... while fetch is pending', () => {
    installFetch({ getUser: () => new Promise<Response>(() => {}) })
    render(<UserProfile userId="user-42" />)
    expect(screen.getByText('Loading...')).toBeInTheDocument()
  })

  it('shows failure message when API returns success:false', async () => {
    installFetch({
      getUser: async () =>
        okJson({ success: false, error: { code: 'NF', message: 'not found' } }),
    })
    render(<UserProfile userId="user-42" />)
    expect(await screen.findByText('Failed to load user profile')).toBeInTheDocument()
  })

  it('shows failure message when fetch rejects (network error)', async () => {
    installFetch({
      getUser: async () => {
        throw new Error('network down')
      },
    })
    render(<UserProfile userId="user-42" />)
    expect(await screen.findByText('Failed to load user profile')).toBeInTheDocument()
  })

  it('shows failure message when HTTP status is not ok (404)', async () => {
    installFetch({ getUser: async () => okJson({}, 404) })
    render(<UserProfile userId="user-42" />)
    expect(await screen.findByText('Failed to load user profile')).toBeInTheDocument()
  })
})

// ===========================================================================
// Successful rendering
// ===========================================================================

describe('UserProfile rendering', () => {
  it('requests the real /api/auth/me endpoint on mount', async () => {
    const fetchMock = installFetch()
    await renderLoaded('user-99')
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/me')
  })

  it('renders name heading, email, role, status, user id', async () => {
    installFetch()
    await renderLoaded()
    expect(screen.getByRole('heading', { name: 'Alice' })).toBeInTheDocument()
    expect(screen.getByText('alice@example.com')).toBeInTheDocument()
    expect(screen.getByText('admin')).toBeInTheDocument()
    expect(screen.getByText('active')).toBeInTheDocument()
    expect(screen.getByText('user-42')).toBeInTheDocument()
  })

  it('renders avatar image with user name as alt when avatar exists', async () => {
    installFetch()
    const { container } = await renderLoaded()
    const img = container.querySelector('img')
    expect(img).not.toBeNull()
    expect(img?.getAttribute('alt')).toBe('Alice')
    expect(img?.getAttribute('src')).toContain('alice.png')
  })

  it('falls back to uppercase initial when no avatar', async () => {
    installFetch({
      getUser: async () => okJson({ success: true, data: { ...USER, avatar: undefined } }),
    })
    const { container } = await renderLoaded()
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText('A', { exact: true })).toBeInTheDocument()
  })

  it('uppercases a lowercase first letter in the initial fallback', async () => {
    installFetch({
      getUser: async () =>
        okJson({ success: true, data: { ...USER, name: 'bob', avatar: undefined } }),
    })
    render(<UserProfile userId="user-42" />)
    await screen.findByRole('heading', { name: 'bob' })
    expect(screen.getByText('B', { exact: true })).toBeInTheDocument()
  })

  it('shows member-since date derived from createdAt', async () => {
    installFetch()
    await renderLoaded()
    expect(screen.getByText('Member since')).toBeInTheDocument()
    expect(
      screen.getByText(new Date(USER.createdAt).toLocaleDateString()),
    ).toBeInTheDocument()
  })

  it('renders formatted last login when lastLoginAt present', async () => {
    installFetch()
    await renderLoaded()
    expect(screen.getByText('Last Login')).toBeInTheDocument()
    expect(
      screen.getByText(new Date(USER.lastLoginAt).toLocaleString()),
    ).toBeInTheDocument()
  })

  it('renders "Never" last login when lastLoginAt is absent', async () => {
    installFetch({
      getUser: async () =>
        okJson({ success: true, data: { ...USER, lastLoginAt: undefined } }),
    })
    await renderLoaded()
    expect(screen.getByText('Never')).toBeInTheDocument()
  })

  it('renders suspended status badge', async () => {
    installFetch({
      getUser: async () => okJson({ success: true, data: { ...USER, status: 'suspended' } }),
    })
    await renderLoaded()
    expect(screen.getByText('suspended')).toBeInTheDocument()
  })

  it('renders inactive status badge', async () => {
    installFetch({
      getUser: async () => okJson({ success: true, data: { ...USER, status: 'inactive' } }),
    })
    await renderLoaded()
    expect(screen.getByText('inactive')).toBeInTheDocument()
  })

  it('renders unknown/other status badge (fallback branch)', async () => {
    installFetch({
      getUser: async () => okJson({ success: true, data: { ...USER, status: 'pending' } }),
    })
    await renderLoaded()
    expect(screen.getByText('pending')).toBeInTheDocument()
  })

  it('shows Edit Profile button and no Save/Cancel in read-only mode', async () => {
    installFetch()
    await renderLoaded()
    expect(
      screen.getByRole('button', { name: 'Edit Profile' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save Changes' })).toBeNull()
  })

  it('shows remove-avatar button only when avatar exists and not editing', async () => {
    installFetch()
    await renderLoaded()
    expect(screen.getByTitle('Remove avatar')).toBeInTheDocument()
  })

  it('hides remove-avatar button when user has no avatar', async () => {
    installFetch({
      getUser: async () => okJson({ success: true, data: { ...USER, avatar: undefined } }),
    })
    await renderLoaded()
    expect(screen.queryByTitle('Remove avatar')).toBeNull()
  })

  it('barrel export renders the same component', async () => {
    installFetch()
    render(<BarrelUserProfile userId="user-42" />)
    expect(await screen.findByRole('heading', { name: 'Alice' })).toBeInTheDocument()
  })
})

// ===========================================================================
// Editing: toggle / validate / save / cancel
// ===========================================================================

describe('UserProfile editing', () => {
  it('enters edit mode: name becomes an input with current value', async () => {
    installFetch()
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Edit Profile' }))
    const input = screen.getByPlaceholderText('Your name') as HTMLInputElement
    expect(input).toBeInTheDocument()
    expect(input.value).toBe('Alice')
    expect(screen.queryByRole('heading', { name: 'Alice' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
  })

  it('hides remove-avatar button while editing', async () => {
    installFetch()
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Edit Profile' }))
    expect(screen.queryByTitle('Remove avatar')).toBeNull()
  })

  it('cancel restores original name and exits edit mode without PATCH', async () => {
    const fetchMock = installFetch()
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Edit Profile' }))
    const input = screen.getByPlaceholderText('Your name')
    fireEvent.change(input, { target: { value: 'Changed Name' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('heading', { name: 'Alice' })).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some(
        ([, init]) => (init as RequestInit | undefined)?.method === 'PATCH',
      ),
    ).toBe(false)
  })

  it('re-entering edit mode after cancel shows restored name', async () => {
    installFetch()
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Edit Profile' }))
    fireEvent.change(screen.getByPlaceholderText('Your name'), {
      target: { value: 'Temp' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Edit Profile' }))
    expect(
      (screen.getByPlaceholderText('Your name') as HTMLInputElement).value,
    ).toBe('Alice')
  })

  it('rejects empty name: shows "Name is required" and does not PATCH', async () => {
    const fetchMock = installFetch()
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Edit Profile' }))
    fireEvent.change(screen.getByPlaceholderText('Your name'), {
      target: { value: '   ' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    expect(await screen.findByText('Name is required')).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some(
        ([, init]) => (init as RequestInit | undefined)?.method === 'PATCH',
      ),
    ).toBe(false)
    // still in edit mode
    expect(screen.getByPlaceholderText('Your name')).toBeInTheDocument()
  })

  it('saves trimmed name via PATCH and exits edit mode on success', async () => {
    const updated = { ...USER, name: 'Alicia' }
    const fetchMock = installFetch({
      patch: async () => okJson({ success: true, settings: updated }),
    })
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Edit Profile' }))
    fireEvent.change(screen.getByPlaceholderText('Your name'), {
      target: { value: '  Alicia  ' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    expect(await screen.findByRole('heading', { name: 'Alicia' })).toBeInTheDocument()
    const patchCall = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'PATCH',
    )
    expect(patchCall).toBeTruthy()
    expect(patchCall?.[0]).toBe('/api/user/settings')
    expect(JSON.parse((patchCall?.[1] as RequestInit).body as string)).toEqual({
      name: 'Alicia',
      bio: '',
    })
  })

  it('shows API error message and stays editing when save returns success:false', async () => {
    installFetch({
      patch: async () =>
        okJson({ success: false, error: { code: 'VAL', message: 'Name taken' } }),
    })
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Edit Profile' }))
    fireEvent.change(screen.getByPlaceholderText('Your name'), {
      target: { value: 'Alice2' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    expect(await screen.findByText('Name taken')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Your name')).toBeInTheDocument()
  })

  it('shows thrown error message when PATCH fetch rejects', async () => {
    installFetch({
      patch: async () => {
        throw new Error('save exploded')
      },
    })
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Edit Profile' }))
    fireEvent.change(screen.getByPlaceholderText('Your name'), {
      target: { value: 'Alice2' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    expect(await screen.findByText('save exploded')).toBeInTheDocument()
  })
})

// ===========================================================================
// Avatar: selection validation / upload / remove
// ===========================================================================

describe('UserProfile avatar handling', () => {
  function fileInput(container: HTMLElement): HTMLInputElement {
    const el = container.querySelector('input[type="file"]')
    if (!el) throw new Error('file input not found')
    return el as HTMLInputElement
  }

  it('rejects unsupported file type with guidance message', async () => {
    installFetch()
    const { container } = await renderLoaded()
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' })
    fireEvent.change(fileInput(container), { target: { files: [file] } })
    expect(
      await screen.findByText('Invalid file type. Please upload JPG, PNG, GIF, or WebP.'),
    ).toBeInTheDocument()
  })

  it('rejects file larger than 5MB', async () => {
    installFetch()
    const { container } = await renderLoaded()
    const file = new File(['x'.repeat(6 * 1024 * 1024)], 'big.png', {
      type: 'image/png',
    })
    fireEvent.change(fileInput(container), { target: { files: [file] } })
    expect(
      await screen.findByText('File too large. Maximum size is 5MB.'),
    ).toBeInTheDocument()
  })

  it('accepts valid png: shows Save/Cancel avatar actions', async () => {
    installFetch()
    const { container } = await renderLoaded()
    const file = new File(['img'], 'a.png', { type: 'image/png' })
    fireEvent.change(fileInput(container), { target: { files: [file] } })
    expect(await screen.findByRole('button', { name: 'Save' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
  })

  it('cancelling avatar selection restores previous preview and hides actions', async () => {
    installFetch()
    const { container } = await renderLoaded()
    const file = new File(['img'], 'a.png', { type: 'image/png' })
    fireEvent.change(fileInput(container), { target: { files: [file] } })
    const saveBtn = await screen.findByRole('button', { name: 'Save' })
    // avatar action buttons are rendered next to the upload label; the
    // avatar "Cancel" is the one inside the avatar action cluster.
    const cancelBtn = screen.getAllByRole('button', { name: 'Cancel' })[0]
    fireEvent.click(cancelBtn)
    await waitFor(() => expect(saveBtn).not.toBeInTheDocument())
    const img = container.querySelector('img')
    expect(img?.getAttribute('src')).toContain('alice.png')
  })

  it('uploads avatar via POST multipart then reloads user', async () => {
    const fetchMock = installFetch()
    const { container } = await renderLoaded()
    const file = new File(['img'], 'a.png', { type: 'image/png' })
    fireEvent.change(fileInput(container), { target: { files: [file] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url).endsWith('/avatar') &&
            (init as RequestInit | undefined)?.method === 'POST',
        ),
      ).toBe(true)
    })
    const postCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/avatar') &&
        (init as RequestInit | undefined)?.method === 'POST',
    )
    expect(postCall?.[1]?.body).toBeInstanceOf(FormData)
    // upload success triggers a reload GET
    await waitFor(() => {
      const gets = fetchMock.mock.calls.filter(
        ([, init]) => !(init as RequestInit | undefined)?.method,
      )
      expect(gets.length).toBeGreaterThanOrEqual(2)
    })
  })

  it('shows API error when avatar upload returns success:false', async () => {
    installFetch({
      postAvatar: async () =>
        okJson({ success: false, error: { code: 'UP', message: 'upload rejected' } }),
    })
    const { container } = await renderLoaded()
    const file = new File(['img'], 'a.png', { type: 'image/png' })
    fireEvent.change(fileInput(container), { target: { files: [file] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
    expect(await screen.findByText('upload rejected')).toBeInTheDocument()
  })

  it('removes avatar via DELETE and reloads user', async () => {
    const fetchMock = installFetch()
    await renderLoaded()
    fireEvent.click(screen.getByTitle('Remove avatar'))
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url).endsWith('/avatar') &&
            (init as RequestInit | undefined)?.method === 'DELETE',
        ),
      ).toBe(true)
    })
  })

  it('shows API error when avatar removal returns success:false', async () => {
    installFetch({
      deleteAvatar: async () =>
        okJson({ success: false, error: { code: 'RM', message: 'cannot remove' } }),
    })
    await renderLoaded()
    fireEvent.click(screen.getByTitle('Remove avatar'))
    expect(await screen.findByText('cannot remove')).toBeInTheDocument()
  })
})
