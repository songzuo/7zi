'use client'

/**
 * Theme Demo Component
 * Demonstrates the theme system in action
 */

import React, { useState } from 'react'
import { ThemeSwitcher, useTheme } from '@/lib/theme'

export function ThemeDemo() {
  const { resolvedTheme, mode, timeBasedEnabled, systemTheme } = useTheme()
  const [showCode, setShowCode] = useState(false)

  return (
    <div className="mx-auto max-w-4xl p-8">
      <div className="mb-8">
        <h1 className="mb-2 text-3xl font-bold">Theme System Demo</h1>
        <p className="text-gray-600 dark:text-gray-400">v1.12.0 深色模式主题管理系统</p>
      </div>

      {/* Theme Switcher */}
      <div className="mb-8 rounded-lg bg-white p-6 shadow-lg dark:bg-gray-900">
        <h2 className="mb-4 text-xl font-semibold">Theme Switcher</h2>
        <div className="flex flex-wrap items-center gap-4">
          <ThemeSwitcher variant="dropdown" showLabel />
          <ThemeSwitcher variant="button" showLabel />
          <ThemeSwitcher variant="icon" size="lg" />
        </div>
      </div>

      {/* Current Theme Info */}
      <div className="mb-8 grid grid-cols-1 gap-6 md:grid-cols-2">
        <div className="rounded-lg bg-white p-6 shadow-lg dark:bg-gray-900">
          <h2 className="mb-4 text-xl font-semibold">Theme Status</h2>
          <div className="space-y-2">
            <div className="flex justify-between">
              <span className="text-gray-600 dark:text-gray-400">Mode:</span>
              <span className="font-mono font-semibold">{mode}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600 dark:text-gray-400">Resolved:</span>
              <span className="font-mono font-semibold">{resolvedTheme}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600 dark:text-gray-400">System:</span>
              <span className="font-mono font-semibold">{systemTheme}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600 dark:text-gray-400">Time-based:</span>
              <span className="font-mono font-semibold">
                {timeBasedEnabled ? 'Enabled' : 'Disabled'}
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-lg bg-white p-6 shadow-lg dark:bg-gray-900">
          <h2 className="mb-4 text-xl font-semibold">Quick Test</h2>
          <div className="space-y-4">
            <button
              onClick={() => {
                const currentHour = new Date().getHours()
                const isDay = currentHour >= 6 && currentHour < 18
                alert(`Current time: ${currentHour}:00\n${isDay ? 'Daytime ☀️' : 'Nighttime 🌙'}`)
              }}
              className="rounded-lg bg-blue-500 px-4 py-2 text-white hover:bg-blue-600"
            >
              Check Time-based Theme
            </button>
            <button
              onClick={() => setShowCode(!showCode)}
              className="ml-2 rounded-lg bg-gray-500 px-4 py-2 text-white hover:bg-gray-600"
            >
              {showCode ? 'Hide' : 'Show'} CSS Variables
            </button>
          </div>
        </div>
      </div>

      {/* Color Palette */}
      <div className="mb-8 rounded-lg bg-white p-6 shadow-lg dark:bg-gray-900">
        <h2 className="mb-4 text-xl font-semibold">Color Palette</h2>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {[
            { name: 'Background', var: '--color-background' },
            { name: 'Surface', var: '--color-surface' },
            { name: 'Primary', var: '--color-primary' },
            { name: 'Success', var: '--color-success' },
            { name: 'Warning', var: '--color-warning' },
            { name: 'Error', var: '--color-error' },
            { name: 'Text Primary', var: '--color-text-primary' },
            { name: 'Border', var: '--color-border' },
          ].map(color => (
            <div
              key={color.name}
              className="overflow-hidden rounded-lg border border-gray-200 dark:border-gray-700"
            >
              <div className="h-16" style={{ backgroundColor: `var(${color.var})` }} />
              <div className="p-2 text-sm">
                <div className="font-medium">{color.name}</div>
                <div className="mt-1 font-mono text-xs text-gray-500 dark:text-gray-400">
                  {color.var}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Code Block Example */}
      {showCode && (
        <div className="mb-8 rounded-lg bg-white p-6 shadow-lg dark:bg-gray-900">
          <h2 className="mb-4 text-xl font-semibold">Code Example</h2>
          <pre
            className="overflow-x-auto rounded-lg p-4"
            style={{
              backgroundColor: 'var(--color-code-background)',
              color: 'var(--color-code-text)',
            }}
          >
            <code>{`// Using the theme system
import { useTheme } from '@/lib/theme';

function MyComponent() {
  const { resolvedTheme, toggle } = useTheme();
  
  return (
    <div className="bg-white dark:bg-gray-900 p-4">
      <h1>Theme: {resolvedTheme}</h1>
      <button onClick={toggle}>Toggle Theme</button>
    </div>
  );
}`}</code>
          </pre>
        </div>
      )}

      {/* Component Examples */}
      <div className="mb-8 rounded-lg bg-white p-6 shadow-lg dark:bg-gray-900">
        <h2 className="mb-4 text-xl font-semibold">Component Examples</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Buttons */}
          <div className="space-y-2">
            <h3 className="font-medium">Buttons</h3>
            <div className="flex flex-wrap gap-2">
              <button className="rounded-lg bg-blue-500 px-4 py-2 text-white hover:bg-blue-600">
                Primary
              </button>
              <button className="rounded-lg bg-green-500 px-4 py-2 text-white hover:bg-green-600">
                Success
              </button>
              <button className="rounded-lg bg-red-500 px-4 py-2 text-white hover:bg-red-600">
                Error
              </button>
            </div>
          </div>

          {/* Inputs */}
          <div className="space-y-2">
            <h3 className="font-medium">Inputs</h3>
            <input
              type="text"
              placeholder="Enter text..."
              className="w-full rounded-lg border border-gray-300 bg-transparent px-3 py-2 dark:border-gray-700"
            />
          </div>

          {/* Cards */}
          <div className="space-y-2">
            <h3 className="font-medium">Cards</h3>
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-800">
              Card content
            </div>
          </div>

          {/* Badges */}
          <div className="space-y-2">
            <h3 className="font-medium">Badges</h3>
            <div className="flex flex-wrap gap-2">
              <span className="rounded bg-blue-100 px-2 py-1 text-sm text-blue-800 dark:bg-blue-900 dark:text-blue-200">
                Info
              </span>
              <span className="rounded bg-green-100 px-2 py-1 text-sm text-green-800 dark:bg-green-900 dark:text-green-200">
                Success
              </span>
              <span className="rounded bg-yellow-100 px-2 py-1 text-sm text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200">
                Warning
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
