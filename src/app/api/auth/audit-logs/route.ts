/**
 * Audit Logs API Route
 * GET /api/auth/audit-logs - Query audit logs (admin only)
 */

import { NextRequest, NextResponse } from 'next/server'
import { queryAuditLogs, getAuditStats, exportAuditLogs, AuditEventType, AuditSeverity, AuditLogEntry } from '@/lib/auth/audit-logger'
import { verify } from '@/lib/auth/jwt'
import { parseBoundedIntParam } from '@/lib/audit/route-guards'

/**
 * Response types
 */
interface AuditLogsResponse {
  logs: AuditLogEntry[]
  total: number
  stats?: AuditStats
}

interface AuditStats {
  totalEvents: number
  byType: Record<string, number>
  bySeverity: Record<string, number>
  successRate: number
  topFailedEvents: { eventType: string; count: number }[]
}

interface AuditLogsErrorResponse {
  error: string
}

/**
 * GET /api/auth/audit-logs
 * Query audit logs (requires admin permission)
 * 
 * Headers:
 *   Authorization: Bearer <token>
 * 
 * Query params:
 *   userId: string (optional)
 *   agentId: string (optional)
 *   eventTypes: string (comma-separated, optional)
 *   severity: string (comma-separated, optional)
 *   result: 'success' | 'failure' (optional)
 *   startDate: ISO date string (optional)
 *   endDate: ISO date string (optional)
 *   limit: number (default: 100)
 *   offset: number (default: 0)
 *   stats: 'true' to include statistics
 *   export: 'json' | 'csv' to export data
 */
export async function GET(request: NextRequest) {
  try {
    // Get token from Authorization header
    const authHeader = request.headers.get('authorization')
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json<AuditLogsErrorResponse>(
        { error: 'Authorization required' },
        { status: 401 }
      )
    }

    const token = authHeader.substring(7)

    // Verify JWT
    const result = await verify(token)

    if (!result.valid || !result.payload) {
      return NextResponse.json<AuditLogsErrorResponse>(
        { error: 'Invalid token' },
        { status: 401 }
      )
    }

    const { payload } = result

    // Check admin permission
    const permissions = payload.permissions || []
    const hasAdminAccess = 
      permissions.includes('access:audit_log') ||
      permissions.includes('admin:*') ||
      permissions.includes('*:*') ||
      payload.role === 'admin'

    if (!hasAdminAccess) {
      return NextResponse.json<AuditLogsErrorResponse>(
        { error: 'Admin access required' },
        { status: 403 }
      )
    }

    // Parse query parameters
    const params = request.nextUrl.searchParams
    const userId = params.get('userId') || undefined
    const agentId = params.get('agentId') || undefined
    const eventTypesStr = params.get('eventTypes')
    const severityStr = params.get('severity')
    const resultRaw = params.get('result')
    const resultFilter = (resultRaw === 'success' || resultRaw === 'failure') ? resultRaw : null
    if (resultRaw !== null && resultFilter === null) {
      return NextResponse.json<AuditLogsErrorResponse>(
        { error: "Invalid 'result' parameter: expected 'success' or 'failure'" },
        { status: 400 }
      )
    }
    const startDateStr = params.get('startDate')
    const endDateStr = params.get('endDate')
    // 数值守卫（T645）：非有限回落默认、负数回落下限、小数取整、limit 截断到 1000
    const limit = parseBoundedIntParam(params.get('limit'), {
      defaultValue: 100,
      min: 1,
      max: 1000,
    })
    const offset = parseBoundedIntParam(params.get('offset'), {
      defaultValue: 0,
      min: 0,
      max: Number.MAX_SAFE_INTEGER,
    })
    const includeStats = params.get('stats') === 'true'
    const exportRaw = params.get('export')
    const exportFormat = (exportRaw === 'json' || exportRaw === 'csv') ? exportRaw : null
    if (exportRaw !== null && exportFormat === null) {
      return NextResponse.json<AuditLogsErrorResponse>(
        { error: "Invalid 'export' parameter: expected 'json' or 'csv'" },
        { status: 400 }
      )
    }

    const parseEnumList = <T extends string>(raw: string | null, values: readonly T[], paramName: string): T[] | undefined | NextResponse => {
      if (raw === null || raw === '') return undefined
      const allowed = new Set<string>(values)
      const parsed = raw.split(',').map(item => item.trim()).filter(Boolean)
      const invalid = parsed.filter(item => !allowed.has(item))
      if (invalid.length > 0) {
        return NextResponse.json<AuditLogsErrorResponse>(
          { error: `Invalid '${paramName}' parameter value(s): ${invalid.join(', ')}` },
          { status: 400 }
        )
      }
      return parsed as T[]
    }

    // Parse event types
    const eventTypes = parseEnumList(eventTypesStr, Object.values(AuditEventType), 'eventTypes')
    if (eventTypes instanceof NextResponse) return eventTypes

    // Parse severity
    const severity = parseEnumList(severityStr, Object.values(AuditSeverity), 'severity')
    if (severity instanceof NextResponse) return severity

    // Parse dates（非法日期与 audit/logs 同口径：400，不再静默 Invalid Date 空集）
    const startDate = startDateStr ? new Date(startDateStr) : undefined
    const endDate = endDateStr ? new Date(endDateStr) : undefined
    if ((startDate && isNaN(startDate.getTime())) || (endDate && isNaN(endDate.getTime()))) {
      return NextResponse.json<AuditLogsErrorResponse>(
        { error: 'Invalid date format. Use ISO 8601 format.' },
        { status: 400 }
      )
    }

    // Handle export
    if (exportFormat) {
      const exportedData = await exportAuditLogs({
        format: exportFormat,
        startDate,
        endDate,
        userId,
        agentId,
      })

      return new NextResponse(exportedData, {
        headers: {
          'Content-Type': exportFormat === 'json' 
            ? 'application/json' 
            : 'text/csv',
          'Content-Disposition': `attachment; filename="audit-logs.${exportFormat}"`,
        },
      })
    }

    // Query logs
    const logs = await queryAuditLogs({
      userId,
      agentId,
      eventTypes,
      severity,
      result: resultFilter || undefined,
      startDate,
      endDate,
      limit,
      offset,
    })

    // Get stats if requested
    const stats = includeStats 
      ? await getAuditStats({ startDate, endDate, userId, agentId })
      : undefined

    return NextResponse.json<AuditLogsResponse>({
      logs,
      total: logs.length,
      stats,
    })
  } catch (error) {
    console.error('Audit logs endpoint error:', error)

    return NextResponse.json<AuditLogsErrorResponse>(
      { error: 'Failed to retrieve audit logs' },
      { status: 500 }
    )
  }
}
