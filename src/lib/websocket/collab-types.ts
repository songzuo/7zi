/**
 * Collaboration Types
 *
 * 类型定义 - 协作系统的所有 TypeScript 接口和类型
 */

import type {
  CRDTDocumentManager,
  SyncProtocol,
  ConflictResolutionStrategy,
} from './crdt-sync'
import type { CursorUpdate, SelectionUpdate } from './types'

// Runtime cursor/selection carried by CollaborationParticipant. Historically these were
// aliased to CursorUpdate/SelectionUpdate from ./types (position-based wire format),
// which never matched the {line,column} shape assigned in collab-session/collab-doc-sync
// and forced @ts-expect-error escapes. Define the actual stored shape here.
export interface ParticipantCursor { line: number; column: number }
export interface ParticipantSelection { start: { line: number; column: number }; end: { line: number; column: number } }
// Stored cursor/selection shape varies by entry point: line/column form via
// collab-session/collab-doc-sync, position-based wire form via CollaborationManager.
export type StoredCursor = ParticipantCursor | CursorUpdate
export type StoredSelection = ParticipantSelection | SelectionUpdate

// ============================================================================
// Session & Participant Types
// ============================================================================

/**
 * 协作会话
 */
export interface CollaborationSession {
  id: string
  roomId: string
  docManager: CRDTDocumentManager
  syncProtocol: SyncProtocol
  participants: Map<string, CollaborationParticipant>
  createdAt: Date
  lastActivity: Date
}

/**
 * 协作参与者
 */
export interface CollaborationParticipant {
  id: string
  name: string
  email?: string
  avatar?: string
  color: string
  cursor?: StoredCursor
  selection?: StoredSelection
  isTyping: boolean
  lastActivity: Date
  lockedNodes: Set<string> // 当前锁定的节点
}

// ============================================================================
// Lock Types
// ============================================================================

/**
 * 编辑锁
 */
export interface EditLock {
  nodeId: string
  userId: string
  userName: string
  lockedAt: number
  expiresAt: number
}

// ============================================================================
// Event Types
// ============================================================================

/**
 * 协作事件类型
 */
export type CollaborationEventType =
  | 'user_joined'
  | 'user_left'
  | 'cursor_updated'
  | 'selection_updated'
  | 'node_updated'
  | 'node_deleted'
  | 'lock_acquired'
  | 'lock_released'
  | 'lock_expired'
  | 'conflict_detected'
  | 'conflict_resolved'

/**
 * 协作事件
 */
export interface CollaborationEvent {
  type: CollaborationEventType
  sessionId: string
  roomId: string
  userId?: string
  data?: unknown
  timestamp: number
}

// ============================================================================
// Config Types
// ============================================================================

/**
 * 协作配置
 */
export interface CollaborationConfig {
  lockTimeout?: number // 锁超时时间（毫秒）
  cursorThrottle?: number // 光标更新节流（毫秒）
  enableConflictResolution?: boolean // 是否启用冲突解决
  conflictResolutionStrategy?: ConflictResolutionStrategy // 冲突解决策略
}

// ============================================================================
// Stats Types
// ============================================================================

/**
 * 协作统计信息
 */
export interface CollaborationStats {
  totalSessions: number
  totalParticipants: number
  totalLocks: number
  sessionsByRoom: Record<string, number>
}

// ============================================================================
// Notes
// ============================================================================
//
// 本文件此前在末尾有一段 `export type { ... }` 自导出列表，把上面已经用
// `export interface` / `export type` 声明过的 7 个类型又导出了一遍。
// TypeScript 会把这种写法判定为 TS2484
// ("Export declaration conflicts with exported declaration of 'X'"),
// 于是历史代码用 7 处 @ts-expect-error 把错误压掉 —— 这属于"用注释藏错误"。
//
// 根因：自导出块与本文件的声明重复（并非循环依赖，也不是类型未导出）。
// 修复：删除该自导出块。本文件顶部的 `export interface` / `export type`
// 已经让这 7 个类型成为本模块的公开 API，外部引用
// (`import type { CollaborationSession } from './collab-types'`) 语义完全不变。
