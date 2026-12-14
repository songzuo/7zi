/**
 * T1139 — permission-migration.ts 直测
 *
 * 目标：`src/lib/auth/permission-migration.ts`（182 行，旧字符串权限 ↔ 新枚举权限的桥）。
 * 本文件**只锁当前真实行为**（含怪癖），不改生产源码。
 *
 * 覆盖重点（均为实测结论，非推测）：
 *  - LEGACY_TO_NEW_PERMISSIONS 共 40 条；NEW_TO_LEGACY_PERMISSIONS 只有 36 条
 *    （9 个新枚举值没有旧格式对应：user:update / user:manage:role / team:read /
 *      team:create / team:update / team:delete / team:add:member /
 *      team:remove:member / system:read）
 *  - 反向映射「优先 action:resource 格式」的判定规则有个**特例黑名单**：
 *    team:/task:/system:/logs:/reports: 开头的旧串**不参与**抢占，
 *    于是 access:reports / access:logs / manage:team / manage:system 胜出，
 *    而 task:batch / task:assign / settings:manage 等因为只有一个旧串而保留自身
 *  - isLegacyPermissionFormat 是一张**动作白名单**，与真实映射表并不一致：
 *    'reports:view' / 'logs:read' / 'system:manage' 这些「已经是新格式」的串
 *    反而被判成 legacy（因为 reports/logs/system 在白名单里）
 *  - permissionsAreEquivalent 对**两个都无法识别**的串返回 true（undefined === undefined）
 *  - 映射表是普通对象字面量，原型链上的 toString/constructor 等键会「泄漏」成函数
 */

import { describe, it, expect } from 'vitest'
import { Permission } from '@/lib/permissions/types'
import {
  LEGACY_TO_NEW_PERMISSIONS,
  NEW_TO_LEGACY_PERMISSIONS,
  convertLegacyPermissions,
  convertPermissionsToLegacy,
  normalizePermissions,
  isLegacyPermissionFormat,
  permissionsAreEquivalent,
  mergePermissions,
} from '../permission-migration'

describe('T1139 permission-migration', () => {
  describe('映射表常量', () => {
    it('LEGACY_TO_NEW_PERMISSIONS 有 40 条且每条都指向合法 Permission 枚举', () => {
      // 锁定：映射表规模固定，新增旧权限需同步改这里
      const entries = Object.entries(LEGACY_TO_NEW_PERMISSIONS)
      expect(entries).toHaveLength(40)

      const validValues = Object.values(Permission)
      for (const [, mapped] of entries) {
        expect(validValues).toContain(mapped)
      }
    })

    it('NEW_TO_LEGACY_PERMISSIONS 只有 36 条（9 个新枚举没有旧格式对应）', () => {
      // 锁定：反向映射**不完整** —— 新增枚举不会自动有旧串
      expect(Object.keys(NEW_TO_LEGACY_PERMISSIONS)).toHaveLength(36)

      const missing = Object.values(Permission).filter(
        value => !(value in NEW_TO_LEGACY_PERMISSIONS)
      )
      expect(missing).toEqual([
        'user:update',
        'user:manage:role',
        'team:read',
        'team:create',
        'team:update',
        'team:delete',
        'team:add:member',
        'team:remove:member',
        'system:read',
      ])
    })

    it('反向映射在多候选时优先 action:resource 格式（access:reports 胜过 reports:view）', () => {
      // 锁定：REPORTS_VIEW 的旧串选中 access:reports 而不是 reports:view
      expect(NEW_TO_LEGACY_PERMISSIONS[Permission.REPORTS_VIEW]).toBe('access:reports')
      expect(NEW_TO_LEGACY_PERMISSIONS[Permission.LOGS_READ]).toBe('access:logs')
      expect(NEW_TO_LEGACY_PERMISSIONS[Permission.TEAM_MANAGE]).toBe('manage:team')
      expect(NEW_TO_LEGACY_PERMISSIONS[Permission.SYSTEM_MANAGE]).toBe('manage:system')
      expect(NEW_TO_LEGACY_PERMISSIONS[Permission.USER_READ]).toBe('read:profile')
    })

    it('反向映射里 team:/task:/system:/logs:/reports: 开头的旧串不参与抢占', () => {
      // 锁定：这些前缀被硬编码排除在「抢占」之外，保留第一个命中的旧串
      expect(NEW_TO_LEGACY_PERMISSIONS[Permission.TASK_BATCH]).toBe('task:batch')
      expect(NEW_TO_LEGACY_PERMISSIONS[Permission.TASK_ASSIGN]).toBe('task:assign')
      expect(NEW_TO_LEGACY_PERMISSIONS[Permission.SETTINGS_MANAGE]).toBe('settings:manage')
      expect(NEW_TO_LEGACY_PERMISSIONS[Permission.APPROVAL_MANAGE]).toBe('approval:manage')
      expect(NEW_TO_LEGACY_PERMISSIONS[Permission.AGENT_MANAGE]).toBe('agent:manage')
      expect(NEW_TO_LEGACY_PERMISSIONS[Permission.WALLET_TRANSFER]).toBe('wallet:transfer')
    })
  })

  describe('convertLegacyPermissions', () => {
    it('convertLegacyPermissions 过滤掉未映射的旧串', async () => {
      // 锁定：未命中的键被 filter 掉，不抛错
      const result = convertLegacyPermissions(['read:tasks', 'unknown:permission', 'write:tasks'])
      expect(result).toEqual([Permission.TASK_READ, Permission.TASK_CREATE])
    })

    it('convertLegacyPermissions 保留重复项（不做去重）', async () => {
      // 锁定：map+filter 不去重，重复旧串会产出重复枚举
      const result = convertLegacyPermissions(['read:tasks', 'read:tasks'])
      expect(result).toEqual([Permission.TASK_READ, Permission.TASK_READ])
    })

    it('convertLegacyPermissions 对空数组返回空数组', async () => {
      // 锁定：空输入不抛错
      expect(convertLegacyPermissions([])).toEqual([])
    })

    it('convertLegacyPermissions 支持两种同义旧串（manage:team 与 team:manage）', async () => {
      // 锁定：两条旧串都指向 TEAM_MANAGE
      expect(convertLegacyPermissions(['manage:team'])).toEqual([Permission.TEAM_MANAGE])
      expect(convertLegacyPermissions(['team:manage'])).toEqual([Permission.TEAM_MANAGE])
    })

    it('convertLegacyPermissions 会把原型链上的 toString 当成合法映射取出来', async () => {
      // 锁定：怪癖 —— 映射表是普通对象字面量，`LEGACY_TO_NEW_PERMISSIONS['toString']`
      //       命中 Object.prototype.toString（函数，非 undefined）→ 不被 filter 掉，
      //       最终结果数组里混进一个**函数**而不是 Permission 枚举
      const result = convertLegacyPermissions(['toString'])
      expect(result).toHaveLength(1)
      expect(typeof result[0]).toBe('function')
    })
  })

  describe('convertPermissionsToLegacy', () => {
    it('convertPermissionsToLegacy 过滤掉没有旧格式对应的新枚举', async () => {
      // 锁定：反向映射缺 9 个枚举 → 转换后这些权限**被静默丢弃**
      expect(convertPermissionsToLegacy([Permission.USER_UPDATE])).toEqual([])
      expect(convertPermissionsToLegacy([Permission.TEAM_READ])).toEqual([])
      expect(convertPermissionsToLegacy([Permission.SYSTEM_READ])).toEqual([])
    })

    it('convertPermissionsToLegacy 对有旧格式的枚举给出首选旧串', async () => {
      // 锁定：输出走的是反向映射表的首选旧串
      expect(convertPermissionsToLegacy([Permission.TEAM_MANAGE])).toEqual(['manage:team'])
      expect(convertPermissionsToLegacy([Permission.REPORTS_VIEW])).toEqual(['access:reports'])
      expect(convertPermissionsToLegacy([Permission.LOGS_READ])).toEqual(['access:logs'])
      expect(convertPermissionsToLegacy([Permission.SYSTEM_MANAGE])).toEqual(['manage:system'])
      expect(convertPermissionsToLegacy([Permission.USER_READ])).toEqual(['read:profile'])
    })

    it('convertPermissionsToLegacy 用「枚举值本身」当键查表（reports:view 就是 REPORTS_VIEW）', async () => {
      // 锁定：反向映射的键是 Permission 枚举值，而 REPORTS_VIEW 的枚举值字面量
      //       恰好就是 'reports:view' → 查得到 → 输出首选旧串 access:reports
      expect(Permission.REPORTS_VIEW).toBe('reports:view')
      expect(convertPermissionsToLegacy(['reports:view' as Permission])).toEqual([
        'access:reports',
      ])
      // 而 'access:reports' 只是旧串、不是枚举值 → 查不到 → 被过滤掉
      expect(convertPermissionsToLegacy(['access:reports' as Permission])).toEqual([])
      expect(convertPermissionsToLegacy(['read:tasks' as Permission])).toEqual([])
    })
  })

  describe('normalizePermissions', () => {
    it('normalizePermissions 混排旧串与新枚举时统一成新枚举', async () => {
      // 锁定：混合输入被逐个归一
      expect(
        normalizePermissions(['read:tasks', Permission.TASK_CREATE, 'manage:team'])
      ).toEqual([Permission.TASK_READ, Permission.TASK_CREATE, Permission.TEAM_MANAGE])
    })

    it('normalizePermissions 识别「本身已是 Permission 枚举值」的字符串', async () => {
      // 锁定：'task:read' 不在旧映射表里，但它是合法枚举值 → 原样保留
      expect(normalizePermissions(['task:read'])).toEqual([Permission.TASK_READ])
      expect(normalizePermissions(['reports:view'])).toEqual([Permission.REPORTS_VIEW])
      expect(normalizePermissions(['team:manage'])).toEqual([Permission.TEAM_MANAGE])
    })

    it('normalizePermissions 对完全无法识别的串直接丢弃', async () => {
      // 锁定：既不在旧表也不是枚举值 → 不 push
      expect(normalizePermissions(['nope:nope'])).toEqual([])
    })

    it('normalizePermissions 不去重（重复输入保留重复项）', async () => {
      // 锁定：归一 ≠ 去重，去重是 mergePermissions 的职责
      expect(normalizePermissions(['read:tasks', Permission.TASK_READ])).toEqual([
        Permission.TASK_READ,
        Permission.TASK_READ,
      ])
    })

    it('normalizePermissions 对原型链上的 constructor 也会「命中」', async () => {
      // 锁定：怪癖 —— 与 convertLegacyPermissions 同源，映射表未做 hasOwnProperty 校验
      const result = normalizePermissions(['constructor'])
      expect(result).toHaveLength(1)
      expect(typeof result[0]).toBe('function')
    })
  })

  describe('isLegacyPermissionFormat', () => {
    it('isLegacyPermissionFormat 按动作白名单判定 legacy 格式', async () => {
      // 锁定：判定依据是「冒号左边是否在白名单里」，不是查映射表
      expect(isLegacyPermissionFormat('read:tasks')).toBe(true)
      expect(isLegacyPermissionFormat('manage:team')).toBe(true)
      expect(isLegacyPermissionFormat('write:users')).toBe(true)
      expect(isLegacyPermissionFormat('delete:users')).toBe(true)
      expect(isLegacyPermissionFormat('update:tasks')).toBe(true)
      expect(isLegacyPermissionFormat('create:project')).toBe(true)
      expect(isLegacyPermissionFormat('access:reports')).toBe(true)
      expect(isLegacyPermissionFormat('approval:read')).toBe(true)
      expect(isLegacyPermissionFormat('settings:read')).toBe(true)
      expect(isLegacyPermissionFormat('agent:read')).toBe(true)
      expect(isLegacyPermissionFormat('wallet:read')).toBe(true)
    })

    it('isLegacyPermissionFormat 对没有冒号的串返回 false', async () => {
      // 锁定：不含 ':' 直接判非 legacy
      expect(isLegacyPermissionFormat('readtasks')).toBe(false)
      expect(isLegacyPermissionFormat('')).toBe(false)
    })

    it('isLegacyPermissionFormat 把若干「已是新格式」的串误判为 legacy', async () => {
      // 锁定：怪癖 —— 白名单里含 reports/logs/system/task 等「资源名」，
      //       所以 'reports:view' / 'logs:read' / 'system:manage' 被判成 legacy
      expect(isLegacyPermissionFormat('reports:view')).toBe(true)
      expect(isLegacyPermissionFormat('logs:read')).toBe(true)
      expect(isLegacyPermissionFormat('system:manage')).toBe(true)
      // 反过来 team:/user: 前缀不在白名单 → 判为非 legacy
      expect(isLegacyPermissionFormat('team:manage')).toBe(false)
      expect(isLegacyPermissionFormat('user:read')).toBe(false)
      // 'approve' 不在白名单里（白名单是 approval）
      expect(isLegacyPermissionFormat('approve:approval')).toBe(false)
    })
  })

  describe('permissionsAreEquivalent', () => {
    it('permissionsAreEquivalent 能识别旧串与新枚举的等价关系', async () => {
      // 锁定：两边都先归一再比较
      expect(permissionsAreEquivalent('read:tasks', Permission.TASK_READ)).toBe(true)
      expect(permissionsAreEquivalent(Permission.TASK_CREATE, 'write:tasks')).toBe(true)
      expect(permissionsAreEquivalent('manage:team', 'team:manage')).toBe(true)
    })

    it('permissionsAreEquivalent 对两个都无法识别的串返回 true（undefined === undefined）', async () => {
      // 锁定：怪癖 —— 归一失败时两边都是 undefined，=== 判定为「等价」
      expect(permissionsAreEquivalent('bogus:a', 'bogus:b')).toBe(true)
      expect(permissionsAreEquivalent('nope:nope', 'other:nope')).toBe(true)
    })

    it('permissionsAreEquivalent 对「无法识别 vs 可识别」返回 false', async () => {
      // 锁定：只有一边 undefined 时不相等
      expect(permissionsAreEquivalent('bogus:a', 'task:read')).toBe(false)
      expect(permissionsAreEquivalent('read:tasks', Permission.TASK_CREATE)).toBe(false)
    })
  })

  describe('mergePermissions', () => {
    it('mergePermissions 合并旧串与新权限并按首次出现顺序去重', async () => {
      // 锁定：Set 去重，顺序 = 旧串归一结果在前 + 新权限在后
      const result = mergePermissions(['read:tasks', 'write:tasks'], [Permission.TASK_UPDATE])
      expect(result).toEqual([Permission.TASK_READ, Permission.TASK_CREATE, Permission.TASK_UPDATE])
    })

    it('mergePermissions 跨格式去重（旧串与等值新枚举合并成一项）', async () => {
      // 锁定：'read:tasks' 归一后就是 task:read，与新枚举同值 → 只剩一项
      const result = mergePermissions(['read:tasks'], [Permission.TASK_READ])
      expect(result).toEqual([Permission.TASK_READ])
    })

    it('mergePermissions 默认参数为空数组，返回空数组', async () => {
      // 锁定：两参都有默认值，可无参调用
      expect(mergePermissions()).toEqual([])
    })

    it('mergePermissions 丢弃无法识别的旧串', async () => {
      // 锁定：内部走 convertLegacyPermissions，未命中的直接没了
      expect(mergePermissions(['read:tasks', 'unknown:x'])).toEqual([Permission.TASK_READ])
    })

    it('mergePermissions 保留同义旧串折叠后的一枚 TEAM_MANAGE', async () => {
      // 锁定：'manage:team' 与 'team:manage' 归一到同一枚举 → 合并成一项
      const result = mergePermissions(['manage:team', 'team:manage'], [Permission.TEAM_MANAGE])
      expect(result).toEqual([Permission.TEAM_MANAGE])
    })
  })
})
