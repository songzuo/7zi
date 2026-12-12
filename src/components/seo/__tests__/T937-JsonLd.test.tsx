/**
 * T937：seo/JsonLd.tsx 补测
 * 覆盖：Organization/WebSite/Breadcrumb/SoftwareApplication 四个组件的基本
 * 渲染、必选/可选 props 边界（logo 相对/绝对路径、空数组、默认 offers)、
 * 输出结构（排序/类型/字段）、< 转义的 XSS 防护、超长/特殊字符。
 * 既有 JsonLd.test.tsx 已覆盖 11 例基础；本文件只补新增分支，不与既有重复断言。
 * 纯展示组件：无 fetch/导航，可直接 render 后解析 script 文本中的 JSON。
 */
import React from 'react'
import { render } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import {
  OrganizationJsonLd,
  WebSiteJsonLd,
  BreadcrumbJsonLd,
  SoftwareApplicationJsonLd,
} from '../JsonLd'

function parseLd(container: HTMLElement): Record<string, unknown> {
  const script = container.querySelector('script[type="application/ld+json"]')
  if (!script) throw new Error('no ld+json script found')
  return JSON.parse(script.textContent ?? '') as Record<string, unknown>
}

function rawLd(container: HTMLElement): string {
  const script = container.querySelector('script[type="application/ld+json"]')
  return script?.textContent ?? ''
}

describe('T937 OrganizationJsonLd', () => {
  it('基本渲染：@type=Organization 且含 name/url，无 logo/description 字段', () => {
    const { container } = render(
      <OrganizationJsonLd name="示例公司" url="https://example.com" />
    )
    const data = parseLd(container)
    expect(data['@type']).toBe('Organization')
    expect(data['@context']).toBe('https://schema.org')
    expect(data.name).toBe('示例公司')
    expect(data.url).toBe('https://example.com')
    expect(data.logo).toBeUndefined()
    expect(data.description).toBeUndefined()
  })

  it('相对路径 logo 拼接为 url+logo（不含重复斜杠时原样相加）', () => {
    const { container } = render(
      <OrganizationJsonLd name="A" url="https://example.com" logo="/logo.png" />
    )
    expect(parseLd(container).logo).toBe('https://example.com/logo.png')
  })

  it('绝对 http logo 保持不变', () => {
    const { container } = render(
      <OrganizationJsonLd name="A" url="https://example.com" logo="https://cdn.example.com/l.png" />
    )
    expect(parseLd(container).logo).toBe('https://cdn.example.com/l.png')
  })

  it('http 开头但非 https 的 logo 视为绝对路径', () => {
    const { container } = render(
      <OrganizationJsonLd name="A" url="https://ex.com" logo="http://cdn.ex.com/l.png" />
    )
    expect(parseLd(container).logo).toBe('http://cdn.ex.com/l.png')
  })

  it('空字符串 logo/description 不出现（falsy 分支）', () => {
    const { container } = render(
      <OrganizationJsonLd name="A" url="https://ex.com" logo="" description="" />
    )
    const data = parseLd(container)
    expect(data.logo).toBeUndefined()
    expect(data.description).toBeUndefined()
  })

  it('description 出现时透传', () => {
    const { container } = render(
      <OrganizationJsonLd name="A" url="https://ex.com" description="简介文本" />
    )
    expect(parseLd(container).description).toBe('简介文本')
  })

  it('特殊字符 name（含 </script> 样文本）被转义为 \\u003c', () => {
    const { container } = render(
      <OrganizationJsonLd name="x</script><script>alert(1)</script>" url="https://ex.com" />
    )
    const raw = rawLd(container)
    expect(raw).not.toContain('</script><script>')
    expect(raw).toContain('\\u003c/script>')
    // 且 JSON 解析后值与原始一致
    expect(parseLd(container).name).toBe('x</script><script>alert(1)</script>')
  })

  it('超长 name 不截断完整呈现', () => {
    const long = '名'.repeat(500)
    const { container } = render(
      <OrganizationJsonLd name={long} url="https://ex.com" />
    )
    expect(parseLd(container).name).toBe(long)
  })
})

describe('T937 WebSiteJsonLd', () => {
  it('基本渲染：@type=WebSite 且无 potentialAction', () => {
    const { container } = render(<WebSiteJsonLd name="站点" url="https://ex.com" />)
    const data = parseLd(container)
    expect(data['@type']).toBe('WebSite')
    expect(data.potentialAction).toBeUndefined()
    expect(data.description).toBeUndefined()
  })

  it('potentialAction 目标为字符串时原样写入，queryInput 缺省为 required name=search_term_string', () => {
    const { container } = render(
      <WebSiteJsonLd name="S" url="https://ex.com" potentialAction={{ target: 'https://ex.com/s?q={q}' }} />
    )
    const pa = parseLd(container).potentialAction as Record<string, unknown>
    expect(pa['@type']).toBe('SearchAction')
    expect(pa.target).toBe('https://ex.com/s?q={q}')
    expect(pa['query-input']).toBe('required name=search_term_string')
  })

  it('potentialAction.target 为数组、自定义 queryInput 透传', () => {
    const { container } = render(
      <WebSiteJsonLd
        name="S" url="https://ex.com"
        potentialAction={{ target: ['https://ex.com/a', 'https://ex.com/b'], queryInput: 'required name=term' }}
      />
    )
    const pa = parseLd(container).potentialAction as Record<string, unknown>
    expect(pa.target).toEqual(['https://ex.com/a', 'https://ex.com/b'])
    expect(pa['query-input']).toBe('required name=term')
  })

  it('description 空字符串不出现', () => {
    const { container } = render(<WebSiteJsonLd name="S" url="https://ex.com" description="" />)
    expect(parseLd(container).description).toBeUndefined()
  })
})

describe('T937 BreadcrumbJsonLd', () => {
  it('items 映射 position 从 1 递增、name/item 字段', () => {
    const { container } = render(
      <BreadcrumbJsonLd
        items={[
          { name: '首页', url: 'https://ex.com' },
          { name: '产品', url: 'https://ex.com/p' },
          { name: '详情', url: 'https://ex.com/p/1' },
        ]}
      />
    )
    const data = parseLd(container)
    expect(data['@type']).toBe('BreadcrumbList')
    const list = data.itemListElement as Array<Record<string, unknown>>
    expect(list).toHaveLength(3)
    expect(list[0]).toEqual({ '@type': 'ListItem', position: 1, name: '首页', item: 'https://ex.com' })
    expect(list[2].position).toBe(3)
    expect(list[2].item).toBe('https://ex.com/p/1')
  })

  it('空 items 数组渲染空 itemListElement 不崩溃', () => {
    const { container } = render(<BreadcrumbJsonLd items={[]} />)
    const data = parseLd(container)
    expect(data.itemListElement).toEqual([])
  })

  it('单项 position=1', () => {
    const { container } = render(
      <BreadcrumbJsonLd items={[{ name: 'Only', url: 'https://ex.com/o' }]} />
    )
    const list = parseLd(container).itemListElement as Array<Record<string, unknown>>
    expect(list).toHaveLength(1)
    expect(list[0].position).toBe(1)
  })

  it('name 含 < 字符被转义且解析一致', () => {
    const { container } = render(
      <BreadcrumbJsonLd items={[{ name: 'a<b', url: 'https://ex.com' }]} />
    )
    expect(rawLd(container)).not.toContain('a<b')
    const list = parseLd(container).itemListElement as Array<Record<string, unknown>>
    expect(list[0].name).toBe('a<b')
  })

  it('超长 url 完整透传', () => {
    const longUrl = `https://ex.com/${'segment/'.repeat(50)}`
    const { container } = render(
      <BreadcrumbJsonLd items={[{ name: 'N', url: longUrl }]} />
    )
    const list = parseLd(container).itemListElement as Array<Record<string, unknown>>
    expect(list[0].item).toBe(longUrl)
  })
})

describe('T937 SoftwareApplicationJsonLd', () => {
  it('缺省值：DeveloperApplication / Any / 0 USD', () => {
    const { container } = render(
      <SoftwareApplicationJsonLd name="App" description="说明" url="https://ex.com/app" />
    )
    const data = parseLd(container)
    expect(data['@type']).toBe('SoftwareApplication')
    expect(data.applicationCategory).toBe('DeveloperApplication')
    expect(data.operatingSystem).toBe('Any')
    expect(data.offers).toEqual({ '@type': 'Offer', price: '0', priceCurrency: 'USD' })
  })

  it('自定义 category/operatingSystem/offers 透传', () => {
    const { container } = render(
      <SoftwareApplicationJsonLd
        name="App" description="说明" url="https://ex.com/app"
        applicationCategory="BusinessApplication"
        operatingSystem="Windows"
        offers={{ price: '99.00', priceCurrency: 'CNY' }}
      />
    )
    const data = parseLd(container)
    expect(data.applicationCategory).toBe('BusinessApplication')
    expect(data.operatingSystem).toBe('Windows')
    expect(data.offers).toEqual({ '@type': 'Offer', price: '99.00', priceCurrency: 'CNY' })
  })

  it('description 含 </script> 时内容被转义且解析一致', () => {
    const { container } = render(
      <SoftwareApplicationJsonLd name="A" description="x</script>y" url="https://ex.com" />
    )
    expect(rawLd(container)).not.toContain('x</script>y')
    expect(parseLd(container).description).toBe('x</script>y')
  })

  it('空字符串 description 按传入值出现（本组件 description 必填透传）', () => {
    const { container } = render(
      <SoftwareApplicationJsonLd name="A" description="" url="https://ex.com" />
    )
    expect(parseLd(container).description).toBe('')
  })
})
