/**
 * T658: ApprovalRepository 弱覆盖补齐
 * - 多审批人：部分批准保持 PENDING、全部批准才终态、一个拒绝即整体拒绝
 * - updateApproverStatus 时间戳/未知审批人/未知审批
 * - list: approverId 过滤、type 数组、priority 排序、updatedAt 排序、page 越界
 * - getStats: 空库零初始化、cancelled/expired 计数、byType/byPriority 全键存在、无已批准时 avgProcessingTime 缺省
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { ApprovalRepository } from '../repository'
import { ApprovalStatus, ApprovalType, ApprovalPriority } from '../types'

function make(statusApprovers: string[] = [], extra: Partial<Parameters<typeof ApprovalRepository.create>[0]> = {}) {
  const req = ApprovalRepository.create(
    { type: ApprovalType.CUSTOM, title: 'T', description: 'D', data: {}, ...extra },
    'req-1',
    'Requester'
  )
  for (const [i, uid] of statusApprovers.entries()) {
    ApprovalRepository.addApprover(req.id, {
      userId: uid, userName: uid, status: ApprovalStatus.PENDING, order: i,
    })
  }
  return req
}

describe('T658 repository 多审批人流转', () => {
  beforeEach(() => ApprovalRepository.clear())

  it('部分批准后仍 PENDING，全部批准后才 APPROVED 并记录最后审批人', () => {
    const req = make(['a1', 'a2'])
    const first = ApprovalRepository.approve(req.id, 'a1', 'A1', '先同意')!
    expect(first.status).toBe(ApprovalStatus.PENDING)
    expect(ApprovalRepository.get(req.id)!.approvers.find(a => a.userId === 'a1')?.approvedAt).toBeDefined()
    const second = ApprovalRepository.approve(req.id, 'a2', 'A2')!
    expect(second.status).toBe(ApprovalStatus.APPROVED)
    expect(second.approvedBy).toBe('a2')
    expect(second.approvedAt).toBeDefined()
  })

  it('任一审批人拒绝 → 整体 REJECTED，保存拒绝人与理由', () => {
    const req = make(['a1', 'a2'])
    ApprovalRepository.approve(req.id, 'a1', 'A1')
    const res = ApprovalRepository.reject(req.id, 'a2', 'A2', '不同意')!
    expect(res.status).toBe(ApprovalStatus.REJECTED)
    expect(res.rejectedBy).toBe('a2')
    expect(res.rejectionReason).toBe('不同意')
    expect(ApprovalRepository.get(req.id)!.approvers.find(a => a.userId === 'a2')?.rejectedAt).toBeDefined()
  })

  it('updateApproverStatus：批准写 approvedAt+comment，拒绝写 rejectedAt；未知审批返回 null', () => {
    const req = make(['a1'])
    const upd = ApprovalRepository.updateApproverStatus(req.id, 'a1', ApprovalStatus.APPROVED, '备注')!
    expect(upd.approvers[0].status).toBe(ApprovalStatus.APPROVED)
    expect(upd.approvers[0].approvedAt).toBeDefined()
    expect(upd.approvers[0].comment).toBe('备注')
    const rej = ApprovalRepository.updateApproverStatus(req.id, 'a1', ApprovalStatus.REJECTED, '不')!
    expect(rej.approvers[0].rejectedAt).toBeDefined()
    expect(ApprovalRepository.updateApproverStatus('missing', 'a1', ApprovalStatus.APPROVED)).toBeNull()
    // 未知审批人：不改任何 approver 状态但不抛错
    const untouched = ApprovalRepository.updateApproverStatus(req.id, 'ghost', ApprovalStatus.APPROVED)!
    expect(untouched.approvers[0].userId).toBe('a1')
  })

  it('approve/reject 对已终态返回 null（仓库层不抛错）', () => {
    const req = make(['a1'])
    ApprovalRepository.approve(req.id, 'a1', 'A1')
    expect(ApprovalRepository.approve(req.id, 'a1', 'A1')).toBeNull()
    expect(ApprovalRepository.reject(req.id, 'a1', 'A1', 'x')).toBeNull()
  })

  it('cancel 保存 metadata.cancelReason 且保留既有 metadata', () => {
    const req = make()
    ApprovalRepository.update(req.id, { metadata: { trace: 't-1' } })
    const res = ApprovalRepository.cancel(req.id, '改主意')!
    expect(res.metadata).toEqual({ trace: 't-1', cancelReason: '改主意' })
    expect(res.status).toBe(ApprovalStatus.CANCELLED)
  })
})

describe('T658 repository list 排序与组合过滤', () => {
  beforeEach(() => ApprovalRepository.clear())

  it('type 数组过滤取并集', () => {
    make([], { type: ApprovalType.PERMISSION_REQUEST })
    make([], { type: ApprovalType.ROLE_CHANGE })
    make([], { type: ApprovalType.CUSTOM })
    const res = ApprovalRepository.list({ type: [ApprovalType.PERMISSION_REQUEST, ApprovalType.CUSTOM] })
    expect(res.total).toBe(2)
    expect(res.items.every(i => [ApprovalType.PERMISSION_REQUEST, ApprovalType.CUSTOM].includes(i.type))).toBe(true)
  })

  it('approverId 过滤匹配任一审批人', () => {
    const a = make(['a1', 'a2'])
    make(['a2'])
    make([])
    const res = ApprovalRepository.list({ approverId: 'a1' })
    expect(res.total).toBe(1)
    expect(res.items[0].id).toBe(a.id)
    expect(ApprovalRepository.list({ approverId: 'nobody' }).total).toBe(0)
  })

  it('按 priority 降序：URGENT > HIGH > MEDIUM > LOW；升序反之', () => {
    make([], { priority: ApprovalPriority.LOW })
    make([], { priority: ApprovalPriority.URGENT })
    make([], { priority: ApprovalPriority.MEDIUM })
    const desc = ApprovalRepository.list({ sortBy: 'priority', sortOrder: 'desc' })
    expect(desc.items.map(i => i.priority)).toEqual([
      ApprovalPriority.URGENT, ApprovalPriority.MEDIUM, ApprovalPriority.LOW,
    ])
    const asc = ApprovalRepository.list({ sortBy: 'priority', sortOrder: 'asc' })
    expect(asc.items.map(i => i.priority)).toEqual([
      ApprovalPriority.LOW, ApprovalPriority.MEDIUM, ApprovalPriority.URGENT,
    ])
  })

  it('按 updatedAt 排序与组合过滤（status+priority）', () => {
    const r1 = make([], { priority: ApprovalPriority.HIGH })
    const r2 = make([], { priority: ApprovalPriority.HIGH })
    // 先给 r1 打上更晚的 updatedAt（update 每次刷新 updatedAt）
    ApprovalRepository.update(r1.id, { title: 'later' })
    const res = ApprovalRepository.list({
      status: ApprovalStatus.PENDING, priority: ApprovalPriority.HIGH,
      sortBy: 'updatedAt', sortOrder: 'desc',
    })
    expect(res.total).toBe(2)
    expect(res.items[0].id).toBe(r1.id)
    expect(res.items[1].id).toBe(r2.id)
  })

  it('page 越界返回空 items 但保留 total/totalPages', () => {
    make()
    const res = ApprovalRepository.list({ page: 99, pageSize: 20 })
    expect(res.items).toHaveLength(0)
    expect(res.total).toBe(1)
    expect(res.totalPages).toBe(1)
  })
})

describe('T658 repository getStats 边界', () => {
  beforeEach(() => ApprovalRepository.clear())

  it('空库：全部计数为 0，byType/byPriority 预置全部键，avgProcessingTime 缺省', () => {
    const stats = ApprovalRepository.getStats()
    expect(stats.total).toBe(0)
    expect(stats.pending).toBe(0)
    expect(stats.approved).toBe(0)
    expect(stats.cancelled).toBe(0)
    expect(stats.expired).toBe(0)
    expect(stats.avgProcessingTime).toBeUndefined()
    expect(Object.keys(stats.byType)).toHaveLength(Object.values(ApprovalType).length)
    expect(Object.keys(stats.byPriority)).toHaveLength(Object.values(ApprovalPriority).length)
    expect(Object.values(stats.byType).every(v => v === 0)).toBe(true)
  })

  it('cancelled/expired 计数与 byPriority 按优先级分组', () => {
    const a = make([], { priority: ApprovalPriority.HIGH })
    const b = make([], { priority: ApprovalPriority.HIGH })
    const c = make([], { priority: ApprovalPriority.LOW })
    ApprovalRepository.cancel(a.id)
    ApprovalRepository.update(b.id, { status: ApprovalStatus.EXPIRED })
    ApprovalRepository.update(c.id, { status: ApprovalStatus.APPROVED, approvedAt: new Date().toISOString() })
    const stats = ApprovalRepository.getStats()
    expect(stats.cancelled).toBe(1)
    expect(stats.expired).toBe(1)
    expect(stats.approved).toBe(1)
    expect(stats.byPriority[ApprovalPriority.HIGH]).toBe(2)
    expect(stats.byPriority[ApprovalPriority.LOW]).toBe(1)
    expect(stats.byType[ApprovalType.CUSTOM]).toBe(3)
  })

  it('clear 后 id 计数器重置，统计归零', () => {
    make()
    ApprovalRepository.clear()
    expect(ApprovalRepository.getStats().total).toBe(0)
    const again = make()
    expect(again.id).toMatch(/-1$/)
  })
})
