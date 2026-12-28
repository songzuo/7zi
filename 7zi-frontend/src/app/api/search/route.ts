/**
 * 搜索 API 端点
 *
 * GET /api/search - 搜索功能（需要认证）
 */

import { NextRequest } from 'next/server'
import { authMiddleware } from '@/middleware/auth.middleware'
import { searchSchema } from '@/shared/lib/validation-schemas'
import {
  createSuccessResponse,
  createBadRequestError,
  createErrorResponse,
} from '@/lib/api/error-handler'
import { getSuggestions } from '@/lib/search/suggestions'
import { parseIntParamStrict } from '@/lib/api/pagination'

function createNotImplementedResponse(message: string) {
  // 7zi-frontend 子项目尚未接入真实搜索索引/存储层；在接通前明确返回 501，
  // 不再用模拟结果误报成功（与 auth 路由未实现时的 501 口径一致）。
  return createErrorResponse(new Error(message), 501)
}

/**
 * GET /api/search - 搜索功能（需要认证）
 */
export async function GET(request: NextRequest) {
  // 验证认证
  const authResponse = authMiddleware(request)
  if (authResponse.status !== 200) {
    return authResponse
  }

  const _userId = request.headers.get('x-user-id')
  const { searchParams } = new URL(request.url)

  const query = searchParams.get('q')
  // R347-A：裸 parseInt 收敛到 @/lib/api/pagination。
  // 缺失 -> 默认值（1 / 10），与原 `|| '1'` / `|| '10'` 一致；
  // 非法 -> NaN，交由下方 searchSchema 判为非法并返回 400（保留原 400 语义）。
  // 语义差异（本次修复目标）："10abc" 这类尾随垃圾串不再被截前缀当成 10，而是 400。
  const page = parseIntParamStrict(searchParams.get('page'), { defaultValue: 1 })
  const limit = parseIntParamStrict(searchParams.get('limit'), { defaultValue: 10 })
  const type = searchParams.get('type') as 'all' | 'projects' | 'users' | 'notifications' | null
  const sortBy = searchParams.get('sort') as 'relevance' | 'date' | 'name' | null

  // 验证搜索参数
  const validationResult = searchSchema.safeParse({
    query,
    page,
    limit,
  })

  if (!validationResult.success) {
    return createBadRequestError('Validation Error', {
      errors: validationResult.error.issues.map(err => ({
        field: err.path.join('.'),
        message: err.message,
      })),
    })
  }

  // 防止搜索注入攻击
  const sanitizedQuery = validationResult.data.query.replace(/[^\w\s\u4e00-\u9fa5-]/g, '').trim()

  if (sanitizedQuery.length === 0) {
    return createBadRequestError('Invalid Query', { message: '搜索关键词无效' })
  }

  // 验证类型参数
  const validTypes = ['all', 'projects', 'users', 'notifications']
  if (type && !validTypes.includes(type)) {
    return createBadRequestError('Invalid Type', { message: '无效的搜索类型' })
  }

  // 验证排序参数
  const validSorts = ['relevance', 'date', 'name']
  if (sortBy && !validSorts.includes(sortBy)) {
    return createBadRequestError('Invalid Sort', { message: '无效的排序方式' })
  }

  try {
    // 7zi-frontend 子项目尚未接入按用户/租户隔离的真实搜索索引。
    // 在完成存储层接线前返回 501，避免用硬编码示例结果误导调用方；
    // 需要真实全局搜索时应使用根项目 src/app/api/search 的实现。
    return createNotImplementedResponse('Search service not yet configured')
  } catch (error) {
    console.error('[Search API] Error:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * GET /api/search/suggestions - 搜索建议（需要认证）
 */
export async function SUGGESTIONS(request: NextRequest) {
  // 验证认证
  const authResponse = authMiddleware(request)
  if (authResponse.status !== 200) {
    return authResponse
  }

  const _userId = request.headers.get('x-user-id')
  const { searchParams } = new URL(request.url)

  const query = searchParams.get('q')

  if (!query || query.trim().length === 0) {
    return createSuccessResponse({ suggestions: [] })
  }

  // 清理查询
  const sanitizedQuery = query
    .replace(/[^\w\s\u4e00-\u9fa5]/g, '')
    .trim()
    .substring(0, 50)

  const suggestions = await getSuggestions(sanitizedQuery, { limit: 10 })

  return createSuccessResponse({
    query: sanitizedQuery,
    suggestions: suggestions.map(suggestion => ({
      text: suggestion.text,
      type: suggestion.type,
      score: suggestion.score,
    })),
  })
}
