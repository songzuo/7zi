/**
 * Health Check Utilities
 * For monitoring application health
 */

import { NextResponse } from 'next/server'
import { checkDependencies, type DependencyReport } from './dependency-health'

/**
 * 依赖维度状态。
 *
 * - `healthy`：所有受管依赖都探测成功
 * - `degraded`：没有依赖 down，但存在 `not_configured`（未配置 = 不判定）
 * - `unhealthy`：至少一个依赖 down（真故障）
 */
export type { DependencyReport }

/**
 * Health check status
 */
export interface HealthStatus {
  status: 'ok' | 'degraded' | 'error'
  timestamp: string
  version: string
  uptime: number
  environment: string
  checks?: Record<string, CheckResult>
  /**
   * 依赖维度（DB / Redis）的探测结果。
   *
   * 字段是可选的 —— 既有调用方（basicHealthCheck、旧版消费者）不提供它，
   * 响应结构保持向后兼容。
   */
  dependencies?: DependencyReport
}

/**
 * Individual check result
 */
export interface CheckResult {
  status: 'ok' | 'error'
  latency?: number
  message?: string
}

/**
 * Basic health check
 * Returns simple status indicating service is running
 */
export function basicHealthCheck(): HealthStatus {
  return {
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: process.env.NEXT_PUBLIC_SENTRY_RELEASE ?? 'unknown',
    uptime: Math.floor(process.uptime()),
    environment: process.env.NODE_ENV ?? 'unknown',
  }
}

/**
 * Detailed health check
 * Includes checks for external dependencies
 */
export async function detailedHealthCheck(): Promise<HealthStatus> {
  const checks: Record<string, CheckResult> = {}

  // Check external API (GitHub)
  checks.githubApi = await checkExternalService('https://api.github.com/zen', 5000, 'GitHub API')

  // Check email service (Resend)
  checks.emailService = await checkResendAPI()

  // Determine overall status
  const checkValues = Object.values(checks)
  const allOk = checkValues.every(c => c.status === 'ok')
  const someOk = checkValues.some(c => c.status === 'ok')

  // 依赖维度（DB / Redis）—— T962 新增。
  //
  // 顶层 status 的升级规则（只增不减，绝不因为新维度把既有语义改坏）：
  // - 依赖里有 `down`（真故障） → 顶层 status 强制为 `error`（HTTP 503）
  // - 依赖里有 `not_configured`（未配置 = 不判定） → **只**在依赖维度记为
  //   `degraded`，顶层 status 保持原判定。理由：线上很多实例根本没部署
  //   Redis，把它算进顶层就会让 readiness 永远不 ready（假红）。
  // - 依赖全 up → 顶层 status 不变。
  let dependencies: DependencyReport
  try {
    dependencies = await checkDependencies()
  } catch {
    // 依赖探测自身炸了也不能拖垮整个健康检查 —— 视为未配置（不判定）。
    dependencies = {
      status: 'degraded',
      checks: {
        database: { status: 'not_configured', latencyMs: 0, reason: 'probe_failed' },
        redis: { status: 'not_configured', latencyMs: 0, reason: 'probe_failed' },
      },
    }
  }

  const dependencyDown = Object.values(dependencies.checks).some(c => c.status === 'down')

  const baseStatus: HealthStatus['status'] = allOk ? 'ok' : someOk ? 'degraded' : 'error'

  return {
    status: dependencyDown ? 'error' : baseStatus,
    timestamp: new Date().toISOString(),
    version: process.env.NEXT_PUBLIC_SENTRY_RELEASE ?? 'unknown',
    uptime: Math.floor(process.uptime()),
    environment: process.env.NODE_ENV ?? 'unknown',
    checks,
    dependencies,
  }
}

/**
 * Check external service health
 */
async function checkExternalService(
  url: string,
  timeout: number,
  name: string
): Promise<CheckResult> {
  try {
    const start = Date.now()
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), timeout)

    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
    })

    clearTimeout(timeoutId)
    const latency = Date.now() - start

    if (response.ok) {
      return {
        status: 'ok',
        latency,
      }
    }

    return {
      status: 'error',
      latency,
      message: `${name} returned status ${response.status}`,
    }
  } catch (error) {
    return {
      status: 'error',
      message: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

/**
 * Check Resend API health
 */
async function checkResendAPI(): Promise<CheckResult> {
  const apiKey = process.env.RESEND_API_KEY

  if (!apiKey) {
    return {
      status: 'ok', // Not configured, skip check
      message: 'Resend API key not configured',
    }
  }

  try {
    const start = Date.now()
    const response = await fetch('https://api.resend.com/domains', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      signal: AbortSignal.timeout(5000),
    })

    const latency = Date.now() - start

    if (response.ok || response.status === 401) {
      // 401 means API is reachable, just auth issue
      return {
        status: 'ok',
        latency,
      }
    }

    return {
      status: 'error',
      latency,
      message: `Resend API returned status ${response.status}`,
    }
  } catch (error) {
    return {
      status: 'error',
      message: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

/**
 * Create health check response
 */
export function healthResponse(status: HealthStatus): NextResponse {
  const statusCode = status.status === 'ok' ? 200 : status.status === 'degraded' ? 200 : 503
  return NextResponse.json(status, { status: statusCode })
}

/**
 * Kubernetes-style probes
 */
export const probes = {
  /**
   * Liveness probe
   * Returns 200 if the service is running
   */
  liveness: () => {
    return NextResponse.json({ success: true, status: 'alive' }, { status: 200 })
  },

  /**
   * Readiness probe
   * Returns 200 if the service is ready to accept traffic
   */
  readiness: async () => {
    const health = await detailedHealthCheck()
    const result = {
      ready: health.status === 'ok',
      ...health,
    }
    return healthResponse(result as HealthStatus & { ready: boolean })
  },

  /**
   * Startup probe
   * Returns 200 if the service has started successfully
   */
  startup: () => {
    // Check if the application has completed startup
    const isReady = typeof globalThis !== 'undefined'
    return NextResponse.json(
      { status: isReady ? 'started' : 'starting' },
      { status: isReady ? 200 : 503 }
    )
  },
}
