/**
 * Projects Service 单元测试（R316-A）
 *
 * 覆盖：
 * - 权限拒绝：缺 project:read / project:create / project:manage 分别抛 FORBIDDEN
 * - NOT_FOUND：取不存在的 id 抛 NOT_FOUND
 * - isOwner 归属标记
 * - 正常路径：list / get / create / delete
 * - id 唯一性在 service 层同样成立
 */

import { beforeEach, describe, expect, it } from 'vitest'
import {
  __resetProjectsStore,
  createProjectService,
  deleteProjectService,
  getProjectService,
  listProjectsService,
} from '../service'
import { ProjectPrincipal, ProjectServiceError } from '../types'

const admin: ProjectPrincipal = {
  id: 'user-1',
  permissions: ['project:read', 'project:create', 'project:manage'],
}

const readerOnly: ProjectPrincipal = {
  id: 'user-3',
  permissions: ['project:read'],
}

const noPermissions: ProjectPrincipal = {
  id: 'user-9',
  permissions: [],
}

beforeEach(() => {
  __resetProjectsStore()
})

describe('projects service - 权限拒绝（FORBIDDEN）', () => {
  it('listProjectsService 缺 project:read → FORBIDDEN', () => {
    expect(() => listProjectsService(noPermissions)).toThrow(ProjectServiceError)
    try {
      listProjectsService(noPermissions)
      expect.unreachable('应当抛出')
    } catch (e) {
      expect((e as ProjectServiceError).code).toBe('FORBIDDEN')
      expect((e as ProjectServiceError).message).toContain('project:read')
    }
  })

  it('getProjectService 缺 project:read → FORBIDDEN', () => {
    try {
      getProjectService(noPermissions, 'project-1')
      expect.unreachable('应当抛出')
    } catch (e) {
      expect((e as ProjectServiceError).code).toBe('FORBIDDEN')
      expect((e as ProjectServiceError).message).toContain('project:read')
    }
  })

  it('createProjectService 缺 project:create → FORBIDDEN', () => {
    try {
      createProjectService(readerOnly, { name: 'Nope' })
      expect.unreachable('应当抛出')
    } catch (e) {
      expect((e as ProjectServiceError).code).toBe('FORBIDDEN')
      expect((e as ProjectServiceError).message).toContain('project:create')
    }
  })

  it('deleteProjectService 缺 project:manage → FORBIDDEN', () => {
    try {
      deleteProjectService(readerOnly, 'project-1')
      expect.unreachable('应当抛出')
    } catch (e) {
      expect((e as ProjectServiceError).code).toBe('FORBIDDEN')
      expect((e as ProjectServiceError).message).toContain('project:manage')
    }
  })

  it('无任何权限时 delete 抛 FORBIDDEN 而非 NOT_FOUND（权限先于存在性判断）', () => {
    try {
      deleteProjectService(noPermissions, 'does-not-exist')
      expect.unreachable('应当抛出')
    } catch (e) {
      expect((e as ProjectServiceError).code).toBe('FORBIDDEN')
    }
  })
})

describe('projects service - NOT_FOUND', () => {
  it('getProjectService 取不存在的 id → NOT_FOUND', () => {
    try {
      getProjectService(admin, 'project-999')
      expect.unreachable('应当抛出')
    } catch (e) {
      expect((e as ProjectServiceError).code).toBe('NOT_FOUND')
      expect((e as ProjectServiceError).message).toContain('project-999')
    }
  })

  it('删除已不存在的 id 返回 false（service 不抛 NOT_FOUND）', () => {
    expect(deleteProjectService(admin, 'project-999')).toBe(false)
  })

  it('删除存在的 id 返回 true', () => {
    expect(deleteProjectService(admin, 'project-1')).toBe(true)
  })
})

describe('projects service - isOwner 归属标记', () => {
  it('属主看到 isOwner=true', () => {
    const project = getProjectService(admin, 'project-1')
    expect(project.isOwner).toBe(true)
    expect(project.ownerId).toBe('user-1')
  })

  it('非属主看到 isOwner=false', () => {
    const project = getProjectService(admin, 'project-2')
    expect(project.isOwner).toBe(false)
    expect(project.ownerId).toBe('user-2')
  })

  it('列表中 isOwner 标记正确', () => {
    const list = listProjectsService(admin)
    expect(list.find(p => p.id === 'project-1')?.isOwner).toBe(true)
    expect(list.find(p => p.id === 'project-2')?.isOwner).toBe(false)
  })
})

describe('projects service - 正常路径', () => {
  it('listProjectsService 返回种子项目', () => {
    const list = listProjectsService(admin)
    expect(list.map(p => p.id)).toEqual(['project-1', 'project-2'])
  })

  it('createProjectService 创建成功并归属创建者', () => {
    const created = createProjectService(admin, { name: 'New Project', description: 'desc' })
    expect(created.id).toBe('project-3')
    expect(created.ownerId).toBe('user-1')
    expect(created.name).toBe('New Project')
  })

  it('service 层创建的 id 同样唯一（删除后重建不撞 id）', () => {
    const a = createProjectService(admin, { name: 'A' })
    expect(a.id).toBe('project-3')

    deleteProjectService(admin, 'project-2')
    const b = createProjectService(admin, { name: 'B' })
    expect(b.id).toBe('project-4')

    const ids = listProjectsService(admin).map(p => p.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('deleteProjectService 删除后 get 抛 NOT_FOUND', () => {
    expect(deleteProjectService(admin, 'project-2')).toBe(true)
    try {
      getProjectService(admin, 'project-2')
      expect.unreachable('应当抛出')
    } catch (e) {
      expect((e as ProjectServiceError).code).toBe('NOT_FOUND')
    }
  })
})

describe('projects service - store 重置', () => {
  it('__resetProjectsStore() 后列表回到种子状态', () => {
    createProjectService(admin, { name: 'A' })
    deleteProjectService(admin, 'project-1')
    expect(listProjectsService(admin)).toHaveLength(2)

    __resetProjectsStore()

    expect(listProjectsService(admin).map(p => p.id)).toEqual(['project-1', 'project-2'])
    expect(createProjectService(admin, { name: 'AfterReset' }).id).toBe('project-3')
  })
})
