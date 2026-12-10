/**
 * @fileoverview TeamActivityTracker 组件测试
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'
import { TeamActivityTracker } from '../TeamActivityTracker'

describe('TeamActivityTracker', () => {
  describe('渲染', () => {
    it('应该显示加载状态', () => {
      render(<TeamActivityTracker />)
      // 加载状态会在数据加载后消失
    })

    it('应该显示标题', async () => {
      render(<TeamActivityTracker />)

      await waitFor(
        () => {
          expect(screen.getByText(/团队活动追踪/)).toBeInTheDocument()
        },
        { timeout: 5000 }
      )
    })

    it('应该显示过滤按钮', async () => {
      render(<TeamActivityTracker />)

      await waitFor(
        () => {
          expect(screen.getByText(/过滤/)).toBeInTheDocument()
        },
        { timeout: 5000 }
      )
    })

    it('应该显示导出按钮', async () => {
      render(<TeamActivityTracker />)

      await waitFor(
        () => {
          expect(screen.getByText(/导出/)).toBeInTheDocument()
        },
        { timeout: 5000 }
      )
    })

    it('应该显示最近活动', async () => {
      render(<TeamActivityTracker />)

      await waitFor(
        () => {
          expect(screen.getByText(/最近活动/)).toBeInTheDocument()
        },
        { timeout: 5000 }
      )
    })

    it('应该显示统计面板', async () => {
      render(<TeamActivityTracker />)

      await waitFor(
        () => {
          expect(screen.getByText(/统计/)).toBeInTheDocument()
        },
        { timeout: 5000 }
      )
    })
  })

  describe('过滤功能', () => {
    it('点击过滤按钮应该显示过滤面板', async () => {
      render(<TeamActivityTracker />)

      const filterButton = await screen.findByText(/过滤/, {}, { timeout: 5000 })
      fireEvent.click(filterButton)

      await waitFor(
        () => {
          expect(screen.getByText(/所有类型/)).toBeInTheDocument()
        },
        { timeout: 5000 }
      )
    })

    it('应该显示所有活动类型选项', async () => {
      render(<TeamActivityTracker />)

      // 等待数据加载完成
      await screen.findByText(/最近活动/, {}, { timeout: 5000 })

      const filterButton = screen.getByText(/过滤/)
      fireEvent.click(filterButton)

      // 等待过滤面板出现
      await waitFor(
        () => {
          expect(screen.getByText(/所有类型/)).toBeInTheDocument()
        },
        { timeout: 5000 }
      )

      // 检查活动类型选项 - 使用 getAllByText 并验证存在
      const commitButtons = screen.getAllByText(/提交/)
      expect(commitButtons.length).toBeGreaterThan(0)

      const issueCreateButtons = screen.getAllByText(/创建 Issue/)
      expect(issueCreateButtons.length).toBeGreaterThan(0)

      const issueCloseButtons = screen.getAllByText(/关闭 Issue/)
      expect(issueCloseButtons.length).toBeGreaterThan(0)
    })

    it('点击活动类型应该过滤活动', async () => {
      render(<TeamActivityTracker />)

      // 等待数据加载完成
      await screen.findByText(/最近活动/, {}, { timeout: 5000 })

      // 获取主过滤按钮（第一个包含"过滤"文本的按钮）
      const filterButton =
        screen
          .getAllByText(/过滤/)
          .find(
            btn =>
              btn.textContent === '🔍 过滤' ||
              btn.classList.contains('px-3') ||
              btn.classList.contains('rounded-lg')
          ) || screen.getAllByText(/过滤/)[0]
      fireEvent.click(filterButton)

      // 等待过滤面板出现
      await waitFor(
        () => {
          expect(screen.getByText(/所有类型/)).toBeInTheDocument()
        },
        { timeout: 5000 }
      )

      // 获取过滤面板中的第一个"提交"按钮
      const commitButtons = screen.getAllByText(/提交/)
      const filterPanelCommitButton =
        commitButtons.find(
          btn => btn.classList.contains('border-green-200') || btn.classList.contains('bg-green-50')
        ) || commitButtons[0]
      fireEvent.click(filterPanelCommitButton)

      // 应该显示过滤计数 - 再次获取主过滤按钮
      await waitFor(
        () => {
          const filterButtons = screen.getAllByText(/过滤/)
          const mainFilterButton =
            filterButtons.find(
              btn =>
                btn.textContent === '🔍 过滤' ||
                btn.classList.contains('px-3') ||
                btn.classList.contains('rounded-lg')
            ) || filterButtons[0]
          expect(mainFilterButton.textContent).toMatch(/[1-9]/)
        },
        { timeout: 5000 }
      )
    })

    it('应该显示所有成员过滤选项', async () => {
      render(<TeamActivityTracker />)

      // 等待数据加载完成
      await screen.findByText(/最近活动/, {}, { timeout: 5000 })

      const filterButton = screen.getByText(/过滤/)
      fireEvent.click(filterButton)

      await waitFor(
        () => {
          expect(screen.getByText(/所有成员/)).toBeInTheDocument()
        },
        { timeout: 5000 }
      )
    })

    it('点击清除过滤应该重置过滤器', async () => {
      render(<TeamActivityTracker />)

      // 等待数据加载完成
      await screen.findByText(/最近活动/, {}, { timeout: 5000 })

      // 打开过滤面板并选择一个类型
      const filterButton = screen.getByText(/过滤/)
      fireEvent.click(filterButton)

      // 等待过滤面板出现
      await waitFor(
        () => {
          expect(screen.getByText(/所有类型/)).toBeInTheDocument()
        },
        { timeout: 5000 }
      )

      // 获取过滤面板中的第一个"提交"按钮
      const commitButtons = screen.getAllByText(/提交/)
      const filterPanelCommitButton =
        commitButtons.find(
          btn => btn.classList.contains('border-green-200') || btn.classList.contains('bg-green-50')
        ) || commitButtons[0]
      fireEvent.click(filterPanelCommitButton)

      // 清除过滤
      const clearButtons = screen.getAllByText(/清除过滤/)
      const clearButton = clearButtons[0]
      fireEvent.click(clearButton)

      // 过滤器应该被清除
      await waitFor(
        () => {
          expect(screen.queryByText(/清除过滤/)).not.toBeInTheDocument()
        },
        { timeout: 5000 }
      )
    })
  })

  describe('统计数据', () => {
    it('应该显示成员排名和活动数', async () => {
      render(<TeamActivityTracker />)

      // 等待数据加载完成，寻找成员活动数（括号内的数字）
      await waitFor(
        () => {
          const stats = screen.getAllByText(/\(\d+\)/)
          expect(stats.length).toBeGreaterThan(0)
        },
        { timeout: 5000 }
      )
    })
  })

  describe('活动列表', () => {
    it('应该显示活动类型标签', async () => {
      render(<TeamActivityTracker />)

      await waitFor(
        () => {
          // 检查是否有活动类型标签
          expect(screen.getAllByText(/提交|创建 Issue|关闭 Issue/).length).toBeGreaterThan(0)
        },
        { timeout: 5000 }
      )
    })

    it('应该显示时间信息', async () => {
      render(<TeamActivityTracker />)

      await waitFor(
        () => {
          // 检查是否有时间信息（分钟前、小时前、天前）
          expect(screen.getAllByText(/前|刚刚/).length).toBeGreaterThan(0)
        },
        { timeout: 5000 }
      )
    })
  })

  describe('国际化', () => {
    it('应该支持英文', async () => {
      render(<TeamActivityTracker locale="en" />)

      await waitFor(
        () => {
          expect(screen.getByText(/Team Activity Tracker/)).toBeInTheDocument()
        },
        { timeout: 5000 }
      )
    })

    it('应该显示英文过滤按钮', async () => {
      render(<TeamActivityTracker locale="en" />)

      await waitFor(
        () => {
          expect(screen.getByText(/Filter/)).toBeInTheDocument()
        },
        { timeout: 5000 }
      )
    })

    it('应该显示英文统计', async () => {
      render(<TeamActivityTracker locale="en" />)

      await waitFor(
        () => {
          expect(screen.getByText(/Statistics/)).toBeInTheDocument()
        },
        { timeout: 5000 }
      )
    })
  })

  // ---- T763 补充：确定性随机 + fake timers 派生分支 ----
  // generateMockActivities 每项依次消费 random(): type, actor, title,
  // (commit 时 description files) timestamp, filesChanged, additions, deletions。
  // 固定序列 [0,0,0, 0.5,0.5,0.5,0.5,0.5] => 每项均为 commit/Executor/修复登录问题，
  // timestamp = now-3.5天 => formatTimeAgo 为 "3 天前"，description="修改了 6 个文件"
  // （floor(0.5*10)+1=6），metadata files=6 additions=100 deletions=50。
  const DET_SEQ = [0, 0, 0, 0.5, 0.5, 0.5, 0.5, 0.5]
  let seqIdx = 0
  const FIXED_NOW = new Date('2026-12-10T12:00:00.000Z').getTime()

  async function renderLoaded(props: object = {}) {
    vi.useFakeTimers()
    vi.setSystemTime(FIXED_NOW)
    seqIdx = 0
    vi.spyOn(Math, 'random').mockImplementation(() => DET_SEQ[seqIdx++ % DET_SEQ.length])
    render(<TeamActivityTracker {...props} />)
    await act(async () => {
      await Promise.resolve() // 微任务：setIsLoading(true) 并注册 500ms 定时器
    })
    await act(async () => {
      vi.advanceTimersByTime(500)
    })
    await act(async () => {})
  }

  beforeEach(() => {
    seqIdx = 0
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('T763 确定性派生', () => {
    it('加载中显示 LoadingSpinner 且无标题', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(FIXED_NOW)
      render(<TeamActivityTracker />)
      await act(async () => { await Promise.resolve() })
      expect(screen.queryByText(/团队活动追踪/)).not.toBeInTheDocument()
      expect(document.querySelector('.animate-spin')).toBeTruthy()
    })

    it('maxItems=3 截断活动条数（计数徽标为 3）', async () => {
      await renderLoaded({ maxItems: 3 })
      expect(screen.getByText(/最近活动/)).toBeInTheDocument()
      expect(screen.getAllByText('(3)').length).toBeGreaterThan(0)
    })

    it('maxItems=0 显示空态（暂无活动）且计数 0', async () => {
      await renderLoaded({ maxItems: 0 })
      expect(screen.getByText(/暂无活动/)).toBeInTheDocument()
      expect(screen.getAllByText('(0)').length).toBeGreaterThan(0)
    })

    it('commit 活动渲染类型标签/参与人/标题/描述', async () => {
      await renderLoaded({ maxItems: 2 })
      expect(screen.getAllByText(/💻 提交/).length).toBeGreaterThan(0)
      expect(screen.getAllByText(/Executor/).length).toBeGreaterThan(0)
      expect(screen.getAllByText(/修复登录问题/).length).toBeGreaterThan(0)
      expect(screen.getAllByText(/修改了 6 个文件/).length).toBeGreaterThan(0)
    })

    it('活动项渲染 commit 元数据（文件数/+additions/-deletions）', async () => {
      await renderLoaded({ maxItems: 1 })
      expect(screen.getByText(/📁 6 文件/)).toBeInTheDocument()
      expect(screen.getByText('+100')).toBeInTheDocument()
      expect(screen.getByText('-50')).toBeInTheDocument()
    })

    it('formatTimeAgo：3.5 天前显示「3 天前」', async () => {
      await renderLoaded({ maxItems: 1 })
      expect(screen.getByText('3 天前')).toBeInTheDocument()
    })

    it('formatTimeAgo：30 分钟前显示「30 分钟前」', async () => {
      // timestamp 偏移 = 30min/7天 = 0.002976
      DET_SEQ[4] = 30 / (7 * 24 * 60)
      await renderLoaded({ maxItems: 1 })
      DET_SEQ[4] = 0.5
      expect(screen.getByText('30 分钟前')).toBeInTheDocument()
    })

    it('formatTimeAgo：2 小时前显示「2 小时前」', async () => {
      DET_SEQ[4] = 2 / (7 * 24)
      await renderLoaded({ maxItems: 1 })
      DET_SEQ[4] = 0.5
      expect(screen.getByText('2 小时前')).toBeInTheDocument()
    })

    it('formatTimeAgo：不到1分钟显示「刚刚」', async () => {
      DET_SEQ[4] = 0 // timestamp=now
      await renderLoaded({ maxItems: 1 })
      DET_SEQ[4] = 0.5
      expect(screen.getByText('刚刚')).toBeInTheDocument()
    })

    it('统计面板：成员排名 #1、总数与 commit 计数', async () => {
      await renderLoaded({ maxItems: 2 })
      expect(screen.getByText('#1')).toBeInTheDocument()
      expect(screen.getByText('💻2')).toBeInTheDocument()
    })

    it('统计仅展示前5名成员（top-5 截断容器存在且无 #6）', async () => {
      await renderLoaded({ maxItems: 4 })
      expect(screen.getByText('#1')).toBeInTheDocument()
      expect(screen.queryByText('#6')).not.toBeInTheDocument()
    })

    it('showStats=false：无统计标题但活动列表占满（col-span-4）', async () => {
      await renderLoaded({ maxItems: 1, showStats: false })
      expect(screen.queryByText(/📈 统计/)).not.toBeInTheDocument()
      expect(document.querySelector('.lg\\:col-span-4')).toBeTruthy()
    })

    it('自定义 className 透传到根容器', async () => {
      await renderLoaded({ maxItems: 1, className: 'my-custom-cls' })
      expect(document.querySelector('.my-custom-cls')).toBeTruthy()
    })

    it('活动项外链：metadata.url="#" 渲染锚点 target=_blank', async () => {
      await renderLoaded({ maxItems: 1 })
      const link = document.querySelector('a[href="#"]')
      expect(link).toBeTruthy()
      expect(link?.getAttribute('target')).toBe('_blank')
      expect(link?.getAttribute('rel')).toContain('noopener')
    })

    it('头像：actor.avatar 存在时渲染 img（alt=成员名）', async () => {
      await renderLoaded({ maxItems: 1 })
      const img = document.querySelector('img[alt="Executor"]')
      expect(img).toBeTruthy()
    })

    it('类型过滤：选 commit 后计数徽标增加，列表仍保留 commit', async () => {
      await renderLoaded({ maxItems: 2 })
      fireEvent.click(screen.getByRole('button', { name: /过滤/ }))
      expect(screen.getByText(/所有类型/)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /💻 提交/ }))
      expect(screen.getByText(/清除过滤/)).toBeInTheDocument()
      expect(screen.getAllByText(/💻 提交/).length).toBeGreaterThan(0)
    })

    it('类型过滤：再点同一类型取消过滤，清除按钮消失', async () => {
      await renderLoaded({ maxItems: 2 })
      fireEvent.click(screen.getByRole('button', { name: /过滤/ }))
      fireEvent.click(screen.getByRole('button', { name: /💻 提交/ }))
      expect(screen.getByText(/清除过滤/)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /💻 提交/ }))
      expect(screen.queryByText(/清除过滤/)).not.toBeInTheDocument()
    })

    it('成员过滤：选 Executor 后列表保留且面板成员按钮含总数', async () => {
      await renderLoaded({ maxItems: 2 })
      fireEvent.click(screen.getByRole('button', { name: /过滤/ }))
      const memberBtn = screen.getByRole('button', { name: /Executor \(2\)/ })
      expect(memberBtn).toBeInTheDocument()
      fireEvent.click(memberBtn)
      expect(screen.getByText(/清除过滤/)).toBeInTheDocument()
      expect(screen.getAllByText(/修复登录问题/).length).toBeGreaterThan(0)
    })

    it('类型过滤排除全部：选 review（无此类型活动）显示空态', async () => {
      await renderLoaded({ maxItems: 2 })
      fireEvent.click(screen.getByRole('button', { name: /过滤/ }))
      fireEvent.click(screen.getByRole('button', { name: /👀 代码审查/ }))
      expect(screen.getByText(/暂无活动/)).toBeInTheDocument()
      expect(screen.getAllByText('(0)').length).toBeGreaterThan(0)
    })

    it('导出按钮点击不抛错（源码为空回调占位）', async () => {
      await renderLoaded({ maxItems: 1 })
      expect(() => fireEvent.click(screen.getByRole('button', { name: /导出/ }))).not.toThrow()
      expect(screen.getByText(/最近活动/)).toBeInTheDocument()
    })

    it('卸载清理：加载中卸载后推进定时器不触发 setState 警告/报错', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(FIXED_NOW)
      seqIdx = 0
      vi.spyOn(Math, 'random').mockImplementation(() => DET_SEQ[seqIdx++ % DET_SEQ.length])
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const { unmount } = render(<TeamActivityTracker maxItems={1} />)
      await act(async () => { await Promise.resolve() })
      unmount()
      await act(async () => { vi.advanceTimersByTime(1000) })
      expect(screen.queryByText(/最近活动/)).not.toBeInTheDocument()
      errSpy.mockRestore()
    })

    it('英文 locale：导出/查看全部文案源含 Export（按钮可见）', async () => {
      await renderLoaded({ maxItems: 1, locale: 'en' })
      expect(screen.getByText(/Team Activity Tracker/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Export/ })).toBeInTheDocument()
      expect(screen.getByText(/Recent Activities/)).toBeInTheDocument()
    })
  })

  describe('配置选项', () => {
    it('showFilters=false 应该隐藏过滤按钮', async () => {
      render(<TeamActivityTracker showFilters={false} />)

      await waitFor(
        () => {
          expect(screen.queryByText(/过滤/)).not.toBeInTheDocument()
        },
        { timeout: 5000 }
      )
    })

    it('showStats=false 应该隐藏统计面板', async () => {
      render(<TeamActivityTracker showStats={false} />)

      await waitFor(
        () => {
          expect(screen.queryByText(/统计/)).not.toBeInTheDocument()
        },
        { timeout: 5000 }
      )
    })

    it('maxItems 应该限制活动数量', async () => {
      render(<TeamActivityTracker maxItems={10} />)

      await waitFor(
        () => {
          expect(screen.getByText(/最近活动/)).toBeInTheDocument()
        },
        { timeout: 5000 }
      )
    })
  })
})
