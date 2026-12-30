/**
 * 权限类型定义 — 规范单元测试（R355-B）
 *
 * 被测实现：`src/lib/permissions/types.ts`（生产代码零改动）。
 *
 * 覆盖：ResourceType / ActionType 两个枚举的**逐成员**取值断言。
 * 枚举成员值是权限 id 拼接（`${resourceType}:${action}`）与
 * `isValidPermission()` 校验的基准，一旦漂移会静默改变权限语义，
 * 因此逐条硬断言而非快照。
 */

import { describe, it, expect } from 'vitest'
import { ResourceType, ActionType } from '../types'

describe('ResourceType 枚举', () => {
  it('成员数量与成员名固定', () => {
    expect(Object.keys(ResourceType)).toEqual([
      'USER',
      'USER_PROFILE',
      'TEAM',
      'TEAM_MEMBER',
      'TEAM_INVITATION',
      'PROJECT',
      'PROJECT_TASK',
      'PROJECT_MILESTONE',
      'DATA',
      'DATA_EXPORT',
      'SYSTEM',
      'SYSTEM_CONFIG',
      'SYSTEM_LOG',
      'MCP_SERVER',
      'MCP_TOOL',
      'MCP_RESOURCE',
      'WALLET',
      'WALLET_TRANSACTION',
    ])
  })

  it('用户相关成员取值', () => {
    expect(ResourceType.USER).toBe('user')
    expect(ResourceType.USER_PROFILE).toBe('user_profile')
  })

  it('团队相关成员取值', () => {
    expect(ResourceType.TEAM).toBe('team')
    expect(ResourceType.TEAM_MEMBER).toBe('team_member')
    expect(ResourceType.TEAM_INVITATION).toBe('team_invitation')
  })

  it('项目相关成员取值', () => {
    expect(ResourceType.PROJECT).toBe('project')
    expect(ResourceType.PROJECT_TASK).toBe('project_task')
    expect(ResourceType.PROJECT_MILESTONE).toBe('project_milestone')
  })

  it('数据相关成员取值', () => {
    expect(ResourceType.DATA).toBe('data')
    expect(ResourceType.DATA_EXPORT).toBe('data_export')
  })

  it('系统相关成员取值', () => {
    expect(ResourceType.SYSTEM).toBe('system')
    expect(ResourceType.SYSTEM_CONFIG).toBe('system_config')
    expect(ResourceType.SYSTEM_LOG).toBe('system_log')
  })

  it('MCP 相关成员取值', () => {
    expect(ResourceType.MCP_SERVER).toBe('mcp_server')
    expect(ResourceType.MCP_TOOL).toBe('mcp_tool')
    expect(ResourceType.MCP_RESOURCE).toBe('mcp_resource')
  })

  it('钱包相关成员取值', () => {
    expect(ResourceType.WALLET).toBe('wallet')
    expect(ResourceType.WALLET_TRANSACTION).toBe('wallet_transaction')
  })

  it('取值无重复（字符串枚举，不存在反向映射）', () => {
    const values = Object.values(ResourceType)
    expect(new Set(values).size).toBe(values.length)
    // 字符串枚举只做正向映射：ResourceType['user'] 为 undefined
    expect((ResourceType as unknown as Record<string, string>)['user']).toBeUndefined()
  })
})

describe('ActionType 枚举', () => {
  it('成员数量与成员名固定', () => {
    expect(Object.keys(ActionType)).toEqual([
      'CREATE',
      'READ',
      'UPDATE',
      'DELETE',
      'LIST',
      'EXECUTE',
      'EXPORT',
      'IMPORT',
      'MANAGE',
    ])
  })

  it('各成员取值', () => {
    expect(ActionType.CREATE).toBe('create')
    expect(ActionType.READ).toBe('read')
    expect(ActionType.UPDATE).toBe('update')
    expect(ActionType.DELETE).toBe('delete')
    expect(ActionType.LIST).toBe('list')
    expect(ActionType.EXECUTE).toBe('execute')
    expect(ActionType.EXPORT).toBe('export')
    expect(ActionType.IMPORT).toBe('import')
    expect(ActionType.MANAGE).toBe('manage')
  })

  it('取值无重复（字符串枚举，不存在反向映射）', () => {
    const values = Object.values(ActionType)
    expect(new Set(values).size).toBe(values.length)
    expect((ActionType as unknown as Record<string, string>)['read']).toBeUndefined()
  })

  it('MANAGE 注释语义：包含所有操作，但枚举层面仍是独立取值', () => {
    // 「包含所有操作」是业务语义而非枚举结构，MANAGE 不等于其它任一 action
    expect(ActionType.MANAGE).not.toBe(ActionType.CREATE)
    expect(ActionType.MANAGE).not.toBe(ActionType.READ)
    expect(ActionType.MANAGE).not.toBe(ActionType.DELETE)
  })
})
