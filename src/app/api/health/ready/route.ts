import { NextResponse } from 'next/server'
import { detailedHealthCheck } from '@/lib/monitoring'

/**
 * Kubernetes Readiness Probe
 * GET /api/health/ready
 *
 * Used by Kubernetes to determine if the container is ready to accept traffic.
 * Should return 200 only when all critical dependencies are available.
 *
 * 安全说明：本端点免鉴权（编排探针需要），因此只返回最小就绪信号，
 * 不直出 detailedHealthCheck 的全量字段（环境名、版本、子检查项、
 * 外部服务状态等）—— 详细诊断在 /api/health/detailed，要求 JWT 鉴权。
 * 此前这里直接 `healthResponse({...health})`，等于给 detailed 的鉴权开了个后门。
 */
export async function GET() {
  const health = await detailedHealthCheck()
  const ready = health.status === 'ok'

  return NextResponse.json(
    {
      ready,
      status: health.status,
      timestamp: health.timestamp,
    },
    { status: ready ? 200 : 503 }
  )
}
