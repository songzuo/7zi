/**
 * owner/repo 解析契约回归测试
 *
 * 核心契约：严格区分「未传参」与「传了非法值」
 * - 未传 → 回退默认值（songzhuo / openclaw-workspace，或 env 覆盖）
 * - 传了但非法（空串 / 非法字符 / `.` / `..`）→ 必须拒绝（null），
 *   绝不能静默回退到默认值。
 */

import { describe, it, expect, afterEach } from 'vitest'
import { resolveOwnerRepo } from '@/lib/api/issues-write'

function parse(query: string): URLSearchParams {
  return new URLSearchParams(query)
}

describe('resolveOwnerRepo 契约', () => {
  const originalOwner = process.env.NEXT_PUBLIC_GITHUB_OWNER
  const originalRepo = process.env.NEXT_PUBLIC_GITHUB_REPO

  afterEach(() => {
    if (originalOwner === undefined) delete process.env.NEXT_PUBLIC_GITHUB_OWNER
    else process.env.NEXT_PUBLIC_GITHUB_OWNER = originalOwner
    if (originalRepo === undefined) delete process.env.NEXT_PUBLIC_GITHUB_REPO
    else process.env.NEXT_PUBLIC_GITHUB_REPO = originalRepo
  })

  it('未传任何参数时应回退到默认值', () => {
    delete process.env.NEXT_PUBLIC_GITHUB_OWNER
    delete process.env.NEXT_PUBLIC_GITHUB_REPO

    const result = resolveOwnerRepo(parse(''))

    expect(result).not.toBeNull()
    expect(result?.owner).toBe('songzhuo')
    expect(result?.repo).toBe('openclaw-workspace')
  })

  it('未传参数时应采用 env 覆盖的默认值', () => {
    process.env.NEXT_PUBLIC_GITHUB_OWNER = 'custom-owner'
    process.env.NEXT_PUBLIC_GITHUB_REPO = 'custom-repo'

    const result = resolveOwnerRepo(parse(''))

    expect(result?.owner).toBe('custom-owner')
    expect(result?.repo).toBe('custom-repo')
  })

  it('owner 为空串时应拒绝，不得回退默认值', () => {
    const result = resolveOwnerRepo(parse('owner='))

    expect(result).toBeNull()
  })

  it('repo 为空串时应拒绝，不得回退默认值', () => {
    const result = resolveOwnerRepo(parse('repo='))

    expect(result).toBeNull()
  })

  it('owner/repo 同时为空串时应拒绝', () => {
    const result = resolveOwnerRepo(parse('owner=&repo='))

    expect(result).toBeNull()
  })

  it('owner 含斜杠（路径穿越尝试）时应拒绝', () => {
    expect(resolveOwnerRepo(parse('owner=bad%2Fowner'))).toBeNull()
  })

  it('owner 含空格时应拒绝', () => {
    expect(resolveOwnerRepo(parse('owner=%20'))).toBeNull()
  })

  it('owner 以连字符开头时应拒绝', () => {
    expect(resolveOwnerRepo(parse('owner=-lead'))).toBeNull()
  })

  it('repo 含空格时应拒绝', () => {
    expect(resolveOwnerRepo(parse('repo=my%20repo'))).toBeNull()
  })

  it('repo 为 "." 或 ".." 时应拒绝', () => {
    expect(resolveOwnerRepo(parse('repo=.'))).toBeNull()
    expect(resolveOwnerRepo(parse('repo=..'))).toBeNull()
    expect(resolveOwnerRepo(parse('owner=o&repo=..'))).toBeNull()
  })

  it('owner 含下划线（GitHub 不允许）时应拒绝', () => {
    expect(resolveOwnerRepo(parse('owner=bad_owner'))).toBeNull()
  })

  it('合法 owner/repo 应被接受', () => {
    const result = resolveOwnerRepo(parse('owner=my-org&repo=my.repo_1-x'))

    expect(result?.owner).toBe('my-org')
    expect(result?.repo).toBe('my.repo_1-x')
  })

  it('只传 owner 时，repo 应回退默认值且 owner 用传入值', () => {
    delete process.env.NEXT_PUBLIC_GITHUB_OWNER
    delete process.env.NEXT_PUBLIC_GITHUB_REPO

    const result = resolveOwnerRepo(parse('owner=my-org'))

    expect(result?.owner).toBe('my-org')
    expect(result?.repo).toBe('openclaw-workspace')
  })

  it('只传 repo 时，owner 应回退默认值且 repo 用传入值', () => {
    delete process.env.NEXT_PUBLIC_GITHUB_OWNER
    delete process.env.NEXT_PUBLIC_GITHUB_REPO

    const result = resolveOwnerRepo(parse('repo=my-repo'))

    expect(result?.owner).toBe('songzhuo')
    expect(result?.repo).toBe('my-repo')
  })
})
