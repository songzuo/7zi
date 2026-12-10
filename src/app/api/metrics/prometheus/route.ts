import { NextRequest, NextResponse } from 'next/server'
/**
 * Prometheus Metrics Endpoint
 * Prometheus 格式的指标导出端点
 *
 * GET /api/metrics/prometheus - Export metrics in Prometheus format
 *
 * Use this endpoint to integrate with Prometheus/Grafana monitoring stack:
 * - Configure Prometheus to scrape: http://your-domain/api/metrics/prometheus
 * - Import Grafana dashboard from monitoring/grafana-dashboard.json
 */

import { exportPrometheusMetrics } from '@/lib/monitoring/prometheus'
import { logger } from '@/lib/logger'

/**
 * 判断拓扑：节点版本 + 操作系统 + 网络拓扑 + 路由清单，
 * 属于运维侦察面信息，必须鉴权。
 *
 * 鉴权方式与仓内已有实现（7zi-frontend/src/app/api/metrics/route.ts）
 * 保持一致：共享密钥 METRICS_TOKEN。
 * - Authorization: Bearer <METRICS_TOKEN> —— Prometheus scrape 配置的标准方式
 * - 不再支持 query ?token=（token 会落入访问日志/浏览器历史）
 * - 未配置 METRICS_TOKEN 时：非生产环境放行（本地开发），生产环境 fail-closed 返回 401
 *   —— 运维须在 .env.production 双写 METRICS_TOKEN（见 monitoring/README.md）
 */
function isAuthorized(request: NextRequest): boolean {
  const token = process.env.METRICS_TOKEN
  if (!token) {
    return process.env.NODE_ENV !== 'production'
  }
  const auth = request.headers.get('authorization') || ''
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : ''
  return bearer === token
}

/**
 * GET /api/metrics/prometheus
 * Export metrics in Prometheus/OpenMetrics format
 */
export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return new NextResponse('unauthorized', { status: 401 })
  }

  try {
    // Generate Prometheus metrics
    const metrics = await exportPrometheusMetrics()

    // Return metrics with plain text content type
    return new NextResponse(metrics, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
      },
    })
  } catch (error) {
    logger.error('[Prometheus Metrics] Failed to export metrics', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    })

    // Return error metrics（不回显异常详情，避免把内部路径/配置泄漏给调用方）
    const errorMetrics = `# ERROR: Failed to export metrics
# Time: ${new Date().toISOString()}
`

    return new NextResponse(errorMetrics, {
      status: 500,
      headers: {
        'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
      },
    })
  }
}

// 禁用缓存以获取最新指标
export const dynamic = 'force-dynamic'
