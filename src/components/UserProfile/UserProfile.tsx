'use client'

import { useState, useCallback, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Image from 'next/image'

interface UserProfile {
  id: string
  email: string
  name: string
  avatar?: string
  role: string
  status: string
  createdAt: Date
  lastLoginAt?: Date
}

interface EditableFields {
  name: string
  bio: string
}

interface ApiResponse<T> {
  success: boolean
  data?: T
  error?: {
    code: string
    message: string
  }
}

/**
 * UserProfile Component
 * Displays user profile with editing functionality
 */
/**
 * @param userId 已废弃。资料读取改由 /api/auth/me 按登录令牌主体确定，
 *   不再由前端拼路径（原先拼出的 /api/users/{id} 从未存在过，且存在路径注入面）。
 *   保留该 prop 仅为兼容既有调用方，不再参与任何请求。
 */
export default function UserProfile({ userId: _userId }: { userId: string }) {
  const _router = useRouter()
  const [user, setUser] = useState<UserProfile | null>(null)
  const [isEditing, setIsEditing] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [editedFields, setEditedFields] = useState<EditableFields>({
    name: '',
    bio: '',
  })
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null)
  const [avatarFile, setAvatarFile] = useState<File | null>(null)

  const loadUser = useCallback(async () => {
    try {
      // /api/auth/me 返回 { success, data: { user } }，是当前唯一真实存在的
      // 「读取当前登录用户」端点（原 /api/users/${userId} 从未存在过）。
      const response = await fetch('/api/auth/me')
      // 先判 ok 再解析 body：非 JSON 错误页（404 HTML）会让 .json() 抛错被笼统
      // 吞掉，掩盖真实的路由缺失
      if (!response.ok) {
        console.error('Failed to load user: HTTP', response.status)
        return
      }
      const payload = await response.json()

      // 兼容两种包裹：{ data: { user } } 与 { data: { ...user } }
      const raw = payload?.data?.user ?? payload?.data
      if (payload?.success && raw) {
        const profile = raw as UserProfile & { bio?: string }
        setUser(profile)
        setEditedFields({
          name: profile.name ?? '',
          bio: profile.bio ?? '',
        })
        setAvatarPreview(profile.avatar || null)
      } else {
        console.error('Failed to load user:', payload?.error)
      }
    } catch (error) {
      console.error('Error loading user:', error)
    } finally {
      setIsLoading(false)
    }
  }, [])

  // Load user data
  useEffect(() => {
    queueMicrotask(() => {
      void loadUser()
    })
  }, [loadUser])

  // Handle avatar file selection
  const handleAvatarChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      // Validate file type
      if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(file.type)) {
        setSaveError('Invalid file type. Please upload JPG, PNG, GIF, or WebP.')
        return
      }

      // Validate file size (5MB max)
      if (file.size > 5 * 1024 * 1024) {
        setSaveError('File too large. Maximum size is 5MB.')
        return
      }

      setAvatarFile(file)
      setSaveError(null)

      // Create preview
      const reader = new FileReader()
      reader.onloadend = () => {
        setAvatarPreview(reader.result as string)
      }
      reader.readAsDataURL(file)
    }
  }, [])

  // Handle avatar upload
  const handleAvatarUpload = useCallback(async () => {
    if (!avatarFile) return

    setIsSaving(true)
    setSaveError(null)

    try {
      const formData = new FormData()
      formData.append('avatar', avatarFile)

      // /api/user/avatar 接受 multipart 上传（/api/user/settings 只收字符串 avatar）
      const response = await fetch('/api/user/avatar', {
        method: 'POST',
        body: formData,
      })

      if (!response.ok) {
        throw new Error(`上传失败（HTTP ${response.status}）`)
      }

      const data: ApiResponse<{ avatarUrl: string }> = await response.json()

      if (data.success && data.data) {
        // Reload user data to get updated avatar
        await loadUser()
        setAvatarFile(null)
      } else {
        setSaveError(data.error?.message || 'Failed to upload avatar')
      }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Failed to upload avatar')
    } finally {
      setIsSaving(false)
    }
  }, [avatarFile, loadUser])

  // Handle avatar removal
  const handleAvatarRemove = useCallback(async () => {
    if (!user?.avatar) return

    setIsSaving(true)
    setSaveError(null)

    try {
      const response = await fetch('/api/user/avatar', {
        method: 'DELETE',
      })

      if (!response.ok) {
        throw new Error(`删除失败（HTTP ${response.status}）`)
      }

      const data: ApiResponse<Record<string, unknown>> = await response.json()

      if (data.success) {
        await loadUser()
      } else {
        setSaveError(data.error?.message || 'Failed to remove avatar')
      }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Failed to remove avatar')
    } finally {
      setIsSaving(false)
    }
  }, [user?.avatar, loadUser])

  // Handle profile edit
  const handleEdit = useCallback(() => {
    if (user) {
      setEditedFields({
        name: user.name,
        bio: '',
      })
    }
    setIsEditing(true)
    setSaveError(null)
  }, [user])

  // Handle profile save
  const handleSave = useCallback(async () => {
    if (!editedFields.name.trim()) {
      setSaveError('Name is required')
      return
    }

    setIsSaving(true)
    setSaveError(null)

    try {
      // /api/user/settings 是当前真实存在的资料写端点
      const response = await fetch('/api/user/settings', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: editedFields.name.trim(),
          bio: editedFields.bio.trim(),
        }),
      })

      if (!response.ok) {
        throw new Error(`更新失败（HTTP ${response.status}）`)
      }

      const payload = await response.json()

      // /api/user/settings 的 PATCH 返回 { success, settings }（settings 才是资料本体），
      // 与 { success, data } 的通用包裹不同，这里两种都兼容。
      const updated = payload?.settings ?? payload?.data
      if (payload?.success && updated) {
        setUser((prev) => (prev ? { ...prev, ...updated } : (updated as UserProfile)))
        setEditedFields({
          name: updated.name ?? editedFields.name,
          bio: updated.bio ?? editedFields.bio,
        })
        setIsEditing(false)
      } else {
        setSaveError(payload?.error?.message || 'Failed to update profile')
      }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Failed to update profile')
    } finally {
      setIsSaving(false)
    }
  }, [editedFields])

  // Handle cancel
  const handleCancel = useCallback(() => {
    setIsEditing(false)
    setAvatarFile(null)
    setAvatarPreview(user?.avatar || null)
    setSaveError(null)
    if (user) {
      setEditedFields({
        name: user.name,
        bio: '',
      })
    }
  }, [user])

  if (isLoading) {
    return (
      <div className="flex items-center justify-center p-8">
        <div className="text-zinc-500">Loading...</div>
      </div>
    )
  }

  if (!user) {
    return (
      <div className="flex items-center justify-center p-8">
        <div className="text-red-500">Failed to load user profile</div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-700 dark:bg-zinc-800">
        {/* Header */}
        <div className="bg-gradient-to-r from-cyan-500 to-purple-500 p-8">
          <div className="flex items-end gap-6">
            {/* Avatar */}
            <div className="group relative">
              <div className="flex h-32 w-32 items-center justify-center overflow-hidden rounded-full border-4 border-white bg-white shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
                {avatarPreview ? (
                  <Image
                    src={avatarPreview}
                    alt={user.name}
                    width={128}
                    height={128}
                    sizes="128px"
                    loading="lazy"
                    decoding="async"
                    unoptimized
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="text-5xl font-bold text-cyan-500">
                    {user.name.charAt(0).toUpperCase()}
                  </div>
                )}
              </div>

              {/* Avatar upload button */}
              <label className="absolute right-0 bottom-0 cursor-pointer rounded-full bg-white p-2 shadow-lg transition-colors hover:bg-zinc-100 dark:bg-zinc-900 dark:hover:bg-zinc-800">
                <svg
                  className="h-5 w-5 text-zinc-700 dark:text-zinc-300"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"
                  />
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M15 13a3 3 0 11-6 0 3 3 0 016 0z"
                  />
                </svg>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleAvatarChange}
                  className="hidden"
                />
              </label>

              {/* Avatar actions */}
              {avatarFile && (
                <div className="absolute right-0 -bottom-1 left-0 flex justify-center gap-1">
                  <button
                    onClick={handleAvatarUpload}
                    disabled={isSaving}
                    className="rounded bg-green-500 px-2 py-1 text-xs font-medium text-white hover:bg-green-600 disabled:opacity-50"
                  >
                    {isSaving ? 'Uploading...' : 'Save'}
                  </button>
                  <button
                    onClick={() => {
                      setAvatarFile(null)
                      setAvatarPreview(user.avatar || null)
                    }}
                    className="rounded bg-red-500 px-2 py-1 text-xs font-medium text-white hover:bg-red-600"
                  >
                    Cancel
                  </button>
                </div>
              )}

              {/* Remove avatar button */}
              {user.avatar && !avatarFile && !isEditing && (
                <button
                  onClick={handleAvatarRemove}
                  disabled={isSaving}
                  className="absolute top-0 right-0 rounded-full bg-red-500 p-1 text-white hover:bg-red-600 disabled:opacity-50"
                  title="Remove avatar"
                >
                  <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M6 18L18 6M6 6l12 12"
                    />
                  </svg>
                </button>
              )}
            </div>

            {/* User info */}
            <div className="flex-1 pb-2">
              {isEditing ? (
                <input
                  type="text"
                  value={editedFields.name}
                  onChange={e => setEditedFields({ ...editedFields, name: e.target.value })}
                  className="border-b-2 border-white/50 bg-transparent text-3xl font-bold text-white placeholder-white/50 outline-none focus:border-white"
                  placeholder="Your name"
                  autoFocus
                />
              ) : (
                <h1 className="text-3xl font-bold text-white">{user.name}</h1>
              )}
              <p className="mt-1 text-white/80">{user.email}</p>
            </div>
          </div>
        </div>

        {/* Content */}
        <div className="p-6">
          {/* Actions */}
          <div className="mb-6 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-sm text-zinc-500 dark:text-zinc-400">Member since</span>
              <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                {new Date(user.createdAt).toLocaleDateString()}
              </span>
            </div>
            {isEditing ? (
              <div className="flex gap-2">
                <button
                  onClick={handleCancel}
                  disabled={isSaving}
                  className="rounded-lg border border-zinc-300 px-4 py-2 text-zinc-700 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-600 dark:text-zinc-300 dark:hover:bg-zinc-700"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSave}
                  disabled={isSaving}
                  className="rounded-lg bg-cyan-500 px-4 py-2 text-white hover:bg-cyan-600 disabled:opacity-50"
                >
                  {isSaving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            ) : (
              <button
                onClick={handleEdit}
                className="rounded-lg bg-zinc-100 px-4 py-2 text-zinc-700 transition-colors hover:bg-zinc-200 dark:bg-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-600"
              >
                Edit Profile
              </button>
            )}
          </div>

          {/* Error message */}
          {saveError && (
            <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-4 dark:border-red-800 dark:bg-red-900/20">
              <p className="text-sm text-red-700 dark:text-red-400">{saveError}</p>
            </div>
          )}

          {/* User details */}
          <div className="grid grid-cols-2 gap-6">
            <div>
              <h3 className="mb-1 text-sm font-medium text-zinc-500 dark:text-zinc-400">Role</h3>
              <p className="font-medium text-zinc-900 capitalize dark:text-white">{user.role}</p>
            </div>
            <div>
              <h3 className="mb-1 text-sm font-medium text-zinc-500 dark:text-zinc-400">Status</h3>
              <span
                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  user.status === 'active'
                    ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400'
                    : user.status === 'inactive'
                      ? 'bg-zinc-100 text-zinc-800 dark:bg-zinc-900/30 dark:text-zinc-400'
                      : user.status === 'suspended'
                        ? 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400'
                        : 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400'
                }`}
              >
                {user.status}
              </span>
            </div>
            <div>
              <h3 className="mb-1 text-sm font-medium text-zinc-500 dark:text-zinc-400">
                Last Login
              </h3>
              <p className="text-zinc-900 dark:text-white">
                {user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : 'Never'}
              </p>
            </div>
            <div>
              <h3 className="mb-1 text-sm font-medium text-zinc-500 dark:text-zinc-400">User ID</h3>
              <p className="font-mono text-sm text-zinc-900 dark:text-white">{user.id}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
