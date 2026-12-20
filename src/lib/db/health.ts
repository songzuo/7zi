import { checkDependencies } from '@/lib/monitoring/dependency-health'
import type { HealthStatus } from '@/lib/monitoring/health'

/**
 * 详细健康检查输入参数
 *
 * 支持可选的 userId，以便在健康检查中记录用户上下文。
 */
export interface DetailedHealthInput {
  /** 可选的用户 ID，记录在健康检查结果中 */
  userId?: string
}

/**
 * 数据库健康检查 - 专注于数据库连接和可用性
 *
 * 返回值结构与 monitoring/health.ts 中的 detailedHealthCheck() 保持一致：
 * {
 *   status: 'ok' | 'degraded' | 'error',
 *   timestamp: string,
 *   version: string,
 *   uptime: number,
 *   environment: string,
 *   checks?: Record<string, unknown>,
 *   dependencies?: DependencyReport
 * }
 *
 * 此函数主要用于数据库层面的健康检查，与 external service checks (GitHub, Resend) 分离。
 *
 * 依赖检测规则：
 * - 有 down → error
 * - 无 down，但有 not_configured → degraded
 * - 全部 up → ok
 */
export async function getDetailedHealth(input?: DetailedHealthInput): Promise<HealthStatus> {
  const healthStatus: HealthStatus = {
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: process.env.NEXT_PUBLIC_SENTRY_RELEASE ?? 'unknown',
    uptime: Math.floor(process.uptime()),
    environment: process.env.NODE_ENV ?? 'unknown',
    checks: {},
    dependencies: undefined,
  }

  // 将 userId 记录到日志上下文（如有提供）
  //
  // 之前 userContext 算出来之后从未被使用 —— 只是白白拼接了字符串。
  // 现在真的写进日志：健康检查失败时带上调用方，便于定位是谁触发的。
  const userContext = input?.userId ? `userId=${input.userId} ` : ''

  try {
    // 使用 dependency-health 模块进行数据库和 Redis 探测
    const dependencies = await checkDependencies()

    // 更新 health 状态
    if (dependencies.status === 'unhealthy') {
      healthStatus.status = 'error'
    } else if (dependencies.status === 'degraded') {
      healthStatus.status = 'degraded'
    }

    // 保存依赖检测结果
    healthStatus.dependencies = dependencies
  } catch (error) {
    // 如果 dependency 检测本身失败（例如模块导入错误），标记为 error
    healthStatus.status = 'error'
    console.error(`[health] dependency check failed (${userContext.trim()})`, error)
  }

  return healthStatus
}