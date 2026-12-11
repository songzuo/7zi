/**
 * 登出子路由：POST /api/auth/logout
 *
 * 与前端 stores/auth-store.ts 的 logout() 调用对应
 * （此前无此路由，登出请求返回 404；前端虽为 fire-and-forget
 * 忽略错误，但请求路径应真实存在）。
 */

import { NextRequest } from 'next/server'
import { LOGOUT } from '../route'

export function POST(request: NextRequest) {
  return LOGOUT(request)
}
