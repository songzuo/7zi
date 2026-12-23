/**
 * Projects module - Public API
 * 
 * Re-exports all public functions from repository and service layers.
 */

// Types
export * from './types'

// Repository (data access layer)
export {
  listProjects,
  getProjectById,
  createProject,
  deleteProject,
} from './repository'

// Service (business logic layer)
export {
  listProjectsService,
  getProjectService,
  createProjectService,
  deleteProjectService,
  __resetProjectsStore,
} from './service'
