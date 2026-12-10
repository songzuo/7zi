/**
 * 结构化数据 JSON-LD 组件
 * 支持 Organization, WebSite, BreadcrumbList, SoftwareApplication
 */

/**
 * JSON-LD 安全序列化：在 script 标签中内联 JSON 时，JSON.stringify 不转义 `<`，
 * 若某字段将来改为 CMS/用户数据，含 `</script>` 即可逃逸闭合脚本。
 * 将 `<` 转义为 \u003c（JSON 语义等价）可彻底阻断该注入面。
 */
function jsonForScriptLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c')
}

interface OrganizationJsonLdProps {
  name: string
  url: string
  logo?: string
  description?: string
}

export function OrganizationJsonLd({ name, url, logo, description }: OrganizationJsonLdProps) {
  const data: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name,
    url,
  }

  if (logo) {
    data.logo = logo.startsWith('http') ? logo : `${url}${logo}`
  }
  if (description) {
    data.description = description
  }

  return (
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScriptLd(data) }} />
  )
}

interface WebSiteJsonLdProps {
  name: string
  url: string
  description?: string
  potentialAction?: {
    target: string | string[]
    queryInput?: string
  }
}

export function WebSiteJsonLd({ name, url, description, potentialAction }: WebSiteJsonLdProps) {
  const data: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name,
    url,
  }

  if (description) {
    data.description = description
  }

  if (potentialAction) {
    data.potentialAction = {
      '@type': 'SearchAction',
      target: potentialAction.target,
      'query-input': potentialAction.queryInput || 'required name=search_term_string',
    }
  }

  return (
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScriptLd(data) }} />
  )
}

interface BreadcrumbJsonLdProps {
  items: Array<{
    name: string
    url: string
  }>
}

export function BreadcrumbJsonLd({ items }: BreadcrumbJsonLdProps) {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  }

  return (
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScriptLd(data) }} />
  )
}

interface SoftwareApplicationJsonLdProps {
  name: string
  description: string
  url: string
  applicationCategory?: string
  operatingSystem?: string
  offers?: {
    price: string
    priceCurrency: string
  }
}

export function SoftwareApplicationJsonLd({
  name,
  description,
  url,
  applicationCategory = 'DeveloperApplication',
  operatingSystem = 'Any',
  offers = { price: '0', priceCurrency: 'USD' },
}: SoftwareApplicationJsonLdProps) {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name,
    description,
    url,
    applicationCategory,
    operatingSystem,
    offers: {
      '@type': 'Offer',
      price: offers.price,
      priceCurrency: offers.priceCurrency,
    },
  }

  return (
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScriptLd(data) }} />
  )
}
