/**
 * Projects types - shared type definitions for the projects module
 */

export interface ProjectRecord {
  id: string
  name: string
  description: string
  ownerId: string
  createdAt: string
  updatedAt: string
}

/** 列表查询结果，附带所有权标记 */
export type ProjectListItem = ProjectRecord & { isOwner: boolean }

/**
 * 服务层操作主体（从鉴权上下文派生）
 * 路由层从 UserContext 构造：{ id: ctx.userId, permissions: ctx.permissions }
 */
export interface ProjectPrincipal {
  id: string
  permissions: string[]
}

/** 服务层鉴权/校验错误 */
export class ProjectServiceError extends Error {
  constructor(
    public code:
      | 'UNAUTHORIZED'
      | 'FORBIDDEN'
      | 'NOT_FOUND'
      | 'VALIDATION',
    message: string
  ) {
    super(message)
    this.name = 'ProjectServiceError'
  }
}
