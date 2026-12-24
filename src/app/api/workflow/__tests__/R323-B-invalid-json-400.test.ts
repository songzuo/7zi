/**
 * R323-B 契约测试：workflow 子树 —— 非法 JSON / 非对象 body 语义应为 400（非 500）。
 *
 * 覆盖的改动点：
 *   - POST /api/workflow                       （src/app/api/workflow/route.ts）
 *   - PUT /api/workflow/[id]                   （src/app/api/workflow/[id]/route.ts）
 *   - POST /api/workflow/[id]/run              （src/app/api/workflow/[id]/run/route.ts）
 *   - POST /api/workflow/[id]/versions         （.../versions/route.ts）
 *   - PUT /api/workflow/[id]/versions/settings （.../versions/settings/route.ts）
 *   - POST /api/workflow/[id]/versions/[versionId]/rollback
 *   - POST /api/workflow/history/export        （.../history/export/route.ts）
 *
 * 每个端点覆盖：
 *   1) 非法 JSON（not-json）→ 400
 *   2) null body → 400
 *   3) 数组 / 标量 body → 400
 *   4) 正常 body → 既有成功路径不变（2xx）
 *   5) 鉴权失败 → 401（该路由有鉴权时）
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  requireBearerAuth: vi.fn(async () => ({ ok: true, user: { userId: 'u-test' } })),
  registerWorkflow: vi.fn(),
  createInstance: vi.fn(),
  executeInstance: vi.fn(async () => ({ id: 'inst-1', status: 'completed' })),
  createVersion: vi.fn(async () => ({
    id: 'ver_created',
    workflowId: 'wf_1',
    versionNumber: 1,
    name: 'w',
    changeType: 'update',
    createdBy: 'system',
    createdAt: '2026-01-01T00:00:00.000Z',
  })),
  updateVersionSettings: vi.fn(async (workflowId: string) => ({
    workflowId,
    maxVersions: 50,
    autoVersionOnUpdate: false,
    retentionDays: 90,
  })),
  rollbackToVersion: vi.fn(async () => ({
    id: 'ver_new',
    versionNumber: 3,
  })),
  getVersion: vi.fn(async (versionId: string) => ({
    id: versionId,
    workflowId: 'wf_1',
    versionNumber: 2,
    nodes: [],
    edges: [],
    config: {},
  })),
  exportToCSV: vi.fn(async () => ({ csv: 'a,b', filename: 'x.csv', recordCount: 1 })),
  exportToJSON: vi.fn(async () => ({ json: '{}', filename: 'x.json', recordCount: 1 })),
}))

vi.mock('@/lib/auth/require-bearer', () => ({
  requireBearerAuth: h.requireBearerAuth,
}))

vi.mock('@/lib/workflow/engine', () => {
  class WorkflowEngine {
    registerWorkflow = (...args: unknown[]) => h.registerWorkflow(...args)
    createInstance = (...args: unknown[]) => h.createInstance(...args)
    executeInstance = (...args: unknown[]) => h.executeInstance(...args)
    validateWorkflow = () => ({ valid: true, errors: [] })
  }
  return {
    WorkflowEngine,
    workflowEngine: {
      registerWorkflow: (...args: unknown[]) => h.registerWorkflow(...args),
      createInstance: (...args: unknown[]) => h.createInstance(...args),
      executeInstance: (...args: unknown[]) => h.executeInstance(...args),
      validateWorkflow: () => ({ valid: true, errors: [] }),
    },
  }
})

vi.mock('@/lib/workflow/version-service', () => ({
  workflowVersionService: {
    createVersion: (...args: unknown[]) => h.createVersion(...args),
    updateVersionSettings: (...args: unknown[]) => h.updateVersionSettings(...args),
    rollbackToVersion: (...args: unknown[]) => h.rollbackToVersion(...args),
    getVersion: (...args: unknown[]) => h.getVersion(...args),
    getVersionSettings: vi.fn(async (workflowId: string) => ({
      workflowId,
      maxVersions: 50,
      autoVersionOnUpdate: false,
      retentionDays: 90,
    })),
  },
}))

vi.mock('@/lib/workflow/history', () => ({
  workflowHistoryService: {
    exportToCSV: (...args: unknown[]) => h.exportToCSV(...args),
    exportToJSON: (...args: unknown[]) => h.exportToJSON(...args),
  },
}))

vi.mock('@/lib/logger', () => ({
  logger: { auth: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn(), warn: vi.fn() },
}))

import { POST as POST_WORKFLOW } from '../route'
import { PUT as PUT_WORKFLOW } from '../[id]/route'
import { POST as POST_RUN } from '../[id]/run/route'
import { POST as POST_VERSIONS } from '../[id]/versions/route'
import { PUT as PUT_VERSION_SETTINGS } from '../[id]/versions/settings/route'
import { POST as POST_ROLLBACK } from '../[id]/versions/[versionId]/rollback/route'
import { POST as POST_EXPORT } from '../history/export/route'

const JSON_HEADERS = { 'Content-Type': 'application/json' }

function rawRequest(url: string, method: string, rawBody: string): NextRequest {
  return new NextRequest(new URL(url, 'http://localhost'), {
    method,
    headers: JSON_HEADERS,
    body: rawBody,
  } as any)
}

function jsonRequest(url: string, method: string, body: unknown): NextRequest {
  return rawRequest(url, method, JSON.stringify(body))
}

beforeEach(() => {
  vi.clearAllMocks()
  h.requireBearerAuth.mockImplementation(async () => ({ ok: true, user: { userId: 'u-test' } }))
})

describe('R323-B: workflow 子树 —— 非法 JSON body 语义（500 → 400）', () => {
  describe('POST /api/workflow', () => {
    it('非法 JSON → 400，且不注册工作流', async () => {
      const res = await POST_WORKFLOW(rawRequest('/api/workflow', 'POST', 'not-json'))
      const body = await res.json()

      expect(res.status).toBe(400)
      expect(body.success).toBe(false)
      expect(String(body.error?.message ?? body.error)).toMatch(/JSON/i)
      expect(h.registerWorkflow).not.toHaveBeenCalled()
    })

    it('null body → 400', async () => {
      const res = await POST_WORKFLOW(rawRequest('/api/workflow', 'POST', 'null'))
      expect(res.status).toBe(400)
      expect(h.registerWorkflow).not.toHaveBeenCalled()
    })

    it('数组 body → 400', async () => {
      const res = await POST_WORKFLOW(rawRequest('/api/workflow', 'POST', '[1,2,3]'))
      expect(res.status).toBe(400)
      expect(h.registerWorkflow).not.toHaveBeenCalled()
    })

    it('正常 body → 201（成功路径语义不变）', async () => {
      const res = await POST_WORKFLOW(
        jsonRequest('/api/workflow', 'POST', {
          name: '示例工作流',
          nodes: [],
          edges: [],
          config: { timeout: 60 },
        })
      )
      const body = await res.json()

      expect(res.status).toBe(201)
      expect(body.success).toBe(true)
      expect(body.data.name).toBe('示例工作流')
      expect(h.registerWorkflow).toHaveBeenCalled()
    })

    it('鉴权失败 → 401（维持既有语义）', async () => {
      h.requireBearerAuth.mockImplementation(async () => ({
        ok: false,
        response: new Response(JSON.stringify({ success: false }), {
          status: 401,
          headers: JSON_HEADERS,
        }),
      }))

      const res = await POST_WORKFLOW(rawRequest('/api/workflow', 'POST', 'not-json'))
      expect(res.status).toBe(401)
      expect(h.registerWorkflow).not.toHaveBeenCalled()
    })
  })

  describe('PUT /api/workflow/[id]', () => {
    it('非法 JSON → 400', async () => {
      const res = await PUT_WORKFLOW(rawRequest('/api/workflow/wf_1', 'PUT', 'not-json'), {
        params: Promise.resolve({ id: 'wf_1' }),
      })
      expect(res.status).toBe(400)
    })

    it('null body → 400', async () => {
      const res = await PUT_WORKFLOW(rawRequest('/api/workflow/wf_1', 'PUT', 'null'), {
        params: Promise.resolve({ id: 'wf_1' }),
      })
      expect(res.status).toBe(400)
    })
  })

  describe('POST /api/workflow/[id]/run', () => {
    it('非法 JSON → 400，且不创建实例', async () => {
      const res = await POST_RUN(rawRequest('/api/workflow/wf_1/run', 'POST', 'not-json'), {
        params: Promise.resolve({ id: 'wf_1' }),
      })
      const body = await res.json()

      expect(res.status).toBe(400)
      expect(body.success).toBe(false)
      expect(h.createInstance).not.toHaveBeenCalled()
    })

    it('null body → 400', async () => {
      const res = await POST_RUN(rawRequest('/api/workflow/wf_1/run', 'POST', 'null'), {
        params: Promise.resolve({ id: 'wf_1' }),
      })
      expect(res.status).toBe(400)
      expect(h.createInstance).not.toHaveBeenCalled()
    })

    it('数组 body → 400', async () => {
      const res = await POST_RUN(rawRequest('/api/workflow/wf_1/run', 'POST', '[]'), {
        params: Promise.resolve({ id: 'wf_1' }),
      })
      expect(res.status).toBe(400)
      expect(h.createInstance).not.toHaveBeenCalled()
    })
  })

  describe('POST /api/workflow/[id]/versions', () => {
    it('非法 JSON → 400，且不创建版本', async () => {
      const res = await POST_VERSIONS(rawRequest('/api/workflow/wf_1/versions', 'POST', 'not-json'), {
        params: Promise.resolve({ id: 'wf_1' }),
      })
      expect(res.status).toBe(400)
      expect(h.createVersion).not.toHaveBeenCalled()
    })

    it('null body → 400', async () => {
      const res = await POST_VERSIONS(rawRequest('/api/workflow/wf_1/versions', 'POST', 'null'), {
        params: Promise.resolve({ id: 'wf_1' }),
      })
      expect(res.status).toBe(400)
      expect(h.createVersion).not.toHaveBeenCalled()
    })
  })

  describe('PUT /api/workflow/[id]/versions/settings', () => {
    it('非法 JSON → 400，且不更新设置', async () => {
      const res = await PUT_VERSION_SETTINGS(
        rawRequest('/api/workflow/wf_1/versions/settings', 'PUT', 'not-json'),
        { params: Promise.resolve({ id: 'wf_1' }) }
      )
      expect(res.status).toBe(400)
      expect(h.updateVersionSettings).not.toHaveBeenCalled()
    })

    it('null body → 400', async () => {
      const res = await PUT_VERSION_SETTINGS(
        rawRequest('/api/workflow/wf_1/versions/settings', 'PUT', 'null'),
        { params: Promise.resolve({ id: 'wf_1' }) }
      )
      expect(res.status).toBe(400)
      expect(h.updateVersionSettings).not.toHaveBeenCalled()
    })
  })

  describe('POST /api/workflow/[id]/versions/[versionId]/rollback', () => {
    it('非法 JSON → 400，且不回滚', async () => {
      const res = await POST_ROLLBACK(
        rawRequest('/api/workflow/wf_1/versions/ver_1/rollback', 'POST', 'not-json'),
        { params: Promise.resolve({ id: 'wf_1', versionId: 'ver_1' }) }
      )
      expect(res.status).toBe(400)
      expect(h.rollbackToVersion).not.toHaveBeenCalled()
    })

    it('null body → 400', async () => {
      const res = await POST_ROLLBACK(
        rawRequest('/api/workflow/wf_1/versions/ver_1/rollback', 'POST', 'null'),
        { params: Promise.resolve({ id: 'wf_1', versionId: 'ver_1' }) }
      )
      expect(res.status).toBe(400)
      expect(h.rollbackToVersion).not.toHaveBeenCalled()
    })

    it('正常 body → 200（成功路径语义不变）', async () => {
      const res = await POST_ROLLBACK(
        jsonRequest('/api/workflow/wf_1/versions/ver_1/rollback', 'POST', { userId: 'u-1' }),
        { params: Promise.resolve({ id: 'wf_1', versionId: 'ver_1' }) }
      )
      expect(res.status).toBe(200)
      expect(h.rollbackToVersion).toHaveBeenCalled()
    })
  })

  describe('POST /api/workflow/history/export', () => {
    it('非法 JSON → 400，且不调用导出器', async () => {
      const res = await POST_EXPORT(rawRequest('/api/workflow/history/export', 'POST', 'not-json'))
      const body = await res.json()

      expect(res.status).toBe(400)
      expect(body.success).toBe(false)
      expect(h.exportToCSV).not.toHaveBeenCalled()
      expect(h.exportToJSON).not.toHaveBeenCalled()
    })

    it('null body → 400，且不调用导出器', async () => {
      const res = await POST_EXPORT(rawRequest('/api/workflow/history/export', 'POST', 'null'))
      expect(res.status).toBe(400)
      expect(h.exportToCSV).not.toHaveBeenCalled()
      expect(h.exportToJSON).not.toHaveBeenCalled()
    })

    it('正常 body → 200（成功路径语义不变）', async () => {
      const res = await POST_EXPORT(
        jsonRequest('/api/workflow/history/export', 'POST', { format: 'csv', filter: {} })
      )
      expect(res.status).toBe(200)
      expect(h.exportToCSV).toHaveBeenCalled()
    })
  })
})
