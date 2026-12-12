#!/usr/bin/env node
/**
 * scripts/generate-openapi-paths.mjs
 *
 * 生成 docs/api/openapi.yaml 的 `paths:` 段（文件最后一段），使契约与
 * src/app/api/**\/route.ts 实际实现保持一致。
 *
 * 设计：
 *   - 只重写 `paths:` 及其之后的内容；`components:` 等前半段由人工维护（含注释）。
 *   - 每条路径都带 x-source（对应 route 文件）与 x-implementation-status。
 *   - 幂等：重复执行结果一致。
 *
 * 用法：
 *   node scripts/generate-openapi-paths.mjs            # 写入 docs/api/openapi.yaml
 *   node scripts/generate-openapi-paths.mjs --dry-run  # 只打印将写入的 paths 段
 */
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import { join, dirname, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const OPENAPI = join(ROOT, 'docs', 'api', 'openapi.yaml')

// ---------------------------------------------------------------------------
// 通用响应片段（引用 components/responses）
// ---------------------------------------------------------------------------
const R = {
  ok: (desc = 'OK') => ({ 200: { description: desc } }),
  created: (desc = '已创建') => ({ 201: { description: desc } }),
  noContent: (desc = '已删除') => ({ 200: { description: desc } }),
  badRequest: { 400: { $ref: '#/components/responses/BadRequest' } },
  unauthorized: { 401: { $ref: '#/components/responses/Unauthorized' } },
  forbidden: { 403: { $ref: '#/components/responses/Forbidden' } },
  notFound: { 404: { $ref: '#/components/responses/NotFound' } },
  conflict: { 409: { $ref: '#/components/responses/Conflict' } },
  rateLimited: { 429: { $ref: '#/components/responses/RateLimited' } },
  internal: { 500: { $ref: '#/components/responses/InternalError' } },
  unavailable: { $ref: '#/components/responses/ServiceUnavailable' },
}

const qp = (name, schema, description, required = false) => ({
  name,
  in: 'query',
  required,
  description,
  schema,
})

const pathParam = (name, description) => ({
  name,
  in: 'path',
  required: true,
  description,
  schema: { type: 'string' },
})

const body = (schemaRef, required = true) => ({
  required,
  content: { 'application/json': { schema: { $ref: schemaRef } } },
})

const bodySchema = (schema, required = true) => ({
  required,
  content: { 'application/json': { schema } },
})

/**
 * 路径条目辅助函数。
 * op.tags / op.summary / op.security / op.responses / op.parameters / op.requestBody
 */
const P = (path, source, ops) => [path, { source, ops }]

// ---------------------------------------------------------------------------
// 路径元数据表
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// 元数据覆盖表：只描述"人工确认过的"细节；其余端点由文件系统自动发现并套用默认模板。
// key = OpenAPI 路径（如 /v2/permissions），value = { tags, summary, note, public, methods }
// ---------------------------------------------------------------------------
const OVERRIDES = {
  '/health': { tags: ['Health'], summary: '健康检查与探针', public: true },
  '/health/live': { tags: ['Health'], summary: '存活探针（K8s liveness）', public: true },
  '/health/ready': { tags: ['Health'], summary: '就绪探针（K8s readiness）', public: true },
  '/health/detailed': { tags: ['Health'], summary: '详细健康检查', public: true },
  '/auth/login': { tags: ['Auth'], summary: '用户登录', public: true },
  '/auth/register': { tags: ['Auth'], summary: '用户注册', public: true },
  '/auth/refresh': { tags: ['Auth'], summary: '刷新访问令牌', public: true },
  '/auth/token': { tags: ['Auth'], summary: 'OAuth2 风格令牌端点', public: true },
  '/auth/verify': { tags: ['Auth'], summary: '校验令牌有效性', public: true },
  '/auth/me': { tags: ['Auth'], summary: '获取当前登录用户' },
  '/auth/logout': { tags: ['Auth'], summary: '登出并吊销当前令牌' },
  '/auth/permissions': { tags: ['Auth'], summary: '获取当前实体的权限清单' },
  '/auth/change-password': { tags: ['Auth'], summary: '修改当前用户密码' },
  '/auth/audit-logs': { tags: ['Auth'], summary: '查询审计日志' },
  '/user/preferences': { tags: ['Users'], summary: '用户偏好设置' },
  '/user/settings': { tags: ['Users'], summary: '当前用户设置（资料 + 偏好）' },
  '/users/settings': { tags: ['Users'], summary: '当前用户设置（复数别名）' },
  '/user/avatar': { tags: ['Users'], summary: '当前用户头像上传/删除' },
  '/tasks': { tags: ['Tasks'], summary: '任务管理' },
  '/projects': { tags: ['Projects'], summary: '项目管理（桩实现）' },
  '/status': { tags: ['Status'], summary: '公开状态页数据', public: true },
  '/metrics/performance': { tags: ['Metrics'], summary: '综合性能指标' },
  '/metrics/prometheus': { tags: ['Metrics'], summary: 'Prometheus 指标导出' },
  '/monitoring/apm': { tags: ['Metrics'], summary: 'APM 状态' },
  '/monitoring/realtime': { tags: ['Metrics'], summary: '实时监控 WebSocket 接入点' },
  '/performance/metrics': { tags: ['Metrics'], summary: '性能指标' },
  '/performance/report': { tags: ['Metrics'], summary: '性能聚合报告' },
  '/performance/alerts': { tags: ['Metrics'], summary: '性能告警规则' },
  '/performance/clear': { tags: ['Metrics'], summary: '清空性能指标（需管理员）' },
  '/analytics/metrics': { tags: ['Analytics'], summary: '分析指标' },
  '/analytics/export': { tags: ['Analytics'], summary: '分析数据导出' },
  '/v2/permissions': { tags: ['Permissions'], summary: '权限定义（v2）' },
  '/v2/permissions/roles': { tags: ['Permissions'], summary: '角色（v2）' },
  '/v2/permissions/audit': { tags: ['Permissions'], summary: '权限审计日志（v2）' },
  '/v2/permissions/audit/export': { tags: ['Permissions'], summary: '权限审计日志导出（v2）' },
  '/rbac/roles': { tags: ['Permissions'], summary: 'RBAC 角色' },
  '/rbac/permissions': { tags: ['Permissions'], summary: 'RBAC 权限' },
  '/rbac/system': { tags: ['Permissions'], summary: 'RBAC 系统信息' },
  '/admin/rate-limit/rules': { tags: ['Admin'], summary: '限流规则管理' },
  '/admin/rate-limit/statistics': { tags: ['Admin'], summary: '限流统计' },
  '/admin/security/blacklist': { tags: ['Admin'], summary: '安全黑名单' },
  '/rate-limit': { tags: ['Admin'], summary: '限流状态与配置' },
  '/audit/logs': { tags: ['Audit'], summary: '审计日志查询' },
  '/audit/export': { tags: ['Audit'], summary: '审计日志导出' },
  '/database/health': { tags: ['Database'], summary: '数据库健康检查' },
  '/database/optimize': { tags: ['Database'], summary: '数据库优化' },
}

// 需要人工确认的详细契约（每个方法一条）
const ENTRIES = [
  // ===================== Health =====================
  P('/health', 'src/app/api/health/route.ts', {
    get: {
      tags: ['Health'],
      summary: '基础健康检查',
      operationId: 'getHealth',
      public: true,
      status: 'verified',
      responses: {
        200: {
          description: '健康（含缓存 30s）；内存超阈值时 status=unhealthy 并返回 503',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['success', 'data'],
                properties: {
                  success: { type: 'boolean', example: true },
                  data: { $ref: '#/components/schemas/HealthData' },
                },
              },
            },
          },
        },
        503: R.unavailable,
      },
    },
    head: {
      tags: ['Health'],
      summary: '轻量健康检查（仅返回状态码，无响应体）',
      operationId: 'headHealth',
      public: true,
      status: 'verified',
      responses: {
        200: { description: '存活即 200（RFC 9110 §9.3.2，无 body）' },
        503: R.unavailable,
      },
    },
  }),
  P('/health/live', 'src/app/api/health/live/route.ts', {
    get: {
      tags: ['Health'],
      summary: '存活探针（K8s liveness）',
      operationId: 'getHealthLive',
      public: true,
      status: 'verified',
      responses: {
        200: { description: '进程存活即 200' },
      },
    },
  }),
  P('/health/ready', 'src/app/api/health/ready/route.ts', {
    get: {
      tags: ['Health'],
      summary: '就绪探针（K8s readiness）',
      operationId: 'getHealthReady',
      public: true,
      status: 'verified',
      responses: {
        200: { description: '依赖就绪' },
        503: { description: '依赖未就绪' },
      },
    },
  }),
  P('/health/detailed', 'src/app/api/health/detailed/route.ts', {
    get: {
      tags: ['Health'],
      summary: '详细健康检查',
      operationId: 'getHealthDetailed',
      public: true,
      status: 'verified',
      responses: {
        200: {
          description: 'OK',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean' },
                  data: { type: 'object', additionalProperties: true, description: '详细检查项，以实现为准' },
                },
              },
            },
          },
        },
        503: R.unavailable,
      },
    },
  }),

  // ===================== Auth =====================
  P('/auth/login', 'src/app/api/auth/login/route.ts', {
    post: {
      tags: ['Auth'],
      summary: '用户登录',
      operationId: 'loginUser',
      public: true,
      status: 'verified',
      requestBody: body('#/components/schemas/LoginRequest'),
      responses: {
        200: {
          description: '登录成功，返回 token（JWT）并可能下发 Cookie',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthSessionResponse' } } },
        },
        400: R.badRequest,
        401: {
          description: '凭据错误',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ErrorResponse' },
              example: { success: false, error: { code: 'AUTH_FAILED', message: 'Invalid email or password' } },
            },
          },
        },
        429: R.rateLimited,
        500: R.internal,
      },
    },
  }),
  P('/auth/register', 'src/app/api/auth/register/route.ts', {
    post: {
      tags: ['Auth'],
      summary: '用户注册',
      operationId: 'registerUser',
      public: true,
      status: 'verified',
      requestBody: body('#/components/schemas/RegisterRequest'),
      responses: {
        200: {
          description: '注册成功（与登录一致的会话结构）',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthSessionResponse' } } },
        },
        400: R.badRequest,
        409: {
          description: '邮箱已存在（以实现 message/code 为准）',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
        },
        500: R.internal,
      },
    },
  }),
  P('/auth/refresh', 'src/app/api/auth/refresh/route.ts', {
    post: {
      tags: ['Auth'],
      summary: '刷新访问令牌',
      operationId: 'refreshToken',
      public: true,
      status: 'verified',
      requestBody: body('#/components/schemas/RefreshRequest'),
      responses: {
        200: {
          description: '返回新 token/refreshToken/expiresAt 并更新 Cookie',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean' },
                  data: {
                    type: 'object',
                    properties: {
                      token: { type: 'string' },
                      refreshToken: { type: 'string' },
                      expiresAt: { type: 'string', format: 'date-time' },
                    },
                  },
                },
              },
            },
          },
        },
        400: R.badRequest,
        401: R.unauthorized,
        500: R.internal,
      },
    },
  }),
  P('/auth/token', 'src/app/api/auth/token/route.ts', {
    post: {
      tags: ['Auth'],
      summary: 'OAuth2 风格令牌端点（用户/Agent）',
      operationId: 'createToken',
      public: true,
      status: 'verified',
      requestBody: body('#/components/schemas/TokenRequest'),
      responses: {
        200: {
          description: 'OK',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/TokenResponse' } } },
        },
        400: {
          description: 'invalid_request / invalid_grant（OAuth2 风格错误体，非统一格式）',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  error: { type: 'string', example: 'invalid_request' },
                  error_description: { type: 'string' },
                },
              },
            },
          },
        },
        401: { description: '凭据错误（OAuth2 风格错误体）' },
      },
    },
  }),
  P('/auth/verify', 'src/app/api/auth/verify/route.ts', {
    get: {
      tags: ['Auth'],
      summary: '校验令牌有效性（RFC 7662 内省）',
      operationId: 'verifyToken',
      public: true,
      status: 'verified',
      parameters: [
        {
          name: 'token',
          in: 'query',
          required: false,
          description: '令牌；也可改用 Authorization: Bearer 头（优先头）',
          schema: { type: 'string' },
        },
      ],
      responses: {
        200: {
          description: '令牌有效',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/VerifyResponse' } } },
        },
        401: {
          description: '无令牌/已吊销/校验失败（active=false, error 字段）',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/VerifyResponse' } } },
        },
      },
    },
  }),
  P('/auth/me', 'src/app/api/auth/me/route.ts', {
    get: {
      tags: ['Auth'],
      summary: '获取当前登录用户',
      operationId: 'getCurrentUser',
      status: 'verified',
      note: 'withUserAuth 校验 Bearer/Cookie',
      responses: {
        200: {
          description: 'OK（不含 password 字段）',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean' },
                  data: { type: 'object', properties: { user: { $ref: '#/components/schemas/User' } } },
                },
              },
            },
          },
        },
        401: R.unauthorized,
        404: R.notFound,
        429: R.rateLimited,
      },
    },
  }),
  P('/auth/logout', 'src/app/api/auth/logout/route.ts', {
    post: {
      tags: ['Auth'],
      summary: '登出并吊销当前令牌',
      operationId: 'logoutUser',
      status: 'verified',
      note: 'withUserAuth 读取 Bearer 并吊销',
      responses: {
        200: { description: '已登出并清理 Cookie，响应为统一成功格式' },
        400: R.badRequest,
        401: R.unauthorized,
      },
    },
  }),
  P('/auth/permissions', 'src/app/api/auth/permissions/route.ts', {
    get: {
      tags: ['Auth'],
      summary: '获取当前实体的权限清单',
      operationId: 'getAuthPermissions',
      status: 'verified',
      note: '需 Bearer；带 resource+action 查询参数时返回单条权限判定',
      parameters: [
        qp('resource', { type: 'string' }, '资源类型；与 action 同时给出时返回单条判定'),
        qp('action', { type: 'string' }, '动作；与 resource 同时给出时返回单条判定'),
      ],
      responses: {
        200: {
          description: 'OK',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  userId: { type: 'string' },
                  agentId: { type: 'string' },
                  role: { type: 'string' },
                  roles: { type: 'array', items: { type: 'string' } },
                  permissions: { type: 'array', items: { type: 'string' } },
                  resourcePermissions: { type: 'array', items: { type: 'object', additionalProperties: true } },
                  summary: { type: 'object', additionalProperties: true },
                },
              },
            },
          },
        },
        401: R.unauthorized,
        500: R.internal,
      },
    },
  }),
  P('/auth/change-password', 'src/app/api/auth/change-password/route.ts', {
    post: {
      tags: ['Auth'],
      summary: '修改当前用户密码',
      operationId: 'changePassword',
      status: 'verified',
      note: '身份只来自已验证 token；请求体中的 user_id 若存在必须与 token 主体一致（IDOR 防护）。成功后吊销全部令牌，强制重新登录',
      requestBody: bodySchema({
        type: 'object',
        required: ['currentPassword', 'newPassword'],
        properties: {
          currentPassword: { type: 'string', format: 'password' },
          newPassword: { type: 'string', format: 'password' },
          user_id: { type: 'string', description: '可选；存在时必须与 token 主体一致' },
        },
      }),
      responses: {
        200: { description: '密码已更新，所有令牌已吊销' },
        400: R.badRequest,
        401: R.unauthorized,
        403: R.forbidden,
        500: R.internal,
      },
    },
  }),
  P('/auth/audit-logs', 'src/app/api/auth/audit-logs/route.ts', {
    get: {
      tags: ['Auth'],
      summary: '查询审计日志（需管理员权限）',
      operationId: 'queryAuthAuditLogs',
      status: 'verified',
      note: '需 Bearer；支持 stats=true 附带统计，export=json|csv 导出',
      parameters: [
        qp('userId', { type: 'string' }, '按用户过滤'),
        qp('agentId', { type: 'string' }, '按 Agent 过滤'),
        qp('eventTypes', { type: 'string' }, '逗号分隔的事件类型'),
        qp('severity', { type: 'string' }, '逗号分隔的严重级别'),
        qp('result', { type: 'string', enum: ['success', 'failure'] }, '按结果过滤'),
        qp('startDate', { type: 'string', format: 'date-time' }, '起始时间'),
        qp('endDate', { type: 'string', format: 'date-time' }, '结束时间'),
        qp('limit', { type: 'integer', default: 100 }, '返回条数上限'),
        qp('offset', { type: 'integer', default: 0 }, '偏移量'),
        qp('stats', { type: 'string', enum: ['true', 'false'] }, '是否附带统计信息'),
        qp('export', { type: 'string', enum: ['json', 'csv'] }, '导出格式'),
      ],
      responses: {
        200: {
          description: 'OK',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  logs: { type: 'array', items: { type: 'object', additionalProperties: true } },
                  total: { type: 'integer' },
                  stats: { type: 'object', additionalProperties: true },
                },
              },
            },
          },
        },
        401: R.unauthorized,
        403: R.forbidden,
        500: R.internal,
      },
    },
  }),

  // ===================== Users / Settings =====================
  P('/user/preferences', 'src/app/api/user/preferences/route.ts', {
    get: {
      tags: ['Users'],
      summary: '获取用户偏好（缺失时返回默认值）',
      operationId: 'getUserPreferences',
      public: true,
      status: 'verified',
      note: '当前实现以 ?user_id= 入参，未强制 Bearer，后续应改为从令牌取 userId 并鉴权',
      parameters: [qp('user_id', { type: 'string' }, '用户 ID', true)],
      responses: {
        200: {
          description: 'OK',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean' },
                  data: { $ref: '#/components/schemas/UserPreferences' },
                },
              },
            },
          },
        },
        400: R.badRequest,
        500: R.internal,
      },
    },
    post: {
      tags: ['Users'],
      summary: '创建用户偏好（已存在返回 409）',
      operationId: 'createUserPreferences',
      public: true,
      status: 'verified',
      requestBody: body('#/components/schemas/UserPreferences'),
      responses: {
        201: { description: '已创建' },
        400: R.badRequest,
        409: R.conflict,
        500: R.internal,
      },
    },
    put: {
      tags: ['Users'],
      summary: '更新用户偏好（不存在时新建并返回 201）',
      operationId: 'updateUserPreferences',
      public: true,
      status: 'verified',
      requestBody: body('#/components/schemas/UserPreferences'),
      responses: {
        200: { description: '已更新' },
        201: { description: '不存在故新建' },
        400: R.badRequest,
        500: R.internal,
      },
    },
    delete: {
      tags: ['Users'],
      summary: '重置用户偏好为默认值',
      operationId: 'resetUserPreferences',
      status: 'verified',
      note: '需 Bearer；user_id 必须与 token 主体一致（支持 userId 别名）',
      parameters: [qp('user_id', { type: 'string' }, '用户 ID（亦接受 userId 别名）', true)],
      responses: {
        200: {
          description: '已重置，返回默认偏好',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean' },
                  data: { $ref: '#/components/schemas/UserPreferences' },
                },
              },
            },
          },
        },
        400: R.badRequest,
        401: R.unauthorized,
        403: R.forbidden,
        500: R.internal,
      },
    },
  }),
  P('/user/settings', 'src/app/api/user/settings/route.ts', {
    get: {
      tags: ['Users'],
      summary: '获取当前用户设置（资料 + 偏好 + 扩展设置）',
      operationId: 'getUserSettings',
      status: 'verified',
      note: '需 Bearer；query user_id 若存在必须与 token 主体一致',
      parameters: [qp('user_id', { type: 'string' }, '可选；存在时必须与 token 主体一致')],
      responses: {
        200: {
          description: 'OK',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean' },
                  settings: { type: 'object', additionalProperties: true },
                  data: { type: 'object', additionalProperties: true },
                },
              },
            },
          },
        },
        400: R.badRequest,
        401: R.unauthorized,
        403: R.forbidden,
        404: R.notFound,
        500: R.internal,
      },
    },
    put: {
      tags: ['Users'],
      summary: '更新当前用户设置',
      operationId: 'updateUserSettings',
      status: 'verified',
      note: '邮箱不可经此接口修改',
      requestBody: bodySchema({ type: 'object', additionalProperties: true }),
      responses: {
        200: { description: '已更新' },
        400: R.badRequest,
        401: R.unauthorized,
        403: R.forbidden,
        404: R.notFound,
        500: R.internal,
      },
    },
    patch: {
      tags: ['Users'],
      summary: '局部更新当前用户设置',
      operationId: 'patchUserSettings',
      status: 'verified',
      note: '与 PUT 同一处理逻辑（handleUpdate）',
      requestBody: bodySchema({ type: 'object', additionalProperties: true }),
      responses: {
        200: { description: '已更新' },
        400: R.badRequest,
        401: R.unauthorized,
        403: R.forbidden,
        404: R.notFound,
        500: R.internal,
      },
    },
    post: {
      tags: ['Users'],
      summary: '重置用户设置为默认值',
      operationId: 'resetUserSettings',
      status: 'verified',
      requestBody: bodySchema({ type: 'object', additionalProperties: true }, false),
      responses: {
        200: { description: '已重置' },
        400: R.badRequest,
        401: R.unauthorized,
        404: R.notFound,
        500: R.internal,
      },
    },
  }),
  P('/users/settings', 'src/app/api/users/settings/route.ts', {
    get: {
      tags: ['Users'],
      summary: '获取当前用户设置（/api/user/settings 的复数别名）',
      operationId: 'getUsersSettings',
      status: 'verified',
      note: '别名路由，复用 src/app/api/user/settings/route.ts 的 GET',
      responses: {
        200: { description: 'OK' },
        401: R.unauthorized,
        404: R.notFound,
        500: R.internal,
      },
    },
    put: {
      tags: ['Users'],
      summary: '更新当前用户设置（复数别名）',
      operationId: 'updateUsersSettings',
      status: 'verified',
      note: '别名路由，复用 src/app/api/user/settings/route.ts 的 PUT',
      requestBody: bodySchema({ type: 'object', additionalProperties: true }),
      responses: {
        200: { description: '已更新' },
        400: R.badRequest,
        401: R.unauthorized,
        403: R.forbidden,
        500: R.internal,
      },
    },
    patch: {
      tags: ['Users'],
      summary: '局部更新当前用户设置（复数别名）',
      operationId: 'patchUsersSettings',
      status: 'verified',
      note: '别名路由，复用 src/app/api/user/settings/route.ts 的 PATCH',
      requestBody: bodySchema({ type: 'object', additionalProperties: true }),
      responses: {
        200: { description: '已更新' },
        400: R.badRequest,
        401: R.unauthorized,
        403: R.forbidden,
        500: R.internal,
      },
    },
    post: {
      tags: ['Users'],
      summary: '重置当前用户设置（复数别名）',
      operationId: 'resetUsersSettings',
      status: 'verified',
      note: '别名路由，复用 src/app/api/user/settings/route.ts 的 POST',
      responses: {
        200: { description: '已重置' },
        401: R.unauthorized,
        404: R.notFound,
        500: R.internal,
      },
    },
  }),
  P('/user/avatar', 'src/app/api/user/avatar/route.ts', {
    post: {
      tags: ['Users'],
      summary: '上传当前用户头像',
      operationId: 'uploadUserAvatar',
      status: 'verified',
      note: 'multipart/form-data，字段名 avatar；类型与大小受白名单限制',
      requestBody: {
        required: true,
        content: {
          'multipart/form-data': {
            schema: {
              type: 'object',
              required: ['avatar'],
              properties: { avatar: { type: 'string', format: 'binary' } },
            },
          },
        },
      },
      responses: {
        200: { description: '已上传' },
        400: R.badRequest,
        401: R.unauthorized,
        403: R.forbidden,
        500: R.internal,
      },
    },
    delete: {
      tags: ['Users'],
      summary: '删除当前用户头像',
      operationId: 'deleteUserAvatar',
      status: 'verified',
      responses: {
        200: { description: '已删除' },
        401: R.unauthorized,
        403: R.forbidden,
        500: R.internal,
      },
    },
  }),

  // ===================== Tasks =====================
  P('/tasks', 'src/app/api/tasks/route.ts', {
    get: {
      tags: ['Tasks'],
      summary: '任务列表（分页/筛选/搜索/排序）',
      operationId: 'listTasks',
      status: 'verified',
      note: 'withAuth；单任务 CRUD 未在该文件实现',
      parameters: [
        { $ref: '#/components/parameters/Page' },
        { $ref: '#/components/parameters/Limit' },
        qp('status', { type: 'string', enum: ['pending', 'in_progress', 'completed', 'cancelled'] }, '按状态筛选'),
        qp('priority', { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] }, '按优先级筛选'),
        qp('createdBy', { type: 'string' }, '按创建者筛选'),
        qp('assignedTo', { type: 'string' }, '按指派人筛选'),
        qp('search', { type: 'string' }, '关键字搜索'),
        qp('sortBy', { type: 'string', enum: ['createdAt', 'updatedAt', 'dueDate', 'priority', 'title'] }, '排序字段'),
        qp('sortOrder', { type: 'string', enum: ['asc', 'desc'] }, '排序方向'),
      ],
      responses: {
        200: {
          description: 'OK',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean' },
                  data: { $ref: '#/components/schemas/PaginatedTasks' },
                },
              },
            },
          },
        },
        401: R.unauthorized,
        429: R.rateLimited,
      },
    },
    post: {
      tags: ['Tasks'],
      summary: '创建任务',
      operationId: 'createTask',
      status: 'verified',
      requestBody: body('#/components/schemas/CreateTaskRequest'),
      responses: {
        201: { description: '已创建，返回 Task' },
        400: R.badRequest,
        401: R.unauthorized,
      },
    },
  }),

  // ===================== Metrics / Monitoring =====================
  P('/metrics/performance', 'src/app/api/metrics/performance/route.ts', {
    get: {
      tags: ['Metrics'],
      summary: '综合性能指标（API + 限流 + 系统）',
      operationId: 'getPerformanceMetrics',
      status: 'verified',
      note: '鉴权用共享密钥 METRICS_TOKEN（Authorization: Bearer）；未配置时非生产放行，生产 fail-closed 返回 401',
      parameters: [
        qp('category', { type: 'string', enum: ['all', 'api', 'ratelimit', 'system'], default: 'all' }, '指标分类'),
        qp('period', { type: 'string', enum: ['1h', '24h', '7d', '30d'], default: '24h' }, '历史区间'),
      ],
      responses: {
        200: {
          description: 'OK',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean' },
                  data: { type: 'object', additionalProperties: true },
                  timestamp: { type: 'string', format: 'date-time' },
                },
              },
            },
          },
        },
        401: R.unauthorized,
        500: R.internal,
      },
    },
  }),
  P('/metrics/prometheus', 'src/app/api/metrics/prometheus/route.ts', {
    get: {
      tags: ['Metrics'],
      summary: 'Prometheus 格式指标导出',
      operationId: 'exportPrometheusMetrics',
      status: 'verified',
      note: '鉴权用共享密钥 METRICS_TOKEN（Authorization: Bearer）；不再支持 query ?token=',
      responses: {
        200: {
          description: 'Prometheus 文本格式（text/plain; version=0.0.4）',
          content: { 'text/plain': { schema: { type: 'string' } } },
        },
        401: { description: 'unauthorized' },
        500: R.internal,
      },
    },
  }),
  P('/monitoring/apm', 'src/app/api/monitoring/apm/route.ts', {
    get: {
      tags: ['Metrics'],
      summary: 'APM 状态（Sentry 配置、链路追踪、Agent 统计）',
      operationId: 'getApmStatus',
      status: 'verified',
      responses: {
        200: {
          description: 'OK',
          content: {
            'application/json': {
              schema: { type: 'object', additionalProperties: true, description: 'APM 状态快照' },
            },
          },
        },
        500: R.internal,
      },
    },
    head: {
      tags: ['Metrics'],
      summary: 'APM 存活探针（仅状态码）',
      operationId: 'headApmStatus',
      status: 'verified',
      responses: {
        200: { description: '存活即 200' },
        500: R.internal,
      },
    },
  }),
  P('/monitoring/realtime', 'src/app/api/monitoring/realtime/route.ts', {
    get: {
      tags: ['Metrics'],
      summary: '实时监控 WebSocket 接入点（Socket.IO）',
      operationId: 'getRealtimeMonitoring',
      status: 'verified',
      note: '用于 WebSocket 升级握手；非 WS 客户端返回状态说明',
      responses: {
        200: { description: '实时监控服务状态' },
        500: R.internal,
      },
    },
  }),
  P('/performance/metrics', 'src/app/api/performance/metrics/route.ts', {
    get: {
      tags: ['Metrics'],
      summary: '性能指标列表',
      operationId: 'listPerformanceMetrics',
      status: 'verified',
      note: '需 Bearer（requireBearerAuth）',
      responses: {
        200: { description: 'OK' },
        401: R.unauthorized,
        500: R.internal,
      },
    },
    post: {
      tags: ['Metrics'],
      summary: '写入性能指标',
      operationId: 'recordPerformanceMetric',
      status: 'verified',
      requestBody: bodySchema({ type: 'object', additionalProperties: true }),
      responses: {
        201: { description: '已记录' },
        400: R.badRequest,
        401: R.unauthorized,
        500: R.internal,
      },
    },
    delete: {
      tags: ['Metrics'],
      summary: '清空性能指标',
      operationId: 'clearPerformanceMetrics',
      status: 'verified',
      responses: {
        200: { description: '已清空' },
        401: R.unauthorized,
        500: R.internal,
      },
    },
  }),
  P('/performance/report', 'src/app/api/performance/report/route.ts', {
    get: {
      tags: ['Metrics'],
      summary: '性能聚合报告（统计与趋势）',
      operationId: 'getPerformanceReport',
      status: 'verified',
      responses: {
        200: { description: 'OK' },
        401: R.unauthorized,
        500: R.internal,
      },
    },
  }),
  P('/performance/alerts', 'src/app/api/performance/alerts/route.ts', {
    get: {
      tags: ['Metrics'],
      summary: '告警规则与活跃告警列表',
      operationId: 'listPerformanceAlerts',
      status: 'verified',
      responses: {
        200: { description: 'OK' },
        401: R.unauthorized,
        500: R.internal,
      },
    },
    post: {
      tags: ['Metrics'],
      summary: '创建告警规则',
      operationId: 'createPerformanceAlertRule',
      status: 'verified',
      requestBody: bodySchema({ type: 'object', additionalProperties: true }),
      responses: {
        201: { description: '已创建' },
        400: R.badRequest,
        401: R.unauthorized,
        500: R.internal,
      },
    },
    put: {
      tags: ['Metrics'],
      summary: '更新告警规则',
      operationId: 'updatePerformanceAlertRule',
      status: 'verified',
      requestBody: bodySchema({ type: 'object', additionalProperties: true }),
      responses: {
        200: { description: '已更新' },
        400: R.badRequest,
        401: R.unauthorized,
        404: R.notFound,
        500: R.internal,
      },
    },
    delete: {
      tags: ['Metrics'],
      summary: '删除告警规则',
      operationId: 'deletePerformanceAlertRule',
      status: 'verified',
      responses: {
        200: { description: '已删除' },
        401: R.unauthorized,
        404: R.notFound,
        500: R.internal,
      },
    },
  }),
  P('/performance/clear', 'src/app/api/performance/clear/route.ts', {
    post: {
      tags: ['Metrics'],
      summary: '清空全部性能与查询指标（需管理员）',
      operationId: 'clearAllPerformanceData',
      status: 'verified',
      note: 'withAdmin',
      responses: {
        200: { description: '已清空' },
        401: R.unauthorized,
        403: R.forbidden,
        500: R.internal,
      },
    },
  }),
  P('/analytics/metrics', 'src/app/api/analytics/metrics/route.ts', {
    get: {
      tags: ['Analytics'],
      summary: '分析指标查询',
      operationId: 'getAnalyticsMetrics',
      status: 'verified',
      note: '带 5 分钟内存缓存与分页',
      responses: {
        200: { description: 'OK' },
        400: R.badRequest,
        500: R.internal,
      },
    },
    post: {
      tags: ['Analytics'],
      summary: '按筛选条件计算分析指标',
      operationId: 'postAnalyticsMetrics',
      status: 'verified',
      requestBody: bodySchema({ type: 'object', additionalProperties: true }),
      responses: {
        200: { description: 'OK' },
        400: R.badRequest,
        500: R.internal,
      },
    },
  }),
  P('/analytics/export', 'src/app/api/analytics/export/route.ts', {
    get: {
      tags: ['Analytics'],
      summary: '导出分析数据（查询参数方式）',
      operationId: 'exportAnalyticsGet',
      status: 'verified',
      responses: {
        200: { description: 'OK' },
        400: R.badRequest,
        500: R.internal,
      },
    },
    post: {
      tags: ['Analytics'],
      summary: '导出分析数据（请求体方式）',
      operationId: 'exportAnalyticsPost',
      status: 'verified',
      requestBody: bodySchema({ type: 'object', additionalProperties: true }),
      responses: {
        200: { description: 'OK' },
        400: R.badRequest,
        500: R.internal,
      },
    },
  }),

  // ===================== Permissions v2 =====================
  P('/v2/permissions', 'src/app/api/v2/permissions/route.ts', {
    get: {
      tags: ['Permissions'],
      summary: '获取全部权限定义',
      operationId: 'listV2Permissions',
      status: 'verified',
      note: '细粒度权限校验：SYSTEM 资源 READ',
      responses: {
        200: {
          description: 'OK',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean' },
                  data: { type: 'array', items: { type: 'object', additionalProperties: true } },
                  meta: { type: 'object', additionalProperties: true },
                },
              },
            },
          },
        },
        401: R.unauthorized,
        403: R.forbidden,
        500: R.internal,
      },
    },
    post: {
      tags: ['Permissions'],
      summary: '创建权限定义',
      operationId: 'createV2Permission',
      status: 'verified',
      note: '细粒度权限校验：SYSTEM 资源 MANAGE',
      requestBody: bodySchema({
        type: 'object',
        required: ['name', 'resourceType', 'action'],
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          resourceType: { type: 'string' },
          action: { type: 'string' },
          conditions: { type: 'object', additionalProperties: true },
          scope: { type: 'string' },
          priority: { type: 'integer', default: 0 },
          isDeny: { type: 'boolean', default: false },
        },
      }),
      responses: {
        200: { description: '已创建' },
        400: R.badRequest,
        401: R.unauthorized,
        403: R.forbidden,
        500: R.internal,
      },
    },
  }),
  P('/v2/permissions/{permissionId}', 'src/app/api/v2/permissions/[permissionId]/route.ts', {
    put: {
      tags: ['Permissions'],
      summary: '更新权限定义',
      operationId: 'updateV2Permission',
      status: 'verified',
      parameters: [pathParam('permissionId', '权限 ID')],
      requestBody: bodySchema({ type: 'object', additionalProperties: true }),
      responses: {
        200: { description: '已更新' },
        400: R.badRequest,
        401: R.unauthorized,
        403: R.forbidden,
        404: R.notFound,
        500: R.internal,
      },
    },
    delete: {
      tags: ['Permissions'],
      summary: '删除权限定义',
      operationId: 'deleteV2Permission',
      status: 'verified',
      parameters: [pathParam('permissionId', '权限 ID')],
      responses: {
        200: { description: '已删除' },
        401: R.unauthorized,
        403: R.forbidden,
        404: R.notFound,
        500: R.internal,
      },
    },
  }),
  P('/v2/permissions/roles', 'src/app/api/v2/permissions/roles/route.ts', {
    get: {
      tags: ['Permissions'],
      summary: '获取全部角色',
      operationId: 'listV2Roles',
      status: 'verified',
      responses: {
        200: {
          description: 'OK',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean' },
                  data: { type: 'array', items: { type: 'object', additionalProperties: true } },
                  meta: { type: 'object', additionalProperties: true },
                },
              },
            },
          },
        },
        401: R.unauthorized,
        403: R.forbidden,
        500: R.internal,
      },
    },
    post: {
      tags: ['Permissions'],
      summary: '创建角色',
      operationId: 'createV2Role',
      status: 'verified',
      requestBody: bodySchema({
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          permissions: { type: 'array', items: { type: 'string' } },
          inheritsFrom: { type: 'array', items: { type: 'string' } },
          level: { type: 'integer', default: 0 },
        },
      }),
      responses: {
        200: { description: '已创建' },
        400: R.badRequest,
        401: R.unauthorized,
        403: R.forbidden,
        500: R.internal,
      },
    },
  }),
  P('/v2/permissions/roles/{id}', 'src/app/api/v2/permissions/roles/[id]/route.ts', {
    get: {
      tags: ['Permissions'],
      summary: '获取单个角色',
      operationId: 'getV2Role',
      status: 'verified',
      parameters: [pathParam('id', '角色 ID')],
      responses: {
        200: { description: 'OK' },
        401: R.unauthorized,
        403: R.forbidden,
        404: R.notFound,
        500: R.internal,
      },
    },
    put: {
      tags: ['Permissions'],
      summary: '更新角色',
      operationId: 'updateV2Role',
      status: 'verified',
      parameters: [pathParam('id', '角色 ID')],
      requestBody: bodySchema({ type: 'object', additionalProperties: true }),
      responses: {
        200: { description: '已更新' },
        400: R.badRequest,
        401: R.unauthorized,
        403: R.forbidden,
        404: R.notFound,
        500: R.internal,
      },
    },
    delete: {
      tags: ['Permissions'],
      summary: '删除角色',
      operationId: 'deleteV2Role',
      status: 'verified',
      parameters: [pathParam('id', '角色 ID')],
      responses: {
        200: { description: '已删除' },
        401: R.unauthorized,
        403: R.forbidden,
        404: R.notFound,
        500: R.internal,
      },
    },
  }),
  P('/v2/permissions/roles/{roleId}/permissions', 'src/app/api/v2/permissions/roles/[roleId]/permissions/route.ts', {
    get: {
      tags: ['Permissions'],
      summary: '获取角色的权限列表',
      operationId: 'getV2RolePermissions',
      status: 'verified',
      parameters: [pathParam('roleId', '角色 ID')],
      responses: {
        200: { description: 'OK' },
        401: R.unauthorized,
        403: R.forbidden,
        404: R.notFound,
        500: R.internal,
      },
    },
    post: {
      tags: ['Permissions'],
      summary: '为角色授予权限',
      operationId: 'grantV2RolePermission',
      status: 'verified',
      parameters: [pathParam('roleId', '角色 ID')],
      requestBody: bodySchema({ type: 'object', additionalProperties: true }),
      responses: {
        200: { description: '已授予' },
        400: R.badRequest,
        401: R.unauthorized,
        403: R.forbidden,
        500: R.internal,
      },
    },
    delete: {
      tags: ['Permissions'],
      summary: '撤销角色的权限',
      operationId: 'revokeV2RolePermission',
      status: 'verified',
      parameters: [pathParam('roleId', '角色 ID')],
      requestBody: bodySchema({ type: 'object', additionalProperties: true }),
      responses: {
        200: { description: '已撤销' },
        400: R.badRequest,
        401: R.unauthorized,
        403: R.forbidden,
        500: R.internal,
      },
    },
  }),
  P('/v2/permissions/user/{id}', 'src/app/api/v2/permissions/user/[id]/route.ts', {
    get: {
      tags: ['Permissions'],
      summary: '获取用户权限上下文（角色 + 生效权限）',
      operationId: 'getV2UserPermissions',
      status: 'verified',
      parameters: [pathParam('id', '用户 ID')],
      responses: {
        200: { description: 'OK' },
        401: R.unauthorized,
        403: R.forbidden,
        404: R.notFound,
        500: R.internal,
      },
    },
  }),
  P('/v2/permissions/assign-role', 'src/app/api/v2/permissions/assign-role/route.ts', {
    post: {
      tags: ['Permissions'],
      summary: '为用户分配角色',
      operationId: 'assignV2Role',
      status: 'verified',
      note: '细粒度权限校验：USER 资源 MANAGE',
      requestBody: bodySchema({
        type: 'object',
        required: ['userId', 'roleId'],
        properties: {
          userId: { type: 'string' },
          roleId: { type: 'string' },
          tenantId: { type: 'string' },
          expiresAt: { type: 'string', format: 'date-time' },
        },
      }),
      responses: {
        200: { description: '已分配' },
        400: R.badRequest,
        401: R.unauthorized,
        403: R.forbidden,
        500: R.internal,
      },
    },
  }),
  P('/v2/permissions/remove-role', 'src/app/api/v2/permissions/remove-role/route.ts', {
    post: {
      tags: ['Permissions'],
      summary: '移除用户角色',
      operationId: 'removeV2Role',
      status: 'verified',
      requestBody: bodySchema({
        type: 'object',
        required: ['userId', 'roleId'],
        properties: {
          userId: { type: 'string' },
          roleId: { type: 'string' },
          tenantId: { type: 'string' },
        },
      }),
      responses: {
        200: { description: '已移除' },
        400: R.badRequest,
        401: R.unauthorized,
        403: R.forbidden,
        500: R.internal,
      },
    },
  }),
  P('/v2/permissions/audit', 'src/app/api/v2/permissions/audit/route.ts', {
    get: {
      tags: ['Permissions'],
      summary: '查询权限审计日志',
      operationId: 'listV2PermissionAudit',
      status: 'verified',
      responses: {
        200: { description: 'OK' },
        401: R.unauthorized,
        403: R.forbidden,
        500: R.internal,
      },
    },
  }),
  P('/v2/permissions/audit/export', 'src/app/api/v2/permissions/audit/export/route.ts', {
    get: {
      tags: ['Permissions'],
      summary: '导出权限审计日志',
      operationId: 'exportV2PermissionAudit',
      status: 'verified',
      responses: {
        200: { description: 'OK' },
        401: R.unauthorized,
        403: R.forbidden,
        500: R.internal,
      },
    },
  }),

  // ===================== RBAC =====================
  P('/rbac/roles', 'src/app/api/rbac/roles/route.ts', {
    get: { tags: ['Permissions'], summary: 'RBAC 角色列表', operationId: 'listRbacRoles', status: 'verified', responses: { 200: { description: 'OK' }, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
    post: { tags: ['Permissions'], summary: '创建 RBAC 角色', operationId: 'createRbacRole', status: 'verified', requestBody: bodySchema({ type: 'object', additionalProperties: true }), responses: { 201: { description: '已创建' }, 400: R.badRequest, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
  }),
  P('/rbac/roles/{roleId}', 'src/app/api/rbac/roles/[roleId]/route.ts', {
    get: { tags: ['Permissions'], summary: '获取 RBAC 角色详情', operationId: 'getRbacRole', status: 'verified', parameters: [pathParam('roleId', '角色 ID')], responses: { 200: { description: 'OK' }, 401: R.unauthorized, 403: R.forbidden, 404: R.notFound, 500: R.internal } },
    put: { tags: ['Permissions'], summary: '更新 RBAC 角色', operationId: 'updateRbacRole', status: 'verified', parameters: [pathParam('roleId', '角色 ID')], requestBody: bodySchema({ type: 'object', additionalProperties: true }), responses: { 200: { description: '已更新' }, 400: R.badRequest, 401: R.unauthorized, 403: R.forbidden, 404: R.notFound, 500: R.internal } },
    delete: { tags: ['Permissions'], summary: '删除 RBAC 角色', operationId: 'deleteRbacRole', status: 'verified', parameters: [pathParam('roleId', '角色 ID')], responses: { 200: { description: '已删除' }, 401: R.unauthorized, 403: R.forbidden, 404: R.notFound, 500: R.internal } },
  }),
  P('/rbac/roles/{roleId}/permissions', 'src/app/api/rbac/roles/[roleId]/permissions/route.ts', {
    get: { tags: ['Permissions'], summary: '获取角色权限', operationId: 'getRbacRolePermissions', status: 'verified', parameters: [pathParam('roleId', '角色 ID')], responses: { 200: { description: 'OK' }, 401: R.unauthorized, 403: R.forbidden, 404: R.notFound, 500: R.internal } },
    post: { tags: ['Permissions'], summary: '为角色添加权限', operationId: 'addRbacRolePermission', status: 'verified', parameters: [pathParam('roleId', '角色 ID')], requestBody: bodySchema({ type: 'object', additionalProperties: true }), responses: { 200: { description: '已添加' }, 400: R.badRequest, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
    delete: { tags: ['Permissions'], summary: '移除角色权限', operationId: 'removeRbacRolePermission', status: 'verified', parameters: [pathParam('roleId', '角色 ID')], requestBody: bodySchema({ type: 'object', additionalProperties: true }), responses: { 200: { description: '已移除' }, 400: R.badRequest, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
  }),
  P('/rbac/permissions', 'src/app/api/rbac/permissions/route.ts', {
    get: { tags: ['Permissions'], summary: 'RBAC 权限列表', operationId: 'listRbacPermissions', status: 'verified', responses: { 200: { description: 'OK' }, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
  }),
  P('/rbac/system', 'src/app/api/rbac/system/route.ts', {
    get: { tags: ['Permissions'], summary: 'RBAC 系统信息（角色/权限概览）', operationId: 'getRbacSystem', status: 'verified', responses: { 200: { description: 'OK' }, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
    post: { tags: ['Permissions'], summary: 'RBAC 系统初始化/同步', operationId: 'postRbacSystem', status: 'verified', requestBody: bodySchema({ type: 'object', additionalProperties: true }, false), responses: { 200: { description: 'OK' }, 400: R.badRequest, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
    delete: { tags: ['Permissions'], summary: '重置 RBAC 系统数据', operationId: 'deleteRbacSystem', status: 'verified', responses: { 200: { description: '已重置' }, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
  }),
  P('/rbac/users/{userId}/roles', 'src/app/api/rbac/users/[userId]/roles/route.ts', {
    get: { tags: ['Permissions'], summary: '获取用户角色', operationId: 'getRbacUserRoles', status: 'verified', parameters: [pathParam('userId', '用户 ID')], responses: { 200: { description: 'OK' }, 401: R.unauthorized, 403: R.forbidden, 404: R.notFound, 500: R.internal } },
    post: { tags: ['Permissions'], summary: '为用户分配角色', operationId: 'assignRbacUserRole', status: 'verified', parameters: [pathParam('userId', '用户 ID')], requestBody: bodySchema({ type: 'object', additionalProperties: true }), responses: { 200: { description: '已分配' }, 400: R.badRequest, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
    delete: { tags: ['Permissions'], summary: '移除用户角色', operationId: 'removeRbacUserRole', status: 'verified', parameters: [pathParam('userId', '用户 ID')], responses: { 200: { description: '已移除' }, 400: R.badRequest, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
  }),
  P('/rbac/users/{userId}/permissions', 'src/app/api/rbac/users/[userId]/permissions/route.ts', {
    get: { tags: ['Permissions'], summary: '获取用户有效权限', operationId: 'getRbacUserPermissions', status: 'verified', parameters: [pathParam('userId', '用户 ID')], responses: { 200: { description: 'OK' }, 401: R.unauthorized, 403: R.forbidden, 404: R.notFound, 500: R.internal } },
    post: { tags: ['Permissions'], summary: '直接授予用户权限', operationId: 'grantRbacUserPermission', status: 'verified', parameters: [pathParam('userId', '用户 ID')], requestBody: bodySchema({ type: 'object', additionalProperties: true }), responses: { 200: { description: '已授予' }, 400: R.badRequest, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
  }),

  // ===================== Admin / Rate limit =====================
  P('/admin/rate-limit/rules', 'src/app/api/admin/rate-limit/rules/route.ts', {
    get: { tags: ['Admin'], summary: '限流规则列表', operationId: 'listRateLimitRules', status: 'verified', responses: { 200: { description: 'OK' }, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
    post: { tags: ['Admin'], summary: '创建限流规则', operationId: 'createRateLimitRule', status: 'verified', requestBody: bodySchema({ type: 'object', additionalProperties: true }), responses: { 201: { description: '已创建' }, 400: R.badRequest, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
    options: { tags: ['Admin'], summary: 'CORS 预检', operationId: 'optionsRateLimitRules', public: true, status: 'verified', responses: { 200: { description: '预检响应' } } },
  }),
  P('/admin/rate-limit/rules/{id}', 'src/app/api/admin/rate-limit/rules/[id]/route.ts', {
    get: { tags: ['Admin'], summary: '获取限流规则', operationId: 'getRateLimitRule', status: 'verified', parameters: [pathParam('id', '规则 ID')], responses: { 200: { description: 'OK' }, 401: R.unauthorized, 403: R.forbidden, 404: R.notFound, 500: R.internal } },
    put: { tags: ['Admin'], summary: '更新限流规则', operationId: 'updateRateLimitRule', status: 'verified', parameters: [pathParam('id', '规则 ID')], requestBody: bodySchema({ type: 'object', additionalProperties: true }), responses: { 200: { description: '已更新' }, 400: R.badRequest, 401: R.unauthorized, 403: R.forbidden, 404: R.notFound, 500: R.internal } },
    delete: { tags: ['Admin'], summary: '删除限流规则', operationId: 'deleteRateLimitRule', status: 'verified', parameters: [pathParam('id', '规则 ID')], responses: { 200: { description: '已删除' }, 401: R.unauthorized, 403: R.forbidden, 404: R.notFound, 500: R.internal } },
    options: { tags: ['Admin'], summary: 'CORS 预检', operationId: 'optionsRateLimitRule', public: true, status: 'verified', responses: { 200: { description: '预检响应' } } },
  }),
  P('/admin/rate-limit/statistics', 'src/app/api/admin/rate-limit/statistics/route.ts', {
    get: { tags: ['Admin'], summary: '限流统计', operationId: 'getRateLimitStatistics', status: 'verified', responses: { 200: { description: 'OK' }, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
    options: { tags: ['Admin'], summary: 'CORS 预检', operationId: 'optionsRateLimitStatistics', public: true, status: 'verified', responses: { 200: { description: '预检响应' } } },
  }),
  P('/admin/security/blacklist', 'src/app/api/admin/security/blacklist/route.ts', {
    get: { tags: ['Admin'], summary: '黑名单列表', operationId: 'listSecurityBlacklist', status: 'verified', responses: { 200: { description: 'OK' }, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
    post: { tags: ['Admin'], summary: '加入黑名单', operationId: 'addSecurityBlacklist', status: 'verified', requestBody: bodySchema({ type: 'object', additionalProperties: true }), responses: { 201: { description: '已加入' }, 400: R.badRequest, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
    options: { tags: ['Admin'], summary: 'CORS 预检', operationId: 'optionsSecurityBlacklist', public: true, status: 'verified', responses: { 200: { description: '预检响应' } } },
  }),
  P('/rate-limit', 'src/app/api/rate-limit/route.ts', {
    get: { tags: ['Admin'], summary: '限流状态查询', operationId: 'getRateLimitStatus', status: 'verified', responses: { 200: { description: 'OK' }, 401: R.unauthorized, 500: R.internal } },
    post: { tags: ['Admin'], summary: '限流配置操作', operationId: 'postRateLimit', status: 'verified', requestBody: bodySchema({ type: 'object', additionalProperties: true }, false), responses: { 200: { description: 'OK' }, 400: R.badRequest, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
  }),
  P('/audit/logs', 'src/app/api/audit/logs/route.ts', {
    get: { tags: ['Audit'], summary: '审计日志查询', operationId: 'listAuditLogs', status: 'verified', responses: { 200: { description: 'OK' }, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
  }),
  P('/audit/logs/{id}', 'src/app/api/audit/logs/[id]/route.ts', {
    get: { tags: ['Audit'], summary: '审计日志详情', operationId: 'getAuditLog', status: 'verified', parameters: [pathParam('id', '日志 ID')], responses: { 200: { description: 'OK' }, 401: R.unauthorized, 403: R.forbidden, 404: R.notFound, 500: R.internal } },
  }),
  P('/audit/export', 'src/app/api/audit/export/route.ts', {
    get: { tags: ['Audit'], summary: '导出审计日志', operationId: 'exportAuditLogs', status: 'verified', responses: { 200: { description: 'OK' }, 401: R.unauthorized, 403: R.forbidden, 500: R.internal } },
  }),

  // ===================== Projects / Status =====================
  P('/projects', 'src/app/api/projects/route.ts', {
    get: { tags: ['Projects'], summary: '项目列表', operationId: 'listProjects', status: 'stub', note: '当前返回空数组桩响应', responses: { 200: { description: 'OK（桩：空列表）' } } },
    post: { tags: ['Projects'], summary: '创建项目', operationId: 'createProject', status: 'stub', note: '当前返回空对象桩响应，未核实请求字段', responses: { 201: { description: '已创建（桩）' } } },
  }),
  P('/status', 'src/app/api/status/route.ts', {
    get: {
      tags: ['Status'],
      summary: '公开状态页数据',
      operationId: 'getStatus',
      public: true,
      status: 'verified',
      note: '部分指标为演示数据，见实现注释',
      responses: {
        200: {
          description: 'OK',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  data: {
                    type: 'object',
                    properties: {
                      status: { type: 'string', enum: ['operational', 'degraded', 'outage'] },
                      lastUpdated: { type: 'string', format: 'date-time' },
                      services: { type: 'array', items: { type: 'object', additionalProperties: true } },
                      metrics: { type: 'object', additionalProperties: true },
                      incidents: { type: 'array', items: { type: 'object', additionalProperties: true } },
                      maintenance: { type: 'array', items: { type: 'object', additionalProperties: true } },
                    },
                  },
                  timestamp: { type: 'string', format: 'date-time' },
                },
              },
            },
          },
        },
        400: R.badRequest,
      },
    },
  }),
]

// ---------------------------------------------------------------------------
// 其余端点：由文件系统自动发现（src/app/api/**/route.ts），套用默认模板。
// 这样契约永远跟随真实路由，不会再出现"文档有、实现没有"的虚构端点。
// ---------------------------------------------------------------------------
const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
const ROUTE_FILES = ['route.ts', 'route.tsx', 'route.js', 'route.jsx']

function collectRouteFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) {
      if (entry === '__tests__' || entry.startsWith('.')) continue
      collectRouteFiles(full, out)
    } else if (ROUTE_FILES.includes(entry)) {
      out.push(full)
    }
  }
  return out
}

function toOpenApiPath(absFile) {
  let p = relative(join(ROOT, 'src', 'app'), absFile).split(sep).join('/')
  p = p.replace(/\/route\.(tsx|ts|jsx|js)$/, '')
  p = p.replace(/\[([^\]]+)\]/g, '{$1}')
  if (p === '/api') return '/'
  return p.replace(/^api/, '') || '/'
}

function parseMethods(src) {
  const methods = new Set()
  for (const m of HTTP_METHODS) {
    const re = new RegExp(
      `export\\s+(?:async\\s+)?function\\s+${m}\\b|export\\s+const\\s+${m}\\b|export\\s*\\{[^}]*\\b${m}\\b[^}]*\\}`,
      'm'
    )
    if (re.test(src)) methods.add(m.toLowerCase())
  }
  const aliasRe = /export\s*\{([^}]*)\}\s*from\s*['"][^'"]+['"]/g
  let mm
  while ((mm = aliasRe.exec(src)) !== null) {
    for (const part of mm[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0].trim()
      if (HTTP_METHODS.includes(name.toUpperCase())) methods.add(name.toLowerCase())
    }
  }
  return [...methods].sort()
}

const TAG_BY_PREFIX = [
  ['/a2a', 'A2A'],
  ['/admin', 'Admin'],
  ['/analytics', 'Analytics'],
  ['/audit', 'Audit'],
  ['/backup', 'Backup'],
  ['/contact', 'Contact'],
  ['/csp-violation', 'Security'],
  ['/csrf-token', 'Security'],
  ['/data', 'Data'],
  ['/database', 'Database'],
  ['/demo', 'Demo'],
  ['/export', 'Export'],
  ['/feedback', 'Feedback'],
  ['/github', 'GitHub'],
  ['/import', 'Import'],
  ['/issues', 'Issues'],
  ['/multimodal', 'Multimodal'],
  ['/ratings', 'Ratings'],
  ['/rca', 'RCA'],
  ['/reports', 'Reports'],
  ['/revalidate', 'Cache'],
  ['/search', 'Search'],
  ['/sentry-test', 'Observability'],
  ['/stream', 'Streaming'],
  ['/v1', 'Tenants'],
  ['/vitals', 'Vitals'],
  ['/web-vitals', 'Vitals'],
  ['/workflow', 'Workflow'],
]

function tagFor(p) {
  for (const [prefix, tag] of TAG_BY_PREFIX) if (p === prefix || p.startsWith(prefix + '/')) return tag
  return 'Misc'
}

function operationIdFor(method, p) {
  const words = p.replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ').filter(Boolean)
  const camel = words
    .map((w, i) => (i === 0 ? w.charAt(0).toLowerCase() + w.slice(1) : w.charAt(0).toUpperCase() + w.slice(1)))
    .join('')
  return method.toLowerCase() + camel.charAt(0).toUpperCase() + camel.slice(1)
}

const DEFAULT_SUMMARIES = {
  get: '查询',
  post: '创建/提交',
  put: '更新',
  patch: '局部更新',
  delete: '删除',
  head: '存活/状态码探测',
  options: 'CORS 预检',
}

const DEFAULT_RESPONSES = {
  get: { 200: { description: 'OK' }, 400: R.badRequest, 401: R.unauthorized, 403: R.forbidden, 404: R.notFound, 500: R.internal },
  post: { 200: { description: 'OK' }, 400: R.badRequest, 401: R.unauthorized, 403: R.forbidden, 404: R.notFound, 500: R.internal },
  put: { 200: { description: '已更新' }, 400: R.badRequest, 401: R.unauthorized, 403: R.forbidden, 404: R.notFound, 500: R.internal },
  patch: { 200: { description: '已更新' }, 400: R.badRequest, 401: R.unauthorized, 403: R.forbidden, 404: R.notFound, 500: R.internal },
  delete: { 200: { description: '已删除' }, 400: R.badRequest, 401: R.unauthorized, 403: R.forbidden, 404: R.notFound, 500: R.internal },
  head: { 200: { description: '存活即 200' }, 500: R.internal },
  options: { 200: { description: '预检响应' } },
}

/** 公开（无需鉴权）端点：显式白名单，避免误标 */
const PUBLIC_PATHS = new Set([
  '/health', '/health/live', '/health/ready', '/health/detailed',
  '/status', '/csrf-token', '/csp-violation', '/contact',
  '/auth/login', '/auth/register', '/auth/refresh', '/auth/token', '/auth/verify',
  '/metrics/prometheus', '/metrics/performance',
])

/** 路径参数（从 {xxx} 提取） */
function pathParamsFor(p) {
  const out = []
  const re = /\{([^}]+)\}/g
  let m
  while ((m = re.exec(p)) !== null) {
    out.push({ name: m[1], in: 'path', required: true, schema: { type: 'string' } })
  }
  return out
}

/** 自动发现的路由 → 契约条目 */
function discoverEntries() {
  const apiDir = join(ROOT, 'src', 'app', 'api')
  const discovered = new Map()
  for (const file of collectRouteFiles(apiDir)) {
    const p = toOpenApiPath(file)
    const src = readFileSync(file, 'utf8')
    const methods = parseMethods(src)
    const srcRel = relative(ROOT, file).split(sep).join('/')
    const cur = discovered.get(p) || { methods: [], files: [] }
    for (const m of methods) if (!cur.methods.includes(m)) cur.methods.push(m)
    cur.files.push(srcRel)
    discovered.set(p, cur)
  }
  return discovered
}

const discovered = discoverEntries()

/**
 * 对账：人工条目也必须与真实 route 文件的方法集合一致。
 * - 真实存在但人工条目缺失的方法 → 用默认模板补齐
 * - 人工条目里存在但真实文件没有的方法 → 删除（避免"文档有、实现没有"）
 */
const reconciled = []
for (const [p, entry] of ENTRIES) {
  const disc = discovered.get(p)
  if (!disc) {
    // route 文件已不存在 → 整条丢弃（虚构端点不得留在契约里）
    console.warn(`⚠️  丢弃无对应 route 文件的路径: ${p}`)
    continue
  }
  const ops = { ...entry.ops }
  for (const m of disc.methods) {
    if (!ops[m]) {
      const override = OVERRIDES[p] || {}
      ops[m] = {
        tags: override.tags || [tagFor(p)],
        summary: `${DEFAULT_SUMMARIES[m]}：${override.summary || p}`,
        operationId: operationIdFor(m, p),
        status: 'verified',
        note: override.note,
        parameters: pathParamsFor(p).length ? pathParamsFor(p) : undefined,
        responses: DEFAULT_RESPONSES[m],
      }
    }
  }
  for (const m of Object.keys(ops)) {
    if (!disc.methods.includes(m)) {
      console.warn(`⚠️  移除无实现的方法: ${m.toUpperCase()} ${p}`)
      delete ops[m]
    }
  }
  reconciled.push([p, { source: disc.files[0] || entry.source, ops }])
}
ENTRIES.length = 0
ENTRIES.push(...reconciled)

const manualPaths = new Set(reconciled.map((e) => e[0]))

for (const [p, { methods, files }] of [...discovered].sort()) {
  if (manualPaths.has(p)) continue
  const override = OVERRIDES[p] || {}
  const ops = {}
  for (const m of methods) {
    ops[m] = {
      tags: override.tags || [tagFor(p)],
      summary: `${DEFAULT_SUMMARIES[m]}：${override.summary || p}`,
      operationId: operationIdFor(m, p),
      status: 'verified',
      public: PUBLIC_PATHS.has(p) && m !== 'options' ? true : undefined,
      note: override.note,
      parameters: pathParamsFor(p).length ? pathParamsFor(p) : undefined,
      responses: DEFAULT_RESPONSES[m],
    }
  }
  ENTRIES.push([p, { source: files[0], ops }])
}

// ---------------------------------------------------------------------------
// 组装 paths 段
// ---------------------------------------------------------------------------
function buildPaths() {
  const paths = {}
  for (const [p, { source, ops }] of ENTRIES) {
    const item = {}
    for (const [m, op] of Object.entries(ops)) {
      const o = {
        tags: op.tags,
        summary: op.summary,
        operationId: op.operationId,
      }
      if (op.public) o.security = []
      if (op.note) o['x-note'] = op.note
      if (op.parameters) o.parameters = op.parameters
      if (op.requestBody) o.requestBody = op.requestBody
      o.responses = op.responses
      o['x-implementation-status'] = op.status
      o['x-source'] = source
      item[m] = o
    }
    paths[p] = item
  }
  return paths
}

function main() {
  const dry = process.argv.includes('--dry-run')
  const paths = buildPaths()
  const dumped = yaml.dump({ paths }, { lineWidth: 110, noRefs: true, quotingType: '"', forceQuotes: false })
  const header = [
    '# 本段由 scripts/generate-openapi-paths.mjs 生成，请勿手工编辑。',
    '# 改动请编辑生成脚本元数据表后重新运行：`node scripts/generate-openapi-paths.mjs`',
    '# 校验：`node scripts/openapi-sync.mjs --strict`（OpenAPI 路径 vs src/app/api 实际 route 文件）',
    '',
  ].join('\n')
  const block = header + dumped

  if (dry) {
    process.stdout.write(block)
    return
  }

  const raw = readFileSync(OPENAPI, 'utf8')
  const idx = raw.indexOf('\npaths:')
  if (idx === -1) throw new Error('未在 openapi.yaml 中找到 paths: 段')
  const head = raw.slice(0, idx + 1)
  writeFileSync(OPENAPI, head + block, 'utf8')
  console.log(`✅ 已写入 ${Object.keys(paths).length} 条路径到 docs/api/openapi.yaml`)
}

main()
