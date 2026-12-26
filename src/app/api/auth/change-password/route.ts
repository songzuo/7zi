/**
 * API Route: Change Password
 * Endpoint: POST /api/auth/change-password
 *
 * Body: { currentPassword: string, newPassword: string }
 * Identity: verified token only (Bearer header, else httpOnly auth_token cookie);
 * any `user_id` in body, if present, must match the token subject (IDOR guard).
 * Delegates to auth service changePassword (verifies current password, checks
 * strength, hashes on update, revokes all tokens -> forced re-login).
 */
import { NextRequest, NextResponse } from 'next/server'
import { verify } from '@/lib/auth/jwt'
import { changePassword } from '@/lib/auth/service'
import { logger } from '@/lib/logger'
import { readJsonBody } from '@/lib/api/read-json-body'

async function resolveAuthenticatedUserId(request: NextRequest): Promise<
  | { ok: true; userId: string }
  | { ok: false; status: number; error: string }
> {
  const authHeader = request.headers.get('authorization')
  const token =
    authHeader?.startsWith('Bearer ')
      ? authHeader.substring(7)
      : (request.cookies.get('auth_token')?.value ?? null)
  if (!token) return { ok: false, status: 401, error: 'Authorization required' }
  const result = await verify(token)
  if (!result.valid || !result.payload) return { ok: false, status: 401, error: 'Invalid token' }
  const userId = result.payload.type === 'agent' ? undefined : result.payload.sub
  if (!userId) return { ok: false, status: 403, error: 'Token is not associated with a user' }
  return { ok: true, userId }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await resolveAuthenticatedUserId(request)
    if (!auth.ok) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status })
    }

    // R326-A：统一走 readJsonBody —— 非法 JSON → 400；JSON 合法但不是对象 → 400。
    // 鉴权仍在 body 解析之前（auth 校验在上），成功路径语义不变。
    const parsed = await readJsonBody<Record<string, unknown>>(request)
    if (!parsed.ok) {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON body' },
        { status: 400 }
      )
    }
    const body = parsed.data
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { success: false, error: 'Invalid request data', details: { body: 'must be an object' } },
        { status: 400 }
      )
    }
    if (body.user_id !== undefined && body.user_id !== auth.userId) {
      return NextResponse.json(
        { success: false, error: "Forbidden: cannot change another user's password" },
        { status: 403 }
      )
    }

    const currentPassword = body.currentPassword
    const newPassword = body.newPassword
    if (typeof currentPassword !== 'string' || currentPassword.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Current password is required', details: { currentPassword: 'required' } },
        { status: 400 }
      )
    }
    if (typeof newPassword !== 'string' || newPassword.length === 0) {
      return NextResponse.json(
        { success: false, error: 'New password is required', details: { newPassword: 'required' } },
        { status: 400 }
      )
    }

    const result = await changePassword(auth.userId, currentPassword, newPassword)
    if (!result.success) {
      const status = result.error === 'User not found' ? 404 : 400
      return NextResponse.json(
        { success: false, error: result.error ?? 'Password change failed' },
        { status }
      )
    }

    // service 已撤销全部 token（含当前会话）：客户端应回登录页重新登录
    return NextResponse.json({ success: true, requireReLogin: true })
  } catch (error) {
    logger.error('Change password failed', { error })
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 })
  }
}
