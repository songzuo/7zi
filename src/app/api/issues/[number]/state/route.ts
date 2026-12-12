import { NextRequest, NextResponse } from 'next/server'
/**
 * 任务看板 - Issue 状态写操作
 *
 * PATCH /api/issues/{number}/state  body: { state: 'open' | 'closed' }
 *
 * 安全：GITHUB_TOKEN 仅在服务端使用；写操作必须鉴权（manager/admin）。
 */

import { logger } from '@/lib/logger'
import { createErrorResponse, createValidationError } from '@/lib/api/error-handler'
import {
  buildIssuePath,
  callGitHubIssuesApi,
  getServerGitHubToken,
  issueNumberSchema,
  issueStateSchema,
  missingTokenError,
  readJsonBody,
  resolveOwnerRepo,
  withIssuesAuth,
} from '@/lib/api/issues-write'

interface RouteContext {
  params: Promise<{ number: string }>
}

/**
 * PATCH /api/issues/[number]/state
 */
export async function PATCH(request: NextRequest, { params }: RouteContext) {
  return withIssuesAuth(request, async (req, context) => {
    try {
      const { number: rawNumber } = await params

      const numberResult = issueNumberSchema.safeParse(rawNumber)
      if (!numberResult.success) {
        return createValidationError('Issue 编号必须为正整数', {
          fields: { number: 'number must be a positive integer' },
        })
      }
      const issueNumber = numberResult.data

      const resolved = resolveOwnerRepo(request.nextUrl.searchParams)
      if (!resolved) {
        return createValidationError('owner/repo 参数非法', {
          fields: { owner: 'invalid owner', repo: 'invalid repo' },
        })
      }

      const parsedBody = await readJsonBody(req)
      if (!parsedBody.ok) return parsedBody.error

      const bodyResult = issueStateSchema.safeParse(parsedBody.body)
      if (!bodyResult.success) {
        return createValidationError('state 必须是 open 或 closed', {
          fields: { state: 'state must be one of open|closed' },
        })
      }

      const token = getServerGitHubToken()
      if (!token) {
        return missingTokenError()
      }

      const result = await callGitHubIssuesApi({
        method: 'PATCH',
        path: buildIssuePath(resolved.owner, resolved.repo, issueNumber),
        token,
        body: { state: bodyResult.data.state },
      })

      if (!result.ok) return result.error

      logger.info('Issue 状态已更新', {
        category: 'api',
        issueNumber,
        owner: resolved.owner,
        repo: resolved.repo,
        actor: context.userId,
      })

      const data = (result.data ?? {}) as { state?: string }
      return NextResponse.json({
        success: true,
        data: {
          number: issueNumber,
          state: data.state ?? bodyResult.data.state,
        },
        timestamp: new Date().toISOString(),
      })
    } catch (error) {
      logger.error('更新 Issue 状态失败', error)
      return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
    }
  })
}
