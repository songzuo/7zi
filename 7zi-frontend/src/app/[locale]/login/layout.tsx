import type { Metadata } from 'next'

export const metadata: Metadata = {
  // 根 layout 设了 default title 且页面此前用 useEffect 后置 document.title，
  //  hydration 前/竞态下标题始终是默认标题；改为标题模板外显式绝对标题
  title: { absolute: '登录 - 7zi Frontend' },
  description: '登录您的账户',
}

export default function LoginLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return <>{children}</>
}