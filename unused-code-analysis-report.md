# 未使用代码分析报告

生成时间: 2026/12/17 12:42:01

## 📊 摘要

| 指标 | 数量 |
|------|------|
| 总文件数 | 2828 |
| 包含未使用导入的文件 | 133 |
| 包含未使用导出的文件 | 1091 |
| 可能包含死代码的文件 | 703 |

## 📥 未使用的导入

以下文件包含未使用的导入语句：

### src/app/[locale]/about/page.tsx

- `import MobileMenu from '@/components/MobileMenu'`
- `import { setRequestLocale, getTranslations } from 'next-intl/server'`
- `import { Locale, locales } from '@/i18n/config'`
- `import { Link } from '@/i18n/routing'`
- `import { LanguageSwitcher } from '@/components/LanguageSwitcher'`
- `import { ThemeToggle } from '@/components/ThemeToggle'`
- `import { StructuredData } from '@/components/SEO'`

### src/app/[locale]/blog/page.tsx

- `import { setRequestLocale, getTranslations } from 'next-intl/server'`
- `import { Locale, locales } from '@/i18n/config'`
- `import { StructuredData } from '@/components/SEO'`

### src/app/[locale]/contact/page.tsx

- `import MobileMenu from '@/components/MobileMenu'`
- `import { setRequestLocale, getTranslations } from 'next-intl/server'`
- `import { Locale, locales } from '@/i18n/config'`
- `import { Link } from '@/i18n/routing'`
- `import { LanguageSwitcher } from '@/components/LanguageSwitcher'`
- `import { ThemeToggle } from '@/components/ThemeToggle'`
- `import { StructuredData } from '@/components/SEO'`
- `import { ContactForm } from '@/components/ContactForm'`
- `import { SocialLinks } from '@/components/SocialLinks'`

### src/app/[locale]/dashboard/DashboardClient.tsx

- `import { MemberCard } from '@/components/MemberCard'`
- `import { LazyTaskBoard, LazyActivityLog, LazyRealtimeDashboard, LazyTeamActivityTracker, LoadingFallback } from '@/components/LazyComponents'`
- `import { useDashboardData } from '@/hooks/useDashboardData'`
- `import { LoadingSpinner } from '@/components/LoadingSpinner'`
- `import { Link } from '@/i18n/routing'`

### src/app/[locale]/layout.tsx

- `import PerformanceOptimizer from '@/components/PerformanceOptimizer'`
- `import { useUIStore, setGlobalLoading } from '@/stores/uiStore'`
- `import { NextIntlClientProvider } from 'next-intl'`
- `import { getMessages, setRequestLocale } from 'next-intl/server'`
- `import { notFound } from 'next/navigation'`
- `import { Locale, locales } from '@/i18n/config'`
- `import { ServiceWorkerRegistration } from '@/components/ServiceWorkerRegistration'`
- `import { PWAInstallPrompt } from '@/components/PWAInstallPrompt'`
- `import { Analytics } from '@/components/Analytics'`
- `import { Footer } from '@/components/Footer'`
- `import { Navigation } from '@/components/Navigation'`
- `import { StructuredData } from '@/components/SEO'`

### src/app/[locale]/page.optimized.example.tsx

- `import MobileMenu from '@/components/MobileMenu'`
- `import { Suspense } from 'react'`
- `import { setRequestLocale, getTranslations } from 'next-intl/server'`
- `import { Locale, locales } from '@/i18n/config'`
- `import { Link } from '@/i18n/routing'`
- `import { TeamPreviewSkeleton, ServicesSkeleton, WhyUsSkeleton, CTASkeleton } from '@/components/skeletons'`
- `import { LazyAIChat, LazyGitHubActivity, LazyProjectDashboard } from '@/components/LazyComponents'`
- `import { LanguageSwitcher } from '@/components/LanguageSwitcher'`
- `import { ThemeToggle } from '@/components/ThemeToggle'`
- `import { StructuredData } from '@/components/SEO'`

### src/app/[locale]/page.tsx

- `import MobileMenu from '@/components/MobileMenu'`
- `import { setRequestLocale, getTranslations } from 'next-intl/server'`
- `import { Locale, locales } from '@/i18n/config'`
- `import { Link } from '@/i18n/routing'`
- `import { LazyAIChat, LazyGitHubActivity, LazyProjectDashboard } from '@/components/LazyComponents'`
- `import { LanguageSwitcher } from '@/components/LanguageSwitcher'`
- `import { ThemeToggle } from '@/components/ThemeToggle'`

### src/app/[locale]/portfolio/[slug]/page.tsx

- `import MobileMenu from '@/components/MobileMenu'`
- `import Image from 'next/image'`
- `import { setRequestLocale, getTranslations } from 'next-intl/server'`
- `import { Locale, locales } from '@/i18n/config'`
- `import { Link } from '@/i18n/routing'`
- `import { ThemeToggle } from '@/components/ThemeToggle'`
- `import { LanguageSwitcher } from '@/components/LanguageSwitcher'`
- `import { StructuredData } from '@/components/SEO'`
- `import { notFound } from 'next/navigation'`

### src/app/[locale]/portfolio/page.tsx

- `import MobileMenu from '@/components/MobileMenu'`
- `import { setRequestLocale, getTranslations } from 'next-intl/server'`
- `import { Locale, locales } from '@/i18n/config'`
- `import { LanguageSwitcher } from '@/components/LanguageSwitcher'`
- `import { ThemeToggle } from '@/components/ThemeToggle'`
- `import { StructuredData } from '@/components/SEO'`
- `import { Suspense } from 'react'`

### src/app/[locale]/team/page.tsx

- `import MobileMenu from '@/components/MobileMenu'`
- `import { setRequestLocale, getTranslations } from 'next-intl/server'`
- `import { Locale, locales } from '@/i18n/config'`
- `import { Link } from '@/i18n/routing'`
- `import { LanguageSwitcher } from '@/components/LanguageSwitcher'`
- `import { ThemeToggle } from '@/components/ThemeToggle'`
- `import { StructuredData } from '@/components/SEO'`

### src/app/api/a2a/jsonrpc/route.ts

- `import { A2ARequestHandler } from '@/lib/agents/a2a/jsonrpc-handler'`

### src/app/api/a2a/registry/[id]/route.ts

- `import { type A2AAuthContext } from '@/lib/agents/a2a/auth'`

### src/app/api/a2a/registry/route.ts

- `import { type A2AAuthContext } from '@/lib/agents/a2a/auth'`

### src/app/api/analytics/export/route.ts

- `import { type ExportOptions, type ExportFormat, type TimeSeriesDataPoint } from '@/lib/types/analytics'`

### src/app/api/analytics/metrics/route.ts

- `import { type AnalyticsMetrics, type AnalyticsFilters, type TimeSeriesDataPoint, type PaginatedResponse } from '@/lib/types/analytics'`

### src/app/api/auth/change-password/route.ts

- `import { changePassword } from '@/lib/auth/service'`
- `import { logger } from '@/lib/logger'`

### src/app/api/data/export/route.ts

- `import { _exportData, type ExportFormat, type ExportOptions } from '@/lib/data-import-export'`

### src/app/api/data/import/route.ts

- `import { _importData, type ImportMode, type ImportOptions, type ExportResult } from '@/lib/data-import-export'`

### src/app/api/database/health/route.ts

- `import { type DatabaseHealthResult } from '@/lib/db/migrations'`
- `import { type PerformanceReport } from '@/lib/db/performance-analyzer'`

### src/app/api/database/optimize/route.ts

- `import { type PoolConfig } from '@/lib/db/connection-pool'`

### src/app/api/export/jobs/[jobId]/download/route.ts

- `import { promises } from 'fs'`

### src/app/api/github/commits/route.ts

- `import { NextRequest, NextResponse } from 'next/server'`
- `import { githubCommitsQuerySchema, validateQuery, formatValidationErrors } from '@/lib/api/validation'`
- `import { createValidationError, createUnauthorizedError, createNotFoundError, createRateLimitError } from '@/lib/api/error-handler'`
- `import { logger } from '@/lib/logger'`

### src/app/api/github/issues/route.ts

- `import { NextRequest, NextResponse } from 'next/server'`
- `import { githubIssuesQuerySchema, validateQuery, formatValidationErrors } from '@/lib/api/validation'`
- `import { createValidationError, createUnauthorizedError, createNotFoundError, createRateLimitError } from '@/lib/api/error-handler'`
- `import { logger } from '@/lib/logger'`

### src/app/api/user/preferences/route.ts

- `import { getUserPreferences, createUserPreferences, updateUserPreferences, deleteUserPreferences } from '@/lib/db/user-preferences'`
- `import { logger } from '@/lib/logger'`

### src/app/api/user/settings/route.ts

- `import { type UserPreferences } from '@/lib/db/user-preferences'`

### src/app/demo/websocket/page.tsx

- `import { type TaskStatusUpdate } from '@/hooks/useWebSocket'`

### src/app/layout.tsx

- `import { headers } from 'next/headers'`
- `import { localeToHtmlLang } from '@/lib/i18n/html-lang'`

### src/app/page.tsx

- `import { defaultLocale } from '@/i18n/config'`

### src/app/sitemap.ts

- `import { defaultLocale, locales } from '@/i18n/config'`

### src/components/Analytics.tsx

- `import { useEffect } from 'react'`

### src/components/ClientProviders.tsx

- `import { useUIStore, setGlobalLoading } from '@/stores/uiStore'`

### src/components/Collaboration/RemoteCursor/RemoteCursor.tsx

- `import { useMemo } from 'react'`

### src/components/Collaboration/RemoteCursor/index.ts

- `import { RemoteCursorContainer } from '@/components/Collaboration/RemoteCursor'`

### src/components/EnhancedFeedbackModal.tsx

- `import Image from 'next/image'`

### src/components/Footer.tsx

- `import { useMemo } from 'react'`

### src/components/LanguageSwitcher.tsx

- `import { type Locale } from '@/i18n/config'`

### src/components/SEO.tsx

- `import Script from 'next/script'`

### src/components/SettingsPanel.tsx

- `import { type Locale } from '@/i18n/config'`

### src/components/TaskBoardSearch.tsx

- `import { type FilterConfig, type SortConfig, type SearchFilterResult } from '@/types/search-filter'`

### src/components/TeamActivityTracker.tsx

- `import Image from 'next/image'`
- `import { LoadingSpinner } from '@/components/LoadingSpinner'`

### src/components/UserSettings/UserSettingsPage.tsx

- `import { useNotificationPreferences } from '@/stores/preferencesStore'`

### src/components/ai-report/export/ReportExporter.tsx

- `import { useState, useCallback } from 'react'`

### src/components/analytics/AnalyticsChart.tsx

- `import { type ChartConfig, type ChartType } from '@/lib/types/analytics'`

### src/components/analytics/AnalyticsDashboard.tsx

- `import { RefreshCw, Download, Settings, Save, AlertCircle, Activity, Users, CheckCircle, DollarSign, Cpu } from 'lucide-react'`
- `import { type AnalyticsMetrics, type AnalyticsFilters, type TimeSeriesDataPoint, type Statistic, type DashboardLayout } from '@/lib/types/analytics'`

### src/components/analytics/DateRangePicker.tsx

- `import { type TimeRange, type DateRange } from '@/lib/types/analytics'`

### src/components/analytics/FilterPanel.tsx

- `import { type AnalyticsFilters } from '@/lib/types/analytics'`

### src/components/analytics/MetricCard.tsx

- `import { type Statistic } from '@/lib/types/analytics'`

### src/components/analytics/PageLoadWaterfall.tsx

- `import { Layout } from 'lucide-react'`

### src/components/analytics/examples/RealtimeUsageExample.tsx

- `import { RealtimeConnectionStatus, RealtimeTaskStatusChart, RealtimeTeamEfficiency } from '@/components/analytics'`
- `import { useRealtimeAnalytics } from '@/lib/hooks/useRealtimeAnalytics'`

### src/components/dashboard/DashboardStats.tsx

- `import { type ClassValue } from 'clsx'`
- `import { type LucideIcon } from 'lucide-react'`

*... 还有 83 个文件 *


## 📤 未使用的导出

以下文件包含导出但未被其他文件引用：

*注意：已排除 Next.js 路由文件（page.tsx, layout.tsx 等）*

### src/app/[locale]/page.optimized.example.tsx

- 默认导出: `OptimizedHomePage`
- 命名导出: `generateMetadata`

### src/app/[locale]/performance/PerformanceCharts.tsx

- 默认导出: `PerformanceChartsComponent`

### src/app/[locale]/portfolio/components/CategoryFilterWrapper.tsx

- 命名导出: `CategoryFilterWrapper`

### src/app/[locale]/portfolio/data.ts

- 命名导出: `getRelatedProjects`, `getProjectsByCategory`

### src/app/[locale]/scheduler/SchedulerClient.tsx

- 默认导出: `SchedulerClient`

### src/app/[locale]/viewport.tsx

- 命名导出: `viewport`

### src/app/actions/revalidate.ts

- 命名导出: `revalidateBlogPost`, `revalidateProject`, `revalidateHomepage`, `revalidateAll`

### src/app/api/a2a/jsonrpc/route.ts

- 命名导出: `OPTIONS`

### src/app/api/a2a/queue/route.ts

- 命名导出: `GET`

### src/app/api/a2a/registry/[id]/route.ts

- 命名导出: `GET`, `PUT`, `PATCH`

### src/app/api/a2a/registry/route.ts

- 命名导出: `GET`

### src/app/api/admin/rate-limit/rules/[id]/route.ts

- 命名导出: `GET`, `PUT`, `OPTIONS`

### src/app/api/admin/rate-limit/rules/route.ts

- 命名导出: `GET`, `OPTIONS`

### src/app/api/admin/rate-limit/statistics/route.ts

- 命名导出: `GET`, `OPTIONS`

### src/app/api/admin/security/blacklist/route.ts

- 命名导出: `GET`, `OPTIONS`

### src/app/api/analytics/metrics/route.ts

- 命名导出: `GET`, `POST`

### src/app/api/audit/export/route.ts

- 命名导出: `GET`

### src/app/api/audit/logs/[id]/route.ts

- 命名导出: `GET`

### src/app/api/audit/logs/route.ts

- 命名导出: `GET`

### src/app/api/auth/audit-logs/route.ts

- 命名导出: `GET`

### src/app/api/auth/me/route.ts

- 命名导出: `GET`

### src/app/api/auth/permissions/route.ts

- 命名导出: `GET`

### src/app/api/auth/verify/route.ts

- 命名导出: `GET`

### src/app/api/backup/[id]/route.ts

- 命名导出: `GET`

### src/app/api/backup/route.ts

- 命名导出: `GET`

### src/app/api/csp-violation/route.ts

- 命名导出: `GET`

### src/app/api/csrf-token/route.ts

- 命名导出: `GET`

### src/app/api/data/export/route.ts

- 命名导出: `GET`

### src/app/api/data/import/route.ts

- 命名导出: `GET`

### src/app/api/database/health/route.ts

- 命名导出: `GET`

### src/app/api/database/optimize/route.ts

- 命名导出: `GET`, `PUT`

### src/app/api/demo/task-status/route.ts

- 命名导出: `GET`

### src/app/api/export/jobs/[jobId]/download/route.ts

- 命名导出: `GET`

### src/app/api/export/jobs/[jobId]/route.ts

- 命名导出: `GET`

### src/app/api/export/jobs/route.ts

- 命名导出: `GET`

### src/app/api/export/lib/task-repository.ts

- 命名导出: `TASK_FIELDS`, `TASK_COLUMN_MAP`, `TASK_FIELD_NAMES`, `normalizeFieldName`, `rowToTaskEntity`, `buildWhereClause`, `buildOrderByClause`, `FETCH_TASKS_DEFAULT_PAGE_SIZE`, `FETCH_TASKS_MAX_PAGE_SIZE`, `fetchTasks`

### src/app/api/export/sync/route.ts

- 命名导出: `GET`

### src/app/api/feedback/[id]/route.ts

- 命名导出: `PATCH`, `GET`

### src/app/api/feedback/route.ts

- 命名导出: `GET`, `GET_FEEDBACK`, `PATCH`, `DELETE_FEEDBACK`

### src/app/api/github/commits/route.ts

- 命名导出: `GET`

### src/app/api/github/issues/route.ts

- 命名导出: `GET`

### src/app/api/health/detailed/route.ts

- 命名导出: `GET`

### src/app/api/health/live/route.ts

- 命名导出: `GET`

### src/app/api/health/ready/route.ts

- 命名导出: `GET`

### src/app/api/health/route.ts

- 命名导出: `resolveMemoryLimitMb`, `resolveVersion`, `GET`, `HEAD`

### src/app/api/import/[taskId]/route.ts

- 命名导出: `GET`

### src/app/api/import/route.ts

- 命名导出: `GET`

### src/app/api/issues/[number]/state/route.ts

- 命名导出: `PATCH`

### src/app/api/metrics/performance/route.ts

- 命名导出: `GET`

### src/app/api/metrics/prometheus/route.ts

- 命名导出: `GET`

*... 还有 1041 个文件 *


## 💀 潜在的死代码

以下文件可能包含未使用的函数或常量：

### src/app/[locale]/dashboard/DashboardClient.tsx

- 未使用的函数: `DashboardClient`
- 未使用的常量: `REFRESH_INTERVAL`, `GITHUB_OWNER`, `GITHUB_REPO`, `AI_MEMBERS`

### src/app/[locale]/page.optimized.example.tsx

- 未使用的函数: `HeroSection`, `TeamPreview`, `Services`, `WhyUs`, `CTASection`, `OptimizedHomePage`, `generateMetadata`

### src/app/[locale]/portfolio/components/CategoryFilterWrapper.tsx

- 未使用的函数: `CategoryFilterWrapper`

### src/app/[locale]/portfolio/data.ts

- 未使用的函数: `getProjectBySlug`, `getRelatedProjects`, `getProjectsByCategory`

### src/app/[locale]/scheduler/SchedulerClient.tsx

- 未使用的函数: `SchedulerClient`

### src/app/actions/revalidate.ts

- 未使用的函数: `revalidateBlogPost`, `revalidateProject`, `revalidateHomepage`, `revalidateAll`

### src/app/api/a2a/jsonrpc/route.ts

- 未使用的函数: `getHandler`, `POST`, `OPTIONS`

### src/app/api/a2a/queue/route.ts

- 未使用的函数: `GET`, `POST`, `DELETE`

### src/app/api/a2a/registry/[id]/heartbeat/route.ts

- 未使用的函数: `POST`

### src/app/api/a2a/registry/[id]/route.ts

- 未使用的函数: `GET`, `PUT`, `DELETE`, `PATCH`

### src/app/api/a2a/registry/route.ts

- 未使用的函数: `GET`, `POST`

### src/app/api/admin/rate-limit/rules/[id]/route.ts

- 未使用的函数: `GET`, `PUT`, `DELETE`, `OPTIONS`

### src/app/api/admin/rate-limit/rules/route.ts

- 未使用的函数: `GET`, `POST`, `OPTIONS`

### src/app/api/admin/rate-limit/statistics/route.ts

- 未使用的函数: `GET`, `OPTIONS`

### src/app/api/admin/security/blacklist/route.ts

- 未使用的函数: `GET`, `POST`, `OPTIONS`

### src/app/api/analytics/export/route.ts

- 未使用的函数: `POST`, `GET`

### src/app/api/analytics/metrics/route.ts

- 未使用的函数: `GET`, `POST`

### src/app/api/audit/export/route.ts

- 未使用的函数: `GET`

### src/app/api/audit/logs/[id]/route.ts

- 未使用的函数: `GET`

### src/app/api/audit/logs/route.ts

- 未使用的函数: `GET`

### src/app/api/auth/audit-logs/route.ts

- 未使用的函数: `GET`

### src/app/api/auth/change-password/route.ts

- 未使用的函数: `POST`

### src/app/api/auth/login/route.ts

- 未使用的函数: `POST`

### src/app/api/auth/logout/route.ts

- 未使用的函数: `POST`

### src/app/api/auth/me/route.ts

- 未使用的函数: `GET`

### src/app/api/auth/permissions/route.ts

- 未使用的函数: `GET`

### src/app/api/auth/refresh/route.ts

- 未使用的函数: `POST`

### src/app/api/auth/register/route.ts

- 未使用的函数: `POST`

### src/app/api/auth/token/route.ts

- 未使用的函数: `POST`

### src/app/api/auth/verify/route.ts

- 未使用的函数: `GET`

*... 还有 673 个文件 *


## ⚠️ 注意事项

1. 此报告基于静态分析，可能存在误报
2. 某些导出可能仅用于类型检查
3. 某些函数可能通过字符串引用（如事件处理器）
4. 建议在删除代码前运行完整测试套件
5. 清理后请验证应用功能正常

## 🔧 建议步骤

1. 仔细审查此报告
2. 运行测试: `npm test`
3. 清理未使用的导入
4. 评估未使用的导出是否可以删除
5. 清理死代码
6. 再次运行测试确保一切正常
7. 提交更改

