/**
 * @fileoverview GitHub Issues 写操作（任务看板）共享工具
 * @description 服务端代理 GitHub Issues 写操作（改状态 / 指派 / 打标签 / 归档删除）。
 *
 * 安全要点：
 * - GITHUB_TOKEN 只在服务端读取，绝不下发到客户端；
 * - 写操作必须带 token（缺失即 503），绝不静默走未认证请求；
 * - owner/repo 走既有 ownerRepoSchema 校验并做路径段编码。
 */

import { z } from 'zod'
import { NextRequest, NextResponse } from 'next/server'
import { withManagerOrAdmin, type RBACUserContext } from '@/lib/auth/middleware-rbac'
import { ownerRepoSchema } from './validation'
import {
  createBadRequestError,
  createErrorResponse,
  createNotFoundError,
  createRateLimitError,
  createServiceUnavailableError,
  createUnauthorizedError,
  createValidationError,
} from './error-handler'
import { logger } from '../logger'

export const GITHUB_API_BASE = 'https://api.github.com'

/** GitHub 用户名（assignee login）长度上限 */
export const MAX_ASSIGNEE_LENGTH = 39
/** 单次指派人数上限 */
export const MAX_ASSIGNEES = 10
/** 标签名长度上限 */
export const MAX_LABEL_LENGTH = 50
/** 单次标签数量上限 */
export const MAX_LABELS = 20

/**
 * Issue 编号：必须为正整数。
 * z.coerce.number() 会把 '123abc' 变成 NaN 并被 .int() 拒绝，
 * 空串会变成 0 并被 .positive() 拒绝。
 */
export const issueNumberSchema = z.coerce.number().int().positive()

/** 状态变更体 */
export const issueStateSchema = z.object({
  state: z.enum(['open', 'closed']),
})

/** 指派体 */
export const issueAssigneesSchema = z.object({
  assignees: z
    .array(z.string().min(1).max(MAX_ASSIGNEE_LENGTH))
    .min(1)
    .max(MAX_ASSIGNEES),
})

/** 标签体 */
export const issueLabelsSchema = z.object({
  labels: z.array(z.string().min(1).max(MAX_LABEL_LENGTH)).min(1).max(MAX_LABELS),
})

export interface ResolvedRepo {
  owner: string
  repo: string
}

/**
 * 解析 owner/repo。
 *
 * 严格区分「未传参」与「传了非法值」：
 * - 未传（参数缺省）→ 回退到 ownerRepoSchema 的默认值
 *   （resolveGitHubOwner / resolveGitHubRepo，即 NEXT_PUBLIC_GITHUB_OWNER/_REPO
 *   或内置默认 songzhuo/openclaw-workspace）。
 * - 传了但非法（空串、含非法字符、`.`/`..`）→ **必须拒绝**（返回 null，路由回 400），
 *   绝不能回退到默认值 —— 否则非法输入会被静默当成合法仓库去写。
 *
 * 实现上：只有参数**缺省**时才让 schema 的 .default() 生效；一旦调用方显式
 * 传了值（哪怕是空串），就交给 schema 的 min/regex/refine 判定，失败即拒绝。
 * 另外不使用 `||` 兜底（空串会被 || 悄悄替换成默认值，正是要避免的行为）。
 */
export function resolveOwnerRepo(searchParams: URLSearchParams): ResolvedRepo | null {
  const raw: Record<string, string | undefined> = {}
  const owner = searchParams.get('owner')
  const repo = searchParams.get('repo')

  if (owner !== null) raw.owner = owner
  if (repo !== null) raw.repo = repo

  const parsed = ownerRepoSchema.safeParse(raw)
  if (!parsed.success) return null

  const resolvedOwner = parsed.data.owner
  const resolvedRepo = parsed.data.repo

  // schema 已保证非空且合法；这里再兜一层，防止将来 schema 变更引入空串。
  if (!resolvedOwner || !resolvedRepo) return null

  return { owner: resolvedOwner, repo: resolvedRepo }
}

/**
 * 读取服务端 GitHub token。未配置返回 null（调用方回 503，绝不降级为未认证请求）。
 */
export function getServerGitHubToken(): string | null {
  const token = process.env.GITHUB_TOKEN?.trim()
  return token && token.length > 0 ? token : null
}

/**
 * 构造 GitHub API 路径（owner/repo/number 均做路径段编码）。
 */
export function buildIssuePath(
  owner: string,
  repo: string,
  number: number,
  suffix = ''
): string {
  const base =
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}` +
    `/issues/${encodeURIComponent(String(number))}`
  return `${base}${suffix}`
}

/**
 * 解析 `x-ratelimit-reset` 头，返回 unix 秒级时间戳；非法则返回 null。
 *
 * GitHub 正常返回纯数字（unix 秒），但经 CDN / 反向代理 / 网关改写后可能变成
 * HTTP-date 字符串（`Wed, 09 Jun 2021 10:18:14 GMT`）或其他脏值。
 * 旧实现用 `parseInt(raw, 10)`：对 `Wed, ...` 得到 NaN，对 `123abc` 得到 123
 * （静默接受垃圾后缀）；随后 `new Date(NaN).toISOString()` 抛
 * **RangeError: Invalid time value**，该异常被 callGitHubIssuesApi 的 catch 吞掉，
 * 于是 403/429 速率限制响应退化成通用 500，客户端拿不到 429 语义。
 *
 * 现在只接受**纯数字串**（`/^\d+$/`）：
 * - 非数字 / 空串 / 含非数字后缀 / 负数 / 浮点 / 超长（溢出 safe integer）
 *   → 一律返回 null（安全退化，不抛错）；
 * - 合法数字但换算成日期超出 Date 可表示范围（如 > 8.64e15 ms）→ 同样返回 null。
 */
export function parseRateLimitReset(raw: string | null | undefined): number | null {
  if (typeof raw !== 'string') return null

  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null

  const seconds = Number(trimmed)
  if (!Number.isSafeInteger(seconds) || seconds < 0) return null

  const date = new Date(seconds * 1000)
  if (Number.isNaN(date.getTime())) return null

  return seconds
}

/**
 * 把 GitHub 上游错误映射为既有的错误响应结构。
 */
async function mapGitHubError(response: Response): Promise<NextResponse> {
  const status = response.status
  const resetHeader = response.headers?.get?.('x-ratelimit-reset')

  switch (status) {
    case 404:
      return createNotFoundError('Issue 或仓库不存在')

    case 401:
      return createUnauthorizedError('GitHub 认证凭据无效或已过期')

    case 403:
    case 429: {
      const resetSeconds = parseRateLimitReset(resetHeader)
      return createRateLimitError(
        resetSeconds !== null
          ? `GitHub API 速率限制已触发，重置时间 ${new Date(
              resetSeconds * 1000
            ).toISOString()}`
          : 'GitHub API 速率限制，请稍后重试'
      )
    }

    case 422: {
      const text = await response.text().catch(() => '')
      return createBadRequestError('GitHub 拒绝了该请求的参数', {
        originalMessage: text || 'Unprocessable Entity',
      })
    }

    default: {
      const text = await response.text().catch(() => response.statusText)
      return createErrorResponse(new Error(`GitHub API 错误: ${text}`), status || 502)
    }
  }
}

export type GitHubCallResult =
  | { ok: true; data: unknown }
  | { ok: false; error: NextResponse }

/**
 * 调用 GitHub Issues API（写操作）。
 */
export async function callGitHubIssuesApi(params: {
  method: 'PATCH' | 'POST' | 'DELETE'
  path: string
  token: string
  body?: unknown
}): Promise<GitHubCallResult> {
  const { method, path, token, body } = params

  try {
    const response = await fetch(`${GITHUB_API_BASE}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
        'User-Agent': '7zi-frontend/1.0',
        Authorization: `token ${token}`,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })

    if (!response.ok) {
      return { ok: false, error: await mapGitHubError(response) }
    }

    const text = await response.text().catch(() => '')
    let data: unknown = null
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = text
      }
    }

    return { ok: true, data }
  } catch (error) {
    logger.error('GitHub issues 写操作失败', error)
    return {
      ok: false,
      error: await createErrorResponse(
        error instanceof Error ? error : new Error(String(error))
      ),
    }
  }
}

/**
 * token 缺失时的统一 503 响应。
 */
/**
 * 鉴权入口封装。
 *
 * 任务看板页（客户端组件）用同源 fetch 调用本组端点时不会手动带
 * Authorization 头 —— 但登录态是 httpOnly 的 `auth_token` cookie（同源
 * fetch 默认携带 cookie）。因此这里做一层「cookie → Bearer 头」提升，
 * 之后统一走既有的 withManagerOrAdmin（RBAC）逻辑：
 * - 没有 Authorization 头、也没有 auth_token cookie → 401
 * - cookie 里的 token 验签失败 / 角色不足 → 401 / 403
 *
 * token 值本身不会被打印或下发到响应体。
 */
export async function withIssuesAuth(
  request: NextRequest,
  handler: (
    request: NextRequest,
    context: RBACUserContext
  ) => Promise<NextResponse>
): Promise<NextResponse> {
  const authHeader = request.headers.get('authorization')
  if (!authHeader) {
    const cookieToken = request.cookies?.get?.('auth_token')?.value
    if (cookieToken) {
      const headers = new Headers(request.headers)
      headers.set('Authorization', `Bearer ${cookieToken}`)
      const cloned = new NextRequest(request.url, {
        method: request.method,
        headers,
        body:
          request.method === 'GET' || request.method === 'HEAD'
            ? undefined
            : await request.clone().arrayBuffer(),
      })
      return withManagerOrAdmin(cloned, handler)
    }
  }
  return withManagerOrAdmin(request, handler)
}

export async function missingTokenError(): Promise<NextResponse> {
  return createServiceUnavailableError(
    '服务端未配置 GITHUB_TOKEN，暂不可执行 GitHub 写操作'
  )
}

/**
 * 解析请求体 JSON；解析失败返回 400 响应，否则返回 null。
 */
export async function readJsonBody(request: Request): Promise<
  { ok: true; body: unknown } | { ok: false; error: NextResponse }
> {
  try {
    const body = await request.json()
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return {
        ok: false,
        error: await createValidationError('请求体必须是 JSON 对象', {
          fields: { body: 'body must be a JSON object' },
        }),
      }
    }
    return { ok: true, body }
  } catch {
    return {
      ok: false,
      error: await createValidationError('请求体不是合法的 JSON', {
        fields: { body: 'invalid JSON' },
      }),
    }
  }
}
