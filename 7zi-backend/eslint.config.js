import js from '@eslint/js'
import globals from 'globals'

/**
 * 7zi-backend ESLint flat config
 *
 * 注意：ESLint 9 flat config 中，某个 config 对象若带 `files` 却缺少 `ignores`，
 * 会被视为「全局忽略」该模式下的所有文件 —— 表现为 `npx eslint .` 报
 * "all files ignored"、lint 实际空跑。这里显式声明 ignores 避免该陷阱。
 */
export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/coverage/**',
      '**/dist/**',
      '**/build/**',
      '**/.next/**',
      '**/standalone/**',
      // 示例片段：仅供复制粘贴，不是可运行模块（引用了外部的 server/engine/app/PORT 变量）
      'workflow-engine/websocket-integration-example.js',
      '**/websocket-integration-example.js',
    ],
  },
  js.configs.recommended,
  {
    // 本目录 websocket/ 与 workflow-engine/ 实际全是 CommonJS（require/module.exports），
    // 误设 sourceType:'module' 会让 lint 与真实代码形态不匹配（子服务已各自抽出
    // commonjs 配置并注明此坑），故 .js/.cjs 用 commonjs，仅 .mjs 用 module。
    files: ['**/*.js', '**/*.cjs'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'commonjs',
      globals: {
        ...globals.node,
        ...globals.jest,
      },
    },
    rules: {
      // 合并自已删除的 eslint.config.mjs（双配置并存时 ESLint 只加载 .js，
      // .mjs 从未生效）：允许空 catch 以兼容有意吞错的既有写法。
      'no-empty': ['warn', { allowEmptyCatch: true }],
      // caughtErrorsIgnorePattern: 与项目 `^_` 命名约定保持一致，
      // 让 `catch (_error) { ... }` 这种「有意忽略的异常」不再报警告。
      'no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      'no-console': 'off',
      eqeqeq: ['warn', 'smart'],
      'prefer-const': 'warn',
      'no-var': 'warn',
    },
  },
  {
    files: ['**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: {
        ...globals.node,
        ...globals.jest,
      },
    },
    rules: {
      'no-empty': ['warn', { allowEmptyCatch: true }],
      'no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      'no-console': 'off',
      eqeqeq: ['warn', 'smart'],
      'prefer-const': 'warn',
      'no-var': 'warn',
    },
  },
]
