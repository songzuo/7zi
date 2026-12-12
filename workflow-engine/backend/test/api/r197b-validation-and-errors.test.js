/**
 * R197-B error-response branches for workflow-engine/backend/server.js.
 *
 * These tests only stub the exported engine instance methods. They do not
 * replace the Express route handlers or their HTTP error contracts.
 */

const request = require('supertest')
const serverModule = require('../../server')

const routeError = new Error('route-level failure')
const originalPauseExecution = serverModule.engine.pauseExecution
const originalResumeFromCheckpoint = serverModule.engine.resumeFromCheckpoint

afterEach(() => {
  serverModule.engine.pauseExecution = originalPauseExecution
  serverModule.engine.resumeFromCheckpoint = originalResumeFromCheckpoint
  jest.restoreAllMocks()
})

describe('R197-B workflow API error responses', () => {
  test('pause route returns 400 when pauseExecution throws', async () => {
    serverModule.engine.pauseExecution = jest.fn(() => {
      throw routeError
    })

    const res = await request(serverModule.app)
      .post('/api/executions/execution-1/pause')
      .send({})

    expect(res.status).toBe(400)
    expect(res.body).toEqual({ success: false, error: 'route-level failure' })
  })

  test('resume route returns 400 when resumeFromCheckpoint throws', async () => {
    serverModule.engine.resumeFromCheckpoint = jest.fn(() => {
      throw routeError
    })

    const res = await request(serverModule.app)
      .post('/api/executions/execution-1/resume')
      .send({ checkpointId: 'checkpoint-1' })

    expect(res.status).toBe(400)
    expect(res.body).toEqual({ success: false, error: 'route-level failure' })
  })

  test('template instantiation uses the template default name when no name is supplied', async () => {
    const templateId = 'r197b_template_1'
    const createRes = await request(serverModule.app)
      .post('/api/templates')
      .send({
        id: templateId,
        name: 'Default Template Name',
        workflow: {
          name: 'Template Workflow',
          version: '1.0.0',
          nodes: [{ id: 'start', type: 'start' }],
          edges: [],
          metadata: { createdFrom: 'r197b-template-test' },
        },
      })
    expect(createRes.status).toBe(201)

    const res = await request(serverModule.app)
      .post(`/api/templates/${templateId}/instantiate`)
      .send({})

    expect(res.status).toBe(201)
    expect(res.body.success).toBe(true)
    expect(res.body.data.name).toBe('Default Template Name')
    expect(res.body.data.id).not.toBe(templateId)
    expect(res.body.data.metadata.createdFrom).toBe('r197b-template-test')
    expect(res.body.data.version).toBe('1.0.0')
    expect(res.body.data.nodes).toEqual([{ id: 'start', type: 'start' }])

    const namedRes = await request(serverModule.app)
      .post(`/api/templates/${templateId}/instantiate`)
      .send({ name: 'Named Instantiation' })
    expect(namedRes.status).toBe(201)
    expect(namedRes.body.data.name).toBe('Named Instantiation')
    expect(namedRes.body.data.id).not.toBe(res.body.data.id)
  })

  test('AI optimize route returns 500 when the supplied workflow nodes are unavailable', async () => {
    const res = await request(serverModule.app)
      .post('/api/ai/optimize')
      .send({ workflow: {} })

    expect(res.status).toBe(500)
    expect(res.body).toMatchObject({ error: expect.any(String) })
  })
})
