import type { NextConfig } from 'next'
import createNextIntlPlugin from 'next-intl/plugin'

// 创建 next-intl 插件，指定配置文件路径
const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts')

// ============================================================================
// Security Configuration (P1 Security Enhancements)
// ============================================================================
const isProduction = process.env.NODE_ENV === 'production'

const nextConfig: NextConfig = {
  typescript: { ignoreBuildErrors: false },
  reactStrictMode: true,

  // R277：不返回 `X-Powered-By: Next.js` 响应头。
  // 该头向外部暴露所用框架与版本指纹，便于攻击者做针对性利用；
  // 关闭后 Next 不再写入该响应头，对功能零影响。
  poweredByHeader: false,

  // v1.14.5: 服务端外部包
  // unzipper@0.12.5 在函数体内 `require('@aws-sdk/client-s3')`（上游可选 S3 路径，
  // 该包从未进入依赖树）。Turbopack 静态分析仍会解析这处 require 并导致构建失败：
  //   Error: Module not found: Can't resolve '@aws-sdk/client-s3'
  //   import trace: src/app/api/import/route.ts -> exceljs -> unzipper
  // 这些包只在 Node 运行时按需加载，不应参与打包解析，声明为服务端外部包。
  serverExternalPackages: [
    'unzipper',
    'exceljs',
  ],

  // 输出配置
  output: 'standalone',

  // R188（R185-A §2 P2/§3-7）：standalone 文件追踪排除运行时可写目录与杂项大目录。
  // 实测现产物混入 backups/(12M 备份元数据)、exports/(7.2M 导出物)、data/ 及全平台
  // sharp/esbuild 二进制（各平台副本拖大 node_modules 至 684M）。运行时代码需要这些
  // 目录时由路径模块在 cwd 下自建（见 src/lib/backup/paths.ts），不需要打包期拷入。
  outputFileTracingExcludes: {
    '*': [
      'backups/**',
      'exports/**',
      'data/**',
      'archive/**',
      'botmem/**',
      'vendor/**',
      '**/*.db',
      '**/*.sqlite',
      '**/*.sqlite3',
      // R186-B：真实 env 副本（Next standalone 显式拷贝 loadedEnvFiles 的部分
      // outputFileTracingExcludes 拦不住，最终防线是 build 后
      // scripts/strip-standalone-env.mjs，此处仅作 webpack 追踪路径兜底）
      '.env',
      '.env.*',
      '!**/*.example',
      '**/*.pem',
      '**/*.key',
      '**/kubeconfig',
      '.env.secrets',
      '.env.secrets.*',
    ],
  },

  // R193：jsdom(isomorphic-dompurify 服务端依赖) 外部化后，css-tree 的
  // data/patch.json 以 require 字面量加载，但 Turbopack nft 未追踪包内
  // data/*.json（R188 的 'data/**' 全局排除曾误伤此类包内数据目录，已收窄到
  // 工作区顶层）。此处显式包含，确保 standalone 运行时可加载。
  outputFileTracingIncludes: {
    '*': [
      'node_modules/css-tree/data/*.json',
      'node_modules/.pnpm/css-tree@*/node_modules/css-tree/data/*.json',
      'node_modules/@csstools/css-syntax-patches-for-csstree/dist/*.json',
      'node_modules/.pnpm/@csstools+css-syntax-patches-for-csstree@*/node_modules/@csstools/css-syntax-patches-for-csstree/dist/*.json',
    ],
  },

  // ============================================================================
  // Security Headers (P1 Security Enhancement)
  // ============================================================================
  async headers() {
    return [
      {
        // Apply to all routes
        source: '/(.*)',
        headers: [
          // Security Headers
          {
            key: 'X-DNS-Prefetch-Control',
            value: 'on',
          },
          {
            key: 'Strict-Transport-Security',
            value: isProduction ? 'max-age=63072000; includeSubDomains; preload' : 'max-age=0',
          },
          {
            key: 'X-Frame-Options',
            value: isProduction ? 'DENY' : 'SAMEORIGIN',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'X-XSS-Protection',
            value: '1; mode=block',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value:
              'camera=(), microphone=(), geolocation=(self), payment=(self), usb=(), magnetometer=(), accelerometer=(), gyroscope=(), fullscreen=(self), screen-wake-lock=(self)',
          },
          {
            key: 'Cross-Origin-Opener-Policy',
            value: 'same-origin',
          },
          {
            key: 'Cross-Origin-Resource-Policy',
            value: 'same-site',
          },
          {
            key: 'Cross-Origin-Embedder-Policy',
            value: isProduction ? 'require-corp' : 'unsafe-none',
          },
          {
            key: 'X-Permitted-Cross-Domain-Policies',
            value: 'none',
          },
          // ⚠️ script-src 必须带 'unsafe-inline'。
          //
          // Next App Router 的产物里有两类**内联** <script>，它们不是可选项：
          //   1) <script>self.__next_f.push([...])</script>  —— RSC flight 数据，
          //      没有它 React 无法 hydrate，整站交互全死；
          //   2) layout.tsx <head> 里的主题初始化脚本（读 localStorage 加
          //      .light/.dark class）。
          //
          // 之前这里只写 'self' https://cdn.jsdelivr.net，既没有 'unsafe-inline'
          // 也没有 nonce/hash，于是两类脚本全部被拦：
          //   * 主题脚本被拦 → <html> 永远拿不到 class → globals.css 里那条
          //     html:not(.dark):not(.light){visibility:hidden} 永远命中 →
          //     整页不绘制 → Lighthouse NO_FCP（v17 已把那条 CSS 规则删掉兜底）；
          //   * flight 数据被拦 → 页面看着有内容但完全不可交互。
          //
          // 更彻底的做法是 nonce + middleware.ts（Next 会自动把 nonce 注入自己
          // 的 <script>），代价是全站失去静态渲染、变成 per-request 动态渲染。
          // 本仓根目录没有 middleware.ts，且大量页面依赖静态产物 —— 先取
          // 'unsafe-inline' 把功能修回来，nonce 作为后续加固项单独立项。
          {
            key: 'Content-Security-Policy',
            value: isProduction
              ? "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: https: blob:; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self' https:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests;"
              : "default-src 'self'; script-src 'self' 'unsafe-eval' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self';",
          },
        ],
      },
      {
        // API routes - stricter CSP
        source: '/api/(.*)',
        headers: [
          {
            key: 'Content-Security-Policy',
            value:
              "default-src 'self'; script-src 'none'; style-src 'none'; img-src 'self' data:; font-src 'none'; connect-src 'self'; media-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'self'; form-action 'self';",
          },
        ],
      },
    ]
  },

  // v1.8.0 性能优化: 图片优化配置
  images: {
    // 使用 remotePatterns 替代已废弃的 domains
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'avatars.githubusercontent.com',
      },
      {
        protocol: 'https',
        hostname: 'github.com',
      },
      {
        protocol: 'https',
        hostname: 'cdn.jsdelivr.net',
      },
      // T1106 审计补漏：portfolio 项目图（src/data/projects.ts）与
      // Dashboard/TeamActivityTracker/RecentActivity 头像实际使用这两个图源，
      // 此前未声明导致 next/image 优化失效/报错风险。
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
      {
        protocol: 'https',
        hostname: 'api.dicebear.com',
      },
    ],
    formats: ['image/avif', 'image/webp'],
    // T1106：本站无 4K 展示场景，收窄 deviceSizes 避免生成无用变体
    deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
    dangerouslyAllowSVG: false,
    // R186-A（R185-A P0-2）：生产环境恢复图片优化（avif/webp + minimumCacheTTL 生效）；
    // 仅开发环境禁用优化以加快迭代。原 v1.15.0 无条件 unoptimized:true 使 formats/minimumCacheTTL 失效。
    unoptimized: !isProduction,
    // v1.8.0: 启用图片压缩, v1.14.3: 缓存时间从60秒提升到1年
    minimumCacheTTL: 31536000,
  },

  // React Compiler 配置已移除 (Next.js 16.2.4 不识别此选项)
  // React 19 内置支持，无需额外配置

  // 实验性功能
  experimental: {
    
    optimizeCss: true,
    optimizePackageImports: [
      'lucide-react',
      'recharts',
      // v1.12.0: 移除了未使用的 @radix-ui 和 framer-motion 配置
    ],
  },

  // 编译器选项
  compiler: {
    // v17: 删掉 `swcMinify: true`。
    // 它不是 `compiler` 的合法子键 —— 每次构建都会打
    //   ⚠ Unrecognized key(s) in object: 'swcMinify' at "compiler"
    // 而 Next 16 默认就用 SWC 压缩，这个键既无效也过时（它当年在顶层）。
    removeConsole:
      process.env.NODE_ENV === 'production'
        ? {
            exclude: ['error', 'warn'],
          }
        : false,
  },

  // v1.8.0 性能优化: 增强的 Webpack 配置
  webpack: (config, { isServer }) => {
    config.externals = config.externals || []
    config.externals.push({
      'utf-8-validate': 'commonjs utf-8-validate',
      bufferutil: 'commonjs bufferutil',
    })

    // 优化 3: 模块解析优化
    config.resolve = config.resolve || {}
    config.resolve.alias = {
      ...config.resolve.alias,
      // lodash 仅保留单一运行包（lodash-es 已移除）；不再做 lodash->lodash-es 别名
    }

    // bull 库需要特定的 Node.js 模块处理
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        net: false,
        tls: false,
        child_process: false,
      }
    }

    // 优化 1: 代码分割策略 - 将大型依赖分离到独立 chunk
    if (!isServer) {
      config.optimization = config.optimization || {}
      config.optimization.splitChunks = {
        chunks: 'all',
        cacheGroups: {
          // React 核心库单独打包
          react: {
            test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
            name: 'react-core',
            priority: 100,
            reuseExistingChunk: true,
          },
          // 图表库单独打包
          charts: {
            test: /[\\/]node_modules[\\/](recharts)[\\/]/,
            name: 'chart-libs',
            priority: 80,
            reuseExistingChunk: true,
          },
          // 3D 库单独打包 (动态加载)
          three: {
            test: /[\\/]node_modules[\\/](three|@react-three)[\\/]/,
            name: 'three-libs',
            priority: 80,
            reuseExistingChunk: true,
          },
          // 工具库单独打包
          utils: {
            test: /[\\/]node_modules[\\/](lodash|uuid)[\\/]/,
            name: 'utils-libs',
            priority: 60,
            reuseExistingChunk: true,
          },
          // 其他 vendor 代码
          vendor: {
            test: /[\\/]node_modules[\\/]/,
            name: 'vendors',
            priority: 10,
            reuseExistingChunk: true,
            minChunks: 2,
          },
        },
        maxInitialRequests: 25,
        maxAsyncRequests: 25,
        minSize: 20000,
      }
    }

    // 优化 2: Tree Shaking 增强
    config.optimization = config.optimization || {}
    config.optimization.usedExports = true
    config.optimization.sideEffects = true

    return config
  },
}

export default withNextIntl(nextConfig)
