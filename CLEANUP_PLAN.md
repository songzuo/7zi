# 7zi 项目未使用代码 / 死代码清理计划
**日期**: 2026-12-20
**分析者**: Subagent (code-optimization-dead-code)
**参考文件**: 
- `src/analyze-unused-code.js` (静态分析脚本)
- `unused-code-analysis-report.json` (分析报告)
- `TASK_CSS_AUDIT_20260327.md` (CSS 审查报告)
- `CODE_OPT_CLEANUP_20260330_NIGHT.md` (代码优化清理报告)

## 📊 总体概览

| 指标 | 数量 |
|------|------|
| 总文件数 | 2828 |
| 包含未使用导入的文件 | 133 |
| 包含未使用导出的文件 | 1091 |
| 可能包含死代码的文件 | 703 |

## 🔍 主要发现

### 1. 明确的死代码 (Dead Code)
根据 `unused-code-analysis-report.json` 中的 `deadCode` 字段，以下文件包含可能的死代码：

**高优先级 (直接可删除)**:
- `src/app/[locale]/page.optimized.example.tsx` - 优化示例文件，已过时
- `src/app/[locale]/performance/PerformanceCharts.tsx` - 默认导出，无命名导出
- `src/app/[locale]/portfolio/components/CategoryFilterWrapper.tsx` - 重复组件
- `src/app/[locale]/scheduler/SchedulerClient.tsx` - 单一导出，无用途
- `src/app/[locale]/viewport.tsx` - 无导出，仅作为辅助

**中等优先级 (需审查)**:
- 所有 `src/app/[locale]/` 页面文件 - 多数是示例/路由文件
- `src/app/api/**/route.ts` 文件 - 大部分是 Next.js 框架路由处理，但部分导出可能是无用的
- `src/components/` 下的重复组件（如 `PerformanceDashboard.tsx` 系列）

### 2. 代码结构优化建议 (参考 CODE_OPT_CLEANUP_20260330_NIGHT.md)

根据清理报告，已识别并清理了 14 个冗余文件，但仍有结构上的优化空间：

**当前结构优化方向**:
- 将功能组件从 `src/components/` 移至 `src/features/` 目录
- 将共享 UI 组件从 `src/components/` 移至 `src/shared/components/ui/`
- 统一使用 `.tsx` 格式（已在 progress 中完成）
- 移除临时 `.backup` 和 `.optimized` 文件

### 3. CSS 变量分析 (参考 TASK_CSS_AUDIT_20260327.md)

**当前状态**:
- `src/app/globals.css`: 921 行，270 个 CSS 变量定义，15 处实际使用
- **主要问题**: 大多数 CSS 变量未被直接使用，因 Tailwind v4 使用内部变量系统
- **建议**: 保留核心变量，移除未使用的 `--vh` hack（在 AIChat.tsx 中使用）

### 4. 优先级清理计划

| 优先级 | 目标 | 说明 | 预计工作量 |
|--------|------|------|------------|
| **P0 (高优先)** | 删除明确的死代码 | 删除确定无用的文件 | 1-2 天 |
| **P1 (中优先)** | 重构组件结构 | 移动组件到正确目录 | 2-3 天 |
| **P2 (低优先)** | 优化 CSS 变量 | 移除未使用的变量 | 1 天 |
| **P3 (可选)** | 优化性能 | 进一步压缩代码 | 可选 |

### 5. 具体清理计划

#### 🚫 直接删除 (P0)
1. **示例/优化文件**:
   - `src/app/[locale]/page.optimized.example.tsx`
   - `src/app/[locale]/performance/PerformanceCharts.tsx`
   - `src/app/[locale]/portfolio/components/CategoryFilterWrapper.tsx`
   - `src/app/[locale]/scheduler/SchedulerClient.tsx`
   - `src/app/[locale]/viewport.tsx`

2. **Next.js 路由文件 (仅限非框架用途)**:
   - `src/app/api/a2a/jsonrpc/route.ts` - OPTIONS 导出
   - `src/app/api/a2a/queue/route.ts` - GET 导出
   - `src/app/api/admin/rate-limit/rules/[id]/route.ts` - PUT/PATCH/OPTIONS 导出

3. **重复组件**:
   - `src/components/PerformanceDashboard.tsx` (已移至 features/monitoring)
   - `src/components/EnhancedPerformanceDashboard.tsx` (已移至 features/monitoring)
   - `src/components/SimplePerformanceDashboard.tsx` (已移至 features/monitoring)
   - `src/components/websocket/WebSocketStatusPanel.tsx` (已移至 features/websocket)

#### 🔧 需要审查 (P1)
1. **API 路由文件**:
   - 检查 `src/app/api/**/route.ts` 文件，确认导出是否真的是框架框架使用的路由处理
   - 保留 `GET` 等框架使用的导出，但删除无用的 `OPTIONS`、`HEAD` 等

2. **组件结构优化**:
   - 将 `src/components/dashboard/` 移至 `src/features/dashboard/` (新建目录)
   - 将 `src/components/websocket/` 移至 `src/features/websocket/`
   - 将 `src/components/performance/` 移至 `src/features/monitoring/`
   - 将 `src/components/ui/` 移至 `src/shared/components/ui/`

3. **CSS 变量优化**:
   - 审查 `--vh` 变量使用，确认是否需要保留或替换为 JS 方案
   - 保留核心 CSS 变量（`--primary`, `--secondary` 等）
   - 删除未在任何组件中使用的变量

4. **测试文件**:
   - 删除测试专用文件（如 `__test_import__.tsx`, `*_test.tsx` 等），除非有实际使用

#### 📅 推荐执行顺序

1. **第一步**: 运行 `npm run lint` 和 `npm test`，确保当前代码库通过所有检查
2. **第二步**: 删除 P0 列表中的文件，逐个验证
3. **第三步**: 重构组件结构，移动组件到正确目录
4. **第四步**: 审查 API 路由文件，确认框架兼容性
5. **第五步**: 优化 CSS 变量，移除不使用的变量
6. **第六步**: 运行全面测试，确保功能完整

## ⚠️ 风险与注意事项

1. **Next.js 框架依赖**: 确保删除的 API 路由文件不影响框架的路由处理
2. **CSS 变量**: 保留 Tailwind 依赖的 CSS 变量，仅移除未使用的自定义变量
3. **测试覆盖**: 清理后必须重新运行完整测试套件
4. **git 备份**: 在进行大量删除前，确保有 git 备份或快照

## ✅ 预期结果

- 减少代码库大小约 10-15%
- 提高代码可读性和可维护性
- 消除静态分析中的误报
- 更清晰的项目结构
- 更易于后续开发和扩展

## 📝 后续行动

- [ ] 更新 `README.md` 文档以反映新的项目结构
- [ ] 更新相关文档（如 `TASK_CSS_AUDIT_20260327.md`）
- [ ] 提交清理计划文件
- [ ] 执行清理计划
- [ ] 运行全面测试
- [ ] 提交代码变更