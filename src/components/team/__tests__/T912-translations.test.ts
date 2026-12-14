import { describe, it, expect, vi } from 'vitest'
import { getTeamMemberTranslations, getCollaborationTranslations, type GetTranslationsFunction } from '../translations'
import type { TeamMember, CollaborationItem } from '../types'

const member = { key: 'alice' } as unknown as TeamMember
const item = { key: 'design' } as unknown as CollaborationItem

/** 真实契约：getTranslations 解析出的是「可调用 + raw」的字典对象，而非取配置的函数 */
type TranslationDictLike = ((key: string) => string) & { raw: (key: string) => unknown }

function dict(map: Record<string, unknown>): TranslationDictLike {
  const callable = ((key: string) => map[key] as string) as TranslationDictLike
  callable.raw = (k: string) => map[k]
  return callable
}
const makeDict = (map: Record<string, unknown>) => dict(map)

describe('T912 getTeamMemberTranslations', () => {
  it('returns name/role/description/skills from dict', async () => {
    const gt = vi.fn<GetTranslationsFunction>(async () => makeDict({ 'alice.name': 'Alice', 'alice.role': 'Dev', 'alice.description': 'desc', 'alice.skills': ['ts', 'react'] }))
    const r = await getTeamMemberTranslations(member, gt, 'en')
    expect(r).toEqual({ name: 'Alice', role: 'Dev', description: 'desc', skills: ['ts', 'react'] })
  })
  it('calls getTranslations with namespace team.members and locale', async () => {
    const gt = vi.fn<GetTranslationsFunction>(async () => makeDict({}))
    await getTeamMemberTranslations(member, gt, 'zh')
    expect(gt).toHaveBeenCalledWith({ locale: 'zh', namespace: 'team.members' })
  })
  it('missing skills raw -> [] fallback', async () => {
    const gt: GetTranslationsFunction = async () => makeDict({ 'alice.name': 'A' })
    const r = await getTeamMemberTranslations(member, gt, 'en')
    expect(r.skills).toEqual([])
  })
  it('null skills raw -> [] fallback (?? quirk invalid)', async () => {
    const gt: GetTranslationsFunction = async () => makeDict({ 'alice.skills': null })
    const r = await getTeamMemberTranslations(member, gt, 'en')
    expect(r.skills).toEqual([])
  })
  it('empty-string skills raw kept (not fallback)', async () => {
    const gt: GetTranslationsFunction = async () => makeDict({ 'alice.skills': '' })
    const r = await getTeamMemberTranslations(member, gt, 'en')
    expect(r.skills).toBe('')
  })
  it('missing name -> undefined (no fallback quirk)', async () => {
    const gt: GetTranslationsFunction = async () => makeDict({})
    const r = await getTeamMemberTranslations(member, gt, 'en')
    expect(r.name).toBeUndefined()
  })
  it('locale passed through verbatim', async () => {
    const gt = vi.fn<GetTranslationsFunction>(async () => makeDict({}))
    await getTeamMemberTranslations(member, gt, 'fr-CA')
    expect(gt).toHaveBeenCalledWith(expect.objectContaining({ locale: 'fr-CA' }))
  })
  it('different member key changes lookup keys', async () => {
    const calls: string[] = []
    const d = ((k: string) => { calls.push(k); return k }) as unknown as ((k: string) => string) & { raw: (k: string) => unknown }
    d.raw = (k: string) => { calls.push(k); return [] }
    const gt: GetTranslationsFunction = async () => d
    await getTeamMemberTranslations({ key: 'bob' } as unknown as TeamMember, gt, 'en')
    expect(calls).toContain('bob.name'); expect(calls).toContain('bob.skills')
  })
  it('getTranslations rejection propagates', async () => {
    const gt: GetTranslationsFunction = async (): Promise<never> => { throw new Error('i18n down') }
    await expect(getTeamMemberTranslations(member, gt, 'en')).rejects.toThrow('i18n down')
  })
})

describe('T912 getCollaborationTranslations', () => {
  it('returns title/description', async () => {
    const gt: GetTranslationsFunction = async () => makeDict({ 'collaboration.items.design.title': 'Design', 'collaboration.items.design.description': 'D' })
    const r = await getCollaborationTranslations(item, gt, 'en')
    expect(r).toEqual({ title: 'Design', description: 'D' })
  })
  it('calls with namespace team (not team.collaboration quirk)', async () => {
    const gt = vi.fn<GetTranslationsFunction>(async () => makeDict({}))
    await getCollaborationTranslations(item, gt, 'de')
    expect(gt).toHaveBeenCalledWith({ locale: 'de', namespace: 'team' })
  })
  it('missing keys -> undefined fields', async () => {
    const gt: GetTranslationsFunction = async () => makeDict({})
    const r = await getCollaborationTranslations(item, gt, 'en')
    expect(r.title).toBeUndefined(); expect(r.description).toBeUndefined()
  })
  it('numeric dict values pass through as-is', async () => {
    const gt: GetTranslationsFunction = async () => makeDict({ 'collaboration.items.design.title': 42 })
    const r = await getCollaborationTranslations(item, gt, 'en')
    expect(r.title).toBe(42 as never)
  })
  it('rejection propagates', async () => {
    const gt: GetTranslationsFunction = async (): Promise<never> => { throw new Error('nope') }
    await expect(getCollaborationTranslations(item, gt, 'en')).rejects.toThrow('nope')
  })
  it('empty-string values preserved', async () => {
    const gt: GetTranslationsFunction = async () => makeDict({ 'collaboration.items.design.title': '', 'collaboration.items.design.description': '' })
    const r = await getCollaborationTranslations(item, gt, 'en')
    expect(r.title).toBe(''); expect(r.description).toBe('')
  })
  it('does not call raw for collaboration', async () => {
    const raw = vi.fn(() => 'x')
    const d = ((k: string) => k) as unknown as ((k: string) => string) & { raw: typeof raw }
    d.raw = raw
    await getCollaborationTranslations(item, async () => d, 'en')
    expect(raw).not.toHaveBeenCalled()
  })
})
