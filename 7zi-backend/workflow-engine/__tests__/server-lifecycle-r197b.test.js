'use strict'

/**
 * R197-B coverage for the lazily loaded service controls in
 * workflow-engine/server.js.
 *
 * The service module itself starts the real application when required, so
 * this suite substitutes the `../workflow-service/src/index` boundary with a
 * small deterministic double. It therefore exercises only the wrapper's
 * PORT assignment, lazy singleton behavior, getters, and exported defaults;
 * it does not touch the network.
 */

const mockServer = { fake: 'server' }
const mockApp = { fake: 'app' }
const mockEngine = { fake: 'engine' }

jest.mock('../../workflow-service/src/index', () => ({
  app: mockApp,
  engine: mockEngine,
  server: mockServer,
}))

const originalPort = process.env.PORT
const originalWfPort = process.env.WF_PORT

afterEach(() => {
  if (originalPort === undefined) delete process.env.PORT
  else process.env.PORT = originalPort

  if (originalWfPort === undefined) delete process.env.WF_PORT
  else process.env.WF_PORT = originalWfPort

  jest.resetModules()
})

describe('workflow-engine server lifecycle (R197-B)', () => {
  test('resolvePort falls through an empty env PORT and a numeric non-string WF_PORT value', () => {
    const { resolvePort } = require('../server')
    expect(resolvePort({ PORT: '', WF_PORT: 4101 })).toBe(4101)
  })

  test('startServer stringifies the resolved port before loading the service', () => {
    const { startServer } = require('../server')
    const server = startServer(4102)

    expect(process.env.PORT).toBe('4102')
    expect(server).toBe(mockServer)
  })

  test('startServer defaults through resolvePort when no explicit port is supplied', () => {
    process.env.WF_PORT = '4103'
    delete process.env.PORT
    const { startServer } = require('../server')

    expect(startServer()).toBe(mockServer)
    expect(process.env.PORT).toBe('4103')
  })

  test('app and engine getters lazily load and return the same service objects', () => {
    const entry = require('../server')

    expect(entry.app).toBe(mockApp)
    expect(entry.engine).toBe(mockEngine)
  })

  test('the entrypoint exports its numeric default port', () => {
    const { DEFAULT_PORT } = require('../server')
    expect(DEFAULT_PORT).toBe(3001)
  })
})
