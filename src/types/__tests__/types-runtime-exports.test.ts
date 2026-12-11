/**
 * @fileoverview Runtime-export tests for src/types/** (T723)
 * - Files with real runtime code: enums (feedback/workflow/message-sync/
 *   notifications) compile to objects, NOTIFICATION_TEMPLATES,
 *   ISSUE_FILTER_CONFIGS / ISSUE_SORT_CONFIGS, browser-extension guards.
 * - Pure-type files (voice-meeting.ts, performance.ts) have NO runtime
 *   exports; the last describe block documents that honestly instead of
 *   fabricating APIs.
 */
import { describe, it, expect } from 'vitest'
import { FeedbackType, FeedbackStatus, FeedbackPriority } from '@/types/feedback'
import {
  NodeType, NodeStatus, EdgeType, WorkflowStatus, InstanceStatus,
} from '@/types/workflow'
import {
  MessagePlatform, MessageType, MessageStatus, SyncDirection, SyncPriority,
} from '@/types/message-sync'
import {
  NotificationType, NotificationPriority, NotificationStatus, NOTIFICATION_TEMPLATES,
} from '@/types/notifications'
import { ISSUE_FILTER_CONFIGS, ISSUE_SORT_CONFIGS } from '@/types/search-filter'
import {
  hasWebKitAudioContext, hasNavigatorStandalone, hasNavigatorConnection, getAudioContext,
} from '@/types/browser-extensions'
import * as voiceMeeting from '@/types/voice-meeting'
import * as performanceModule from '@/types/performance'

const isUnique = (o: Record<string, string>) => new Set(Object.values(o)).size === Object.keys(o).length

describe('feedback enums', () => {
  it('FeedbackType has 7 unique values', () => {
    expect(Object.keys(FeedbackType)).toHaveLength(7)
    expect(isUnique(FeedbackType as unknown as Record<string, string>)).toBe(true)
  })
  it('FeedbackType key values (bug/feature/...), no numeric reverse mapping', () => {
    expect(FeedbackType.BUG).toBe('bug')
    expect(FeedbackType.FEATURE).toBe('feature')
    expect(FeedbackType.GENERAL).toBe('general')
    expect((FeedbackType as unknown as Record<string, string>)['0']).toBeUndefined()
  })
  it('enum values work as lookup keys; out-of-enum string is undefined', () => {
    const m: Record<string, string> = { [FeedbackType.BUG]: '缺陷' }
    expect(m['bug']).toBe('缺陷')
    expect(m['not_a_type' as FeedbackType]).toBeUndefined()
  })
  it('FeedbackStatus: 5 values incl. pending/resolved', () => {
    expect(Object.keys(FeedbackStatus)).toHaveLength(5)
    expect(FeedbackStatus.PENDING).toBe('pending')
    expect(FeedbackStatus.RESOLVED).toBe('resolved')
    expect(isUnique(FeedbackStatus as unknown as Record<string, string>)).toBe(true)
  })
  it('FeedbackPriority ordering values low<medium<high<urgent as strings', () => {
    expect([FeedbackPriority.LOW, FeedbackPriority.MEDIUM, FeedbackPriority.HIGH, FeedbackPriority.URGENT])
      .toEqual(['low', 'medium', 'high', 'urgent'])
  })
})

describe('workflow enums', () => {
  it('NodeType has 9 unique values', () => {
    expect(Object.keys(NodeType)).toHaveLength(9)
    expect(NodeType.HUMAN_INPUT).toBe('human_input')
    expect(NodeType.SUBWORKFLOW).toBe('subworkflow')
    expect(isUnique(NodeType as unknown as Record<string, string>)).toBe(true)
  })
  it('NodeStatus has 6 values', () => {
    expect(Object.keys(NodeStatus)).toHaveLength(6)
    expect(NodeStatus.RUNNING).toBe('running')
    expect(NodeStatus.SKIPPED).toBe('skipped')
  })
  it('EdgeType has 4 values', () => {
    expect(Object.keys(EdgeType)).toHaveLength(4)
    expect(EdgeType.SEQUENCE).toBe('sequence')
    expect(EdgeType.CONDITION).toBe('condition')
  })
  it('WorkflowStatus / InstanceStatus distinct value sets', () => {
    expect(Object.keys(WorkflowStatus)).toHaveLength(4)
    expect(Object.keys(InstanceStatus)).toHaveLength(5)
    const wf = new Set<string>(Object.values(WorkflowStatus))
    const inst = new Set<string>(Object.values(InstanceStatus))
    // PENDING exists only in InstanceStatus; DRAFT only in WorkflowStatus
    expect(wf.has('draft')).toBe(true); expect(inst.has('pending')).toBe(true)
    expect(wf.has('pending')).toBe(false); expect(inst.has('draft')).toBe(false)
  })
})

describe('message-sync enums', () => {
  it('MessagePlatform 5 values', () => {
    expect(Object.keys(MessagePlatform)).toHaveLength(5)
    expect(MessagePlatform.WEB).toBe('web')
    expect(MessagePlatform.SYSTEM).toBe('system')
  })
  it('MessageType 6 / MessageStatus 5 unique values', () => {
    expect(Object.keys(MessageType)).toHaveLength(6)
    expect(Object.keys(MessageStatus)).toHaveLength(5)
    expect(isUnique(MessageType as unknown as Record<string, string>)).toBe(true)
    expect(MessageStatus.DELIVERED).toBe('delivered')
  })
  it('SyncDirection / SyncPriority values', () => {
    expect(SyncDirection.BIDIRECTIONAL).toBe('bidirectional')
    expect(SyncDirection.TO_CLIENTS).toBe('to_clients')
    expect(SyncPriority.URGENT).toBe('urgent')
    expect(isUnique(SyncPriority as unknown as Record<string, string>)).toBe(true)
  })
})

describe('notifications enums + NOTIFICATION_TEMPLATES', () => {
  it('NotificationType has 11 values; Priority 4; Status 3', () => {
    expect(Object.keys(NotificationType)).toHaveLength(11)
    expect(Object.keys(NotificationPriority)).toHaveLength(4)
    expect(Object.keys(NotificationStatus)).toHaveLength(3)
    expect(NotificationStatus.UNREAD).toBe('unread')
  })
  it('templates cover EVERY NotificationType key exactly', () => {
    expect(Object.keys(NOTIFICATION_TEMPLATES).sort())
      .toEqual(Object.values(NotificationType).sort())
  })
  it('each template: type matches key, non-empty title/content, valid priority', () => {
    const prios = new Set(Object.values(NotificationPriority))
    for (const [k, t] of Object.entries(NOTIFICATION_TEMPLATES)) {
      expect(t.type).toBe(k)
      expect(typeof t.default_title).toBe('string'); expect(t.default_title.length).toBeGreaterThan(0)
      expect(typeof t.default_content).toBe('string'); expect(t.default_content.length).toBeGreaterThan(0)
      expect(prios.has(t.priority)).toBe(true)
    }
  })
  it('priority spot checks: overdue & meeting_reminder HIGH, task_updated LOW', () => {
    expect(NOTIFICATION_TEMPLATES[NotificationType.TASK_OVERDUE].priority).toBe(NotificationPriority.HIGH)
    expect(NOTIFICATION_TEMPLATES[NotificationType.MEETING_REMINDER].priority).toBe(NotificationPriority.HIGH)
    expect(NOTIFICATION_TEMPLATES[NotificationType.TASK_UPDATED].priority).toBe(NotificationPriority.LOW)
    expect(NOTIFICATION_TEMPLATES[NotificationType.PROJECT_UPDATE].priority).toBe(NotificationPriority.LOW)
  })
  it('content templates contain {{placeholders}} where applicable', () => {
    expect(NOTIFICATION_TEMPLATES[NotificationType.TASK_ASSIGNED].default_content).toContain('{{task_name}}')
    expect(NOTIFICATION_TEMPLATES[NotificationType.USER_MENTION].default_content).toContain('{{user}}')
    // system announcement is a bare placeholder
    expect(NOTIFICATION_TEMPLATES[NotificationType.SYSTEM_ANNOUNCEMENT].default_content).toBe('{{message}}')
  })
})

describe('search-filter runtime configs', () => {
  it('ISSUE_FILTER_CONFIGS: 3 entries with ids status/labels/assignees', () => {
    expect(ISSUE_FILTER_CONFIGS.map(c => c.id)).toEqual(['status', 'labels', 'assignees'])
  })
  it('status filter not multiple + has 3 options; labels/assignees multiple with empty options', () => {
    const [status, labels, assignees] = ISSUE_FILTER_CONFIGS
    expect(status.multiple).toBe(false)
    expect(status.options?.map(o => o.value)).toEqual(['all', 'open', 'closed'])
    expect(labels.multiple).toBe(true); expect(labels.options).toEqual([])
    expect(assignees.multiple).toBe(true); expect(assignees.options).toEqual([])
  })
  it('every filter config has id/type/label', () => {
    for (const c of ISSUE_FILTER_CONFIGS) {
      expect(c.id).toBeTruthy(); expect(c.type).toBeTruthy(); expect(c.label).toBeTruthy()
    }
  })
  it('ISSUE_SORT_CONFIGS: number/created_at/updated_at all desc', () => {
    expect(ISSUE_SORT_CONFIGS.map(c => c.field)).toEqual(['number', 'created_at', 'updated_at'])
    expect(ISSUE_SORT_CONFIGS.every(c => c.direction === 'desc')).toBe(true)
  })
})

describe('browser-extensions guards', () => {
  const asWindow = (o: unknown) => o as Window
  const asNav = (o: unknown) => o as Navigator
  it('hasWebKitAudioContext true when present, false when absent', () => {
    expect(hasWebKitAudioContext(asWindow({ webkitAudioContext: class {} }))).toBe(true)
    expect(hasWebKitAudioContext(asWindow({}))).toBe(false)
  })
  it('hasWebKitAudioContext true via prototype chain (in-operator semantics)', () => {
    const proto = { webkitAudioContext: class {} }
    expect(hasWebKitAudioContext(asWindow(Object.create(proto)))).toBe(true)
  })
  it('hasNavigatorStandalone true/false sides', () => {
    expect(hasNavigatorStandalone(asNav({ standalone: true }))).toBe(true)
    expect(hasNavigatorStandalone(asNav({ standalone: false }))).toBe(true) // key exists, value irrelevant
    expect(hasNavigatorStandalone(asNav({}))).toBe(false)
  })
  it('hasNavigatorConnection true/false sides', () => {
    expect(hasNavigatorConnection(asNav({ connection: { effectiveType: '4g' } }))).toBe(true)
    expect(hasNavigatorConnection(asNav({}))).toBe(false)
  })
  it('guards throw TypeError on null/undefined input (documented, `in` operator requires object)', () => {
    expect(() => hasWebKitAudioContext(asWindow(null))).toThrow(TypeError)
    expect(() => hasNavigatorConnection(asNav(undefined))).toThrow(TypeError)
  })
  it('getAudioContext returns null when neither AudioContext nor webkitAudioContext exists', () => {
    const w = globalThis as unknown as { window?: unknown; AudioContext?: unknown }
    // jsdom/node test env: guard either no-window or no AudioContext class present
    const hasCtor = typeof w.window !== 'undefined' &&
      typeof (w.window as { AudioContext?: unknown; webkitAudioContext?: unknown }).AudioContext === 'function'
    if (!hasCtor) {
      expect(getAudioContext()).toBeNull()
    } else {
      expect(getAudioContext()).not.toBeNull()
    }
  })
})

describe('pure-type modules have no runtime exports (honest skip)', () => {
  it('voice-meeting.ts exports nothing at runtime', () => {
    expect(Object.keys(voiceMeeting)).toHaveLength(0)
  })
  it('performance.ts exports nothing at runtime', () => {
    expect(Object.keys(performanceModule)).toHaveLength(0)
  })
})
