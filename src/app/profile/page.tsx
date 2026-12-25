import { Metadata } from 'next'
import { UserProfile } from '@/components/UserProfile'
import { UserSettingsPage } from '@/components/UserSettings'

export const metadata: Metadata = {
  title: '个人设置 - Profile | 7zi',
  description: '管理您的个人信息、主题偏好、通知设置和安全设置。',
  openGraph: {
    title: '个人设置 - 7zi',
    description: '管理您的个人信息和偏好设置。',
    type: 'website',
  },
}

/**
 * Profile Page — 主用户资料页面
 *
 * API 集成：
 *   GET /api/auth/me          → { success, data: { user } }
 *   GET /api/user/settings    → { success, settings }
 *   PATCH /api/user/settings  → { success, settings } (name / bio / nickname 等)
 *   POST /api/user/avatar     → { success, data: { avatarUrl, avatar } }
 *   DELETE /api/user/avatar   → { success, data: { avatarUrl: null, avatar: null } }
 *
 * 安全要点：
 *   - 身份凭据通过 resolveAuthenticatedUserId 从 Bearer 头或 httpOnly auth_token cookie 获取
 *   - PATCH 中的 user_id（查询串或请求体）必须与 token 主体一致（IDOR 防护）
 *   - 姓名与个人简介均受长度与类型校验，禁止权限字段（role/status/password）写入
 *
 * 组件映射说明（曾引用 4 个不存在的组件，现全部落到既有组件上）：
 *   ProfileHeader / ProfileEditForm / AvatarUploader
 *     → <UserProfile />（src/components/UserProfile/UserProfile.tsx）
 *       该组件内部已包含资料头（头像 + 姓名 + 邮箱）、资料编辑表单
 *       （name / bio）与头像上传/删除控件，且读写的是上表中的真实端点。
 *   ProfileStatsCard ×3
 *     → <UserSettingsPage />（src/components/UserSettings/UserSettingsPage.tsx）
 *       仓库中不存在「用户维度统计」端点（/api/v1/tenants/[id]/stats 是租户维度，
 *       与本页无关），无法在不编造数据的前提下渲染统计卡片。改用既有设置页组件，
 *       承接「设置摘要」语义（个人资料 / 账户安全 / 通知偏好 / 隐私 / 主题）。
 */
export default function ProfilePage() {
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="mx-auto max-w-7xl px-4 py-8">
        {/* 资料头 + 编辑表单 + 头像上传 */}
        <div className="mb-8">
          {/* userId 已废弃：UserProfile 改为按登录令牌主体自行读取资料，此处传空串占位 */}
          <UserProfile userId="" />
        </div>

        {/* 设置摘要（个人资料 / 安全 / 通知 / 隐私 / 主题） */}
        <div className="mb-8">
          <UserSettingsPage />
        </div>
      </div>
    </div>
  )
}
