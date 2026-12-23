/**
 * Agent Learning Detail API Tests — GET /api/agents/learning/[agentId]
 *
 * 契约摘要（读 src/app/api/agents/learning/[agentId]/route.ts 得到）：
 * - 鉴权：authenticateJWT(request)；未认证 → 401 { success:false, error:'Unauthorized' }
 * - 成功 → 200 { success:true, data:{ agentId, agentName, status, registration,
 *   scores{overall,reliability,speed,quality}, capabilities{...}, current{...},
 *   tasks{completed,failed,total}, prediction{estimatedResponseTime,confidence},
 *   lastUpdated }, timestamp }
 * - agent 不在学习系统 → adaptiveLearner.getAgentLearningStats 抛
 *   'Agent not found in learning system' → 命中 catch 的 message.includes('not found')
 *   → 404 { success:false, error:'Agent not found' }
 * - 其它异常 → createErrorResponse → 500 INTERNAL_ERROR
 * - agent 不在调度器注册表（getAgent 返回 undefined）→ 仍 200，registration=null、
 *   agentName 回落为学习系统的 agentName，status 回落为 'unknown'
 *
 * Mock 策略：mock '@/lib/auth/api-auth'（按 x-mock-user-id 判定鉴权）、
 * '@/lib/agents/learning/adaptive-learner' 与 '@/lib/agents/scheduler/scheduler'。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/auth/api-auth', () => ({
  authenticateJWT: vi.fn(async (request: NextRequest) => {
    const userId = request.headers.get('x-mock-user-id')
    if (!userId) {
      return { authenticated: false, error: 'No JWT token provided' }
    }
    return { authenticated: true, userId, role: 'user', authMethod: 'jwt' }
  }),
}))

interface MockCapabilityScore {
  taskType: string
  avgCompletionTime: number
  successRate: number
  sampleCount: number
  lastTaskTime: number
  trend: 'improving' | 'stable' | 'declining'
}

function makeStats(agentId: string, overrides: Record<string, unknown> = {}) {
  const capabilityScores = new Map<string, MockCapabilityScore>([
    [
      'code_generation',
      {
        taskType: 'code_generation',
        avgCompletionTime: 1234.6,
        successRate: 0.9666666,
        sampleCount: 30,
        lastTaskTime: 1700000000000,
        trend: 'improving',
      },
    ],
  ])
  return {
    agentId,
    agentName: `Agent-${agentId}`,
    capabilityScores,
    overallScore: 0.912345,
    reliabilityScore: 0.888888,
    speedScore: 0.777777,
    qualityScore: 0.666666,
    currentLoad: 3,
    avgResponseTime: 250.7,
    successRate: 0.9666666,
    lastUpdated: 1700000000000,
    totalTasksCompleted: 30,
    totalTasksFailed: 2,
    ...overrides,
  }
}

const getAgentLearningStats = vi.fn()
const getAgent = vi.fn()

vi.mock('@/lib/agents/learning/adaptive-learner', () => ({
  adaptiveLearner: {
    getAgentLearningStats: (...args: unknown[]) => getAgentLearningStats(...args),
  },
}))

vi.mock('@/lib/agents/scheduler/scheduler', () => ({
  agentScheduler: {
    getAgent: (...args: unknown[]) => getAgent(...args),
  },
}))

import { GET } from '../route'

const AGENT_ID = 'agent-1'

function params(agentId: string) {
  return { params: Promise.resolve({ agentId }) }
}

function detailReq(agentId: string, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost:3000/api/agents/learning/${agentId}`, { headers })
}

beforeEach(() => {
  vi.clearAllMocks()
  getAgentLearningStats.mockImplementation((agentId?: string) => makeStats(agentId ?? AGENT_ID))
  getAgent.mockImplementation((id: string) => ({
    id,
    name: `Scheduler-${id}`,
    type: 'worker',
    status: 'active',
    capabilities: ['code_generation'],
    createdAt: 1690000000000,
    updatedAt: 1700000000000,
    lastHeartbeat: 1700000000001,
  }))
})

describe('Agent Learning Detail API - GET /api/agents/learning/[agentId]', () => {
  // ---------------- 成功路径 ----------------
  it('已认证 + agent 存在应返回 200 且 success=true', async () => {
    const response = await GET(detailReq(AGENT_ID, { 'x-mock-user-id': 'user-1' }), params(AGENT_ID))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data).toBeDefined()
  })

  it('成功响应应含 agentId/agentName/status/lastUpdated', async () => {
    const response = await GET(detailReq(AGENT_ID, { 'x-mock-user-id': 'user-1' }), params(AGENT_ID))
    const data = await response.json()

    expect(data.data.agentId).toBe(AGENT_ID)
    expect(typeof data.data.agentName).toBe('string')
    expect(typeof data.data.status).toBe('string')
    expect(typeof data.data.lastUpdated).toBe('number')
  })

  it('scores 四个分项应保留两位小数', async () => {
    const response = await GET(detailReq(AGENT_ID, { 'x-mock-user-id': 'user-1' }), params(AGENT_ID))
    const data = await response.json()

    expect(data.data.scores.overall).toBe(0.91)
    expect(data.data.scores.reliability).toBe(0.89)
    expect(data.data.scores.speed).toBe(0.78)
    expect(data.data.scores.quality).toBe(0.67)
  })

  it('registration 在 agent 已注册时应含 type/capabilities/createdAt/lastHeartbeat', async () => {
    const response = await GET(detailReq(AGENT_ID, { 'x-mock-user-id': 'user-1' }), params(AGENT_ID))
    const data = await response.json()

    expect(data.data.registration).not.toBeNull()
    expect(data.data.registration.type).toBe('worker')
    expect(Array.isArray(data.data.registration.capabilities)).toBe(true)
    expect(typeof data.data.registration.createdAt).toBe('number')
    expect(typeof data.data.registration.lastHeartbeat).toBe('number')
  })

  it('capabilities 每项应含 avgCompletionTime/successRate/sampleCount/performance', async () => {
    const response = await GET(detailReq(AGENT_ID, { 'x-mock-user-id': 'user-1' }), params(AGENT_ID))
    const data = await response.json()
    const cap = data.data.capabilities.code_generation

    expect(cap.avgCompletionTime).toBe(1235)
    expect(cap.successRate).toBe(0.97)
    expect(cap.sampleCount).toBe(30)
    expect(typeof cap.lastTaskTime).toBe('number')
    expect(cap.trend).toBe('improving')
    expect(typeof cap.performance).toBe('string')
  })

  it('tasks 应为 completed/failed/total 三个字段且 total = completed + failed', async () => {
    const response = await GET(detailReq(AGENT_ID, { 'x-mock-user-id': 'user-1' }), params(AGENT_ID))
    const data = await response.json()

    expect(data.data.tasks.completed).toBe(30)
    expect(data.data.tasks.failed).toBe(2)
    expect(data.data.tasks.total).toBe(32)
  })

  it('prediction.confidence 在 completed >= 10 时应为 0.8', async () => {
    const response = await GET(detailReq(AGENT_ID, { 'x-mock-user-id': 'user-1' }), params(AGENT_ID))
    const data = await response.json()

    expect(data.data.prediction.confidence).toBe(0.8)
    expect(typeof data.data.prediction.estimatedResponseTime).toBe('number')
  })

  it('current 应含 load/avgResponseTime/successRate', async () => {
    const response = await GET(detailReq(AGENT_ID, { 'x-mock-user-id': 'user-1' }), params(AGENT_ID))
    const data = await response.json()

    expect(data.data.current.load).toBe(3)
    expect(data.data.current.avgResponseTime).toBe(251)
    expect(data.data.current.successRate).toBe(0.97)
  })

  // ---------------- 鉴权路径 ----------------
  it('未认证应返回 401 Unauthorized 而非 500', async () => {
    const response = await GET(detailReq(AGENT_ID), params(AGENT_ID))
    const data = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Unauthorized')
  })

  it('未认证时不应调用学习系统与调度器', async () => {
    await GET(detailReq(AGENT_ID), params(AGENT_ID))

    expect(getAgentLearningStats).not.toHaveBeenCalled()
    expect(getAgent).not.toHaveBeenCalled()
  })

  // ---------------- 参数非法 / 边界路径 ----------------
  it('agent 不在学习系统应返回 404 Agent not found', async () => {
    getAgentLearningStats.mockImplementation(() => {
      throw new Error('Agent not found in learning system')
    })

    const response = await GET(detailReq('ghost', { 'x-mock-user-id': 'user-1' }), params('ghost'))
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Agent not found')
  })

  it('agent 未在调度器注册时仍应返回 200 且 registration=null', async () => {
    getAgent.mockImplementation(() => undefined)

    const response = await GET(detailReq(AGENT_ID, { 'x-mock-user-id': 'user-1' }), params(AGENT_ID))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.registration).toBeNull()
    expect(data.data.status).toBe('unknown')
  })

  it('agent 未注册时 agentName 应回落到学习系统的 agentName', async () => {
    getAgent.mockImplementation(() => undefined)

    const response = await GET(detailReq(AGENT_ID, { 'x-mock-user-id': 'user-1' }), params(AGENT_ID))
    const data = await response.json()

    expect(data.data.agentName).toBe(`Agent-${AGENT_ID}`)
  })

  it('学习系统其它异常应返回 500 INTERNAL_ERROR', async () => {
    getAgentLearningStats.mockImplementation(() => {
      throw new Error('database exploded')
    })

    const response = await GET(detailReq(AGENT_ID, { 'x-mock-user-id': 'user-1' }), params(AGENT_ID))
    const data = await response.json()

    expect(response.status).toBe(500)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('INTERNAL_ERROR')
  })

  it('capabilityScores 为空 Map 时 capabilities 应为空对象', async () => {
    getAgentLearningStats.mockImplementation((agentId?: string) =>
      makeStats(agentId ?? AGENT_ID, { capabilityScores: new Map() })
    )

    const response = await GET(detailReq(AGENT_ID, { 'x-mock-user-id': 'user-1' }), params(AGENT_ID))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.capabilities).toEqual({})
  })

  it('sampleCount < 5 时 performance 应为 insufficient_data', async () => {
    getAgentLearningStats.mockImplementation((agentId?: string) => {
      const stats = makeStats(agentId ?? AGENT_ID)
      stats.capabilityScores.set('code_generation', {
        taskType: 'code_generation',
        avgCompletionTime: 10,
        successRate: 0.99,
        sampleCount: 2,
        lastTaskTime: 1,
        trend: 'stable',
      })
      return stats
    })

    const response = await GET(detailReq(AGENT_ID, { 'x-mock-user-id': 'user-1' }), params(AGENT_ID))
    const data = await response.json()

    expect(data.data.capabilities.code_generation.performance).toBe('insufficient_data')
  })

  it('completed < 10 时 prediction.confidence 应为 0.5', async () => {
    getAgentLearningStats.mockImplementation((agentId?: string) =>
      makeStats(agentId ?? AGENT_ID, { totalTasksCompleted: 3 })
    )

    const response = await GET(detailReq(AGENT_ID, { 'x-mock-user-id': 'user-1' }), params(AGENT_ID))
    const data = await response.json()

    expect(data.data.prediction.confidence).toBe(0.5)
  })

  it('空 agentId 不应产生未捕获异常', async () => {
    const response = await GET(detailReq('', { 'x-mock-user-id': 'user-1' }), params(''))

    expect(response.status).toBe(200)
  })

  it('超长 agentId 不应产生未捕获异常', async () => {
    const longId = 'x'.repeat(5000)
    const response = await GET(detailReq(longId, { 'x-mock-user-id': 'user-1' }), params(longId))

    expect(response.status).toBe(200)
  })
})
