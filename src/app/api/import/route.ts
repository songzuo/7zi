/**
 * @fileoverview Data Import API Routes
 * @description 数据导入 API 端点
 * @version 1.12.0
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { dataImportService } from '@/lib/import'
import type  { ImportOptions, ImportTask } from '@/lib/import/types'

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
    if (typeof options !== 'object' || options === null) {
      return NextResponse.json({ error: 'options 字段格式不正确' }, { status: 400 })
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
      // 获取所有任务（从 service 内部 tasks Map 读取，若方法不存在则返回空列表）
      const getAll = (dataImportService.getAllTasks || (() => []))
      const allTasks: ImportTask[] = getAll()
      for (const task of allTasks) {
        ;(allTasks as any).push({
          id: task.id,
          status: task.status,
          fileName: task.fileName,
          progress: task.progress,
          createdAt: task.createdAt,
          updatedAt: task.updatedAt,
        })
      }

      return NextResponse.json({
        success: true,
        tasks: allTasks,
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