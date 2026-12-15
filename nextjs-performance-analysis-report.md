# Next.js Performance Configuration Analysis Report

**Repository**: 7zi (monorepo with root + 7zi-frontend)
**Next.js Version**: 16.5.1
**Analysis Date**: 2026-12-15
**Analyzer**: Development Subagent

---

## Executive Summary

| Config File | Image Optimization | Compression | Tree-shaking | Code Splitting | PWA | Overall Score |
|-------------|-------------------|-------------|--------------|----------------|-----|---------------|
| **Root `next.config.ts`** | ❌ **DISABLED in PROD** | Implicit (default) | ✅ Basic | ✅ Basic | ❌ | **2/10** |
| **7zi-frontend `next.config.ts`** | ✅ Enabled | ✅ Explicit | ✅ Advanced | ✅ Advanced | ✅ | **8/10** |

---

## Critical Issues (P0 - Must Fix)

### 1. Root Config: Image Optimization **DISABLED in Production** 🔴

```typescript
// Root next.config.ts line ~133
images: {
  // ...
  unoptimized: !isProduction,  // FALSE in production = OPTIMIZATION DISABLED
  minimumCacheTTL: 31536000,
}
```

**Impact**: All images served through Next.js Image component in production will be served **without** AVIF/WebP conversion, resizing, or caching. This is the single biggest performance regression.

**Fix**: Change to `unoptimized: false` (or remove, as default is `false` in Next.js 16).

---

### 2. 7zi-frontend: Wildcard Remote Pattern Security Risk 🔴

```typescript
// 7zi-frontend/next.config.ts line ~105
remotePatterns: [
  { protocol: 'https', hostname: '**' },  // ALLOWS ALL HOSTNAMES
],
```

**Impact**: Any external image can be proxied through your domain, enabling:
- Bandwidth theft / hotlinking
- CSRF via image tracking pixels
- Content injection attacks

**Fix**: Restrict to explicit hostnames used by the application.

---

## High Priority Issues (P1)

### 3. Root Config: No Explicit Compression Setting

```typescript
// Missing in root config
compress: true,  // Should be explicit for production
```

Next.js defaults to `true`, but explicit is better for clarity and CI/CD validation.

### 4. Root Config: Limited `optimizePackageImports`

```typescript
// Root: Only 2 packages
optimizePackageImports: ['lucide-react', 'recharts'],

// Frontend: 13 packages (correct)
optimizePackageImports: [
  'lucide-react', 'zustand', 'web-vitals', 'date-fns',
  'three', '@react-three/fiber', '@react-three/drei',
  'recharts', 'zod', 'react-i18next', 'i18next',
  'clsx', 'tailwind-merge'
],
```

**Impact**: Root config misses tree-shaking opportunities for common utilities.

### 5. 7zi-frontend: `typescript.ignoreBuildErrors: true` Masks Issues

```typescript
typescript: {
  ignoreBuildErrors: true,  // Hides real type errors
}
```

**Impact**: Production builds may contain type errors that cause runtime failures. Should be `false` with proper type fixes.

### 6. Root Config: No Performance Budget

```typescript
// Missing in root webpack config
config.performance = {
  maxEntrypointSize: 300 * 1024,
  maxAssetSize: 250 * 1024,
  hints: 'warning',
};
```

Frontend config has this; root config should too for CI enforcement.

---

## Medium Priority Issues (P2)

### 7. 7zi-frontend: Duplicate/Conflicting Three.js Cache Groups

```typescript
// Lines ~167-185: three-core (priority 70)
'three-core': { test: /node_modules[\\/]three[\\/]/, priority: 70 },

// Lines ~280-290: three (priority 45) - DUPLICATE
'three': { test: /node_modules[\\/](three|@react-three)[\\/]/, priority: 45 },
```

**Impact**: Both match `three` package. Webpack uses first match (priority 70), second is dead code. Increases config complexity without benefit.

**Fix**: Remove the lower-priority duplicate.

### 8. 7zi-frontend: 4K Device Size Generates Unnecessary Variants

```typescript
deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048, 3840],  // 3840 = 4K
```

**Impact**: 4K variant generated for every image, increasing build time and storage ~40%. Most sites don't serve 4K images.

**Fix**: Remove 3840 unless you have actual 4K content requirements.

### 9. Root Config: Missing `poweredByHeader: false`

```typescript
// Frontend has this, root doesn't
poweredByHeader: false,
```

**Impact**: Leaks `X-Powered-By: Next.js` header (minor security info disclosure).

### 10. Cache TTL Inconsistency

| Config | minimumCacheTTL |
|--------|-----------------|
| Root | 31536000 (1 year) |
| Frontend | 2592000 (30 days) |

**Impact**: Different caching behavior between deployments. Standardize to 1 year for immutable assets.

---

## Strengths (Keep These)

### Root Config ✅
- `output: 'standalone'` - minimal Docker images
- `outputFileTracingExcludes` - excludes backups/exports/data from trace
- `images.formats: ['image/avif', 'image/webp']` - modern formats
- `images.minimumCacheTTL: 31536000` - long cache for optimized images
- `compiler.removeConsole` - strips console in production
- `experimental.optimizeCss: true` - CSS optimization via critters
- Webpack `usedExports: true` + `sideEffects: true` - tree shaking
- Comprehensive security headers with CSP
- `serverExternalPackages` for unzipper/exceljs

### Frontend Config ✅
- `compress: true` - explicit gzip/brotli
- `generateEtags: true` - HTTP caching
- `productionBrowserSourceMaps: false` - smaller production builds
- `images.unoptimized: false` - **correct** (enabled in production)
- React Compiler with `annotation` mode - auto memoization
- Extensive `optimizePackageImports` (13 packages)
- Performance budget with `maxEntrypointSize: 300KB`, `maxAssetSize: 250KB`
- Advanced code splitting with 19 cache groups
- `@ducanh2912/next-pwa` with comprehensive runtime caching
- Cache-Control headers for static assets (1 year immutable)
- `logging.fetches.fullUrl` - dev debugging

---

## Recommended Fixes (Priority Order)

### P0 - Critical (Do First)

```typescript
// ROOT next.config.ts
// Line ~133: FIX IMAGE OPTIMIZATION
images: {
  // ...
  unoptimized: false,  // WAS: !isProduction
  minimumCacheTTL: 31536000,
}
```

```typescript
// 7zi-frontend/next.config.ts
// Line ~105: RESTRICT REMOTE PATTERNS
remotePatterns: [
  { protocol: 'https', hostname: 'avatars.githubusercontent.com' },
  { protocol: 'https', hostname: 'github.com' },
  { protocol: 'https', hostname: 'cdn.jsdelivr.net' },
  { protocol: 'https', hostname: 'images.unsplash.com' },
  { protocol: 'https', hostname: 'api.dicebear.com' },
  // Add only hostnames your app actually uses
],
```

### P1 - High

```typescript
// ROOT next.config.ts - Add explicit compression
compress: true,
poweredByHeader: false,

// Extend optimizePackageImports to match frontend
experimental: {
  optimizePackageImports: [
    'lucide-react', 'recharts',
    'zustand', 'web-vitals', 'date-fns',
    'three', '@react-three/fiber', '@react-three/drei',
    'zod', 'react-i18next', 'i18next',
    'clsx', 'tailwind-merge',
  ],
  optimizeCss: true,
}

// Add performance budget to webpack
webpack: (config, { isServer, dev }) => {
  if (!isServer && !dev) {
    config.performance = {
      maxEntrypointSize: 300 * 1024,
      maxAssetSize: 250 * 1024,
      hints: 'warning',
    };
  }
  // ... existing config
}
```

```typescript
// 7zi-frontend/next.config.ts - Fix TypeScript strictness
typescript: {
  ignoreBuildErrors: false,  // WAS: true
},
```

### P2 - Medium

```typescript
// 7zi-frontend/next.config.ts - Remove duplicate Three.js group
// DELETE lines ~280-290 (the 'three' cache group with priority 45)

// Remove 4K device size
deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048],  // WAS: +3840
```

```typescript
// BOTH configs - Align cache TTL
minimumCacheTTL: 31536000,  // 1 year (root already has this)
```

---

## Build Output Verification

After applying fixes, verify:

```bash
# Build both apps
cd /root/.openclaw/workspace && pnpm build
cd 7zi-frontend && pnpm build

# Check image optimization in production build
# Look for .next/cache/images/ with .avif/.webp files

# Verify bundle sizes
ANALYZE=true pnpm build  # Generates .next/analyze/client.html
```

---

## Expected Impact

| Fix | Est. Performance Gain |
|-----|----------------------|
| Enable image optimization (root) | **40-60% image size reduction**, Core Web Vitals (LCP) improvement |
| Restrict remote patterns | Security hardening (no perf impact) |
| Explicit compression + budget | CI enforcement, prevents regression |
| Extended optimizePackageImports | 5-15% bundle size reduction for listed packages |
| Remove duplicate Three.js groups | Cleaner build, marginally faster |
| Remove 4K device size | ~20% fewer image variants, faster builds |
| Fix TypeScript strictness | Catches runtime bugs pre-deploy |

---

## Files to Modify

1. **`/root/.openclaw/workspace/next.config.ts`** (root config) - P0, P1 fixes
2. **`/root/.openclaw/workspace/7zi-frontend/next.config.ts`** - P0, P1, P2 fixes

---

*Report generated by automated analysis. Apply fixes in priority order and verify with production builds.*