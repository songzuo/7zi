'use client'

/**
 * 博客订阅表单（T632）
 * - label 与输入框关联（htmlFor/id）
 * - type="email" required + onSubmit 拦截默认整页重载
 * - 校验错误与字段关联：错误文本 id + aria-describedby + aria-invalid
 * 注：仓内暂无订阅端点（仅前端校验）；校验通过时明确提示「未配置订阅服务」，
 * 不伪造订阅成功。
 */
import { useState } from 'react'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function NewsletterSubscribeForm() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const inputId = 'blog-newsletter-email'
  const errorId = 'blog-newsletter-error'
  const noticeId = 'blog-newsletter-notice'

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setNotice(null)
    const trimmed = email.trim()
    if (!trimmed) {
      setError('请输入您的邮箱 / Please enter your email')
      return
    }
    if (!EMAIL_RE.test(trimmed)) {
      setError('邮箱格式不正确 / Invalid email format')
      return
    }
    setError(null)
    // 无订阅端点：不伪造成功，如实告知。
    setNotice('订阅服务暂未配置，感谢您的兴趣。/ Subscription service is not configured yet.')
  }

  return (
    <form
      className="mx-auto flex max-w-md flex-col gap-4 sm:flex-row"
      onSubmit={handleSubmit}
      // 关闭原生气泡校验：由 handleSubmit 做校验并渲染与字段关联的错误文本；
      // input 上仍保留 required 属性（语义/读屏器提示）。
      noValidate
    >
      <div className="flex flex-1 flex-col gap-1 text-left">
        <label htmlFor={inputId} className="sr-only">
          邮箱地址 / Email address
        </label>
        <input
          id={inputId}
          name="email"
          type="email"
          autoComplete="email"
          required
          placeholder="输入您的邮箱"
          value={email}
          onChange={e => {
            setEmail(e.target.value)
            if (error) setError(null)
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            [error ? errorId : null, notice ? noticeId : null].filter(Boolean).join(' ') || undefined
          }
          className="flex-1 rounded-full border border-zinc-300 bg-white px-6 py-4 text-zinc-900 focus:border-cyan-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
        />
        {error && (
          <p id={errorId} role="alert" className="text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        {notice && (
          <p id={noticeId} className="text-sm text-zinc-600 dark:text-zinc-400">
            {notice}
          </p>
        )}
      </div>
      <button
        type="submit"
        className="rounded-full bg-cyan-500 px-8 py-4 font-semibold text-white transition-colors hover:bg-cyan-600"
      >
        订阅
      </button>
    </form>
  )
}
