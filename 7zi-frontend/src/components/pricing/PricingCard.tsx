'use client'

import { Check, X, ArrowRight, Star } from 'lucide-react'
export type PricingTier = 'free' | 'pro' | 'enterprise'

export interface PricingFeatures {
  [key: string]: {
    free: boolean | string
    pro: boolean | string
    enterprise: boolean | string
  }
}

export interface Translations {
  billing: { save: string }
  tiers: Record<
    PricingTier,
    { name: string; description: string; price: string; cta: string; popular?: string }
  >
  features: Record<string, string>
}

interface PricingCardProps {
  tier: PricingTier
  isYearly: boolean
  isPopular?: boolean
  translations: Translations
  featuresData: PricingFeatures
  onCtaClick: (tier: PricingTier) => void
}

export function PricingCard({
  tier,
  isYearly,
  isPopular,
  translations,
  featuresData,
  onCtaClick,
}: PricingCardProps) {
  const t = translations
  const tierData = t.tiers[tier]
  const isFree = tier === 'free'
  const isEnterprise = tier === 'enterprise'

  return (
    <div
      className={`relative rounded-2xl p-8 transition-all duration-300 ${
        isPopular ? 'scale-105 bg-gradient-to-b from-blue-500 to-blue-600 text-white shadow-xl' : 'bg-white shadow-lg hover:shadow-xl dark:bg-gray-800'
      } `}
    >
      {isPopular && 'popular' in tierData && (
        <div className="absolute -top-4 left-1/2 -translate-x-1/2 transform">
          <span className="flex items-center gap-1 rounded-full bg-yellow-400 px-4 py-1 text-sm font-semibold text-yellow-900">
            <Star className="h-4 w-4" />
            {tierData.popular}
          </span>
        </div>
      )}

      <div className="mb-6 text-center">
        <h3 className="mb-2 text-2xl font-bold">{tierData.name}</h3>
        <p
          className={`text-sm ${isPopular ? 'text-blue-100' : 'text-gray-600 dark:text-gray-400'}`}
        >
          {tierData.description}
        </p>
      </div>

      <div className="mb-6 text-center">
        <div className="flex items-baseline justify-center gap-1">
          <span className="text-4xl font-bold">{tierData.price}</span>
          {!isEnterprise && (
            <span className={isPopular ? 'text-blue-100' : 'text-gray-600 dark:text-gray-400'}>
              /{isYearly ? '年' : '月'}
            </span>
          )}
        </div>
        {isYearly && !isFree && !isEnterprise && (
          <p className="mt-2 text-sm text-green-400">{t.billing.save}</p>
        )}
      </div>

      <button
        onClick={() => onCtaClick(tier)}
        className={`w-full rounded-lg px-6 py-3 font-semibold transition-all duration-200 ${
          isPopular
            ? 'bg-white text-blue-600 hover:bg-blue-50'
            : 'bg-blue-600 text-white hover:bg-blue-700'
        } `}
      >
        {tierData.cta}
        {!isEnterprise && <ArrowRight className="ml-2 inline h-4 w-4" />}
      </button>

      <ul className="mt-8 space-y-4">
        {Object.entries(featuresData).map(([feature, values]) => {
          const value = values[tier]
          const hasFeature = value === true || (typeof value === 'string' && value !== '社区支持')
          const featureLabel = t.features[feature as keyof typeof t.features]

          return (
            <li key={feature} className="flex items-start gap-3">
              {hasFeature ? (
                <Check className="mt-0.5 h-5 w-5 flex-shrink-0 text-green-500" />
              ) : (
                <X className="mt-0.5 h-5 w-5 flex-shrink-0 text-gray-400" />
              )}
              <span className={isPopular ? '' : 'text-gray-700 dark:text-gray-300'}>
                {featureLabel}
                {typeof value === 'string' && value !== '社区支持' && (
                  <span
                    className={`ml-2 text-sm ${isPopular ? 'text-blue-100' : 'text-gray-500'}`}
                  >
                    ({value})
                  </span>
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
