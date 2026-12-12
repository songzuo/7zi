import { NextRequest, NextResponse } from 'next/server'
/**
 * 任务看板 - 删除 Issue（语义等价实现）
 *
 * DELETE /api/issues/{number}
 *
 * ⚠️ 重要：GitHub Issues API **不支持 DELETE**（只有 Discussions/Repository 等
 * 才有部分删除端点）。因此本端点实现的是**语义等价**而非真正删除：
 *   1) PATCH /repos/{owner}/{repo}/issues/{number}  { state: 'closed' }
 *   2) POST  /repos/{owner}/{repo}/issues/{number}/labels  { labels: ['archived'] }
 * 即「关闭 + 打 archived 标签」。任务看板读路径按 state/labels 过滤，
 * 因此效果与前端「删除」的预期一致。响应体里的 deleted 字段固定为 false，
 * 并用 semanticEquivalent 标记说明这不是硬删除。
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
  missingTokenError,
  resolveOwnerRepo,
  withIssuesAuth,
} from '@/lib/api/issues-write'

/** 归档标签名（与前端 handleArchive 使用的 'archived' 一致） */
const ARCHIVED_LABEL = 'archived'

interface RouteContext {
  params: Promise<{ number: string }>
}

/**
 * DELETE /api/issues/[number]
 */
export async function DELETE(request: NextRequest, { params }: RouteContext) {
  return withIssuesAuth(request, async (_req, context) => {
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

      const token = getServerGitHubToken()
      if (!token) {
        return missingTokenError()
      }

      // 第 1 步：关闭 issue
      const closeResult = await callGitHubIssuesApi({
        method: 'PATCH',
        path: buildIssuePath(resolved.owner, resolved.repo, issueNumber),
        token,
        body: { state: 'closed' },
      })
      if (!closeResult.ok) return closeResult.error

      // 第 2 步：打 archived 标签
      const labelResult = await callGitHubIssuesApi({
        method: 'POST',
        path: buildIssuePath(resolved.owner, resolved.repo, issueNumber, '/labels'),
        token,
        body: { labels: [ARCHIVED_LABEL] },
      })
      if (!labelResult.ok) return labelResult.error

      logger.info('Issue 已归档（关闭 + archived 标签，语义等价删除）', {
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
          state: 'closed',
          labels: [ARCHIVED_LABEL],
          // GitHub Issues 无删除端点：语义等价处理，非硬删除
          deleted: false,
          semanticEquivalent: true,
          note: 'GitHub Issues does not support deletion; archived by closing the issue and adding the "archived" label.',
        },
        timestamp: new Date().toISOString(),
      })
    } catch (error) {
      logger.error('归档 Issue 失败', error)
      return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
    }
  })
}
