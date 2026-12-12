/**
 * API Route: User Avatar
 * Endpoint: /api/user/avatar
 * Methods: POST (multipart 上传), DELETE (删除头像)
 *
 * /api/user/settings 只接受字符串形式的 avatar 字段，无法处理 multipart
 * 文件上传，因此头像二进制在此独立处理：
 *   - POST   multipart/form-data，字段名 `avatar` -> 落盘到上传目录 -> 写回 users.avatar
 *   - DELETE -> 清空 users.avatar 并删除托管的头像文件
 *
 * 安全（与 /api/user/settings 同口径）：
 *   - 身份只来自已验证的 token（Bearer 头，否则 httpOnly `auth_token` cookie）
 *   - 请求自带的 user_id 若存在，必须与 token 主体一致，否则 403（IDOR 防护）
 *   - 只操作 token 主体自己的头像，无法改他人
 */
import { NextRequest, NextResponse } from 'next/server'
import { getUserById, updateUser } from '@/lib/auth/repository'
import {
  resolveAuthenticatedUserId,
  checkRequestedUserId,
} from '@/lib/auth/resolve-authenticated-user'
import {
  saveAvatarFile,
  deleteAvatarFile,
  isAllowedAvatarType,
  isAllowedAvatarSize,
  getAvatarUploadConfig,
} from '@/lib/storage/avatar'
import { logger } from '@/lib/logger'

export async function POST(request: NextRequest) {
  try {
    const auth = await resolveAuthenticatedUserId(request)
    if (!auth.ok) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status })
    }

    let form: FormData
    try {
      form = await request.formData()
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid multipart body' }, { status: 400 })
    }

    const file = form.get('avatar')
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ success: false, error: 'Avatar file is required' }, { status: 400 })
    }

    // 请求自报 user_id 必须与 token 主体一致（IDOR 防护）
    const formUserId = form.get('user_id')
    const idor = checkRequestedUserId(
      typeof formUserId === 'string' ? formUserId : undefined,
      auth.userId,
    )
    if (idor) {
      return NextResponse.json({ success: false, error: idor.error }, { status: idor.status })
    }

    if (!isAllowedAvatarType(file.type)) {
      return NextResponse.json(
        { success: false, error: 'Invalid file type. Please upload JPG, PNG, GIF, or WebP.' },
        { status: 400 },
      )
    }
    if (!isAllowedAvatarSize(file.size)) {
      const cfg = getAvatarUploadConfig()
      return NextResponse.json(
        { success: false, error: `File too large. Maximum size is ${cfg.maxFileSizeMB}MB.` },
        { status: 400 },
      )
    }

    const user = await getUserById(auth.userId)
    if (!user || user.status === 'deleted') {
      return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 })
    }

    const avatarUrl = await saveAvatarFile(file)
    await updateUser(auth.userId, { avatar: avatarUrl })

    // 换新头像后清理旧的托管文件
    const previous = user.avatar ?? null
    if (previous && previous !== avatarUrl) {
      await deleteAvatarFile(previous)
    }

    return NextResponse.json({ success: true, data: { avatarUrl, avatar: avatarUrl } })
  } catch (error) {
    logger.error('Failed to upload avatar', { error })
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await resolveAuthenticatedUserId(request)
    if (!auth.ok) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status })
    }

    const requested = new URL(request.url).searchParams.get('user_id')
    const idor = checkRequestedUserId(requested ?? undefined, auth.userId)
    if (idor) {
      return NextResponse.json({ success: false, error: idor.error }, { status: idor.status })
    }

    const user = await getUserById(auth.userId)
    if (!user || user.status === 'deleted') {
      return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 })
    }

    const previous = user.avatar ?? null
    await updateUser(auth.userId, { avatar: null })
    await deleteAvatarFile(previous)

    return NextResponse.json({ success: true, data: { avatarUrl: null, avatar: null } })
  } catch (error) {
    logger.error('Failed to remove avatar', { error })
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 })
  }
}
