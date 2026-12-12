/**
 * Avatar Storage Service
 *
 * 存放用户头像二进制文件到服务端可写目录，并返回可访问的 URL。
 *
 * 目录约定与 Feedback 上传保持一致（public/uploads/<子目录>）：
 *   - 目录由 AVATAR_UPLOAD_DIR 覆盖，默认 public/uploads/avatars
 *   - 文件名用随机 UUID + 由 MIME 推导的扩展名，绝不使用用户提交的
 *     文件名（避免 .html 之类的存储型 XSS）
 *
 * 注意：public/ 在 Next standalone 产物中是构建期拷贝的，运行期写入的文件
 * 未必被静态服务。这与现有 feedback 上传是同一现状，故沿用同一约定。
 */
import fs from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'

const UPLOAD_DIR = process.env.AVATAR_UPLOAD_DIR || 'public/uploads/avatars'
const PUBLIC_PREFIX = '/uploads/avatars'
const MAX_FILE_SIZE = parseInt(process.env.AVATAR_MAX_FILE_SIZE || String(5 * 1024 * 1024), 10) // 5MB

export const ALLOWED_AVATAR_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/gif',
  'image/webp',
] as const

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
}

export function isAllowedAvatarType(mimetype: string): boolean {
  return (ALLOWED_AVATAR_TYPES as readonly string[]).includes(mimetype.toLowerCase())
}

export function isAllowedAvatarSize(size: number): boolean {
  return Number.isFinite(size) && size >= 0 && size <= MAX_FILE_SIZE
}

export function getAvatarUploadConfig() {
  return {
    uploadDir: UPLOAD_DIR,
    maxFileSize: MAX_FILE_SIZE,
    maxFileSizeMB: Math.round(MAX_FILE_SIZE / (1024 * 1024)),
    allowedTypes: [...ALLOWED_AVATAR_TYPES],
  }
}

function ensureUploadDir(): string {
  const dir = path.resolve(process.cwd(), UPLOAD_DIR)
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
  return dir
}

/** 存储头像文件，返回公开 URL。 */
export async function saveAvatarFile(file: File): Promise<string> {
  if (!isAllowedAvatarType(file.type)) {
    throw new Error(`Unsupported file type: ${file.type}`)
  }
  if (!isAllowedAvatarSize(file.size)) {
    throw new Error(`File too large: ${file.size} bytes`)
  }
  const dir = ensureUploadDir()
  const ext = MIME_TO_EXT[file.type.toLowerCase()] || '.jpg'
  const filename = `${randomUUID()}${ext}`
  const filepath = path.join(dir, filename)
  const buffer = Buffer.from(await file.arrayBuffer())
  await fs.promises.writeFile(filepath, buffer)
  return `${PUBLIC_PREFIX}/${filename}`
}

/** 删除本服务托管的头像文件；非托管路径或不存在时静默返回 false。 */
export async function deleteAvatarFile(url: string | null | undefined): Promise<boolean> {
  if (!url || !url.startsWith(`${PUBLIC_PREFIX}/`)) return false
  const filename = path.basename(url)
  const filepath = path.join(path.resolve(process.cwd(), UPLOAD_DIR), filename)
  try {
    if (!fs.existsSync(filepath)) return false
    await fs.promises.unlink(filepath)
    return true
  } catch {
    return false
  }
}
