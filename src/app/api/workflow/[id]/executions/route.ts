/**
 * 获取工作流执行历史
 * GET /api/workflow/:id/executions
 */

import { NextRequest } from 'next/server'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { workflowMonitoring } from '@/lib/workflow/monitoring'
import { WorkflowExecutionStatus } from '@/lib/workflow/monitoring/types'
import { createSuccessResponse, createErrorResponse } from '@/lib/api/error-handler'
import { logger } from '@/lib/logger'
import {
  parseBoundedIntParam,
  API_MAX_LIMIT,
  API_MAX_OFFSET,
  API_MIN_LIMIT,
  API_MIN_OFFSET,
} from '@/lib/api/pagination'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { id: workflowId } = await params
    
    // 解析查询参数
    const searchParams = request.nextUrl.searchParams
    // T1005：status/triggerType/orderBy/order 白名单回落（非法值忽略过滤或默认排序）
    const statusRaw = searchParams.get('status')
    const status = statusRaw && (Object.values(WorkflowExecutionStatus) as string[]).includes(statusRaw)
      ? statusRaw as WorkflowExecutionStatus
      : null
    if (statusRaw && !status) {
      logger.warn('Ignored invalid execution status filter', { status: statusRaw })
    }
    const TRIGGER_TYPES = ['manual', 'api', 'scheduled', 'webhook'] as const
    const triggerTypeRaw = searchParams.get('triggerType')
    const triggerType = triggerTypeRaw && (TRIGGER_TYPES as readonly string[]).includes(triggerTypeRaw)
      ? triggerTypeRaw
      : undefined
    if (triggerTypeRaw && !triggerType) {
      logger.warn('Ignored invalid triggerType filter', { triggerType: triggerTypeRaw })
    }
    const startDate = searchParams.get('startDate')
    const endDate = searchParams.get('endDate')
    const limit = parseBoundedIntParam(searchParams.get('limit'), {
      defaultValue: 50,
      min: API_MIN_LIMIT,
      max: API_MAX_LIMIT,
    })
    const offset = parseBoundedIntParam(searchParams.get('offset'), {
      defaultValue: 0,
      min: API_MIN_OFFSET,
      max: API_MAX_OFFSET,
    })
    const ORDER_BY_FIELDS = ['startTime', 'duration', 'status'] as const
    const orderByRaw = searchParams.get('orderBy')
    const orderBy = orderByRaw && (ORDER_BY_FIELDS as readonly string[]).includes(orderByRaw)
      ? orderByRaw as (typeof ORDER_BY_FIELDS)[number]
      : undefined
    if (orderByRaw && !orderBy) {
      logger.warn('Ignored invalid orderBy', { orderBy: orderByRaw })
    }
    const orderRaw = searchParams.get('order')
    const order = orderRaw === 'asc' || orderRaw === 'desc' ? orderRaw : undefined
    if (orderRaw && !order) {
      logger.warn('Ignored invalid order', { order: orderRaw })
    }

    // 获取执行历史
    const result = workflowMonitoring.getExecutions({
      workflowId,
      status: status || undefined,
      triggerType: triggerType || undefined,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      limit,
      offset,
      orderBy,
      order,
    })

    // 用统一信封（{ success, data, timestamp }），与同族 workflow 路由一致。
    return createSuccessResponse(result)
  } catch (error) {
    logger.error('Error fetching execution history', error, { category: 'workflow' })
    // 对外用通用文案，不把内部错误细节透给调用方；真实错误已写进日志。
    return createErrorResponse(new Error('Failed to fetch execution history'))
  }
}
