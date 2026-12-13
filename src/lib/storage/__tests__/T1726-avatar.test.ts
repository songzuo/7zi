/**
 * T1726 — src/lib/storage/avatar.ts 孤立测试
 *
 * 目标模块此前无任何测试导入（全仓测试文件精确解析确认）。
 * 纯校验函数（类型/大小）+ 可用真实临时目录验证的 save/deleteAvatarFile，
 * 不 mock fs：UPLOAD_DIR / MAX_FILE_SIZE 在模块加载时从 env 读取，
 * 故每次用例都用 vi.resetModules() + 动态 import 控制 env。
 */
import { describe, it, expect, beforeEach, afterEach, afterAll } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

const ENV_KEYS = ['AVATAR_UPLOAD_DIR', 'AVATAR_MAX_FILE_SIZE'] as const
const ORIGINAL_ENV: Record<string, string | undefined> = Object.fromEntries(
  ENV_KEYS.map((k) => [k, process.env[k]])
)

type AvatarModule = typeof import('../avatar')

/** 以受控 env 重新加载被测模块（UPLOAD_DIR/MAX 在加载时求值，必须重载） */
async function loadAvatar(
  env: Partial<Record<(typeof ENV_KEYS)[number], string>> = {}
): Promise<AvatarModule> {
  const { vi } = await import('vitest')
  vi.resetModules()
  for (const key of ENV_KEYS) {
    if (env[key] === undefined) delete process.env[key]
    else process.env[key] = env[key]
  }
  return import('../avatar')
}

function restoreEnv() {
  for (const key of ENV_KEYS) {
    const v = ORIGINAL_ENV[key]
    if (v === undefined) delete process.env[key]
    else process.env[key] = v
  }
}

afterAll(restoreEnv)

function makeFile(content: string, type: string, name = 'avatar.bin'): File {
  return new File([content], name, { type })
}

/** 伪造 File（size 可任意，避免真分配大文件） */
function fakeFile(size: number, type: string): File {
  return {
    type,
    size,
    arrayBuffer: async () => new TextEncoder().encode('x').buffer,
  } as unknown as File
}

describe('T1726 avatar — 类型校验 isAllowedAvatarType', () => {
  it('接受全部允许的图片 MIME', async () => {
    const m = await loadAvatar()
    for (const t of ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp']) {
      expect(m.isAllowedAvatarType(t)).toBe(true)
    }
  })

  it('大小写不敏感', async () => {
    const m = await loadAvatar()
    expect(m.isAllowedAvatarType('IMAGE/PNG')).toBe(true)
    expect(m.isAllowedAvatarType('Image/Jpeg')).toBe(true)
  })

  it('拒绝 svg/html 等危险或非图片类型', async () => {
    const m = await loadAvatar()
    // svg 可承载脚本（存储型 XSS 面），必须拒绝
    expect(m.isAllowedAvatarType('image/svg+xml')).toBe(false)
    expect(m.isAllowedAvatarType('text/html')).toBe(false)
    expect(m.isAllowedAvatarType('application/pdf')).toBe(false)
    expect(m.isAllowedAvatarType('')).toBe(false)
  })

  it('拒绝带参数或首尾空白的近似 MIME（严格相等）', async () => {
    const m = await loadAvatar()
    expect(m.isAllowedAvatarType('image/png;charset=binary')).toBe(false)
    expect(m.isAllowedAvatarType(' image/png')).toBe(false)
    expect(m.isAllowedAvatarType('image/png ')).toBe(false)
  })

  it('ALLOWED_AVATAR_TYPES 与校验集合一致', async () => {
    const m = await loadAvatar()
    expect([...m.ALLOWED_AVATAR_TYPES]).toEqual([
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/gif',
      'image/webp',
    ])
  })
})

describe('T1726 avatar — 大小校验 isAllowedAvatarSize', () => {
  const MAX = 5 * 1024 * 1024

  it('0 与上限（含端点）均允许', async () => {
    const m = await loadAvatar()
    expect(m.isAllowedAvatarSize(0)).toBe(true)
    expect(m.isAllowedAvatarSize(1)).toBe(true)
    expect(m.isAllowedAvatarSize(MAX)).toBe(true)
  })

  it('超过上限或负数拒绝', async () => {
    const m = await loadAvatar()
    expect(m.isAllowedAvatarSize(MAX + 1)).toBe(false)
    expect(m.isAllowedAvatarSize(-1)).toBe(false)
  })

  it('NaN / Infinity 拒绝', async () => {
    const m = await loadAvatar()
    expect(m.isAllowedAvatarSize(Number.NaN)).toBe(false)
    expect(m.isAllowedAvatarSize(Number.POSITIVE_INFINITY)).toBe(false)
    expect(m.isAllowedAvatarSize(Number.NEGATIVE_INFINITY)).toBe(false)
  })

  it('自定义 AVATAR_MAX_FILE_SIZE 生效', async () => {
    const m = await loadAvatar({ AVATAR_MAX_FILE_SIZE: '1024' })
    expect(m.isAllowedAvatarSize(1024)).toBe(true)
    expect(m.isAllowedAvatarSize(1025)).toBe(false)
  })
})

describe('T1726 avatar — getAvatarUploadConfig', () => {
  it('无 env 时返回默认目录与 5MB 上限', async () => {
    const m = await loadAvatar()
    const cfg = m.getAvatarUploadConfig()
    expect(cfg.uploadDir).toBe('public/uploads/avatars')
    expect(cfg.maxFileSize).toBe(5 * 1024 * 1024)
    expect(cfg.maxFileSizeMB).toBe(5)
    expect(cfg.allowedTypes).toEqual([...m.ALLOWED_AVATAR_TYPES])
  })

  it('自定义 env 反射到配置，MB 为四舍五入', async () => {
    const m = await loadAvatar({
      AVATAR_UPLOAD_DIR: 'public/uploads/custom',
      AVATAR_MAX_FILE_SIZE: String(1536 * 1024), // 1.5MB → 2
    })
    const cfg = m.getAvatarUploadConfig()
    expect(cfg.uploadDir).toBe('public/uploads/custom')
    expect(cfg.maxFileSize).toBe(1536 * 1024)
    expect(cfg.maxFileSizeMB).toBe(2)
  })

  it('allowedTypes 是副本，修改返回值不污染模块状态', async () => {
    const m = await loadAvatar()
    const cfg = m.getAvatarUploadConfig()
    cfg.allowedTypes.push('image/svg+xml')
    expect(m.getAvatarUploadConfig().allowedTypes).not.toContain('image/svg+xml')
    expect(m.ALLOWED_AVATAR_TYPES).not.toContain('image/svg+xml')
    expect(m.isAllowedAvatarType('image/svg+xml')).toBe(false)
  })

  it('characterization: 非数字 AVATAR_MAX_FILE_SIZE 解析为 NaN（当前 quirk，见报告）', async () => {
    const m = await loadAvatar({ AVATAR_MAX_FILE_SIZE: 'abc' })
    expect(Number.isNaN(m.getAvatarUploadConfig().maxFileSize)).toBe(true)
    // NaN 上限导致任何大小都不通过 —— 该行为被本用例锁定，修复时需同步改测试
    expect(m.isAllowedAvatarSize(0)).toBe(false)
  })
})

describe('T1726 avatar — save/deleteAvatarFile（真实临时目录）', () => {
  let baseDir: string
  let uploadDir: string
  let m: AvatarModule

  beforeEach(async () => {
    baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 't1726-avatar-'))
    uploadDir = path.join(baseDir, 'uploads')
    m = await loadAvatar({ AVATAR_UPLOAD_DIR: uploadDir })
  })

  afterEach(() => {
    fs.rmSync(baseDir, { recursive: true, force: true })
  })

  function listUploads(): string[] {
    return fs.existsSync(uploadDir) ? fs.readdirSync(uploadDir) : []
  }

  it('保存 png 返回托管 URL 且内容落盘一致', async () => {
    const url = await m.saveAvatarFile(makeFile('hello-avatar', 'image/png', 'me.png'))
    expect(url).toMatch(/^\/uploads\/avatars\/[0-9a-f-]{36}\.png$/)
    const filename = path.basename(url)
    expect(fs.readFileSync(path.join(uploadDir, filename), 'utf8')).toBe('hello-avatar')
  })

  it('扩展名由 MIME 推导（jpeg/jpg→.jpg，gif→.gif，webp→.webp）', async () => {
    const cases: Array<[string, string]> = [
      ['image/jpeg', '.jpg'],
      ['image/jpg', '.jpg'],
      ['image/gif', '.gif'],
      ['image/webp', '.webp'],
    ]
    for (const [type, ext] of cases) {
      const url = await m.saveAvatarFile(makeFile('x', type))
      expect(url.endsWith(ext)).toBe(true)
    }
    expect(listUploads()).toHaveLength(4)
  })

  it('大写 MIME 保存为小写扩展名', async () => {
    const url = await m.saveAvatarFile(makeFile('x', 'IMAGE/PNG'))
    expect(url.endsWith('.png')).toBe(true)
  })

  it('不支持的类型抛错且不产生文件', async () => {
    await expect(m.saveAvatarFile(makeFile('<svg/>', 'image/svg+xml', 'e.svg'))).rejects.toThrow(
      /Unsupported file type/
    )
    expect(listUploads()).toEqual([])
  })

  it('超大文件抛错且不产生文件', async () => {
    const tooBig = fakeFile(5 * 1024 * 1024 + 1, 'image/png')
    await expect(m.saveAvatarFile(tooBig)).rejects.toThrow(/File too large/)
    expect(listUploads()).toEqual([])
  })

  it('连续保存生成不同文件名', async () => {
    const u1 = await m.saveAvatarFile(makeFile('a', 'image/png'))
    const u2 = await m.saveAvatarFile(makeFile('a', 'image/png'))
    expect(u1).not.toBe(u2)
    expect(listUploads()).toHaveLength(2)
  })

  it('deleteAvatarFile 删除已托管文件并再次删除返回 false', async () => {
    const url = await m.saveAvatarFile(makeFile('bye', 'image/png'))
    const filepath = path.join(uploadDir, path.basename(url))
    expect(fs.existsSync(filepath)).toBe(true)
    await expect(m.deleteAvatarFile(url)).resolves.toBe(true)
    expect(fs.existsSync(filepath)).toBe(false)
    await expect(m.deleteAvatarFile(url)).resolves.toBe(false)
  })

  it('deleteAvatarFile 对 null/undefined/空串返回 false', async () => {
    await expect(m.deleteAvatarFile(null)).resolves.toBe(false)
    await expect(m.deleteAvatarFile(undefined)).resolves.toBe(false)
    await expect(m.deleteAvatarFile('')).resolves.toBe(false)
  })

  it('deleteAvatarFile 对非托管路径返回 false', async () => {
    await expect(m.deleteAvatarFile('/uploads/feedback/x.png')).resolves.toBe(false)
    await expect(m.deleteAvatarFile('https://cdn.example.com/a.png')).resolves.toBe(false)
    await expect(m.deleteAvatarFile('avatar.png')).resolves.toBe(false)
  })

  it('deleteAvatarFile 对托管但不存在的文件返回 false', async () => {
    await expect(m.deleteAvatarFile('/uploads/avatars/nope.png')).resolves.toBe(false)
  })

  it('deleteAvatarFile 路径穿越不删除托管目录外的文件', async () => {
    const outside = path.join(baseDir, 'secret.txt')
    fs.writeFileSync(outside, 'do not delete')
    await expect(m.deleteAvatarFile('/uploads/avatars/../secret.txt')).resolves.toBe(false)
    expect(fs.existsSync(outside)).toBe(true)
    expect(fs.readFileSync(outside, 'utf8')).toBe('do not delete')
  })
})
