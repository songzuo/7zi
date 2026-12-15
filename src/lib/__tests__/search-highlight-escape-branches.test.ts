/**
 * search-filter.highlightSearchTerm 转义分支补测（新文件）
 *
 * 既有覆盖：T1125-search-filter.test.ts 锁定 fuzzy/pinyin 高亮颜色与精确分支，
 * src/test/security/search-highlight-xss.test.tsx 锁定精确命中/空查询/未命中
 * 三条路径的 HTML 转义。但以下情形此前无测试锁定：
 * - fuzzy（橙标）/ pinyin（蓝标）命中时，前后文中的不可信 HTML 也须转义
 *   （impl 三个分支都调 escapeHighlightText，回退即 XSS）
 * - 精确命中片段本身含 `<` 时，`<mark>` 内部内容也须转义
 * - 单引号 `'` -> `&#39;`、字面实体文本 `&lt;` 输入不得被二次解码放行
 * - 空白查询（非仅空串）同样走转义早退路径
 *
 * Run: npx vitest run src/lib/__tests__/search-highlight-escape-branches.test.ts
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { highlightSearchTerm, clearAllCaches } from '../search-filter'

beforeEach(() => {
  clearAllCaches()
})

describe('highlightSearchTerm fuzzy 分支转义', () => {
  it('fuzzy 命中时前后文的 <script> 被转义，仅 <mark> 为真实标签', () => {
    // 'wrld' 非子串、编辑距离 1（缺 o）→ 走 fuzzy 橙标分支
    const out = highlightSearchTerm('<script>Hello</script> World', 'wrld', {
      fuzzyMatch: true,
    })
    expect(out).toContain('bg-orange-200')
    expect(out).toContain('<mark')
    expect(out).not.toContain('<script>')
    expect(out).toContain('&lt;script&gt;')
    expect(out).toContain('&lt;/script&gt;')
  })

  it('fuzzy 未命中时整段转义返回（无裸标签）', () => {
    const out = highlightSearchTerm('<img src=x onerror=alert(1)>', 'zzzzzz', {
      fuzzyMatch: true,
    })
    expect(out).not.toContain('<img')
    expect(out).not.toContain('<mark')
    expect(out).toContain('&lt;img')
  })
})

describe('highlightSearchTerm pinyin 分支转义', () => {
  it('pinyin 命中时前后文的 HTML 标签被转义，仅 <mark> 为真实标签', () => {
    // 单音节 'deng' 命中带空格拼音串 → 走 pinyin 蓝标分支（见 T1125 QUIRK 说明）
    const out = highlightSearchTerm('<b>登录</b>系统', 'deng', { pinyinMatch: true })
    expect(out).toContain('bg-blue-200')
    expect(out).toContain('<mark')
    expect(out).not.toContain('<b>')
    expect(out).not.toContain('</b>')
    expect(out).toContain('&lt;b&gt;')
    expect(out).toContain('&lt;/b&gt;')
  })
})

describe('highlightSearchTerm 命中片段与字符转义', () => {
  it('精确命中片段本身含 < 时 <mark> 内部同样转义', () => {
    const out = highlightSearchTerm('x <b> y', '<b>')
    expect(out).toContain('&lt;b&gt;</mark>')
    expect(out).not.toContain('<b>')
    // 仅允许自身生成的 <mark>/</mark> 作为真实标签出现
    expect(out.match(/</g)).toHaveLength(2)
  })

  it("单引号转义为 &#39;，& 与 \" 同样实体化", () => {
    const out = highlightSearchTerm(`it's a & "test" <ok>`, 'nomatchhere')
    expect(out).toBe('it&#39;s a &amp; &quot;test&quot; &lt;ok&gt;')
  })

  it('字面实体文本输入不被放行：&lt; 先转 & 再输出 &amp;lt;', () => {
    const out = highlightSearchTerm('&lt;img&gt;', 'zzz')
    expect(out).toBe('&amp;lt;img&amp;gt;')
    expect(out).not.toContain('&lt;img')
    expect(out).not.toContain('<img')
  })

  it('空白查询走转义早退路径（不只是空字符串）', () => {
    const out = highlightSearchTerm('<i>x</i>', '   ')
    expect(out).toBe('&lt;i&gt;x&lt;/i&gt;')
    expect(out).not.toContain('<i>')
  })

  it('无特殊字符时普通高亮行为不变（回归锚点）', () => {
    const out = highlightSearchTerm('Hello World', 'World')
    expect(out).toContain('bg-yellow-200')
    expect(out).toContain('>World</mark>')
    expect(out.startsWith('Hello ')).toBe(true)
  })
})
