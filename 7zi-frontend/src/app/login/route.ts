import { NextRequest, NextResponse } from 'next/server'

/**
 * GET /login → /zh/login
 *
 * 登录页实际位于 /[locale]/login，无裸路径时访问 /login 返回 404。
 * 用 route handler 做真实 307，避免 page.tsx 的 redirect() 在流式渲染下
 * 退化为 200 空壳（e2e 标题/表单断言失败）。
 */
export function GET(request: NextRequest) {
  const url = request.nextUrl.clone()
  url.pathname = '/zh/login'
  return NextResponse.redirect(url, 307)
}
