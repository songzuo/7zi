/**
 * Projects Repository 单元测试（R316-A）
 *
 * 覆盖：
 * - 种子数据（重置后 2 个项目，id 为 project-1 / project-2）
 * - id 单调递增、唯一、永不复用（连续创建 / 删除后重建 / 删除计数器不回退）
 * - store 重置后 id 计数器回到初值
 * - isOwner 归属标记
 * - deleteProject 不存在时返回 false
 */

import { beforeEach, describe, expect, it } from 'vitest'
import {
  __resetProjectsStore,
  createProject,
  deleteProject,
  getProjectById,
  listProjects,
} from '../repository'
import { ProjectPrincipal } from '../types'

const admin: ProjectPrincipal = {
  id: 'user-1',
  permissions: ['project:read', 'project:create', 'project:manage'],
}

const other: ProjectPrincipal = {
  id: 'user-2',
  permissions: ['project:read', 'project:create', 'project:manage'],
}

beforeEach(() => {
  __resetProjectsStore()
})

describe('projects repository - seed data', () => {
  it('重置后有 2 个种子项目', () => {
    const list = listProjects(admin)
    expect(list).toHaveLength(2)
  })

  it('种子项目 id 分别为 project-1 / project-2', () => {
    const ids = listProjects(admin).map(p => p.id)
    expect(ids).toEqual(['project-1', 'project-2'])
  })

  it('种子项目带有名称/描述/owner 与时间戳', () => {
    const list = listProjects(admin)
    expect(list[0]).toMatchObject({
      id: 'project-1',
      name: '7zi Platform',
      description: '主平台项目',
      ownerId: 'user-1',
    })
    expect(typeof list[0].createdAt).toBe('string')
    expect(typeof list[0].updatedAt).toBe('string')
  })
})

describe('projects repository - id 唯一性（核心回归）', () => {
  it('连续创建 3 个项目 → id 互不相同且递增', () => {
    const a = createProject(admin, { name: 'A' })
    const b = createProject(admin, { name: 'B' })
    const c = createProject(admin, { name: 'C' })

    expect(a.id).toBe('project-3')
    expect(b.id).toBe('project-4')
    expect(c.id).toBe('project-5')

    const ids = listProjects(admin).map(p => p.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('删除中间一个后再创建 → id 不与任何现存记录重复', () => {
    const a = createProject(admin, { name: 'A' })   // project-3
    const b = createProject(admin, { name: 'B' })   // project-4
    const c = createProject(admin, { name: 'C' })   // project-5

    expect(deleteProject(b.id)).toBe(true)

    const d = createProject(admin, { name: 'D' })

    const ids = listProjects(admin).map(p => p.id)
    // 全局唯一：所有现存 id 互不相同
    expect(new Set(ids).size).toBe(ids.length)
    // 仍在库里的 a、c 保留，b 已消失
    expect(ids).toContain(a.id)
    expect(ids).toContain(c.id)
    expect(ids).not.toContain(b.id)
    // 计数器不回退：删除 project-4 后下一个必须是 project-6（不是 project-4）
    expect(d.id).toBe('project-6')
    expect(d.id).not.toBe(b.id)
    expect(d.id).not.toBe(a.id)
    expect(d.id).not.toBe(c.id)
    expect(ids).toContain(d.id)
  })

  it('删除种子 project-2 后新建得到 project-3，再新建得到 project-4', () => {
    expect(deleteProject('project-2')).toBe(true)

    const d = createProject(admin, { name: 'D' })
    expect(d.id).toBe('project-3')

    const e = createProject(admin, { name: 'E' })
    expect(e.id).toBe('project-4')

    const ids = listProjects(admin).map(p => p.id)
    expect(ids).toEqual(['project-1', 'project-3', 'project-4'])
    expect(new Set(ids).size).toBe(3)
  })

  it('删除全部项目后新建仍不复用旧 id', () => {
    deleteProject('project-1')
    deleteProject('project-2')

    const a = createProject(admin, { name: 'A' })
    expect(a.id).toBe('project-3')
    expect(a.id).not.toBe('project-1')
    expect(a.id).not.toBe('project-2')
  })

  it('createProject 不会产生同 id 孤儿记录（getProjectById 命中唯一记录）', () => {
    createProject(admin, { name: 'A' })
    deleteProject('project-2')
    const c = createProject(admin, { name: 'C' })

    const hits = listProjects(admin).filter(p => p.id === c.id)
    expect(hits).toHaveLength(1)
    expect(getProjectById(admin, c.id)?.name).toBe('C')
  })
})

describe('projects repository - store 重置', () => {
  it('__resetProjectsStore() 后 id 计数器回到初值（下一个是 project-3）', () => {
    createProject(admin, { name: 'A' })
    createProject(admin, { name: 'B' })
    expect(createProject(admin, { name: 'C' }).id).toBe('project-5')

    __resetProjectsStore()

    const fresh = createProject(admin, { name: 'Fresh' })
    expect(fresh.id).toBe('project-3')
  })

  it('重置后回到 2 个种子项目', () => {
    createProject(admin, { name: 'A' })
    __resetProjectsStore()
    expect(listProjects(admin).map(p => p.id)).toEqual(['project-1', 'project-2'])
  })
})

describe('projects repository - isOwner 归属标记', () => {
  it('ownerId === principal.id 时 isOwner 为 true', () => {
    const list = listProjects(admin)
    const owned = list.filter(p => p.isOwner)
    expect(owned).toHaveLength(1)
    expect(owned[0].id).toBe('project-1')
  })

  it('非属主项目 isOwner 为 false', () => {
    const list = listProjects(admin)
    const notOwned = list.filter(p => !p.isOwner)
    expect(notOwned).toHaveLength(1)
    expect(notOwned[0].id).toBe('project-2')
  })

  it('换一个 principal 后归属标记随之切换', () => {
    const list = listProjects(other)
    expect(list.find(p => p.id === 'project-2')?.isOwner).toBe(true)
    expect(list.find(p => p.id === 'project-1')?.isOwner).toBe(false)
  })

  it('新建项目的 owner 是创建者本人', () => {
    const created = createProject(other, { name: 'Owned by other' })
    expect(created.ownerId).toBe('user-2')
    const listed = listProjects(other).find(p => p.id === created.id)
    expect(listed?.isOwner).toBe(true)
    expect(listProjects(admin).find(p => p.id === created.id)?.isOwner).toBe(false)
  })
})

describe('projects repository - deleteProject', () => {
  it('删除不存在的 id 返回 false', () => {
    expect(deleteProject('project-999')).toBe(false)
    expect(deleteProject('nope')).toBe(false)
  })

  it('删除存在的 id 返回 true 且记录消失', () => {
    expect(deleteProject('project-1')).toBe(true)
    expect(listProjects(admin).map(p => p.id)).toEqual(['project-2'])
    expect(getProjectById(admin, 'project-1')).toBeUndefined()
  })

  it('重复删除同一个 id 第二次返回 false', () => {
    expect(deleteProject('project-1')).toBe(true)
    expect(deleteProject('project-1')).toBe(false)
  })
})

describe('projects repository - createProject 输入处理', () => {
  it('name/description 会 trim，缺失 description 归一为空串', () => {
    const created = createProject(admin, { name: '  Trimmed  ', description: '  desc  ' })
    expect(created.name).toBe('Trimmed')
    expect(created.description).toBe('desc')

    const noDesc = createProject(admin, { name: 'NoDesc' })
    expect(noDesc.description).toBe('')
  })
})
