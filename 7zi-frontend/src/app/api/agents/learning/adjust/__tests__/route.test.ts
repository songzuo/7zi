/**
 * Agent Learning Adjust API Tests — POST/GET /api/agents/learning/adjust
 *
 * 契约摘要（读 src/app/api/agents/learning/adjust/route.ts + src/lib/middleware/csrf.ts 得到）：
 * - POST 被 withCSRF 包裹：CSRF 校验（origin + cookie `csrf_token` + header `X-CSRF-Token`）
 *   在鉴权之前执行 → 缺 origin → 403，缺 cookie/header → 400
 * - 鉴权：authenticateJWT(request)；未认证 → 401 { success:false, error:'Unauthorized' }
 * - 参数校验（均 400，error.type='VALIDATION'）：
 *   - 缺 agentId → 'Agent ID is required'
 *   - 缺 taskType → 'Task type is required'
 *   - adjustment 非 number → 'Adjustment must be a number'
 *   - adjustment < -1 或 > 1 → 'Adjustment must be between -1.0 and 1.0'
 * - 成功 → 200 { success:true, data:{ agentId, taskType, previousScore, newScore, adjustment, reason, timestamp }, timestamp }
 * - agent 不存在于学习系统 → 404 { success:false, error:'Agent not found' }
 * - GET（无 CSRF 保护）→ 200 { success:true, data:{ agents:[...], count }, timestamp }
 *
 * Mock 策略：mock '@/lib/auth/api-auth'（按 x-mock-user-id 判定鉴权）与
 * '@/lib/agents/learning/adaptive-learner'（可控的学习统计）。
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

function makeStats(agentId: string, successRate = 0.5) {
  const capabilityScores = new Map<string, MockCapabilityScore>([
    [
      'code_generation',
      {
        taskType: 'code_generation',
        avgCompletionTime: 1000,
        successRate,
        sampleCount: 3,
        lastTaskTime: Date.now(),
        trend: 'stable',
      },
    ],
  ])
  return {
    agentId,
    agentName: `Agent-${agentId}`,
    capabilityScores,
    overallScore: 0.5,
    totalTasksCompleted: 3,
    totalTasksFailed: 0,
    successRate: 0.5,
    avgResponseTime: 100,
    lastUpdated: Date.now(),
  }
}

const getAgentLearningStats = vi.fn()
const adjustWeight = vi.fn()

vi.mock('@/lib/agents/learning/adaptive-learner', () => ({
  adaptiveLearner: {
    getAgentLearningStats: (...args: unknown[]) => getAgentLearningStats(...args),
    adjustWeight: (...args: unknown[]) => adjustWeight(...args),
  },
}))

import { POST, GET } from '../route'

const AGENT_ID = 'agent-1'
const TASK_TYPE = 'code_generation'

/** 生成符合 csrf.ts 签名格式的 token（base64(token:timestamp)） */
function makeCSRFToken(): string {
  const token = 'a'.repeat(64)
  const timestamp = Math.floor(Date.now() / 1000)
  return Buffer.from(`${token}:${timestamp}`).toString('base64')
}

interface CsrfOpts {
  token?: string
  origin?: string
  userId?: string
}

function csrfHeaders(opts: CsrfOpts = {}): Record<string, string> {
  const headers: Record<string, string> = {}
  const token = opts.token ?? makeCSRFToken()
  const origin = opts.origin ?? 'http://localhost:3000'
  if (origin !== 'none') headers.origin = origin
  if (token !== 'none') {
    headers['X-CSRF-Token'] = token
    headers.cookie = `csrf_token=${token}`
  }
  if (opts.userId !== undefined) headers['x-mock-user-id'] = opts.userId
  return headers
}

function postAdjust(
  body: unknown,
  opts: CsrfOpts & { raw?: string } = {}
): Promise<Response> {
  const request = new NextRequest('http://localhost:3000/api/agents/learning/adjust', {
    method: 'POST',
    body: opts.raw ?? JSON.stringify(body),
    headers: csrfHeaders(opts),
  })
  return POST(request)
}

function getAdjust(
  query = '',
  headers: Record<string, string> = {}
): Promise<Response> {
  const request = new NextRequest(
    `http://localhost:3000/api/agents/learning/adjust${query}`,
    { headers }
  )
  return GET(request)
}

beforeEach(() => {
  vi.clearAllMocks()
  getAgentLearningStats.mockImplementation((agentId?: string) => {
    if (agentId) return makeStats(agentId)
    return [makeStats(AGENT_ID)]
  })
  adjustWeight.mockImplementation(() => {})
})

describe('Agent Learning Adjust API - POST /api/agents/learning/adjust', () => {
  // ---------------- 成功路径 ----------------
  it('已认证 + 合法 body 应返回 200 且 success=true', async () => {
    const response = await postAdjust(
      { agentId: AGENT_ID, taskType: TASK_TYPE, adjustment: 0.1 },
      { userId: 'user-1' }
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data).toBeDefined()
  })

  it('成功响应应含 agentId/taskType/previousScore/newScore/adjustment/reason/timestamp', async () => {
    const response = await postAdjust(
      { agentId: AGENT_ID, taskType: TASK_TYPE, adjustment: 0.1, reason: '手动调整' },
      { userId: 'user-1' }
    )
    const data = await response.json()

    expect(data.data.agentId).toBe(AGENT_ID)
    expect(data.data.taskType).toBe(TASK_TYPE)
    expect(typeof data.data.previousScore).toBe('number')
    expect(typeof data.data.newScore).toBe('number')
    expect(data.data.adjustment).toBe(0.1)
    expect(data.data.reason).toBe('手动调整')
    expect(typeof data.data.timestamp).toBe('number')
  })

  it('缺省 reason 应回落为 "Manual adjustment"', async () => {
    const response = await postAdjust(
      { agentId: AGENT_ID, taskType: TASK_TYPE, adjustment: 0.1 },
      { userId: 'user-1' }
    )
    const data = await response.json()

    expect(data.data.reason).toBe('Manual adjustment')
  })

  it('应把调整参数透传给 adaptiveLearner.adjustWeight', async () => {
    await postAdjust(
      { agentId: AGENT_ID, taskType: TASK_TYPE, adjustment: -0.2, reason: '降权' },
      { userId: 'user-1' }
    )

    expect(adjustWeight).toHaveBeenCalledTimes(1)
    expect(adjustWeight.mock.calls[0][0]).toEqual({
      agentId: AGENT_ID,
      taskType: TASK_TYPE,
      adjustment: -0.2,
      reason: '降权',
    })
  })

  // ---------------- 鉴权路径 ----------------
  it('缺 Bearer / 缺 auth-token 应返回 401 而非 500', async () => {
    const response = await postAdjust({
      agentId: AGENT_ID,
      taskType: TASK_TYPE,
      adjustment: 0.1,
    })
    const data = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Unauthorized')
  })

  it('缺 CSRF origin 应返回 403（CSRF 校验先于鉴权）', async () => {
    const response = await postAdjust(
      { agentId: AGENT_ID, taskType: TASK_TYPE, adjustment: 0.1 },
      { origin: 'none', userId: 'user-1' }
    )
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.error.message).toBe('Invalid origin for CSRF-protected request')
  })

  it('缺 CSRF cookie/header 应返回 400', async () => {
    const response = await postAdjust(
      { agentId: AGENT_ID, taskType: TASK_TYPE, adjustment: 0.1 },
      { token: 'none', userId: 'user-1' }
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toContain('CSRF token')
  })

  // ---------------- 参数非法路径 ----------------
  it('缺 agentId 应返回 400', async () => {
    const response = await postAdjust(
      { taskType: TASK_TYPE, adjustment: 0.1 },
      { userId: 'user-1' }
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.type).toBe('VALIDATION_ERROR')
    expect(data.error.message).toBe('Agent ID is required')
  })

  it('缺 taskType 应返回 400', async () => {
    const response = await postAdjust(
      { agentId: AGENT_ID, adjustment: 0.1 },
      { userId: 'user-1' }
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('Task type is required')
  })

  it('adjustment 非 number 应返回 400', async () => {
    const response = await postAdjust(
      { agentId: AGENT_ID, taskType: TASK_TYPE, adjustment: '0.1' },
      { userId: 'user-1' }
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('Adjustment must be a number')
  })

  it('adjustment 超出 [-1, 1] 应返回 400', async () => {
    const response = await postAdjust(
      { agentId: AGENT_ID, taskType: TASK_TYPE, adjustment: 1.5 },
      { userId: 'user-1' }
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('Adjustment must be between -1.0 and 1.0')
  })

  it('agent 不存在应返回 404', async () => {
    getAgentLearningStats.mockImplementation((agentId?: string) => {
      if (agentId) throw new Error('Agent not found in learning system')
      return []
    })

    const response = await postAdjust(
      { agentId: 'ghost-agent', taskType: TASK_TYPE, adjustment: 0.1 },
      { userId: 'user-1' }
    )
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.error).toBe('Agent not found')
  })

  // ---------------- 边界值 ----------------
  it('adjustment=0 应被接受（边界值）', async () => {
    const response = await postAdjust(
      { agentId: AGENT_ID, taskType: TASK_TYPE, adjustment: 0 },
      { userId: 'user-1' }
    )

    expect(response.status).toBe(200)
  })

  it('adjustment=-1 与 adjustment=1 应被接受（边界值）', async () => {
    const lower = await postAdjust(
      { agentId: AGENT_ID, taskType: TASK_TYPE, adjustment: -1 },
      { userId: 'user-1' }
    )
    const upper = await postAdjust(
      { agentId: AGENT_ID, taskType: TASK_TYPE, adjustment: 1 },
      { userId: 'user-1' }
    )

    expect(lower.status).toBe(200)
    expect(upper.status).toBe(200)
  })

  it('空 body（非法 JSON）应被兜住，不应抛出未捕获异常', async () => {
    const response = await postAdjust(undefined, { raw: 'not-json', userId: 'user-1' })
    const data = await response.json()

    // KNOWN DEFECT: request.json() 抛 SyntaxError 未被转成 400，返回 500。
    expect(response.status).toBe(500)
    expect(data.success).toBe(false)
  })

  it('超长 taskType 不应产生未捕获异常', async () => {
    const response = await postAdjust(
      { agentId: AGENT_ID, taskType: 'x'.repeat(20000), adjustment: 0.1 },
      { userId: 'user-1' }
    )

    expect(response.status).toBe(200)
  })
})

describe('Agent Learning Adjust API - GET /api/agents/learning/adjust', () => {
  // ---------------- 成功路径 ----------------
  it('已认证用户应返回 200 且 success=true', async () => {
    const response = await getAdjust('', { 'x-mock-user-id': 'user-1' })
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('应返回 agents 数组与 count', async () => {
    const response = await getAdjust('', { 'x-mock-user-id': 'user-1' })
    const data = await response.json()

    expect(Array.isArray(data.data.agents)).toBe(true)
    expect(data.data.count).toBe(data.data.agents.length)
  })

  it('每个 agent 应含 agentId/taskTypes/overallScore/totalTasks', async () => {
    const response = await getAdjust('', { 'x-mock-user-id': 'user-1' })
    const data = await response.json()
    const agent = data.data.agents[0]

    expect(agent.agentId).toBe(AGENT_ID)
    expect(Array.isArray(agent.taskTypes)).toBe(true)
    expect(typeof agent.overallScore).toBe('number')
    expect(typeof agent.totalTasks).toBe('number')
  })

  it('taskTypes 每项应含 taskType/currentScore/sampleCount/trend/canAdjust', async () => {
    const response = await getAdjust('', { 'x-mock-user-id': 'user-1' })
    const data = await response.json()
    const task = data.data.agents[0].taskTypes[0]

    expect(task.taskType).toBe(TASK_TYPE)
    expect(typeof task.currentScore).toBe('number')
    expect(typeof task.sampleCount).toBe('number')
    expect(['improving', 'stable', 'declining']).toContain(task.trend)
    expect(task.canAdjust).toBe(true)
  })

  // ---------------- 鉴权路径 ----------------
  it('缺 Bearer / 缺 auth-token 应返回 401 而非 500', async () => {
    const response = await getAdjust()
    const data = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Unauthorized')
  })

  // ---------------- 边界值 ----------------
  it('agentId 查询参数存在时当前返回 500（实现未透传 agentId，见报告）', async () => {
    const response = await getAdjust('?agentId=agent-1', { 'x-mock-user-id': 'user-1' })
    const data = await response.json()

    // KNOWN DEFECT: GET 读取了 searchParams 的 agentId，却调用
    // adaptiveLearner.getAgentLearningStats()（未传 agentId），拿到的是数组；
    // 随后把数组当成单个 AgentLearningStats 访问 .capabilityScores → TypeError → 500。
    // 期望：应为 200 且只返回该 agent 的信息。
    expect(response.status).toBe(500)
    expect(data.success).toBe(false)
  })

  it('空 agent 列表应返回空数组而非报错', async () => {
    getAgentLearningStats.mockImplementation(() => [])

    const response = await getAdjust('', { 'x-mock-user-id': 'user-1' })
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.agents).toEqual([])
    expect(data.data.count).toBe(0)
  })

  it('capabilityScores 为空 Map 时 taskTypes 应为空数组', async () => {
    getAgentLearningStats.mockImplementation(() => [
      { ...makeStats(AGENT_ID), capabilityScores: new Map() },
    ])

    const response = await getAdjust('', { 'x-mock-user-id': 'user-1' })
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.agents[0].taskTypes).toEqual([])
  })
})
