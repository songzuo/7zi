/**
 * Project Management API Route
 *
 * Provides CRUD operations for project management with resource-level permission control,
 * rate limiting, and CSRF protection. Supports listing, creating, updating, and deleting
 * projects with fine-grained access control based on user roles and project ownership.
 *
 * **Base Path:** `/api/projects`
 *
 * **Authentication:** All endpoints require `x-user-id` header for user identification.
 * **Rate Limiting:** POST endpoint limited to 100 requests/minute via `withRateLimit`.
 * **CSRF Protection:** POST endpoint requires CSRF token validation via `withCSRF`.
 *
 * **Permission Model:**
 * - `project:read` - Required for GET and GET/[id] operations
 * - `project:create` - Required for POST operations
 * - `project:update` - Required for PUT/PATCH operations (resource owner or admin)
 * - `project:delete` - Required for DELETE operations (resource owner or admin)
 *
 * **Response Format:**
 * All responses use a standardized format:
 * ```json
 * {
 *   "success": boolean,
 *   "data": object | array | null,
 *   "error": {
 *     "code": string,
 *     "message": string,
 *     "details": object | null
 *   } | null
 * }
 * ```
 *
 * **Error Codes:**
 * - `400` - Bad Request (invalid input, validation failures)
 * - `401` - Unauthorized (user not found, authentication required)
 * - `403` - Forbidden (insufficient permissions)
 * - `404` - Not Found (project does not exist)
 * - `500` - Internal Server Error (unexpected failures)
 */

import { NextRequest, NextResponse } from 'next/server'
import {
  UserWithRoles,
  createUserWithRoles,
  RequirePermission,
  RequireRoleLevel,
  ResourceType,
  ActionType,
  PermissionDeniedError,
  PermissionContext,
  canAccessResource,
} from '@/lib/permissions'
import { UserRole } from '@/lib/auth'
import {
  createSuccessResponse,
  createUnauthorizedError,
  createForbiddenError,
  createNotFoundError,
  createErrorResponse,
} from '@/lib/api/error-handler'
import { withRateLimit, RATE_LIMIT_PRESETS } from '@/lib/api-rate-limit'
import { withCSRF } from '@/lib/middleware/csrf'
import { readJsonBody } from '@/app/api/_lib/read-json-body'

/**
 * API 上下文
 */
interface ApiContext {
  user: UserWithRoles
  request: NextRequest
  params?: Record<string, string>
}

/**
 * 模拟的用户数据
 */
const users: Record<string, UserWithRoles> = {
  'user-1': createUserWithRoles(
    {
      id: 'user-1',
      username: 'admin',
      email: 'admin@example.com',
      role: UserRole.ADMIN,
      permissions: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    ['super_admin']
  ),
  'user-2': createUserWithRoles(
    {
      id: 'user-2',
      username: 'team_leader',
      email: 'team_leader@example.com',
      role: UserRole.USER,
      permissions: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    ['team_leader']
  ),
  'user-3': createUserWithRoles(
    {
      id: 'user-3',
      username: 'developer',
      email: 'developer@example.com',
      role: UserRole.USER,
      permissions: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    ['developer']
  ),
}

/**
 * 模拟的项目数据
 */
interface Project {
  id: string
  name: string
  description: string
  ownerId: string
  createdAt: Date
  updatedAt: Date
}

interface ProjectCreateData {
  name: string
  description: string
}

const projects: Record<string, Project> = {
  'project-1': {
    id: 'project-1',
    name: 'Alpha Project',
    description: 'First project',
    ownerId: 'user-2',
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  'project-2': {
    id: 'project-2',
    name: 'Beta Project',
    description: 'Second project',
    ownerId: 'user-3',
    createdAt: new Date(),
    updatedAt: new Date(),
  },
}

/**
 * GET /api/projects - 列出所有项目
 *
 * Lists all projects accessible to the authenticated user.
 *
 * **Permission Required:** `project:read`
 *
 * **Request Headers:**
 * - `x-user-id` (string, required) - The user's unique identifier
 *
 * **Query Parameters:** None
 *
 * **Response (200 - Success):**
 * ```json
 * {
 *   "success": true,
 *   "data": [
 *     {
 *       "id": "string",
 *       "name": "string",
 *       "description": "string",
 *       "ownerId": "string",
 *       "isOwner": boolean
 *     }
 *   ],
 *   "error": null
 * }
 * ```
 *
 * **Response (401 - Unauthorized):**
 * ```json
 * {
 *   "success": false,
 *   "data": null,
 *   "error": {
 *     "code": "UNAUTHORIZED",
 *     "message": "User not found"
 *   }
 * }
 * ```
 *
 * **Response (403 - Forbidden):**
 * ```json
 * {
 *   "success": false,
 *   "data": null,
 *   "error": {
 *     "code": "PERMISSION_DENIED",
 *     "message": "Missing required permission: project:read"
 *   }
 * }
 * ```
 *
 * **Errors:**
 * - 401: User not found or unauthenticated
 * - 403: Missing `project:read` permission
 */
export async function GET(request: NextRequest) {
  try {
    const userId = request.headers.get('x-user-id') || 'user-3'
    const user = users[userId]

    if (!user) {
      return createUnauthorizedError('User not found')
    }

    const ctx: ApiContext = { user, request }
    const projectController = new ProjectController()

    return await projectController.listProjects(ctx)
  } catch (error) {
    if (error instanceof PermissionDeniedError) {
      return createForbiddenError(error.message, {
        requiredPermissions: error.requiredPermissions,
        missingPermissions: error.missingPermissions,
      })
    }

    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * POST /api/projects - 创建新项目
 *
 * Creates a new project with the specified details.
 *
 * **Permission Required:** `project:create`
 *
 * **Rate Limit:** 100 requests per minute (relaxed preset)
 *
 * **Request Headers:**
 * - `x-user-id` (string, required) - The user's unique identifier
 * - `Content-Type` (string, required) - Must be `application/json`
 *
 * **Request Body:**
 * ```json
 * {
 *   "name": "string (required)",
 *   "description": "string (optional)"
 * }
 * ```
 *
 * **Response (201 - Created):**
 * ```json
 * {
 *   "success": true,
 *   "data": {
 *     "id": "string",
 *     "name": "string",
 *     "description": "string",
 *     "ownerId": "string",
 *     "createdAt": "ISO date string",
 *     "updatedAt": "ISO date string"
 *   },
 *   "error": null
 * }
 * ```
 *
 * **Response (400 - Bad Request):**
 * ```json
 * {
 *   "success": false,
 *   "data": null,
 *   "error": {
 *     "code": "VALIDATION_ERROR",
 *     "message": "Project name is required",
 *     "details": { "field": "name", "issue": "required" }
 *   }
 * }
 * ```
 *
 * **Response (401 - Unauthorized):**
 * ```json
 * {
 *   "success": false,
 *   "data": null,
 *   "error": {
 *     "code": "UNAUTHORIZED",
 *     "message": "User not found"
 *   }
 * }
 * ```
 *
 * **Response (403 - Forbidden):**
 * ```json
 * {
 *   "success": false,
 *   "data": null,
 *   "error": {
 *     "code": "PERMISSION_DENIED",
 *     "message": "Missing required permission: project:create"
 *   }
 * }
 * ```
 *
 * **Errors:**
 * - 400: Invalid JSON, missing required fields, or invalid data types
 * - 401: User not found or unauthenticated
 * - 403: Missing `project:create` permission
 */
export const POST = withRateLimit(
  RATE_LIMIT_PRESETS.relaxed,
  withCSRF(async (request: NextRequest) => {
    try {
      const userId = request.headers.get('x-user-id') || 'user-3'
      const user = users[userId]

      if (!user) {
        return createUnauthorizedError('User not found')
      }

      const ctx: ApiContext = { user, request }
      const projectController = new ProjectController()

      // 用公共 helper readJsonBody 统一读取 body，区分两类客户端输入错误：
      // - `invalid-json`：请求体不是合法 JSON → 400 'Invalid JSON'（与现状文案一致）
      // - `invalid-body`：JSON 合法但不是对象（null / 数组 / 标量）→ 400 'Invalid request body'
      // 鉴权顺序不变：401（未知用户）判断仍在 body 解析之前；
      // 403（权限）由控制器装饰器在 body 解析之后检查，顺序与改造前一致。
      const parsedBody = await readJsonBody<Record<string, unknown>>(request)

      if (!parsedBody.ok) {
        return createErrorResponse(
          new Error(
            parsedBody.reason === 'invalid-json' ? 'Invalid JSON' : 'Invalid request body'
          ),
          400,
          {}
        )
      }

      // Validate required fields
      const data = parsedBody.data as unknown as ProjectCreateData

      if (!data.name || typeof data.name !== 'string' || data.name.trim().length === 0) {
        return createErrorResponse(new Error('Project name is required'), 400, {})
      }

      return await projectController.createProject(ctx, data)
    } catch (error) {
      if (error instanceof PermissionDeniedError) {
        return createForbiddenError(error.message, {
          requiredPermissions: error.requiredPermissions,
          missingPermissions: error.missingPermissions,
        })
      }

      return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
    }
  })
)

/**
 * 项目控制器类
 */
class ProjectController {
  /**
   * 列出所有项目 - 需要 project:read 权限
   */
  @RequirePermission(ResourceType.PROJECT, ActionType.READ)
  async listProjects(ctx: ApiContext): Promise<NextResponse> {
    const { user } = ctx

    // 实际业务逻辑：根据权限过滤项目
    // 这里简单返回所有项目
    const projectList = Object.values(projects).map(p => ({
      id: p.id,
      name: p.name,
      description: p.description,
      ownerId: p.ownerId,
      isOwner: p.ownerId === user.id,
    }))

    return createSuccessResponse(projectList)
  }

  /**
   * 创建新项目 - 需要 project:create 权限
   */
  @RequirePermission(ResourceType.PROJECT, ActionType.CREATE)
  async createProject(ctx: ApiContext, projectData: unknown): Promise<NextResponse> {
    const { user } = ctx

    const data = projectData as ProjectCreateData

    const newProject: Project = {
      id: `project-${Date.now()}`,
      name: data.name,
      description: data.description,
      ownerId: user.id,
      createdAt: new Date(),
      updatedAt: new Date(),
    }

    projects[newProject.id] = newProject

    return createSuccessResponse(newProject, 201)
  }

  /**
   * 更新项目 - 需要 project:update 权限，并且必须是项目所有者或管理员
   */
  async updateProject(ctx: ApiContext, projectId: string, updates: unknown): Promise<NextResponse> {
    const project = projects[projectId]
    if (!project) {
      return createNotFoundError('Project not found')
    }

    // 检查权限（资源级别）
    const permissionContext: PermissionContext = {
      userId: ctx.user.id,
      resourceOwnerId: project.ownerId,
      resourceId: projectId,
      resourceType: ResourceType.PROJECT,
    }

    // 如果是项目所有者或超级管理员，允许更新
    if (project.ownerId === ctx.user.id || ctx.user.roles.some(r => r.level >= 100)) {
      const updatedProject = {
        ...project,
        ...(updates as Partial<Project>),
        updatedAt: new Date(),
      }

      projects[projectId] = updatedProject

      return createSuccessResponse(updatedProject)
    }

    // 否则检查是否有 project:manage 权限
    const permissionCheck = canAccessResource(
      ctx.user,
      ResourceType.PROJECT,
      ActionType.UPDATE,
      permissionContext
    )

    if (!permissionCheck.allowed) {
      throw new PermissionDeniedError(
        permissionCheck.requiredPermissions,
        permissionCheck.missingPermissions,
        permissionCheck.reason
      )
    }

    // 执行更新
    const updatedProject = {
      ...project,
      ...(updates as Partial<Project>),
      updatedAt: new Date(),
    }

    projects[projectId] = updatedProject

    return createSuccessResponse(updatedProject)
  }

  /**
   * 删除项目 - 需要 project:delete 权限，并且必须是项目所有者或管理员
   */
  async deleteProject(ctx: ApiContext, projectId: string): Promise<NextResponse> {
    const project = projects[projectId]
    if (!project) {
      return createNotFoundError('Project not found')
    }

    // 检查权限（资源级别）
    const permissionContext: PermissionContext = {
      userId: ctx.user.id,
      resourceOwnerId: project.ownerId,
      resourceId: projectId,
      resourceType: ResourceType.PROJECT,
    }

    // 如果是项目所有者或超级管理员，允许删除
    if (project.ownerId === ctx.user.id || ctx.user.roles.some(r => r.level >= 100)) {
      delete projects[projectId]

      return createSuccessResponse({
        message: `Project ${projectId} deleted`,
      })
    }

    // 否则检查是否有 project:delete 权限
    const permissionCheck = canAccessResource(
      ctx.user,
      ResourceType.PROJECT,
      ActionType.DELETE,
      permissionContext
    )

    if (!permissionCheck.allowed) {
      throw new PermissionDeniedError(
        permissionCheck.requiredPermissions,
        permissionCheck.missingPermissions,
        permissionCheck.reason
      )
    }

    // 执行删除
    delete projects[projectId]

    return createSuccessResponse({
      message: `Project ${projectId} deleted`,
    })
  }

  /**
   * 管理项目 - 需要角色等级 >= 60（团队负责人级别）
   */
  @RequireRoleLevel(60)
  async manageProject(ctx: ApiContext, projectId: string): Promise<NextResponse> {
    const project = projects[projectId]
    if (!project) {
      return createNotFoundError('Project not found')
    }

    return createSuccessResponse({
      project,
      canManage: true,
    })
  }

  /**
   * 导出项目数据 - 需要 data:export 权限
   */
  @RequirePermission(ResourceType.DATA, ActionType.EXPORT)
  async exportProject(ctx: ApiContext, projectId: string): Promise<NextResponse> {
    const project = projects[projectId]
    if (!project) {
      return createNotFoundError('Project not found')
    }

    return createSuccessResponse(project)
  }

  /**
   * 获取单个项目 - 需要 project:read 权限
   */
  async getProject(ctx: ApiContext, projectId: string): Promise<NextResponse> {
    const project = projects[projectId]
    if (!project) {
      return createNotFoundError('Project not found')
    }

    // 检查项目读取权限
    const permissionContext: PermissionContext = {
      userId: ctx.user.id,
      resourceOwnerId: project.ownerId,
      resourceId: projectId,
      resourceType: ResourceType.PROJECT,
    }

    // 项目所有者或管理员可以读取
    if (project.ownerId === ctx.user.id || ctx.user.roles.some(r => r.level >= 100)) {
      return createSuccessResponse(project)
    }

    // 否则检查是否有 project:read 权限
    const permissionCheck = canAccessResource(
      ctx.user,
      ResourceType.PROJECT,
      ActionType.READ,
      permissionContext
    )

    if (!permissionCheck.allowed) {
      throw new PermissionDeniedError(
        permissionCheck.requiredPermissions,
        permissionCheck.missingPermissions,
        permissionCheck.reason
      )
    }

    return createSuccessResponse(project)
  }
}

/**
 * 单个项目路由: GET /api/projects/[id]
 */
export async function getProject(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const userId = request.headers.get('x-user-id') || 'user-3'
    const user = users[userId]

    if (!user) {
      return createUnauthorizedError('User not found')
    }

    const ctx: ApiContext = { user, request, params }
    const projectController = new ProjectController()

    return await projectController.getProject(ctx, params.id)
  } catch (error) {
    if (error instanceof PermissionDeniedError) {
      return createForbiddenError(error.message, {
        requiredPermissions: error.requiredPermissions,
        missingPermissions: error.missingPermissions,
      })
    }

    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}
