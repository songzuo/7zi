/**
 * 登录子路由：POST /api/auth/login
 *
 * 与父级 /api/auth 路由的 POST 处理器共用同一实现，
 * 保证前端 stores/auth-store.ts 的 fetch('/api/auth/login')
 * 与服务端处理器一致（此前只有 /api/auth POST，login 路径返回 404）。
 */

import { NextRequest } from 'next/server'
import { POST as authPost } from '../route'

export function POST(request: NextRequest) {
  return authPost(request)
}
