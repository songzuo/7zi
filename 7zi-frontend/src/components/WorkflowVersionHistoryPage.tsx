'use client'

/**
 * Workflow Version History Page Component
 *
 * Displays workflow version history with rollback functionality
 *
 * @version 1.12.0
 */

import { useCallback, useEffect, useState } from 'react'
import { formatDistanceToNow } from 'date-fns'
import { zhCN } from 'date-fns/locale'
import {
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  FileText,
  Clock,
  User,
  GitBranch,
} from 'lucide-react'
import type { WorkflowVersionHistoryResponse } from '@/types/workflow-version'
import { useAuthStore } from '@/stores/auth-store'

// ============================================
// Types
// ============================================

interface WorkflowVersionHistoryPageProps {
  workflowId: string
  workflowName?: string
}

// ============================================
// Component
// ============================================

export function WorkflowVersionHistoryPage({
  workflowId,
  workflowName,
}: WorkflowVersionHistoryPageProps) {
  const [data, setData] = useState<WorkflowVersionHistoryResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [rollingBack, setRollingBack] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [pageSize] = useState(10)

  // Fetch version history
  const fetchHistory = useCallback(
    async (pageNum: number = page) => {
      try {
        setLoading(true)
        setError(null)

        const response = await fetch(
          `/api/workflows/${workflowId}/versions?page=${pageNum}&pageSize=${pageSize}`
        )

        if (!response.ok) {
          throw new Error('Failed to fetch version history')
        }

        const result: WorkflowVersionHistoryResponse = await response.json()
        setData(result)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'An error occurred')
      } finally {
        setLoading(false)
      }
    },
    [workflowId, pageSize, page]
  )

  // Rollback to a specific version
  const handleRollback = async (versionId: string, version: string) => {
    if (!confirm(`确定要回滚到版本 ${version} 吗？这将创建一个新的版本。`)) {
      return
    }

    try {
      setRollingBack(versionId)

      // 回滚操作须归属到当前登录用户（与 FeedbackAdminPanel 同一模式：
      // 从 auth store 取 token/用户信息）；未登录时回滚人记为 anonymous，
      // 服务端仍以 rollbackBy 为必填审计字段。
      const { user, token } = useAuthStore.getState()
      const response = await fetch(`/api/workflows/${workflowId}/rollback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          versionId,
          rollbackBy: user?.email || user?.id || 'anonymous',
          rollbackReason: `Manual rollback to version ${version}`,
        }),
      })

      if (!response.ok) {
        throw new Error('Failed to rollback workflow')
      }

      // Refresh the history
      await fetchHistory(1)
      setPage(1)
    } catch (err) {
      alert(err instanceof Error ? err.message : '回滚失败')
    } finally {
      setRollingBack(null)
    }
  }

  // Get change type label and color
  const getChangeTypeBadge = (changeType: string) => {
    const config = {
      create: {
        label: '创建',
        className: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200',
      },
      update: {
        label: '更新',
        className: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200',
      },
      rollback: {
        label: '回滚',
        className: 'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200',
      },
    }

    const { label, className } = config[changeType as keyof typeof config] || {
      label: changeType,
      className: 'bg-gray-100 text-gray-800 dark:bg-gray-900 dark:text-gray-200',
    }

    return (
      <span
        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${className}`}
      >
        {label}
      </span>
    )
  }

  // Load initial data
  useEffect(() => {
    fetchHistory()
  }, [fetchHistory])

  // ============================================
  // Render
  // ============================================

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">工作流版本历史</h1>
          {workflowName && (
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{workflowName}</p>
          )}
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 dark:border-red-800 dark:bg-red-900/20">
          <p className="text-sm text-red-800 dark:text-red-200">{error}</p>
        </div>
      )}

      {/* Loading State */}
      {loading && !data && (
        <div className="flex items-center justify-center py-12">
          <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-blue-600 dark:border-blue-400"></div>
        </div>
      )}

      {/* Version List */}
      {data && data.versions.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 dark:bg-gray-700/50">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase dark:text-gray-400">
                    版本
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase dark:text-gray-400">
                    变更类型
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase dark:text-gray-400">
                    描述
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase dark:text-gray-400">
                    创建者
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase dark:text-gray-400">
                    创建时间
                  </th>
                  <th className="px-6 py-3 text-right text-xs font-medium tracking-wider text-gray-500 uppercase dark:text-gray-400">
                    操作
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 bg-white dark:divide-gray-700 dark:bg-gray-800">
                {data.versions.map((version, index) => (
                  <tr
                    key={version.id}
                    className={
                      index === 0
                        ? 'bg-blue-50 dark:bg-blue-900/10'
                        : 'hover:bg-gray-50 dark:hover:bg-gray-700/50'
                    }
                  >
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="flex items-center">
                        <GitBranch className="mr-2 h-4 w-4 text-gray-400 dark:text-gray-500" />
                        <span className="text-sm font-medium text-gray-900 dark:text-white">
                          {version.version}
                        </span>
                        {index === 0 && (
                          <span className="ml-2 inline-flex items-center rounded bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800 dark:bg-blue-900 dark:text-blue-200">
                            当前
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      {getChangeTypeBadge(version.metadata?.changeType || 'update')}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-start">
                        <FileText className="mt-0.5 mr-2 h-4 w-4 flex-shrink-0 text-gray-400 dark:text-gray-500" />
                        <div className="text-sm text-gray-900 dark:text-white">
                          <div className="font-medium">{version.name}</div>
                          {version.description && (
                            <div className="mt-0.5 text-gray-500 dark:text-gray-400">
                              {version.description}
                            </div>
                          )}
                          {version.metadata?.sourceVersion && (
                            <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                              从版本 {version.metadata.sourceVersion} 回滚
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="flex items-center">
                        <User className="mr-2 h-4 w-4 text-gray-400 dark:text-gray-500" />
                        <span className="text-sm text-gray-900 dark:text-white">
                          {version.createdBy}
                        </span>
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="flex items-center">
                        <Clock className="mr-2 h-4 w-4 text-gray-400 dark:text-gray-500" />
                        <div className="text-sm text-gray-900 dark:text-white">
                          <div className="flex flex-col">
                            <span>
                              {new Date(version.createdAt).toLocaleDateString('zh-CN', {
                                year: 'numeric',
                                month: '2-digit',
                                day: '2-digit',
                              })}
                            </span>
                            <span className="text-xs text-gray-500 dark:text-gray-400">
                              {formatDistanceToNow(new Date(version.createdAt), {
                                addSuffix: true,
                                locale: zhCN,
                              })}
                            </span>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4 text-right text-sm font-medium whitespace-nowrap">
                      {index !== 0 && (
                        <button
                          onClick={() => handleRollback(version.id, version.version)}
                          disabled={rollingBack === version.id}
                          className="inline-flex items-center rounded-md border border-transparent bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <RotateCcw className="mr-1.5 h-3 w-3" />
                          {rollingBack === version.id ? '回滚中...' : '回滚'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {data.total > pageSize && (
            <div className="flex items-center justify-between border-t border-gray-200 bg-gray-50 px-6 py-3 dark:border-gray-700 dark:bg-gray-700/50">
              <div className="text-sm text-gray-700 dark:text-gray-300">
                共 <span className="font-medium">{data.total}</span> 个版本
              </div>
              <div className="flex items-center space-x-2">
                <button
                  onClick={() => setPage(p => p - 1)}
                  disabled={page === 1}
                  className="inline-flex items-center rounded border border-gray-300 bg-white px-3 py-1 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700"
                >
                  <ChevronLeft className="mr-1 h-4 w-4" />
                  上一页
                </button>
                <span className="text-sm text-gray-700 dark:text-gray-300">
                  第 {page} 页 / 共 {Math.ceil(data.total / pageSize)} 页
                </span>
                <button
                  onClick={() => setPage(p => p + 1)}
                  disabled={page * pageSize >= data.total}
                  className="inline-flex items-center rounded border border-gray-300 bg-white px-3 py-1 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700"
                >
                  下一页
                  <ChevronRight className="ml-1 h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Empty State */}
      {data && data.versions.length === 0 && (
        <div className="rounded-lg border border-gray-200 bg-white p-12 text-center shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <GitBranch className="mx-auto mb-4 h-12 w-12 text-gray-400 dark:text-gray-500" />
          <h3 className="mb-2 text-lg font-medium text-gray-900 dark:text-white">暂无版本历史</h3>
          <p className="text-sm text-gray-600 dark:text-gray-400">该工作流还没有版本历史记录</p>
        </div>
      )}
    </div>
  )
}
