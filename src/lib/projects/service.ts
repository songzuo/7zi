/**
 * Projects Service - Business logic layer for projects
 * 
 * Provides high-level operations for project management with permission checks.
 * Uses the repository layer for data access.
 */

import {
  createProject as repoCreateProject,
  deleteProject as repoDeleteProject,
  getProjectById as repoGetProjectById,
  listProjects as repoListProjects,
} from './repository'
import {
  ProjectListItem,
  ProjectPrincipal,
  ProjectRecord,
  ProjectServiceError,
} from './types'

/**
 * List projects visible to the user
 * - Throws FORBIDDEN if user lacks project:read permission
 * @returns Array<ProjectListItem>
 */
export function listProjectsService(principal: ProjectPrincipal): ProjectListItem[] {
  if (!principal.permissions.includes('project:read')) {
    throw new ProjectServiceError('FORBIDDEN', 'Permission denied: project:read')
  }
  return repoListProjects(principal)
}

/**
 * Get a single project by ID
 * - Returns NOT_FOUND if project doesn't exist
 * - Throws FORBIDDEN if user lacks project:read permission
 * @returns ProjectListItem
 */
export function getProjectService(principal: ProjectPrincipal, id: string): ProjectListItem {
  if (!principal.permissions.includes('project:read')) {
    throw new ProjectServiceError('FORBIDDEN', 'Permission denied: project:read')
  }
  const project = repoGetProjectById(principal, id)
  if (!project) {
    throw new ProjectServiceError('NOT_FOUND', `Project not found: ${id}`)
  }
  return { ...project, isOwner: project.ownerId === principal.id }
}

/**
 * Create a new project
 * - Throws FORBIDDEN if user lacks project:create permission
 * @returns ProjectRecord
 */
export function createProjectService(
  principal: ProjectPrincipal,
  input: { name: string; description?: string }
): ProjectRecord {
  if (!principal.permissions.includes('project:create')) {
    throw new ProjectServiceError('FORBIDDEN', 'Permission denied: project:create')
  }
  return repoCreateProject(principal, input)
}

/**
 * Delete a project by ID
 * - Throws FORBIDDEN if user lacks project:manage permission
 * - Throws NOT_FOUND if project doesn't exist
 * @returns boolean success
 */
export function deleteProjectService(principal: ProjectPrincipal, id: string): boolean {
  if (!principal.permissions.includes('project:manage')) {
    throw new ProjectServiceError('FORBIDDEN', 'Permission denied: project:manage')
  }
  return repoDeleteProject(id)
}

/**
 * Reset the project store to initial state (testing helper)
 */
export { __resetProjectsStore } from './repository'