/**
 * 数据导入 API 端点
 *
 * POST /api/data/import - 导入数据（需要认证）
 *
 * 安全说明：
 * - xlsx 格式选项保留但未实现实际解析逻辑
 * - ⚠️ 不要使用 xlsx 包：存在原型污染和 ReDoS 漏洞，无官方补丁
 * - 如需实现 Excel 导入功能，请使用 exceljs 替代
 * - 参考：https://github.com/SebastienAhkrin/exceljs
 */

import { NextRequest } from 'next/server'
import { authMiddleware } from '@/middleware/auth.middleware'
import { validateAndSanitizeBody } from '@/shared/lib/validation-schemas'
import { z } from 'zod'
import { createBadRequestError, createErrorResponse } from '@/lib/api/error-handler'
import { readJsonBody } from '@/app/api/_lib/read-json-body'
import { parseIntParamStrict } from '@/lib/api/pagination'

function createNotImplementedResponse(message: string) {
  // 7zi-frontend 子项目尚未接入真实导入存储层；在接通前明确返回 501，
  // 不再用“导入成功/N 条”的模拟响应误导调用方（与 auth 路由未实现口径一致）。
  return createErrorResponse(new Error(message), 501)
}

/**
 * 导入数据验证模式
 * 数据字段可以是字符串、数字、布尔值、null 或嵌套对象/数组
 */
const importDataSchema = z.object({
  data: z.array(
    z.record(
      z.string(),
      z.union([
        z.string(),
        z.number(),
        z.boolean(),
        z.null(),
        z.record(z.string(), z.unknown()),
        z.array(z.unknown()),
      ])
    )
  ),
  format: z.enum(['json', 'csv', 'xlsx']).default('json'),
  options: z
    .object({
      skipDuplicates: z.boolean().default(true),
      validate: z.boolean().default(true),
    })
    .optional(),
})

/**
 * POST /api/data/import - 导入数据（需要认证）
 */
export async function POST(request: NextRequest) {
  // 验证认证
  const authResponse = authMiddleware(request)
  if (authResponse.status !== 200) {
    return authResponse
  }

  const _userId = request.headers.get('x-user-id')
  const _userRole = request.headers.get('x-user-role')

  try {
    // R323-C：非法 JSON / null / 数组 body 属于客户端输入错误，返回 400 而非 500。
    const parsed = await readJsonBody<Record<string, unknown>>(request)
    if (!parsed.ok) {
      return createBadRequestError(
        parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
      )
    }
    const body = parsed.data
    const validationResult = await validateAndSanitizeBody(body, importDataSchema, 'nosql')

    if (!validationResult.success) {
      return createBadRequestError('Validation Error', {
        errors: validationResult.errors.map((err: z.ZodIssue) => ({
          field: err.path.join('.'),
          message: err.message,
        })),
      })
    }

    const { data } = validationResult.data

    // 验证数据格式
    if (!data || data.length === 0) {
      return createBadRequestError('导入数据不能为空')
    }

    // 尚未接入真实导入存储层（目标表、权限、审计、去重规则均未接线）。
    // 需要真实导入时应使用根项目 src/app/api/data/import 的实现；
    // 本子项目在接通前返回 501，不再模拟“已导入 N 条”。
    return createNotImplementedResponse('Data import service not yet configured')
  } catch (error) {
    console.error('[Import API] Error:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * GET /api/data/import - 获取导入历史（需要认证）
 */
export async function GET(request: NextRequest) {
  // 验证认证
  const authResponse = authMiddleware(request)
  if (authResponse.status !== 200) {
    return authResponse
  }

  const _userId = request.headers.get('x-user-id')
  const { searchParams } = new URL(request.url)

  // R347-A：裸 parseInt 收敛到 @/lib/api/pagination。
  // 缺失 -> 默认值（1 / 20），与原 `|| '1'` / `|| '20'` 一致；
  // 非法 -> NaN，由下方有限值守卫拦下并返回 400（保留原 400 语义）。
  // 语义差异（本次修复目标）："10abc" 这类尾随垃圾串不再被截前缀当成 10，而是 400。
  const page = parseIntParamStrict(searchParams.get('page'), { defaultValue: 1 })
  const limit = parseIntParamStrict(searchParams.get('limit'), { defaultValue: 20 })

  // 验证分页参数（有限值守卫：NaN 比较恒为 false，原检查会让非数字参数穿透）
  if (!Number.isFinite(page) || !Number.isFinite(limit) || page < 1 || limit < 1 || limit > 100) {
    return createBadRequestError('分页参数无效')
  }

  // 导入历史尚未接入持久化存储；在接通前返回 501，不再用空列表冒充已查询。
  return createNotImplementedResponse('Data import history service not yet configured')
}
