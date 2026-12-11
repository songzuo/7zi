/**
 * T891 — isValidCron 边界直测
 *
 * 背景：7zi-frontend/src/lib/automation/automation-engine.ts 的 RuleValidator.isValidCron
 * 原实现各字段正则互不统一，分钟字段不支持步长语法（星号-斜杠-N），
 * 导致「每 5 分钟」这类最常见的调度被误判为无效（生产功能缺陷）。
 *
 * 本测试锁定修正后的字段语义：通配、单值、区间、步长、逗号列表，
 * 并对越界值、非法步长、倒序区间给出 false。
 */
import { describe, it, expect } from 'vitest'
import { RuleValidator } from '@/lib/automation/automation-engine'

describe('T891 RuleValidator.isValidCron', () => {
  it('接受常见调度（含 */N 步长）', () => {
    expect(RuleValidator.isValidCron('*/5 * * * *')).toBe(true)
    expect(RuleValidator.isValidCron('0 9 * * 1-5')).toBe(true)
    expect(RuleValidator.isValidCron('0 0 1 1 0')).toBe(true)
    expect(RuleValidator.isValidCron('* * * * *')).toBe(true)
    expect(RuleValidator.isValidCron('0 0 * * *')).toBe(true)
  })

  it('接受区间与步长组合', () => {
    expect(RuleValidator.isValidCron('0-30/5 * * * *')).toBe(true)
    expect(RuleValidator.isValidCron('0 9-17 * * *')).toBe(true)
    expect(RuleValidator.isValidCron('0 0 1,15 * *')).toBe(true)
    expect(RuleValidator.isValidCron('0 0 * * 1,3,5')).toBe(true)
  })

  it('拒绝字段数不对的表达式', () => {
    expect(RuleValidator.isValidCron('')).toBe(false)
    expect(RuleValidator.isValidCron('* * * *')).toBe(false)
    expect(RuleValidator.isValidCron('* * * * * * *')).toBe(false)
  })

  it('拒绝越界值', () => {
    expect(RuleValidator.isValidCron('60 * * * *')).toBe(false)
    expect(RuleValidator.isValidCron('* 24 * * *')).toBe(false)
    expect(RuleValidator.isValidCron('* * 32 * *')).toBe(false)
    expect(RuleValidator.isValidCron('* * * 13 *')).toBe(false)
    expect(RuleValidator.isValidCron('* * * * 8')).toBe(false)
  })

  it('拒绝非法步长与倒序区间', () => {
    expect(RuleValidator.isValidCron('*/0 * * * *')).toBe(false)
    expect(RuleValidator.isValidCron('*/x * * * *')).toBe(false)
    expect(RuleValidator.isValidCron('10-5 * * * *')).toBe(false)
    expect(RuleValidator.isValidCron('*/5/*2 * * * *')).toBe(false)
  })

  it('拒绝非数字与空段', () => {
    expect(RuleValidator.isValidCron('a * * * *')).toBe(false)
    expect(RuleValidator.isValidCron('1,,2 * * * *')).toBe(false)
    expect(RuleValidator.isValidCron('1-2-3 * * * *')).toBe(false)
  })
})
