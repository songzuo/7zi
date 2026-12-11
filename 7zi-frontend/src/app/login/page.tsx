import { redirect } from 'next/navigation'

/**
 * /login 入口：登录页实际位于 /[locale]/login。
 * 无裸路径时访问 /login 返回 404（e2e 与直接链接均受影响），
 * 故这里重定向到默认语言登录页。
 */
export default function LoginRedirectPage() {
  redirect('/zh/login')
}
