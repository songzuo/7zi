# R191-A 前端性能 / CLS 复测与改进（2026-12-12）

## 方法
- 全量扫描 `src/**/*.tsx`（排除 `__tests__`/`test`）的 `next/image` `<Image>` 标签，逐项检查：alt、width/height（或 fill+aspect 容器）、loading=lazy、decoding=async、sizes 与 width 对齐。
- 字体复测：`src/app/layout.tsx` Geist/Geist_Mono 已用 `next/font/google` + `display:'swap'` + `preload:true`，无 CLS 风险，未改动。
- 审查后排除项（记录备查，本次不改以控风险）：
  - `OptimizedImage.tsx` / `LazyLoadImage.tsx` / `shared/ui.tsx`：组件内部已做 lazy/priority 条件逻辑或 blur 占位，静态扫描误报。
  - `MemberCard`、`SearchFilter`、`TaskBoard*`、`TaskCardMobile`、`AvatarUpload`、会议/房间头像：位于首屏交互区或为用户即时预览，强制 lazy 可能延迟关键头像；且多已带 sizes。如需进一步优化建议单独评估。
  - 无裸 `<img>` 于生产代码（仅测试 mock）。

## 本次修复（低风险：仅新增属性，不改布局/逻辑）
| 文件 | 修复 |
|---|---|
| `src/app/[locale]/portfolio/[slug]/page.tsx` | 截图列表图（map 渲染，fill）加 `loading="lazy" decoding="async"`（已有 sizes；首图 priority 豁免不变） |
| `src/app/[locale]/tasks/page.tsx` | assignee 头像加 `sizes="20px" loading="lazy" decoding="async"` |
| `src/components/TeamActivityTracker.tsx` | actor 头像加 `sizes="32px" loading="lazy" decoding="async"` |
| `src/components/collaboration/ConnectionStatus.tsx` | 用户头像加 `sizes="24px" loading="lazy" decoding="async"` |
| `src/components/multimodal/ImageUploader.tsx` | 上传预览加 `sizes="100vw" decoding="async"`（用户刚上传即时预览，故不加 lazy；sizes 防优化器按默认大 srcset 过量下载） |
| `src/components/dashboard/RecentActivity.tsx`、`src/components/ActivityLog.tsx`、`src/app/[locale]/portfolio/components/ProjectCard.tsx` | 工作区已有未提交同类修复（前序轮次），本次复测确认纳入并一并提交 |
| `scripts/check-image-loading.mjs` | 覆盖范围由 2 → 9 个文件；fill 图片豁免 width/height、priority 豁免 lazy/decoding（口径与 R189-A 一致） |

## CLS 结论
- 所有被扫 `<Image>` 均有 width+height 或 fill+受限宽高比容器（`aspect-video` 等），无尺寸缺失型 CLS 风险新增项。
- 列表头像补 sizes 后，优化器不再按 100vw 默认 srcset下发过量变体（带宽/CPU 收益），且 width/height 未变，布局不变。

## 验证
- `node scripts/check-image-loading.mjs` → `checked=10 failures=0`（含 slug 页 priority 首图自动豁免）。
- `npx tsc --noEmit --skipLibCheck` → exit 0。
- 说明：`src/lib/logger/*`、workflow-service、README 等他人未提交改动未触碰，本提交仅含上述 9 个前端文件 + 本报告。
