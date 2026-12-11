/**
 * Projects API - in-memory data store
 *
 * 说明：projects 路由此前只有空壳实现（GET 永远返回空数组、POST 永远返回 {}），
 * 无法满足权限/所有权/校验等契约。此模块提供最小可用的用户与项目存储，
 * 用户从请求头 `x-user-id` 解析（与项目内其他路由一致，见 rate-limit-example.ts）。
 *
 * 注意：本 store 为进程内内存实现，进程重启即丢失。
 * 迁移到真实数据库时只需替换本模块，route.ts 契约不变。
 */

export interface ProjectUser {
  id: string
  name: string
  /** 角色等级，数值越大权限越高 */
  roleLevel: number
  /** 拥有的权限点，如 project:read / project:create / project:manage */
  permissions: string[]
}

export interface ProjectRecord {
  id: string
  name: string
  description: string
  ownerId: string
  createdAt: string
  updatedAt: string
}

const SEED_USERS: ProjectUser[] = [
  {
    id: 'user-1',
    name: 'Super Admin',
    roleLevel: 100,
    permissions: ['project:read', 'project:create', 'project:manage'],
  },
  {
    id: 'user-2',
    name: 'Team Leader',
    roleLevel: 50,
    permissions: ['project:read', 'project:create', 'project:manage'],
  },
  {
    id: 'user-3',
    name: 'Developer',
    roleLevel: 10,
    permissions: ['project:read'],
  },
]

const SEED_PROJECTS: Omit<ProjectRecord, 'createdAt' | 'updatedAt'>[] = [
  { id: 'project-1', name: '7zi Platform', description: '主平台项目', ownerId: 'user-1' },
  { id: 'project-2', name: 'Travel Assistant', description: '环球旅行助手', ownerId: 'user-2' },
]

const users = new Map<string, ProjectUser>(SEED_USERS.map(u => [u.id, u]))
const projects: ProjectRecord[] = SEED_PROJECTS.map(p => {
  const now = new Date().toISOString()
  return { ...p, createdAt: now, updatedAt: now }
})

let projectCounter = projects.length

/**
 * 查找用户，不存在返回 undefined
 */
export function findUser(userId: string | null | undefined): ProjectUser | undefined {
  if (!userId) return undefined
  return users.get(userId)
}

/**
 * 用户是否拥有指定权限点（project:manage 视为超级权限）
 */
export function hasPermission(user: ProjectUser, permission: string): boolean {
  if (user.permissions.includes('project:manage')) return true
  return user.permissions.includes(permission)
}

/**
 * 项目可见性：管理员可见全部，普通用户可见自己拥有的 + 只读可见全部（project:read）
 * 这里简化为：拥有 project:read 即可列出全部项目，isOwner 标记归属。
 */
export function listProjects(user: ProjectUser): Array<ProjectRecord & { isOwner: boolean }> {
  return projects.map(p => ({ ...p, isOwner: p.ownerId === user.id }))
}

/**
 * 创建项目，名称/描述去除首尾空白，id 形如 project-<n>
 */
export function createProject(
  user: ProjectUser,
  input: { name: string; description?: string }
): ProjectRecord {
  projectCounter += 1
  const now = new Date().toISOString()
  const record: ProjectRecord = {
    id: `project-${projectCounter}`,
    name: input.name.trim(),
    description: (input.description ?? '').trim(),
    ownerId: user.id,
    createdAt: now,
    updatedAt: now,
  }
  projects.push(record)
  return record
}

/**
 * 仅供测试：重置 store 到初始状态
 */
export function __resetProjectsStore(): void {
  projects.length = 0
  const now = new Date().toISOString()
  for (const p of SEED_PROJECTS) {
    projects.push({ ...p, createdAt: now, updatedAt: now })
  }
  projectCounter = projects.length
}
