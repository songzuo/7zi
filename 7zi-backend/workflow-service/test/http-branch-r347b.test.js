'use strict'

/**
 * R347-B: workflow-service HTTP 层的输入校验 / 状态机 / checkpoint 错误分支。
 *
 * 覆盖点：
 *   - 输入校验失败：POST /api/workflows 缺 version / 缺 name / 缺 id /
 *     body 不是对象；畸形 JSON；空 body
 *   - 状态机非法转移：pause / cancel 不存在的执行；
 *     pause 已完成的执行（HTTP 层无状态守卫）
 *   - checkpoint 缺失：resume 传不存在的 checkpointId / 不传 checkpointId /
 *     不带 body
 *   - 鉴权门控：/api/* 未带 Authorization 一律 401；scheme 大小写不敏感；
 *     鉴权先于 body 解析
 *
 * 与既有 test/http.test.js 不重复：那里覆盖的是正常 CRUD、鉴权存在/缺失的
 * 基本 401、execute 正常路径；这里覆盖的是**字段级校验失败**、
 * **非法状态转移**、**checkpoint 缺失**的具体分支。
 *
 * 使用 node:test（与同目录其它文件一致），由 test/run.js 调度。
 */

const { test, describe, before, after } = require('node:test')
const assert = require('node:assert')
const path = require('path')

// 端口：优先取 runner 分配的空闲端口，其次 PORT，最后固定回退值。
const TEST_PORT = parseInt(process.env.WORKFLOW_TEST_PORT || process.env.PORT || '34517', 10)

// 环境变量必须在 require('../src/index.js') 之前设置：src/index.js 在模块
// 加载时就会读取 process.env.PORT 并立即监听端口。
process.env.PORT = String(TEST_PORT)
process.env.LOG_LEVEL = 'error'
process.env.CHECKPOINT_INTERVAL = '999999'
process.env.SERVICE_API_KEY = 'r347b-service-key'

const { server: httpServer } = require(path.join(__dirname, '..', 'src', 'index.js'))

const BASE_URL = `http://127.0.0.1:${TEST_PORT}`
const AUTH = { Authorization: 'Bearer r347b-service-key', 'Content-Type': 'application/json' }

function post(url, body, headers = AUTH) {
  return fetch(`${BASE_URL}${url}`, {
    method: 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

function put(url, body, headers = AUTH) {
  return fetch(`${BASE_URL}${url}`, {
    method: 'PUT',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

function get(url, headers = AUTH) {
  return fetch(`${BASE_URL}${url}`, { headers })
}

async function ensureListening(port) {
  // 服务在模块加载时就已监听 PORT；这里只做一次确认。
  if (!httpServer.listening) {
    await new Promise(resolve => httpServer.once('listening', resolve))
  }
  assert.ok(httpServer.listening)
}

let seq = 0
function validWorkflow(overrides = {}) {
  seq += 1
  return {
    id: `wf_r347b_${process.pid}_${seq}`,
    name: 'R347B Workflow',
    version: '1.0.0',
    nodes: [
      { id: 'start_1', type: 'start', name: 'Start', position: { x: 0, y: 0 } },
      { id: 'end_1', type: 'end', name: 'End', position: { x: 100, y: 0 } },
    ],
    edges: [{ id: 'e1', source: 'start_1', target: 'end_1' }],
    ...overrides,
  }
}

describe('R347-B workflow-service HTTP 分支', () => {
  before(async () => {
    await ensureListening(TEST_PORT)
  })

  after(async () => {
    if (typeof httpServer.closeAllConnections === 'function') httpServer.closeAllConnections()
    await new Promise(resolve => httpServer.close(resolve))
  })

  // ── 输入校验失败 ───────────────────────────────────────────────────────

  test('POST /api/workflows 缺 version 返回 400', async () => {
    const wf = validWorkflow()
    delete wf.version

    const res = await post('/api/workflows', wf)

    assert.strictEqual(res.status, 400)
    const body = await res.json()
    assert.strictEqual(body.success, false)
    assert.match(body.error, /missing required fields/i)
  })

  test('POST /api/workflows 缺 name 返回 400', async () => {
    const wf = validWorkflow()
    delete wf.name

    const res = await post('/api/workflows', wf)

    assert.strictEqual(res.status, 400)
    assert.match((await res.json()).error, /missing required fields/i)
  })

  test('POST /api/workflows 缺 id 时自动生成 id 并返回 201', async () => {
    const wf = validWorkflow()
    delete wf.id

    const res = await post('/api/workflows', wf)

    assert.strictEqual(res.status, 201)
    const body = await res.json()
    assert.ok(body.data.id)
  })

  test('POST /api/workflows 的 body 是数组时返回 400', async () => {
    const res = await post('/api/workflows', [1, 2, 3])

    assert.strictEqual(res.status, 400)
    assert.strictEqual((await res.json()).success, false)
  })

  test('POST /api/workflows 的 body 是畸形 JSON 时返回 400（不是 500）', async () => {
    const res = await fetch(`${BASE_URL}/api/workflows`, {
      method: 'POST',
      headers: AUTH,
      body: '{not-json',
    })

    assert.strictEqual(res.status, 400)
  })

  test('POST /api/workflows 的 body 为空时返回 400', async () => {
    const res = await post('/api/workflows', undefined)

    assert.strictEqual(res.status, 400)
  })

  // ── 状态机非法转移 ─────────────────────────────────────────────────────

  test('POST /api/executions/:id/pause 对不存在的执行返回 400', async () => {
    const res = await post('/api/executions/ghost-exec/pause', {})

    assert.strictEqual(res.status, 400)
    const body = await res.json()
    assert.strictEqual(body.success, false)
    assert.match(body.error, /Execution not found/)
  })

  test('POST /api/executions/:id/cancel 对不存在的执行返回 400', async () => {
    const res = await post('/api/executions/ghost-exec/cancel', {})

    assert.strictEqual(res.status, 400)
    assert.match((await res.json()).error, /Execution not found/)
  })

  test('pause 一个已完成的执行：HTTP 层不校验状态机，执行被改成 paused', async () => {
    const wf = validWorkflow()
    const created = await post('/api/workflows', wf)
    assert.strictEqual(created.status, 201)

    const execRes = await post(`/api/workflows/${wf.id}/execute`, { variables: {} })
    assert.strictEqual(execRes.status, 200)
    const execution = (await execRes.json()).data
    assert.strictEqual(execution.status, 'completed')

    const pauseRes = await post(`/api/executions/${execution.id}/pause`, {})
    assert.strictEqual(pauseRes.status, 200)
    const paused = (await pauseRes.json()).data
    assert.strictEqual(paused.status, 'paused')
  })

  test('PUT /api/workflows/:id 对不存在的 id 返回 404', async () => {
    const res = await put('/api/workflows/nope-404', { name: 'x' })

    assert.strictEqual(res.status, 404)
    assert.match((await res.json()).error, /Workflow not found/)
  })

  test('DELETE /api/workflows/:id 对不存在的 id 返回 404', async () => {
    const res = await fetch(`${BASE_URL}/api/workflows/nope-404`, {
      method: 'DELETE',
      headers: AUTH,
    })

    assert.strictEqual(res.status, 404)
    assert.match((await res.json()).error, /Workflow not found/)
  })

  test('POST /api/workflows/:id/execute 对不存在的工作流返回 404', async () => {
    const res = await post('/api/workflows/ghost-wf/execute', { variables: {} })

    assert.strictEqual(res.status, 404)
    assert.strictEqual((await res.json()).error, 'Workflow not found')
  })

  test('POST /api/workflows/:id/execute 不带 body 时仍返回 200', async () => {
    const wf = validWorkflow()
    await post('/api/workflows', wf)

    const res = await post(`/api/workflows/${wf.id}/execute`, undefined)

    assert.strictEqual(res.status, 200)
  })

  // ── checkpoint 缺失 ────────────────────────────────────────────────────

  test('POST /api/executions/:id/resume 传不存在的 checkpointId 返回 400', async () => {
    const res = await post('/api/executions/any-exec/resume', { checkpointId: 'no-such-cp' })

    assert.strictEqual(res.status, 400)
    const body = await res.json()
    assert.strictEqual(body.success, false)
    assert.match(body.error, /Checkpoint not found/)
  })

  test('POST /api/executions/:id/resume 不带 checkpointId 返回 400', async () => {
    const res = await post('/api/executions/any-exec/resume', {})

    assert.strictEqual(res.status, 400)
    assert.match((await res.json()).error, /Checkpoint not found/)
  })

  test('POST /api/executions/:id/resume 不带 body 返回 400', async () => {
    const res = await post('/api/executions/any-exec/resume', undefined)

    assert.strictEqual(res.status, 400)
  })

  test('GET /api/executions/:id 对不存在的执行返回 404', async () => {
    const res = await get('/api/executions/ghost-exec')

    assert.strictEqual(res.status, 404)
    assert.match((await res.json()).error, /Execution not found/)
  })

  // ── 鉴权门控 ──────────────────────────────────────────────────────────

  test('/api/* 未带 Authorization 时返回 401（即使 body 合法）', async () => {
    const res = await post('/api/workflows', validWorkflow(), {
      'Content-Type': 'application/json',
    })

    assert.strictEqual(res.status, 401)
    assert.strictEqual((await res.json()).success, false)
  })

  test('/api/* 带的 Authorization 密钥错误时返回 401', async () => {
    const res = await post('/api/workflows', validWorkflow(), {
      Authorization: 'Bearer wrong-key',
      'Content-Type': 'application/json',
    })

    assert.strictEqual(res.status, 401)
  })

  test('/api/* 的 Authorization scheme 小写 bearer 也应通过（大小写不敏感）', async () => {
    const res = await post('/api/workflows', validWorkflow(), {
      Authorization: 'bearer r347b-service-key',
      'Content-Type': 'application/json',
    })

    assert.strictEqual(res.status, 201)
  })

  test('/api/* 未带 Authorization 且 body 畸形时返回 401（鉴权先于 body 解析）', async () => {
    const res = await fetch(`${BASE_URL}/api/workflows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-json',
    })

    assert.strictEqual(res.status, 401)
  })

  test('/health 不需要鉴权即可访问', async () => {
    const res = await get('/health', {})

    assert.strictEqual(res.status, 200)
    const body = await res.json()
    assert.strictEqual(body.status, 'healthy')
    assert.strictEqual(body.service, 'workflow-service')
  })
})
