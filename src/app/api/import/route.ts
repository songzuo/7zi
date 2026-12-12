/**
 * @fileoverview Data Import API Routes
 * @description 数据导入 API 端点
 * @version 1.12.0
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { dataImportService } from '@/lib/import'
import type  { ImportOptions, ImportTask } from '@/lib/import/types'

const FIELD_MAPPING_TYPES = ['string', 'number', 'boolean', 'date', 'json']
const VALIDATION_RULE_TYPES = ['required', 'type', 'format', 'range', 'custom', 'unique']

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/**
 * 深层校验 options.fieldMappings / options.validationRules 的内部结构。
 * 字段缺失（undefined）时不报错，交由 service 的 validateOptions 处理必填语义；
 * 但一旦提供，必须是结构合法的数组与条目，避免畸形结构进入执行链路后以 500 暴露。
 * 返回错误消息，无错误时返回 null。
 */
function validateDeepOptions(options: ImportOptions): string | null {
  const fieldMappings: unknown = options.fieldMappings
  if (fieldMappings !== undefined) {
    if (!Array.isArray(fieldMappings) || fieldMappings.length === 0) {
      return 'options.fieldMappings 必须是非空数组'
    }
    for (const [i, mapping] of fieldMappings.entries()) {
      if (!isPlainObject(mapping)) {
        return `options.fieldMappings[${i}] 必须是对象`
      }
      if (!isNonEmptyString(mapping.sourceField)) {
        return `options.fieldMappings[${i}].sourceField 必须是非空字符串`
      }
      if (!isNonEmptyString(mapping.targetField)) {
        return `options.fieldMappings[${i}].targetField 必须是非空字符串`
      }
      if (mapping.type !== undefined && !FIELD_MAPPING_TYPES.includes(mapping.type as string)) {
        return `options.fieldMappings[${i}].type 不合法，允许：${FIELD_MAPPING_TYPES.join(', ')}`
      }
      if (mapping.required !== undefined && typeof mapping.required !== 'boolean') {
        return `options.fieldMappings[${i}].required 必须是布尔值`
      }
      if (mapping.description !== undefined && typeof mapping.description !== 'string') {
        return `options.fieldMappings[${i}].description 必须是字符串`
      }
    }
  }

  const validationRules: unknown = options.validationRules
  if (validationRules !== undefined) {
    if (!Array.isArray(validationRules)) {
      return 'options.validationRules 必须是数组'
    }
    for (const [i, rule] of validationRules.entries()) {
      if (!isPlainObject(rule)) {
        return `options.validationRules[${i}] 必须是对象`
      }
      if (!VALIDATION_RULE_TYPES.includes(rule.type as string)) {
        return `options.validationRules[${i}].type 不合法，允许：${VALIDATION_RULE_TYPES.join(', ')}`
      }
      if (!isNonEmptyString(rule.field)) {
        return `options.validationRules[${i}].field 必须是非空字符串`
      }
      if (rule.params !== undefined && !isPlainObject(rule.params)) {
        return `options.validationRules[${i}].params 必须是对象`
      }
      if (rule.message !== undefined && typeof rule.message !== 'string') {
        return `options.validationRules[${i}].message 必须是字符串`
      }
      if (rule.level !== undefined && rule.level !== 'error' && rule.level !== 'warning') {
        return `options.validationRules[${i}].level 不合法，允许：error, warning`
      }
    }
  }

  return null
}

/**
 * POST /api/import - 创建导入任务
 */
export async function POST(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const formData = await request.formData()
    const file = formData.get('file') as File

    if (!file) {
      return NextResponse.json({ error: '文件不能为空' }, { status: 400 })
    }

    // 文件大小上限（5MB）
    const MAX_FILE_SIZE = 5 * 1024 * 1024
    if (file.size && file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: '文件大小不超过 5MB' }, { status: 400 })
    }

    // 扩展名白名单
    const ALLOWED_EXT = ['.csv', '.xlsx', '.json']
    const ext = file.name?.toLowerCase().split('.').pop()
    if (!ext || !ALLOWED_EXT.includes(`.${ext}`)) {
      return NextResponse.json({ error: `不支持的文件类型，允许：${ALLOWED_EXT.join(', ')}` }, { status: 400 })
    }

    // 解析选项
    const optionsJson = formData.get('options') as string
    const options: ImportOptions = optionsJson ? JSON.parse(optionsJson) : {}
    if (typeof options !== 'object' || options === null || Array.isArray(options)) {
      return NextResponse.json({ error: 'options 字段格式不正确' }, { status: 400 })
    }

    const deepError = validateDeepOptions(options)
    if (deepError) {
      return NextResponse.json({ error: deepError }, { status: 400 })
    }

    // 检测格式（如果未指定）
    if (!options.format) {
      options.format = dataImportService.detectFormat(file.name)
    }

    // 创建任务
    const task = await dataImportService.createTask(file, file.name, options)

    // 异步执行导入
    dataImportService.executeTask(task.id).catch(error => {
      console.error('导入任务执行失败:', error)
    })

    return NextResponse.json({
      success: true,
      taskId: task.id,
      task,
    })
  } catch (error) {
    console.error('创建导入任务失败:', error)
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : '创建导入任务失败',
      },
      { status: 500 }
    )
  }
}

/**
 * GET /api/import - 获取任务列表
 */
export async function GET(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { searchParams } = new URL(request.url)
    const taskId = searchParams.get('taskId')

    if (taskId) {
      // 获取单个任务
      const task = dataImportService.getTask(taskId)
      if (!task) {
        return NextResponse.json({ error: '任务不存在' }, { status: 404 })
      }

      return NextResponse.json({
        success: true,
        task,
      })
    } else {
      // 获取所有任务，返回摘要列表（不直接暴露完整 ImportTask；新数组避免原地 push 导致自增长）
      const allTasks: ImportTask[] = dataImportService.getAllTasks()
      const tasks = allTasks.map((task) => ({
        id: task.id,
        status: task.status,
        fileName: task.fileName,
        progress: task.progress,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
      }))

      return NextResponse.json({
        success: true,
        tasks,
      })
    }
  } catch (error) {
    console.error('获取导入任务失败:', error)
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : '获取导入任务失败',
      },
      { status: 500 }
    )
  }
}