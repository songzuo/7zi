import { NextRequest, NextResponse } from 'next/server'
/**
 * 任务看板 - Issue 指派写操作
 *
 * POST /api/issues/{number}/assignees  body: { assignees: ['login'] }
 *
 * 安全：GITHUB_TOKEN 仅在服务端使用；写操作必须鉴权（manager/admin）。
 */

import { logger } from '@/lib/logger'
import { createErrorResponse, createValidationError } from '@/lib/api/error-handler'
import {
  buildIssuePath,
  callGitHubIssuesApi,
  getServerGitHubToken,
  issueAssigneesSchema,
  issueNumberSchema,
  missingTokenError,
  readJsonBody,
  resolveOwnerRepo,
  withIssuesAuth,
} from '@/lib/api/issues-write'

interface RouteContext {
  params: Promise<{ number: string }>
}

/**
 * POST /api/issues/[number]/assignees
 */
export async function POST(request: NextRequest, { params }: RouteContext) {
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

      const bodyResult = issueAssigneesSchema.safeParse(parsedBody.body)
      if (!bodyResult.success) {
        return createValidationError('assignees 必须是非空字符串数组', {
          fields: { assignees: 'assignees must be a non-empty array of strings' },
        })
      }

      const token = getServerGitHubToken()
      if (!token) {
        return missingTokenError()
      }

      const result = await callGitHubIssuesApi({
        method: 'POST',
        path: buildIssuePath(resolved.owner, resolved.repo, issueNumber, '/assignees'),
        token,
        body: { assignees: bodyResult.data.assignees },
      })

      if (!result.ok) return result.error

      logger.info('Issue 指派已更新', {
        category: 'api',
        issueNumber,
        owner: resolved.owner,
        repo: resolved.repo,
        actor: context.userId,
      })

      return NextResponse.json({
        success: true,
        data: {
          number: issueNumber,
          assignees: bodyResult.data.assignees,
        },
        timestamp: new Date().toISOString(),
      })
    } catch (error) {
      logger.error('指派 Issue 失败', error)
      return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
    }
  })
}
