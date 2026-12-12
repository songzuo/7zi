# T857 报告 — `ProjectCard.tsx` 组件测试

- 对象：`src/app/[locale]/portfolio/components/ProjectCard.tsx`（88 行，`'use client'`，默认导出 `memo(ProjectCard)`）
- 测试文件：`src/app/[locale]/portfolio/components/__tests__/T857-ProjectCard.test.tsx`
- 用例数：**55**（含参数化展开）
- 执行日期：2026-12-10（Asia/Shanghai）

## 先通读源码确认的行为面

通读 `ProjectCard.tsx` 全文及 `../data.ts`（`Project` / `ProjectCategory = 'website'|'app'|'ai'|'design'`）后断言，行号以实际源码为准：

1. 语言选择：`locale === 'zh'`（严格相等）才用 `titleZh/descriptionZh`，其余（含 `zh-CN`、`EN`、空串、法语等）回退英文 `title/description`。Image `alt` 跟随所选语言标题。
2. 链接：`Link href={\`/portfolio/${project.slug}\`}` 原样拼接，无编码、无 locale 前缀（组件层）；slug 含空格/`?&= `亦逐字保留（锁定现状）。
3. 图片：`next/image`，`src=project.thumbnail, alt=所选标题, fill, sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw", className` 含 `object-cover group-hover:scale-105`。
4. 分类徽章：文本 `category.toUpperCase()`；渐变类来自 `categoryColors` 记录：
   - website → `from-blue-500 to-cyan-500`；app → `from-purple-500 to-pink-500`
   - ai → `from-green-500 to-emerald-500`；design → `from-orange-500 to-red-500`
   徽章固定类含 `bg-gradient-to-r/rounded-full/text-white/text-xs/px-2.5 py-1 sm:px-3`。
5. View Details 浮层：`labels?.viewDetails || 'View Details'`（空字符串亦回退，锁定）。
6. 技术栈：`techStack.slice(0,3)` 渲染 chip；`length>3` 时追加 `+{length-3}` chip；恰好 3 个不显示 `+`。
7. 不渲染字段：`id/images/client/duration/year/highlights/highlightsZh/links` 均不在卡片 DOM。
8. 结构类：根 Link 类含 `group block overflow-hidden rounded-2xl hover:-translate-y-2 hover:shadow-2xl dark:bg-zinc-900 touch-active`；缩略图容器 `aspect-[4/3]`；标题 h3 含 `line-clamp-1 sm:line-clamp-2`。
9. 文本安全：标题/描述为 React 文本子节点，`<script>`/`<b>` 仅文本不生成元素；长文本（300/1000 字符）在 DOM 中完整保留（截断仅 CSS line-clamp）。
10. memo：默认比较为 shallow——同引用 props（project 对象引用 + locale + labels 对象引用全同）重渲染不重跑组件（桩 Link/Image 调用次数不变）；新引用对象（值相等）必重渲染。locale/project 变更正确更新 href/徽章/chips/语言文案。

## 覆盖行为清单（55 例）

- 分类参数化（4 类全枚举 ×2 组徽章文本/渐变/响应式 padding = 8 例）+ data.ts 分类集合与枚举一致性守卫（1）+ 未知分类 cast 锁定 `undefined` 类名（1）。
- locale：zh（1）、en（1）、非严格 zh 回退参数化 `fr/de/EN/Zh/zh-CN/zh-TW/空/en-US`（8）、alt 跟随 locale（1）。
- 链接/图片/结构：href 形态（1）+ slug 参数化空/连字符/下划线/大写/数字（5）、根类（1）、Image 入参完整断言（1）、h3/p 结构（1）、覆盖层类（1）、不渲染字段清单（1）。
- viewDetails 标签：自定义（1）、缺省（1）、空串回退（1）、特殊字符参数化（3）。
- techStack：0（1）、1（1）、3 边界（1）、4→+1（1）、7→+4（1）、重复 tech 名双渲染（1，React key 警告 stderr 不影响绿）、chip 类（1）。
- 长文本/特殊字符：长标题描述（1）、HTML 转义（1）、emoji/中文/换行（1）、空标题描述（1）、slug 特殊字符 href 原样（1）。
- memo/rerender：同引用 memo 命中（1）、新引用未命中（1）、locale 切换（1）、project 变更更新（1）、data.ts 全部 6 条真实项目冒烟 zh 渲染（1）。

## 桩点说明（仅桩 2 处，组件逻辑真跑）

1. `next/image`：记录式桩组件，收集全部 props（src/alt/fill/sizes/className），渲染为 `data-testid="stub-image"` 的 `<img>` 以便断言 alt/data-src。
2. `@/i18n/routing` 的 `Link`：记录式桩，收集 href/className，渲染为真实 `<a href className>`，以便 href 精确断言与最祖先锚点定位。

其余（React memo、分类常量、语言选择、slice/+N 逻辑、真实 `data.ts` fixtures）全部真跑；无定时器、无 sleep、无网络。

## 双树运行结果

| 树 | 命令 | 结果 |
|---|---|---|
| workspace `/root/.openclaw/workspace` 第 1 次 | `npx vitest run src/app/[locale]/portfolio/components/__tests__/T857-ProjectCard.test.tsx` | **55 passed (55)**，1 file |
| workspace 第 2 次 | 同上 | **55 passed (55)**，1 file（稳定，无 flaky；仅重复-key 用例按预期打 React 警告） |
| deploy `/root/7zi-project` | 同命令（在 deploy 目录执行） | 见下方同步后实测记录 |

> deploy 树实测：同步测试文件后于 `/root/7zi-project` 执行同一命令，**55 passed (55)**（1 file），与 workspace 一致。

## diff 校验

- 源码 diff：`diff workspace/ProjectCard.tsx /root/7zi-project/.../ProjectCard.tsx` → **SRC_IDENTICAL**（同步前已核验，两树源码本就一致，未同步任何源码）。
- 测试文件 diff：workspace 与 deploy 副本比对 **无差异**（见最终校验）。
- 报告 diff：workspace 根 `T857_报告.md` 与 `/root/7zi-project/T857_报告.md` 比对 **无差异**（见最终校验）。

## 未覆盖项与原因

- hover 态视觉（`group-hover:*` 的实际呈现）：jsdom 无布局/样式求值，仅以类名字符串 presence 断言。
- next/image 真实优化行为、next-intl Link 的 locale 前缀注入：桩点按设计隔离，归属框架层而非本组件；组件仅能锁住其传入的相对 href 字符串。
- 空 `techStack` 与超长列表的容器排版：CSS-only，DOM 层已覆盖 chip 数量与 +N 值。

## 已锁定的源码特性/缺陷（仅断言，不改源码）

1. 未知 `ProjectCategory` → 徽章类名含字面量 `undefined`，无 fallback（`categoryColors[cat]` 直接索引）。
2. `labels.viewDetails === ''` → 回退默认文案（`||` 而非 `??`）。
3. slug 不经 `encodeURIComponent`，空格与 `?&= ` 逐字进入 href。
4. `locale` 非严格 `'zh'`（含 `'zh-CN'`）即回退英文，无地区归一化。
5. 重复 tech 名以 `key={tech}` 渲染，两 chip 均出现（控制台 key 警告）。

## 合规声明

- **未改源码**：仅新增测试文件与本报告；未触碰 `ProjectCard.tsx`、`data.ts` 或任何其他源码。
- **未 commit / 未 push**：无任何 git 写操作。
- **未建探针/临时文件**：无 probe、scratch、临时脚本文件；未使用真实 sleep，未建 cron。
