'use strict'

/**
 * 7zi-backend 工作流引擎服务入口。
 *
 * 真实 HTTP/执行器实现位于 ../workflow-service/src/index.js；
 * 本文件只负责端口解析（PORT > WF_PORT > 3001，与 bin/start-*.sh
 * 注入的 WF_PORT 及 workflow-engine/backend/server.js 一致），
 * 并在直接执行时按解析结果启动真实实现。
 *
 * workflow-service/src/index.js 在 require 时会立即 listen，因此
 * 本入口对它做懒加载：被 require（测试等）时不加载服务、不占端口；
 * 仅 node workflow-engine/server.js 直接执行、或显式调用
 * startServer() 时才加载并监听。
 */

const DEFAULT_PORT = 3001

/**
 * 解析监听端口。
 * 优先级：PORT（通用变量） > WF_PORT（bin/start-all.sh 注入） > 3001（默认）。
 */
function resolvePort(env = process.env) {
  return env.PORT || env.WF_PORT || DEFAULT_PORT
}

let service = null

function loadService() {
  if (!service) {
    service = require('../workflow-service/src/index')
  }
  return service
}

/**
 * 按 resolvePort() 启动 workflow-service 真实实现。
 * workflow-service 仅认 PORT，故启动前把它回填为解析端口。
 */
function startServer(port = resolvePort()) {
  process.env.PORT = String(port)
  const { server } = loadService()
  return server
}

// app/engine 懒加载导出：body-parser/express 依赖随 workflow-service
// 加载（其自身启动时本就监听；本文件直接执行时才真正启动）。
Object.defineProperty(module.exports, 'app', {
  enumerable: true,
  get: () => loadService().app,
})
Object.defineProperty(module.exports, 'engine', {
  enumerable: true,
  get: () => loadService().engine,
})

module.exports.resolvePort = resolvePort
module.exports.DEFAULT_PORT = DEFAULT_PORT
module.exports.startServer = startServer

if (require.main === module) {
  startServer()
}
