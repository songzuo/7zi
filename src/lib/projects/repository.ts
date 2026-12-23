/**
 * Projects Repository - In-memory data store for projects
 * 
 * This module contains the minimal in-memory implementation of project data.
 * It provides functions to manage projects with permission checks.
 * 
 * Note: This is a simple in-memory store for development and testing purposes.
 * For production, this would be replaced with a real database implementation.
 */

import { ProjectRecord, ProjectListItem, ProjectPrincipal } from './types'

// In-memory data store
const projects: ProjectRecord[] = []

// Seed data for initial setup
const SEED_PROJECTS: Omit<ProjectRecord, 'createdAt' | 'updatedAt'>[] = [
  { id: 'project-1', name: '7zi Platform', description: '主平台项目', ownerId: 'user-1' },
  { id: 'project-2', name: 'Travel Assistant', description: '环球旅行助手', ownerId: 'user-2' },
]

/**
 * 项目 id 序号计数器（单调递增，永不复用）。
 *
 * 背景：早期实现用 `project-${projects.length + 1}` 生成 id，而 deleteProject
 * 会缩短数组 → 删除后 length 回退 → 新建项目复用已被占用的 id，产生同 id 孤儿记录。
 *
 * 改用独立计数器后，id 只增不减：删除 project-2 后新建得到 project-3，
 * 再新建得到 project-4，永远不会撞上任何现存 id。
 *
 * 计数器初值 = 种子项目数 + 1（种子为 project-1 / project-2 → 下一个是 project-3）。
 * 刻意不使用随机数 / 时间戳 / UUID：id 必须可预测、可断言，便于测试与排障。
 */
const SEED_PROJECT_COUNT = SEED_PROJECTS.length
let nextProjectSeq = SEED_PROJECT_COUNT + 1

// Initialize seed data
SEED_PROJECTS.forEach(p => {
  const now = new Date().toISOString()
  projects.push({
    ...p,
    createdAt: now,
    updatedAt: now,
  })
})

/**
 * List projects visible to the user
 * - Returns all projects with isOwner flag
 * @param principal - operating principal { id, permissions }
 * @returns Array of ProjectRecord with isOwner field
 */
export function listProjects(principal: ProjectPrincipal): ProjectListItem[] {
  return projects.map(p => ({
    ...p,
    isOwner: p.ownerId === principal.id,
  }))
}

/**
 * Get project by ID
 * @param principal - operating principal { id, permissions }
 * @returns ProjectRecord | undefined
 */
export function getProjectById(principal: ProjectPrincipal, id: string): ProjectRecord | undefined {
  return projects.find(p => p.id === id)
}

/**
 * Create a new project
 * @param principal - operating principal { id, permissions }
 * @returns ProjectRecord
 */
export function createProject(
  principal: ProjectPrincipal,
  input: { name: string; description?: string }
): ProjectRecord {
  const now = new Date().toISOString()
  const record: ProjectRecord = {
    id: `project-${nextProjectSeq++}`,
    name: input.name.trim(),
    description: (input.description ?? '').trim(),
    ownerId: principal.id,
    createdAt: now,
    updatedAt: now,
  }
  projects.push(record)
  return record
}

/**
 * Delete a project by ID
 * @param id - project id
 * @returns boolean success
 */
export function deleteProject(id: string): boolean {
  const index = projects.findIndex(p => p.id === id)
  if (index === -1) return false
  projects.splice(index, 1)
  return true
}

/**
 * Reset the store to initial state for testing
 */
export function __resetProjectsStore(): void {
  projects.length = 0
  nextProjectSeq = SEED_PROJECT_COUNT + 1
  SEED_PROJECTS.forEach(p => {
    const now = new Date().toISOString()
    projects.push({
      ...p,
      createdAt: now,
      updatedAt: now,
    })
  })
}