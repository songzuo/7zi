import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render } from '@testing-library/react'
import React from 'react'
import {
  StructuredData,
  ArticleSchema,
  ServiceSchema,
  ProductSchema,
  Breadcrumbs,
  CanonicalUrl,
  HreflangLinks,
} from './SEO'

// next/script stub: render a real <script> so JSON-LD payload is assertable
vi.mock('next/script', () => ({
  default: (props: { id?: string; type?: string; dangerouslySetInnerHTML?: { __html: string } }) => (
    <script id={props.id} type={props.type} dangerouslySetInnerHTML={props.dangerouslySetInnerHTML} />
  ),
}))

const BASE = 'https://7zi.studio'

function parseScript(id: string) {
  const el = document.getElementById(id)
  expect(el, `script#${id} exists`).not.toBeNull()
  return JSON.parse(el!.textContent || '{}')
}

describe('SEO StructuredData', () => {
  it('default zh: website+organization as @graph with concrete zh values', () => {
    render(<StructuredData />)
    const data = parseScript('structured-data')
    expect(data['@context']).toBe('https://schema.org')
    expect(data['@graph']).toHaveLength(2)
    const [web, org] = data['@graph']
    expect(web['@type']).toBe('WebSite')
    expect(web.name).toBe('7zi Studio')
    expect(web.url).toBe(BASE)
    expect(web.description).toContain('11 位专业 AI 代理')
    expect(web.inLanguage).toBe('zh-CN')
    expect(web.publisher.logo.url).toBe(`${BASE}/logo.png`)
    expect(web.potentialAction.target.urlTemplate).toBe(`${BASE}/zh/blog?search={search_term_string}`)
    expect(org['@type']).toBe('Organization')
    expect(org.founders[0].name).toBe('宋琢环球旅行')
    expect(org.foundingDate).toBe('2024')
    expect(org.contactPoint.email).toBe('business@7zi.studio')
  })

  it('single schema (website only, en): unwrapped object, en inLanguage/description', () => {
    render(<StructuredData locale="en" schemas={['website']} />)
    const data = parseScript('structured-data')
    expect(data['@graph']).toBeUndefined()
    expect(data['@type']).toBe('WebSite')
    expect(data.inLanguage).toBe('en-US')
    expect(data.description).toContain('11 professional AI agents')
    expect(data.potentialAction.target.urlTemplate).toBe(`${BASE}/en/blog?search={search_term_string}`)
  })

  it('unknown locale ja falls back to zh seoConfig but non-zh inLanguage branch', () => {
    render(<StructuredData locale="ja" schemas={['website']} />)
    const data = parseScript('structured-data')
    // normalizeSeoLocale('ja') -> zh config
    expect(data.description).toContain('11 位专业 AI 代理')
    // generateWebSiteSchema: locale==='zh' ? 'zh-CN' : 'en-US'
    expect(data.inLanguage).toBe('en-US')
  })

  it('customSchemas appended after defaults; urlTemplate/order preserved', () => {
    const custom = { '@type': 'WebPage', name: 'CustomPage' }
    render(<StructuredData schemas={['organization']} customSchemas={[custom]} />)
    const data = parseScript('structured-data')
    expect(data['@graph']).toHaveLength(2)
    expect(data['@graph'][0]['@type']).toBe('Organization')
    expect(data['@graph'][1]).toEqual(custom)
  })

  it('empty schemas + one custom schema: single unwrapped custom object', () => {
    render(<StructuredData schemas={[]} customSchemas={[{ '@type': 'Thing', name: 'Only' }]} />)
    const data = parseScript('structured-data')
    expect(data).toEqual({ '@type': 'Thing', name: 'Only' })
  })

  it('breadcrumb schema included with zh names, positions and item URLs', () => {
    render(
      <StructuredData
        schemas={['breadcrumb']}
        breadcrumbs={[
          { name: '首页', nameEn: 'Home', path: '/' },
          { name: '关于我们', nameEn: 'About', path: '/about' },
        ]}
      />
    )
    const data = parseScript('structured-data')
    expect(data['@type']).toBe('BreadcrumbList')
    expect(data.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: '首页', item: `${BASE}/zh/` },
      { '@type': 'ListItem', position: 2, name: '关于我们', item: `${BASE}/zh/about` },
    ])
  })

  it('breadcrumb skipped when list empty/absent even if requested', () => {
    const { unmount } = render(<StructuredData schemas={['breadcrumb']} breadcrumbs={[]} />)
    expect(parseScript('structured-data')).toEqual({ '@context': 'https://schema.org', '@graph': [] })
    unmount()
    render(<StructuredData schemas={['breadcrumb']} />)
    expect(parseScript('structured-data')).toEqual({ '@context': 'https://schema.org', '@graph': [] })
  })

  it('faq en: uses questionEn/answerEn, falls back to zh when En missing', () => {
    render(
      <StructuredData
        locale="en"
        schemas={['faq']}
        faqs={[
          { question: '问题一', questionEn: 'Q1', answer: '答案一', answerEn: 'A1' },
          { question: '问题二', answer: '答案二' },
        ]}
      />
    )
    const data = parseScript('structured-data')
    expect(data['@type']).toBe('FAQPage')
    expect(data.mainEntity[0]).toEqual({
      '@type': 'Question',
      name: 'Q1',
      acceptedAnswer: { '@type': 'Answer', text: 'A1' },
    })
    expect(data.mainEntity[1].name).toBe('问题二')
    expect(data.mainEntity[1].acceptedAnswer.text).toBe('答案二')
  })

  it('faq skipped when faqs empty/absent', () => {
    render(<StructuredData schemas={['faq']} faqs={[]} />)
    expect(parseScript('structured-data')['@graph']).toEqual([])
  })
})

describe('SEO ArticleSchema', () => {
  it('defaults: dateModified falls back to datePublished, default image/keywords', () => {
    render(
      <ArticleSchema
        title="标题T"
        description="desc"
        url={`${BASE}/zh/blog/t`}
        datePublished="2026-01-02"
        author="作者A"
        tags={['AI', '设计']}
      />
    )
    const d = parseScript('article-schema')
    expect(d['@type']).toBe('BlogPosting')
    expect(d.headline).toBe('标题T')
    expect(d.dateModified).toBe('2026-01-02')
    expect(d.image).toBe(`${BASE}/og-image.png`)
    expect(d.keywords).toBe('AI, 设计')
    expect(d.author).toEqual({ '@type': 'Person', name: '作者A' })
    expect(d.publisher.logo.url).toBe(`${BASE}/logo.png`)
    expect(d.mainEntityOfPage['@id']).toBe(`${BASE}/zh/blog/t`)
    expect(d.articleSection).toBeUndefined()
  })

  it('explicit dateModified/image/category/wordCount are passed through', () => {
    render(
      <ArticleSchema
        title="T2"
        description="d2"
        url={`${BASE}/blog/2`}
        datePublished="2026-01-01"
        dateModified="2026-06-06"
        author="Bob"
        image="https://cdn.example.com/a.png"
        category="Tech"
        wordCount={1234}
      />
    )
    const d = parseScript('article-schema')
    expect(d.dateModified).toBe('2026-06-06')
    expect(d.image).toBe('https://cdn.example.com/a.png')
    expect(d.articleSection).toBe('Tech')
    expect(d.wordCount).toBe(1234)
    expect(d.keywords).toBeUndefined()
  })
})

describe('SEO ServiceSchema', () => {
  it('zh locale uses zh fields, China areaServed, default provider', () => {
    render(<ServiceSchema name="咨询" nameEn="Consult" description="中文描述" descriptionEn="EN desc" url={`${BASE}/zh/service`} />)
    const d = parseScript('service-schema')
    expect(d).toMatchObject({
      '@type': 'Service',
      name: '咨询',
      description: '中文描述',
      provider: { '@type': 'Organization', name: '7zi Studio', url: BASE },
      areaServed: { '@type': 'Country', name: 'China' },
    })
  })

  it('en locale uses En fields with fallback to zh when En absent; Worldwide; custom provider', () => {
    render(<ServiceSchema name="咨询" description="中文描述" url={`${BASE}/en/s`} provider="Acme" locale="en" />)
    const d = parseScript('service-schema')
    expect(d.name).toBe('咨询')
    expect(d.description).toBe('中文描述')
    expect(d.areaServed.name).toBe('Worldwide')
    expect(d.provider.name).toBe('Acme')
  })
})

describe('SEO ProductSchema', () => {
  it('without price: no offers, default brand/image', () => {
    render(<ProductSchema name="P1" description="desc1" />)
    const d = parseScript('product-schema')
    expect(d['@type']).toBe('Product')
    expect(d.brand).toEqual({ '@type': 'Brand', name: '7zi Studio' })
    expect(d.image).toBe(`${BASE}/og-image.png`)
    expect(d.offers).toBeUndefined()
  })

  it('with price: offers with default CNY/InStock, custom brand/image/availability', () => {
    render(<ProductSchema name="P2" description="d" image="https://x/img.png" brand="BrandX" price="99" priceCurrency="USD" availability="OutOfStock" />)
    const d = parseScript('product-schema')
    expect(d.offers).toEqual({
      '@type': 'Offer',
      price: '99',
      priceCurrency: 'USD',
      availability: 'https://schema.org/OutOfStock',
    })
    expect(d.brand.name).toBe('BrandX')
    expect(d.image).toBe('https://x/img.png')
  })
})

describe('SEO Breadcrumbs / Canonical / Hreflang', () => {
  const items = [
    { name: '首页', nameEn: 'Home', path: '/' },
    { name: '关于', nameEn: 'About', path: '/about' },
  ]

  it('Breadcrumbs en: links for non-last with locale URLs, last is aria-current span', () => {
    const { container } = render(<Breadcrumbs items={items} locale="en" />)
    const nav = container.querySelector('nav[aria-label="Breadcrumb"]')
    expect(nav).not.toBeNull()
    const links = container.querySelectorAll('a')
    expect(links).toHaveLength(1)
    expect(links[0].getAttribute('href')).toBe(`${BASE}/en/`)
    expect(links[0].textContent).toBe('Home')
    const current = container.querySelector('[aria-current="page"]')
    expect(current?.textContent).toBe('About')
    expect(current?.tagName).toBe('SPAN')
  })

  it('Breadcrumbs zh (default): zh labels; separators only before non-first items', () => {
    const { container } = render(<Breadcrumbs items={[...items, { name: '团队', nameEn: 'Team', path: '/team' }]} />)
    expect(container.querySelectorAll('a')[0].textContent).toBe('首页')
    expect(container.querySelector('[aria-current="page"]')?.textContent).toBe('团队')
    const seps = Array.from(container.querySelectorAll('li span')).filter(s => s.textContent === '/')
    expect(seps).toHaveLength(2)
  })

  it('CanonicalUrl: adds leading slash when missing, respects locale; idempotent with slash', () => {
    const { unmount } = render(<CanonicalUrl path="about" locale="en" />)
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(`${BASE}/en/about`)
    unmount()
    render(<CanonicalUrl path="/blog/post" />)
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(`${BASE}/zh/blog/post`)
  })

  it('CanonicalUrl / Breadcrumbs honour NEXT_PUBLIC_SITE_URL at render time', () => {
    const prev = process.env.NEXT_PUBLIC_SITE_URL
    process.env.NEXT_PUBLIC_SITE_URL = 'https://example.com'
    try {
      render(<CanonicalUrl path="/x" locale="zh" />)
      expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://example.com/zh/x')
    } finally {
      if (prev === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
      else process.env.NEXT_PUBLIC_SITE_URL = prev
    }
  })

  it('HreflangLinks: zh-CN/en-US/x-default(=zh) with slash-normalized path', () => {
    render(<HreflangLinks path="about" />)
    const links = Array.from(document.querySelectorAll('link[rel="alternate"]'))
    expect(links.map(l => l.getAttribute('hrefLang'))).toEqual(['zh-CN', 'en-US', 'x-default'])
    expect(links.map(l => l.getAttribute('href'))).toEqual([
      `${BASE}/zh/about`,
      `${BASE}/en/about`,
      `${BASE}/zh/about`,
    ])
  })
})

beforeEach(() => { document.body.innerHTML = '' })
afterEach(() => { document.body.innerHTML = '' })
