import { NextRequest } from 'next/server'
/**
 * Tasks API Route
 * 任务管理 API 端点 (PROTECTED)
 * 支持任务的 CRUD 操作、分页、筛选和排序
 *
 * @module tasks-api
 * @version 1.0.0
 */

import { withAuth } from '@/middleware/auth'
import { getDatabase } from '@/lib/db'
import { parseBoundedIntParam } from '@/lib/api/pagination'
import logger from '@/lib/logger'
import {
  createAppError,
  ErrorCodes,
  createUnifiedErrorResponse,
  createUnifiedSuccessResponse,
  createValidationErrorResponse,
} from '@/lib/errors'

// Re-export for backward compatibility
const _createValidationError = createValidationErrorResponse

// ============================================================================
// Types
// ============================================================================

/**
 * 任务优先级
 */
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent'

/**
 * 任务状态
 */
export type TaskStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled'

/**
 * 任务模型
 */
export interface Task {
  /** 任务唯一标识符 */
  id: string
  /** 任务标题 */
  title: string
  /** 任务描述 */
  description?: string
  /** 任务优先级 */
  priority: TaskPriority
  /** 任务状态 */
  status: TaskStatus
  /** 截止日期（可选） */
  dueDate?: string
  /** 创建者用户 ID */
  createdBy: string
  /** 分配给的用户 ID（可选） */
  assignedTo?: string
  /** 创建时间 */
  createdAt: string
  /** 更新时间 */
  updatedAt: string
}

/**
 * 创建任务请求体
 */
export interface CreateTaskRequest {
  /** 任务标题 */
  title: string
  /** 任务描述 */
  description?: string
  /** 任务优先级 */
  priority?: TaskPriority
  /** 任务状态 */
  status?: TaskStatus
  /** 截止日期（ISO 8601） */
  dueDate?: string
  /** 分配给的用户 ID */
  assignedTo?: string
}

/**
 * 更新任务请求体
 */
export interface UpdateTaskRequest {
  /** 任务标题 */
  title?: string
  /** 任务描述 */
  description?: string
  /** 任务优先级 */
  priority?: TaskPriority
  /** 任务状态 */
  status?: TaskStatus
  /** 截止日期（ISO 8601） */
  dueDate?: string
  /** 分配给的用户 ID */
  assignedTo?: string
}

/**
 * 分页查询参数
 */
export interface TaskQueryParams {
  /** 页码（从 1 开始） */
  page?: number
  /** 每页数量 */
  limit?: number
  /** 按状态筛选 */
  status?: TaskStatus
  /** 按优先级筛选 */
  priority?: TaskPriority
  /** 按创建者筛选 */
  createdBy?: string
  /** 按分配给的用户筛选 */
  assignedTo?: string
  /** 搜索关键词（匹配标题和描述） */
  search?: string
  /** 排序字段 */
  sortBy?: 'createdAt' | 'updatedAt' | 'dueDate' | 'priority' | 'title'
  /** 排序方向 */
  sortOrder?: 'asc' | 'desc'
}

/**
 * 分页响应
 */
export interface PaginatedResponse<T> {
  /** 数据列表 */
  items: T[]
  /** 总数量 */
  total: number
  /** 当前页码 */
  page: number
  /** 每页数量 */
  limit: number
  /** 总页数 */
  totalPages: number
  /** 是否有下一页 */
  hasNextPage: boolean
  /** 是否有上一页 */
  hasPreviousPage: boolean
}

// ============================================================================
// Database Initialization
// ============================================================================

/**
 * 初始化 tasks 表（进程内一次性）
 *
 * T631 性能修复：此前每次 GET/POST 都重跑建表 + 索引 DDL。用模块级布尔
 * 标记保证同进程只跑一次；标记在全部 DDL 成功后才置位，失败时保持未
 * 初始化状态，允许下次调用重试。
 */
let tasksTableInitialized = false

function ensureTasksTable(): void {
  if (tasksTableInitialized) return

  const db = getDatabase()

  db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT,
      priority TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'pending',
      due_date TEXT,
      created_by TEXT NOT NULL,
      assigned_to TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (created_by) REFERENCES users(id),
      FOREIGN KEY (assigned_to) REFERENCES users(id)
    )
  `)

  // 创建索引以提高查询性能
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
    CREATE INDEX IF NOT EXISTS idx_tasks_priority ON tasks(priority);
    CREATE INDEX IF NOT EXISTS idx_tasks_created_by ON tasks(created_by);
    CREATE INDEX IF NOT EXISTS idx_tasks_assigned_to ON tasks(assigned_to);
    CREATE INDEX IF NOT EXISTS idx_tasks_due_date ON tasks(due_date);
    CREATE INDEX IF NOT EXISTS idx_tasks_created_at ON tasks(created_at);
  `)

  tasksTableInitialized = true
}

/**
 * 数据库行类型
 */
interface TaskRow {
  id: string
  title: string
  description: string | null
  priority: string
  status: string
  due_date: string | null
  created_by: string
  assigned_to: string | null
  created_at: string
  updated_at: string
}

/**
 * 将数据库行转换为 Task 对象
 */
function rowToTask(row: TaskRow): Task {
  return {
    id: row.id,
    title: row.title,
    description: row.description ?? undefined,
    priority: row.priority as TaskPriority,
    status: row.status as TaskStatus,
    dueDate: row.due_date ?? undefined,
    createdBy: row.created_by,
    assignedTo: row.assigned_to ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

// ============================================================================
// Validation
// ============================================================================

/**
 * 验证任务优先级
 */
function isValidPriority(priority: string): priority is TaskPriority {
  return ['low', 'medium', 'high', 'urgent'].includes(priority)
}

/**
 * 验证任务状态
 */
function isValidStatus(status: string): status is TaskStatus {
  return ['pending', 'in_progress', 'completed', 'cancelled'].includes(status)
}

/**
 * 验证创建任务请求
 */
function validateCreateTaskRequest(data: CreateTaskRequest): { valid: boolean; errors: string[] } {
  const errors: string[] = []

  if (!data.title || typeof data.title !== 'string' || data.title.trim().length === 0) {
    errors.push('Title is required and must be a non-empty string')
  }

  if (data.title && data.title.length > 200) {
    errors.push('Title must be less than 200 characters')
  }

  if (data.description && data.description.length > 5000) {
    errors.push('Description must be less than 5000 characters')
  }

  if (data.priority && !isValidPriority(data.priority)) {
    errors.push('Invalid priority value')
  }

  if (data.status && !isValidStatus(data.status)) {
    errors.push('Invalid status value')
  }

  if (data.dueDate && isNaN(Date.parse(data.dueDate))) {
    errors.push('Invalid dueDate format')
  }

  return {
    valid: errors.length === 0,
    errors,
  }
}

/**
 * 验证更新任务请求
 */
function _validateUpdateTaskRequest(data: Partial<UpdateTaskRequest>): {
  valid: boolean
  errors: string[]
} {
  const errors: string[] = []

  if (data.title !== undefined) {
    if (typeof data.title !== 'string' || data.title.trim().length === 0) {
      errors.push('Title must be a non-empty string')
    } else if (data.title.length > 200) {
      errors.push('Title must be less than 200 characters')
    }
  }

  if (data.description !== undefined && data.description.length > 5000) {
    errors.push('Description must be less than 5000 characters')
  }

  if (data.priority !== undefined && !isValidPriority(data.priority)) {
    errors.push('Invalid priority value')
  }

  if (data.status !== undefined && !isValidStatus(data.status)) {
    errors.push('Invalid status value')
  }

  if (data.dueDate !== undefined && data.dueDate !== null && isNaN(Date.parse(data.dueDate))) {
    errors.push('Invalid dueDate format')
  }

  return {
    valid: errors.length === 0,
    errors,
  }
}

// ============================================================================
// Query Builders
// ============================================================================

/**
 * 任务查询参数接口
 */
export interface TaskQueryParams {
  page?: number
  limit?: number
  status?: TaskStatus
  priority?: TaskPriority
  createdBy?: string
  assignedTo?: string
  search?: string
  sortBy?: 'createdAt' | 'updatedAt' | 'dueDate' | 'priority' | 'title'
  sortOrder?: 'asc' | 'desc'
}

/**
 * 排序字段映射
 */
const sortFieldMap = {
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  dueDate: 'due_date',
  priority: 'priority',
  title: 'title',
} as const

/**
 * 构建查询条件和参数
 */
function buildQuery(params: TaskQueryParams): {
  where: string
  orderBy: string
  queryParams: (string | number)[]
} {
  const conditions: string[] = []
  const queryParams: (string | number)[] = []

  // 状态筛选
  if (params.status) {
    conditions.push('status = ?')
    queryParams.push(params.status)
  }

  // 优先级筛选
  if (params.priority) {
    conditions.push('priority = ?')
    queryParams.push(params.priority)
  }

  // 创建者筛选
  if (params.createdBy) {
    conditions.push('created_by = ?')
    queryParams.push(params.createdBy)
  }

  // 分配给筛选
  if (params.assignedTo) {
    conditions.push('assigned_to = ?')
    queryParams.push(params.assignedTo)
  }

  // 搜索关键词
  if (params.search) {
    conditions.push('(title LIKE ? OR description LIKE ?)')
    const searchTerm = `%${params.search}%`
    queryParams.push(searchTerm, searchTerm)
  }

  // 构建 WHERE 子句
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  // 排序字段映射
  const sortField = sortFieldMap[params.sortBy || 'createdAt']
  const sortOrder = params.sortOrder || 'desc'

  // 优先级的自定义排序（low < medium < high < urgent）
  let orderBy = ''
  if (params.sortBy === 'priority') {
    orderBy = `ORDER BY CASE priority
      WHEN 'low' THEN 1
      WHEN 'medium' THEN 2
      WHEN 'high' THEN 3
      WHEN 'urgent' THEN 4
    END ${sortOrder}`
  } else {
    orderBy = `ORDER BY ${sortField} ${sortOrder}`
  }

  return { where, orderBy, queryParams }
}

// ============================================================================
// API Handlers
// ============================================================================

/**
 * GET /api/tasks - 获取任务列表（分页、筛选、排序）
 */
export async function GET(request: NextRequest) {
  return withAuth(request, async (_req, _userId) => {
    try {
      ensureTasksTable()

      const db = getDatabase()
      const searchParams = request.nextUrl.searchParams

      // 解析查询参数（T988：迁移到 src/lib/api/pagination.ts）。
      // T638：非数字字符串 parseInt 得 NaN，Math.max(1, NaN)=NaN 会打进 LIMIT/OFFSET。
      // T988：改用 parseBoundedIntParam 统一钳制语义——
      // 非法/缺失 -> 默认值；page 下限 1；limit 落在 [1, 100]。
      // 差异（本次修复目标）："10abc" 不再被 parseInt 截前缀当成 10。
      const page = parseBoundedIntParam(searchParams.get('page'), {
        defaultValue: 1,
        min: 1,
        max: Number.MAX_SAFE_INTEGER,
      })
      const limit = parseBoundedIntParam(searchParams.get('limit'), {
        defaultValue: 20,
        min: 1,
        max: 100,
      })
      const offset = (page - 1) * limit

      // T1005：复用既有 isValidStatus/isValidPriority；非法过滤值忽略并 warn；
      // sortBy 经 sortFieldMap 白名单映射，未命中回落 createdAt，禁止未校验值进 ORDER BY。
      const statusRaw = searchParams.get('status')
      const statusFilter = statusRaw && isValidStatus(statusRaw) ? statusRaw : undefined
      if (statusRaw && !statusFilter) {
        console.warn(`[tasks] ignored invalid status filter: ${statusRaw}`)
      }
      const priorityRaw = searchParams.get('priority')
      const priorityFilter = priorityRaw && isValidPriority(priorityRaw) ? priorityRaw : undefined
      if (priorityRaw && !priorityFilter) {
        console.warn(`[tasks] ignored invalid priority filter: ${priorityRaw}`)
      }
      const sortByRaw = searchParams.get('sortBy')
      const sortBy = sortByRaw && sortByRaw in sortFieldMap
        ? sortByRaw as keyof typeof sortFieldMap
        : 'createdAt'
      if (sortByRaw && !(sortByRaw in sortFieldMap)) {
        console.warn(`[tasks] ignored invalid sortBy: ${sortByRaw}`)
      }
      const sortOrderRaw = searchParams.get('sortOrder')

      const params: TaskQueryParams = {
        page,
        limit,
        status: statusFilter,
        priority: priorityFilter,
        createdBy: searchParams.get('createdBy') || undefined,
        assignedTo: searchParams.get('assignedTo') || undefined,
        search: searchParams.get('search') || undefined,
        sortBy,
        sortOrder: sortOrderRaw === 'asc' ? 'asc' : 'desc',
      }

      // 构建查询
      const { where, orderBy, queryParams } = buildQuery(params)

      // 获取总数
      const countQuery = `SELECT COUNT(*) as total FROM tasks ${where}`
      const countResult = db.prepare(countQuery).get(...queryParams) as { total: number }
      const total = countResult.total

      // 获取数据
      const dataQuery = `
        SELECT * FROM tasks
        ${where}
        ${orderBy}
        LIMIT ? OFFSET ?
      `
      const rows = db.prepare(dataQuery).all(...queryParams, limit, offset)

      const items = (rows as Record<string, unknown>[]).map(row =>
        rowToTask(row as unknown as TaskRow)
      )
      const totalPages = Math.ceil(total / limit)

      return createUnifiedSuccessResponse({
        items,
        total,
        page,
        limit,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      } as PaginatedResponse<Task>)
    } catch (error) {
      logger.error('Failed to fetch tasks', error)
      return createUnifiedErrorResponse(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

/**
 * POST /api/tasks - 创建新任务
 */
export async function POST(request: NextRequest) {
  return withAuth(request, async (req, userId) => {
    try {
      // R323-B：非法 JSON 属于客户端输入错误 → 400（不再兜底成 500）
      // 放在 ensureTasksTable() 之前：非法 body 不应触发建表 DDL 副作用。
      let parsed: unknown
      try {
        parsed = await request.json()
      } catch {
        return createValidationErrorResponse('Request body must be valid JSON')
      }
      // null / 数组 / 标量 body → 400，避免读取 body.title 抛 TypeError
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return createValidationErrorResponse('Request body must be a JSON object')
      }
      const body = parsed as CreateTaskRequest

      ensureTasksTable()

      // 验证输入
      const validation = validateCreateTaskRequest(body)
      if (!validation.valid) {
        return createValidationErrorResponse('Validation failed', { errors: validation.errors })
      }

      const db = getDatabase()
      const now = new Date().toISOString()

      // 生成唯一 ID
      const id = crypto.randomUUID()

      // 插入任务
      const insertQuery = `
        INSERT INTO tasks (
          id, title, description, priority, status, due_date,
          created_by, assigned_to, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `

      db.prepare(insertQuery).run(
        id,
        body.title.trim(),
        body.description?.trim() || null,
        body.priority || 'medium',
        body.status || 'pending',
        body.dueDate || null,
        userId,
        body.assignedTo || null,
        now,
        now
      )

      // 获取创建的任务
      const taskRow = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as unknown as
        | TaskRow
        | undefined
      const task = taskRow ? rowToTask(taskRow) : null

      if (!task) {
        return createUnifiedErrorResponse(
          createAppError('Failed to retrieve created task', ErrorCodes.NOT_FOUND, 500)
        )
      }

      logger.info(`Task created: ${id}`, { taskId: id, userId })

      return createUnifiedSuccessResponse(task, 201)
    } catch (error) {
      logger.error('Failed to create task', error)
      return createUnifiedErrorResponse(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

// ============================================================================
// Helper Functions
// ============================================================================
