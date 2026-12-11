import { render } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import React from 'react'
import {
  OrganizationJsonLd,
  WebSiteJsonLd,
  BreadcrumbJsonLd,
  SoftwareApplicationJsonLd,
} from '../JsonLd'

function parseLd(container: HTMLElement) {
  const script = container.querySelector('script[type="application/ld+json"]')
  expect(script).not.toBeNull()
  return JSON.parse(script!.innerHTML)
}

describe('JsonLd serialization', () => {
  it('Organization: minimal renders @context/@type/name/url only', () => {
    const { container } = render(<OrganizationJsonLd name="7zi" url="https://7zi.com" />)
    expect(parseLd(container)).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: '7zi',
      url: 'https://7zi.com',
    })
  })

  it('Organization: relative logo is prefixed with url', () => {
    const { container } = render(
      <OrganizationJsonLd name="7zi" url="https://7zi.com" logo="/logo.png" />
    )
    expect(parseLd(container).logo).toBe('https://7zi.com/logo.png')
  })

  it('Organization: absolute http logo kept as-is, description included', () => {
    const { container } = render(
      <OrganizationJsonLd
        name="7zi"
        url="https://7zi.com"
        logo="https://cdn.example.com/l.png"
        description="旅行平台"
      />
    )
    const data = parseLd(container)
    expect(data.logo).toBe('https://cdn.example.com/l.png')
    expect(data.description).toBe('旅行平台')
  })

  it('Organization: special characters are JSON-escaped and round-trip', () => {
    const name = 'A "quoted" \\ 换行\t制表'
    const { container } = render(<OrganizationJsonLd name={name} url="https://x.test/?a=1&b=2" />)
    const raw = container.querySelector('script')!.innerHTML
    expect(raw).not.toContain(name) // escaped form differs from literal
    expect(parseLd(container).name).toBe(name)
  })

  it('WebSite: default SearchAction query-input when queryInput omitted', () => {
    const { container } = render(
      <WebSiteJsonLd name="7zi" url="https://7zi.com" potentialAction={{ target: 'https://7zi.com/s?q={q}' }} />
    )
    const data = parseLd(container)
    expect(data.potentialAction).toEqual({
      '@type': 'SearchAction',
      target: 'https://7zi.com/s?q={q}',
      'query-input': 'required name=search_term_string',
    })
  })

  it('WebSite: custom queryInput and array target preserved, description included', () => {
    const { container } = render(
      <WebSiteJsonLd
        name="7zi"
        url="https://7zi.com"
        description="官网"
        potentialAction={{ target: ['https://a.test/', 'https://b.test/'], queryInput: 'required name=kw' }}
      />
    )
    const data = parseLd(container)
    expect(data.description).toBe('官网')
    expect(data.potentialAction.target).toEqual(['https://a.test/', 'https://b.test/'])
    expect(data.potentialAction['query-input']).toBe('required name=kw')
  })

  it('WebSite: no potentialAction/description keys when omitted', () => {
    const { container } = render(<WebSiteJsonLd name="n" url="https://n.test" />)
    const data = parseLd(container)
    expect(data).not.toHaveProperty('potentialAction')
    expect(data).not.toHaveProperty('description')
    expect(data['@type']).toBe('WebSite')
  })

  it('BreadcrumbList: positions are 1-based and item maps url', () => {
    const { container } = render(
      <BreadcrumbJsonLd
        items={[
          { name: '首页', url: 'https://7zi.com/' },
          { name: '产品', url: 'https://7zi.com/p' },
          { name: '详情', url: 'https://7zi.com/p/1' },
        ]}
      />
    )
    const data = parseLd(container)
    expect(data['@type']).toBe('BreadcrumbList')
    expect(data.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: '首页', item: 'https://7zi.com/' },
      { '@type': 'ListItem', position: 2, name: '产品', item: 'https://7zi.com/p' },
      { '@type': 'ListItem', position: 3, name: '详情', item: 'https://7zi.com/p/1' },
    ])
  })

  it('BreadcrumbList: empty items yields empty itemListElement', () => {
    const { container } = render(<BreadcrumbJsonLd items={[]} />)
    expect(parseLd(container).itemListElement).toEqual([])
  })

  it('SoftwareApplication: defaults category/os/free offer', () => {
    const { container } = render(
      <SoftwareApplicationJsonLd name="App" description="desc" url="https://app.test" />
    )
    const data = parseLd(container)
    expect(data.applicationCategory).toBe('DeveloperApplication')
    expect(data.operatingSystem).toBe('Any')
    expect(data.offers).toEqual({ '@type': 'Offer', price: '0', priceCurrency: 'USD' })
  })

  it('SoftwareApplication: custom category/os/offers override defaults', () => {
    const { container } = render(
      <SoftwareApplicationJsonLd
        name="App"
        description="d"
        url="https://app.test"
        applicationCategory="BusinessApplication"
        operatingSystem="Windows"
        offers={{ price: '99', priceCurrency: 'CNY' }}
      />
    )
    const data = parseLd(container)
    expect(data.applicationCategory).toBe('BusinessApplication')
    expect(data.operatingSystem).toBe('Windows')
    expect(data.offers.price).toBe('99')
    expect(data.offers.priceCurrency).toBe('CNY')
  })
})
