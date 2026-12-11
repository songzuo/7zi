'use client'

/**
 * T639: ErrorDisplay 组件层已补 role="alert"（src/components/ErrorDisplay.tsx），
 * 本层不再重复包裹 role="alert"，避免读屏器双重播报；仅保留 main landmark。
 */
import { BlogSlugError } from '@/components/errors'

export default function PageError(props: Parameters<typeof BlogSlugError>[0]) {
  return (
    <main>
      <BlogSlugError {...props} />
    </main>
  )
}
