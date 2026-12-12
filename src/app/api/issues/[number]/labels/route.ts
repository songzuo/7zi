import { NextRequest, NextResponse } from 'next/server'
/**
 * 任务看板 - Issue 标签写操作
 *
 * POST /api/issues/{number}/labels  body: { labels: ['archived'] }
 *
 * 说明：任务看板的「归档」语义即为「打 archived 标签」（前端 handleArchive 走这里）。
 *
 * 安全：GITHUB_TOKEN 仅在服务端使用；写操作必须鉴权（manager/admin）。
 */

import { logger } from '@/lib/logger'
import { createErrorResponse, createValidationError } from '@/lib/api/error-handler'
import {
  buildIssuePath,
  callGitHubIssuesApi,
  getServerGitHubToken,
  issueLabelsSchema,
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
 * POST /api/issues/[number]/labels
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

      const bodyResult = issueLabelsSchema.safeParse(parsedBody.body)
      if (!bodyResult.success) {
        return createValidationError('labels 必须是非空字符串数组', {
          fields: { labels: 'labels must be a non-empty array of strings' },
        })
      }

      const token = getServerGitHubToken()
      if (!token) {
        return missingTokenError()
      }

      const result = await callGitHubIssuesApi({
        method: 'POST',
        path: buildIssuePath(resolved.owner, resolved.repo, issueNumber, '/labels'),
        token,
        body: { labels: bodyResult.data.labels },
      })

      if (!result.ok) return result.error

      logger.info('Issue 标签已更新', {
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
          labels: bodyResult.data.labels,
        },
        timestamp: new Date().toISOString(),
      })
    } catch (error) {
      logger.error('更新 Issue 标签失败', error)
      return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
    }
  })
}
