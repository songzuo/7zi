// @vitest-environment node
/**
 * T920 — Data Import API 路由测试
 *
 * 覆盖 4 个路由：
 *  - POST/GET /api/import
 *  - POST  /api/import/preview
 *  - GET/DELETE /api/import/[taskId]
 *
 * 覆盖点：鉴权失败（401）、缺少文件、非法 JSON options、正常成功路径、
 * 任务不存在（404）、下游 service 抛错（500）。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  requireBearerAuth: vi.fn(),
  detectFormat: vi.fn(),
  createTask: vi.fn(),
  executeTask: vi.fn(),
  getTask: vi.fn(),
  getAllTasks: vi.fn(),
  getProgress: vi.fn(),
  cancelTask: vi.fn(),
  previewFile: vi.fn(),
}))

vi.mock('@/lib/auth/require-bearer', () => ({
  requireBearerAuth: h.requireBearerAuth,
}))

vi.mock('@/lib/import', () => ({
  dataImportService: {
    detectFormat: h.detectFormat,
    createTask: h.createTask,
    executeTask: h.executeTask,
    getTask: h.getTask,
    getAllTasks: h.getAllTasks,
    getProgress: h.getProgress,
    cancelTask: h.cancelTask,
    previewFile: h.previewFile,
  },
}))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual }
})

import { POST as importPOST, GET as importGET } from '../route'
import { POST as previewPOST } from '../preview/route'
import { GET as taskGET, DELETE as taskDELETE } from '../[taskId]/route'

const AUTH_OK = { ok: true, user: { userId: 'u-1' } }

function authFail(status = 401, error = 'Missing or invalid Authorization header') {
  return {
    ok: false,
    response: Response.json({ success: false, error }, { status }),
  }
}

function fileForm(fields: Record<string, string> = {}, fileName = 'data.csv') {
  const fd = new FormData()
  fd.set('file', new File(['a,b\n1,2'], fileName, { type: 'text/csv' }))
  for (const [k, v] of Object.entries(fields)) fd.set(k, v)
  return fd
}

function postForm(url: string, fd: FormData) {
  return new NextRequest(url, { method: 'POST', body: fd })
}

const sampleTask = {
  id: 'task-1',
  fileName: 'data.csv',
  fileSize: 10,
  status: 'pending',
  progress: 0,
}

beforeEach(() => {
  vi.clearAllMocks()
  h.requireBearerAuth.mockResolvedValue(AUTH_OK)
  h.detectFormat.mockReturnValue('csv')
  h.createTask.mockResolvedValue(sampleTask)
  h.executeTask.mockResolvedValue({ success: true })
  h.previewFile.mockResolvedValue({
    fileName: 'data.csv',
    fileSize: 10,
    format: 'csv',
    fields: ['a', 'b'],
    data: [{ a: '1', b: '2' }],
    totalRows: 1,
  })
  h.getTask.mockReturnValue(sampleTask)
  h.getAllTasks.mockReturnValue([
    {
      ...sampleTask,
      createdAt: '2026-12-12T00:00:00.000Z',
      updatedAt: '2026-12-12T00:01:00.000Z',
    },
  ])
  h.getProgress.mockReturnValue({ taskId: 'task-1', status: 'pending', progress: 0 })
  h.cancelTask.mockReturnValue(true)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('POST /api/import', () => {
  it('鉴权失败时返回 401 且不创建任务', async () => {
    h.requireBearerAuth.mockResolvedValue(authFail())

    const res = await importPOST(postForm('http://localhost/api/import', fileForm({ options: '{}' })))

    expect(res.status).toBe(401)
    expect(h.createTask).not.toHaveBeenCalled()
  })

  it('缺少文件时返回 400', async () => {
    const fd = new FormData()
    fd.set('options', '{}')

    const res = await importPOST(postForm('http://localhost/api/import', fd))
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toBe('文件不能为空')
    expect(h.createTask).not.toHaveBeenCalled()
  })

  it('创建任务成功并返回 taskId', async () => {
    const res = await importPOST(
      postForm('http://localhost/api/import', fileForm({ options: '{"format":"csv"}' }))
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.taskId).toBe('task-1')
    expect(body.task).toEqual(sampleTask)
    expect(h.createTask).toHaveBeenCalledTimes(1)
    expect(h.executeTask).toHaveBeenCalledWith('task-1')
  })

  it('未指定 format 时应调用 detectFormat 自动识别', async () => {
    h.detectFormat.mockReturnValue('json')

    const res = await importPOST(postForm('http://localhost/api/import', fileForm({ options: '{}' })))

    expect(res.status).toBe(200)
    expect(h.detectFormat).toHaveBeenCalledWith('data.csv')
    const options = h.createTask.mock.calls[0][2]
    expect(options.format).toBe('json')
  })

  it('options 为非法 JSON 时返回 500', async () => {
    const res = await importPOST(
      postForm('http://localhost/api/import', fileForm({ options: '{bad-json' }))
    )
    const body = await res.json()

    expect(res.status).toBe(500)
    expect(body.error).toBeTruthy()
    expect(h.createTask).not.toHaveBeenCalled()
  })

  it('options 为数组时返回 400', async () => {
    const res = await importPOST(
      postForm('http://localhost/api/import', fileForm({ options: '[]' }))
    )
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toBe('options 字段格式不正确')
    expect(h.createTask).not.toHaveBeenCalled()
  })

  it('fieldMappings 不是数组时返回 400', async () => {
    const res = await importPOST(
      postForm('http://localhost/api/import', fileForm({ options: '{"fieldMappings":{}}' }))
    )
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toBe('options.fieldMappings 必须是非空数组')
    expect(h.createTask).not.toHaveBeenCalled()
  })

  it('fieldMappings 为空数组时返回 400', async () => {
    const res = await importPOST(
      postForm('http://localhost/api/import', fileForm({ options: '{"fieldMappings":[]}' }))
    )
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toBe('options.fieldMappings 必须是非空数组')
    expect(h.createTask).not.toHaveBeenCalled()
  })

  it.each([
    ['缺 sourceField', '{"sourceField":"","targetField":"name"}', 'sourceField'],
    ['缺 targetField', '{"sourceField":"name","targetField":""}', 'targetField'],
    [
      'type 不合法',
      '{"sourceField":"age","targetField":"age","type":"secret"}',
      'type 不合法',
    ],
    [
      'required 非布尔',
      '{"sourceField":"age","targetField":"age","required":"yes"}',
      'required 必须是布尔值',
    ],
  ])('fieldMappings 条目%s时返回 400', async (_label, mappingJson, expected) => {
    const options = `{"fieldMappings":[${mappingJson}]}`
    const res = await importPOST(
      postForm('http://localhost/api/import', fileForm({ options }))
    )
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toContain(expected)
    expect(h.createTask).not.toHaveBeenCalled()
  })

  it('validationRules 不是数组时返回 400', async () => {
    const res = await importPOST(
      postForm('http://localhost/api/import', fileForm({ options: '{"validationRules":{}}' }))
    )
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toBe('options.validationRules 必须是数组')
    expect(h.createTask).not.toHaveBeenCalled()
  })

  it.each([
    ['type 不合法', '{"type":"evil","field":"name"}', 'type 不合法'],
    ['缺 field', '{"type":"required","field":""}', 'field 必须是非空字符串'],
    [
      'params 非对象',
      '{"type":"range","field":"age","params":[1,10]}',
      'params 必须是对象',
    ],
    [
      'level 不合法',
      '{"type":"required","field":"name","level":"fatal"}',
      'level 不合法',
    ],
  ])('validationRules 条目%s时返回 400', async (_label, ruleJson, expected) => {
    const options = `{"validationRules":[${ruleJson}]}`
    const res = await importPOST(
      postForm('http://localhost/api/import', fileForm({ options }))
    )
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toContain(expected)
    expect(h.createTask).not.toHaveBeenCalled()
  })

  it('fieldMappings 与 validationRules 结构合法时可创建任务', async () => {
    const options = JSON.stringify({
      format: 'csv',
      fieldMappings: [
        { sourceField: 'name', targetField: 'name', type: 'string', required: true },
        { sourceField: 'age', targetField: 'age', type: 'number', description: '年龄' },
      ],
      validationRules: [
        { type: 'required', field: 'name', level: 'error' },
        { type: 'range', field: 'age', params: { min: 0, max: 150 }, message: '年龄越界' },
      ],
    })

    const res = await importPOST(
      postForm('http://localhost/api/import', fileForm({ options }))
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(h.createTask).toHaveBeenCalledTimes(1)
    const passed = h.createTask.mock.calls[0][2]
    expect(passed.fieldMappings).toHaveLength(2)
    expect(passed.validationRules).toHaveLength(2)
  })

  it('createTask 抛错时返回 500 并透传错误信息', async () => {
    h.createTask.mockRejectedValue(new Error('磁盘写入失败'))

    const res = await importPOST(
      postForm('http://localhost/api/import', fileForm({ options: '{}' }))
    )
    const body = await res.json()

    expect(res.status).toBe(500)
    expect(body.error).toBe('磁盘写入失败')
  })

  it('executeTask 异步失败不应影响响应（catch 已吞掉）', async () => {
    h.executeTask.mockRejectedValue(new Error('执行炸了'))

    const res = await importPOST(
      postForm('http://localhost/api/import', fileForm({ options: '{}' }))
    )

    expect(res.status).toBe(200)
    expect((await res.json()).success).toBe(true)
  })
})

describe('GET /api/import', () => {
  it('鉴权失败时返回 401', async () => {
    h.requireBearerAuth.mockResolvedValue(authFail())

    const res = await importGET(new NextRequest('http://localhost/api/import'))

    expect(res.status).toBe(401)
    expect(h.getTask).not.toHaveBeenCalled()
  })

  it('不带 taskId 时返回任务摘要列表（不自增长、不重复）', async () => {
    const res = await importGET(new NextRequest('http://localhost/api/import'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(h.getAllTasks).toHaveBeenCalledTimes(1)
    // 只有摘要字段，不带完整 ImportTask 的内部字段
    expect(body.tasks).toEqual([
      {
        id: 'task-1',
        status: 'pending',
        fileName: 'data.csv',
        progress: 0,
        createdAt: '2026-12-12T00:00:00.000Z',
        updatedAt: '2026-12-12T00:01:00.000Z',
      },
    ])
    expect(body.tasks).toHaveLength(1)
  })

  it('不带 taskId 且无任务时返回空任务列表', async () => {
    h.getAllTasks.mockReturnValue([])

    const res = await importGET(new NextRequest('http://localhost/api/import'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.tasks).toEqual([])
  })

  it('带 taskId 且任务存在时返回任务', async () => {
    const res = await importGET(new NextRequest('http://localhost/api/import?taskId=task-1'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.task).toEqual(sampleTask)
    expect(h.getTask).toHaveBeenCalledWith('task-1')
  })

  it('任务不存在时返回 404', async () => {
    h.getTask.mockReturnValue(undefined)

    const res = await importGET(new NextRequest('http://localhost/api/import?taskId=nope'))
    const body = await res.json()

    expect(res.status).toBe(404)
    expect(body.error).toBe('任务不存在')
  })

  it('getTask 抛错时返回 500', async () => {
    h.getTask.mockImplementation(() => {
      throw new Error('存储异常')
    })

    const res = await importGET(new NextRequest('http://localhost/api/import?taskId=task-1'))
    const body = await res.json()

    expect(res.status).toBe(500)
    expect(body.error).toBe('存储异常')
  })
})

describe('POST /api/import/preview', () => {
  it('鉴权失败时返回 401', async () => {
    h.requireBearerAuth.mockResolvedValue(authFail())

    const res = await previewPOST(postForm('http://localhost/api/import/preview', fileForm()))

    expect(res.status).toBe(401)
    expect(h.previewFile).not.toHaveBeenCalled()
  })

  it('缺少文件时返回 400', async () => {
    const fd = new FormData()

    const res = await previewPOST(postForm('http://localhost/api/import/preview', fd))
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toBe('文件不能为空')
  })

  it('预览成功返回 preview 数据', async () => {
    const res = await previewPOST(postForm('http://localhost/api/import/preview', fileForm()))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.preview.format).toBe('csv')
    expect(h.previewFile).toHaveBeenCalledTimes(1)
  })

  it('未指定 format 时自动检测格式', async () => {
    h.detectFormat.mockReturnValue('csv')

    await previewPOST(postForm('http://localhost/api/import/preview', fileForm()))

    expect(h.detectFormat).toHaveBeenCalledWith('data.csv')
    expect(h.previewFile.mock.calls[0][2]).toBe('csv')
  })

  it('显式指定 format 时不再自动检测', async () => {
    await previewPOST(
      postForm('http://localhost/api/import/preview', fileForm({ format: 'xlsx' }))
    )

    expect(h.detectFormat).not.toHaveBeenCalled()
    expect(h.previewFile.mock.calls[0][2]).toBe('xlsx')
  })

  it('maxRows 缺省时使用 10', async () => {
    await previewPOST(postForm('http://localhost/api/import/preview', fileForm()))

    expect(h.previewFile.mock.calls[0][3]).toBe(10)
  })

  it('maxRows 为非法值时回退到 10', async () => {
    await previewPOST(
      postForm('http://localhost/api/import/preview', fileForm({ maxRows: 'abc' }))
    )

    expect(h.previewFile.mock.calls[0][3]).toBe(10)
  })

  it('maxRows 为合法数字时被使用', async () => {
    await previewPOST(
      postForm('http://localhost/api/import/preview', fileForm({ maxRows: '3' }))
    )

    expect(h.previewFile.mock.calls[0][3]).toBe(3)
  })

  it('previewFile 抛错时返回 500', async () => {
    h.previewFile.mockRejectedValue(new Error('文件损坏'))

    const res = await previewPOST(postForm('http://localhost/api/import/preview', fileForm()))
    const body = await res.json()

    expect(res.status).toBe(500)
    expect(body.error).toBe('文件损坏')
  })
})

describe('GET /api/import/[taskId]', () => {
  it('鉴权失败时返回 401', async () => {
    h.requireBearerAuth.mockResolvedValue(authFail())

    const res = await taskGET(new NextRequest('http://localhost/api/import/task-1'), {
      params: Promise.resolve({ taskId: 'task-1' }),
    })

    expect(res.status).toBe(401)
    expect(h.getTask).not.toHaveBeenCalled()
  })

  it('任务存在时返回任务与进度', async () => {
    const res = await taskGET(new NextRequest('http://localhost/api/import/task-1'), {
      params: Promise.resolve({ taskId: 'task-1' }),
    })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.task).toEqual(sampleTask)
    expect(body.progress.taskId).toBe('task-1')
    expect(h.getProgress).toHaveBeenCalledWith('task-1')
  })

  it('任务不存在时返回 404', async () => {
    h.getTask.mockReturnValue(undefined)

    const res = await taskGET(new NextRequest('http://localhost/api/import/none'), {
      params: Promise.resolve({ taskId: 'none' }),
    })
    const body = await res.json()

    expect(res.status).toBe(404)
    expect(body.error).toBe('任务不存在')
  })

  it('getTask 抛错时返回 500', async () => {
    h.getTask.mockImplementation(() => {
      throw new Error('读取失败')
    })

    const res = await taskGET(new NextRequest('http://localhost/api/import/task-1'), {
      params: Promise.resolve({ taskId: 'task-1' }),
    })

    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('读取失败')
  })
})

describe('DELETE /api/import/[taskId]', () => {
  it('鉴权失败时返回 401', async () => {
    h.requireBearerAuth.mockResolvedValue(authFail())

    const res = await taskDELETE(new NextRequest('http://localhost/api/import/task-1'), {
      params: Promise.resolve({ taskId: 'task-1' }),
    })

    expect(res.status).toBe(401)
    expect(h.cancelTask).not.toHaveBeenCalled()
  })

  it('取消成功时返回 success', async () => {
    const res = await taskDELETE(new NextRequest('http://localhost/api/import/task-1'), {
      params: Promise.resolve({ taskId: 'task-1' }),
    })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.message).toBe('任务已取消')
    expect(h.cancelTask).toHaveBeenCalledWith('task-1')
  })

  it('取消失败（任务不存在/已结束）时返回 400', async () => {
    h.cancelTask.mockReturnValue(false)

    const res = await taskDELETE(new NextRequest('http://localhost/api/import/none'), {
      params: Promise.resolve({ taskId: 'none' }),
    })
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toBe('无法取消任务')
  })

  it('cancelTask 抛错时返回 500', async () => {
    h.cancelTask.mockImplementation(() => {
      throw new Error('取消异常')
    })

    const res = await taskDELETE(new NextRequest('http://localhost/api/import/task-1'), {
      params: Promise.resolve({ taskId: 'task-1' }),
    })

    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('取消异常')
  })
})
