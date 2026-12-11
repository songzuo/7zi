/**
 * A2A Task Store — lifecycle flavour
 *
 * The protocol-level store in `./task-store.ts` (`InMemoryTaskStore`) models
 * the A2A wire format (Task / Message / Artifact / TaskState).
 *
 * This module implements the *task lifecycle* view of a store, which is what
 * the scheduler / agent runtime actually manipulates:
 *
 *   pending ──▶ running ──▶ completed
 *                   └──────▶ failed
 *
 * On top of the plain CRUD it offers:
 *  - guarded state transitions (illegal transitions are rejected),
 *  - status-change notifications with removable listeners,
 *  - export / import of the whole task set (persistence round-trip),
 *  - TTL based cleanup of finished tasks.
 *
 * It is intentionally independent from the protocol types so that it can be
 * used by non-A2A callers as well.
 */

import { v4 as uuidv4 } from 'uuid'

/**
 * Lifecycle status of a task.
 */
export enum TaskStatus {
  PENDING = 'pending',
  RUNNING = 'running',
  COMPLETED = 'completed',
  FAILED = 'failed',
}

/**
 * A task tracked by {@link TaskStore}.
 */
export interface LifecycleTask {
  id: string
  type: string
  payload: unknown
  status: TaskStatus
  result?: unknown
  error?: string
  createdAt: number
  startedAt?: number
  completedAt?: number
}

/**
 * Input accepted by {@link TaskStore.create}.
 */
export interface CreateTaskInput {
  type: string
  payload?: unknown
}

/**
 * Listener invoked whenever a task changes its status.
 */
export type TaskStatusChangeListener = (task: LifecycleTask) => void

/**
 * Error thrown when a task id cannot be found.
 */
export class TaskNotFoundError extends Error {
  constructor(taskId: string) {
    super(`Task not found: ${taskId}`)
    this.name = 'TaskNotFoundError'
  }
}

/**
 * Error thrown when an illegal state transition is attempted.
 */
export class IllegalTaskTransitionError extends Error {
  constructor(from: TaskStatus, to: TaskStatus) {
    super(`Illegal task transition: ${from} -> ${to}`)
    this.name = 'IllegalTaskTransitionError'
  }
}

/**
 * In-memory task store with lifecycle semantics.
 */
export class TaskStore {
  /** Internal task map (exposed for introspection / tests). */
  private tasks: Map<string, LifecycleTask> = new Map()
  private listeners: Set<TaskStatusChangeListener> = new Set()

  // -------------------------------------------------------------------
  // CRUD
  // -------------------------------------------------------------------

  /**
   * Create a new task in {@link TaskStatus.PENDING} state.
   */
  create(input: CreateTaskInput): LifecycleTask {
    const task: LifecycleTask = {
      id: uuidv4(),
      type: input.type,
      payload: input.payload ?? {},
      status: TaskStatus.PENDING,
      createdAt: Date.now(),
    }

    this.tasks.set(task.id, task)
    return { ...task }
  }

  /**
   * Get a task by id. Returns `undefined` when the task does not exist.
   */
  get(taskId: string): LifecycleTask | undefined {
    const task = this.tasks.get(taskId)
    return task ? { ...task } : undefined
  }

  /**
   * Get every task known to this store.
   */
  getAll(): LifecycleTask[] {
    return Array.from(this.tasks.values()).map(task => ({ ...task }))
  }

  /**
   * Get every task currently in the given status.
   */
  getByStatus(status: TaskStatus): LifecycleTask[] {
    return Array.from(this.tasks.values())
      .filter(task => task.status === status)
      .map(task => ({ ...task }))
  }

  /**
   * Remove a task. Returns `true` when a task was actually removed.
   */
  delete(taskId: string): boolean {
    return this.tasks.delete(taskId)
  }

  /**
   * Number of tracked tasks.
   */
  get size(): number {
    return this.tasks.size
  }

  // -------------------------------------------------------------------
  // State transitions
  // -------------------------------------------------------------------

  /**
   * Move a task from `pending` to `running`.
   *
   * @throws {TaskNotFoundError} when the task does not exist
   * @throws {IllegalTaskTransitionError} when the task is not pending
   */
  start(taskId: string): LifecycleTask {
    const task = this.requireTask(taskId)

    if (task.status !== TaskStatus.PENDING) {
      throw new IllegalTaskTransitionError(task.status, TaskStatus.RUNNING)
    }

    task.status = TaskStatus.RUNNING
    task.startedAt = Date.now()
    this.tasks.set(taskId, task)
    this.emit(task)

    return { ...task }
  }

  /**
   * Move a task from `running` to `completed` and store its result.
   */
  complete(taskId: string, result?: unknown): LifecycleTask {
    const task = this.requireTask(taskId)

    if (task.status !== TaskStatus.RUNNING) {
      throw new IllegalTaskTransitionError(task.status, TaskStatus.COMPLETED)
    }

    task.status = TaskStatus.COMPLETED
    task.result = result
    task.completedAt = Date.now()
    this.tasks.set(taskId, task)
    this.emit(task)

    return { ...task }
  }

  /**
   * Move a task from `running` to `failed` and store the error message.
   */
  fail(taskId: string, error: Error | string): LifecycleTask {
    const task = this.requireTask(taskId)

    if (task.status !== TaskStatus.RUNNING) {
      throw new IllegalTaskTransitionError(task.status, TaskStatus.FAILED)
    }

    task.status = TaskStatus.FAILED
    task.error = typeof error === 'string' ? error : error.message
    task.completedAt = Date.now()
    this.tasks.set(taskId, task)
    this.emit(task)

    return { ...task }
  }

  // -------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------

  /**
   * Subscribe to status changes. The listener is returned so that it can be
   * handed back to {@link TaskStore.removeListener}.
   */
  onStatusChange(listener: TaskStatusChangeListener): TaskStatusChangeListener {
    this.listeners.add(listener)
    return listener
  }

  /**
   * Unsubscribe a previously registered listener.
   */
  removeListener(listener: TaskStatusChangeListener): boolean {
    return this.listeners.delete(listener)
  }

  /**
   * Remove every registered listener.
   */
  removeAllListeners(): void {
    this.listeners.clear()
  }

  /**
   * Number of registered listeners (introspection helper).
   */
  get listenerCount(): number {
    return this.listeners.size
  }

  private emit(task: LifecycleTask): void {
    // Copy so that a listener removing itself does not disturb the iteration.
    for (const listener of Array.from(this.listeners)) {
      try {
        listener({ ...task })
      } catch {
        // A broken listener must not break the store.
      }
    }
  }

  // -------------------------------------------------------------------
  // Persistence
  // -------------------------------------------------------------------

  /**
   * Export every task (a deep-enough copy to be JSON serialisable).
   */
  exportTasks(): LifecycleTask[] {
    return this.getAll()
  }

  /**
   * Import tasks previously produced by {@link TaskStore.exportTasks}.
   * Importing the same export twice does not create duplicates.
   */
  importTasks(tasks: LifecycleTask[]): number {
    let imported = 0

    for (const task of tasks) {
      if (!task || typeof task.id !== 'string') continue

      this.tasks.set(task.id, { ...task })
      imported++
    }

    return imported
  }

  // -------------------------------------------------------------------
  // Cleanup
  // -------------------------------------------------------------------

  /**
   * Remove completed tasks whose completion time is older than `ttlMs`.
   *
   * Pending and running tasks are never removed. Returns the number of
   * removed tasks.
   */
  cleanupCompleted(ttlMs: number): number {
    if (!Number.isFinite(ttlMs) || ttlMs < 0) {
      return 0
    }

    const now = Date.now()
    let cleaned = 0

    for (const [taskId, task] of Array.from(this.tasks.entries())) {
      if (task.status !== TaskStatus.COMPLETED) continue
      if (typeof task.completedAt !== 'number') continue

      const age = now - task.completedAt
      if (ttlMs === 0 ? age >= 0 : age > ttlMs) {
        this.tasks.delete(taskId)
        cleaned++
      }
    }

    return cleaned
  }

  /**
   * Remove every task (mostly useful for tests / re-initialisation).
   */
  clear(): void {
    this.tasks.clear()
  }

  // -------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------

  private requireTask(taskId: string): LifecycleTask {
    const task = this.tasks.get(taskId)
    if (!task) {
      throw new TaskNotFoundError(taskId)
    }
    return task
  }
}
