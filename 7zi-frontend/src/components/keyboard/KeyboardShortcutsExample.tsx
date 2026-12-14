'use client'

/**
 * Example component demonstrating keyboard shortcuts usage
 */

import React, { useState } from 'react'
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts'
import { Shortcut } from '@/lib/keyboard'
import ShortcutSettings from '@/components/keyboard/ShortcutSettings'

export default function KeyboardShortcutsExample() {
  const [showSettings, setShowSettings] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [lastAction, setLastAction] = useState<string>('')

  // Define shortcut actions
  const handleGlobalSearch = () => {
    setSearchOpen(true)
    setLastAction('Global Search opened')
    console.log('Global Search opened')
  }

  const handleSave = () => {
    setLastAction('Saved')
    console.log('Saved')
  }

  const handleNewWorkflow = () => {
    setLastAction('New workflow created')
    console.log('New workflow created')
  }

  const handleExecuteWorkflow = () => {
    setLastAction('Workflow executed')
    console.log('Workflow executed')
  }

  // Register shortcuts
  const shortcuts: Shortcut[] = [
    {
      key: 'cmd+k',
      description: 'Open global search',
      category: 'navigation',
      action: handleGlobalSearch,
      enabled: true,
    },
    {
      key: 'cmd+s',
      description: 'Save current work',
      category: 'system',
      action: handleSave,
      enabled: true,
    },
    {
      key: 'cmd+n',
      description: 'Create new workflow',
      category: 'workflow',
      action: handleNewWorkflow,
      enabled: true,
    },
    {
      key: 'cmd+e',
      description: 'Execute current workflow',
      category: 'workflow',
      action: handleExecuteWorkflow,
      enabled: true,
    },
  ]

  useKeyboardShortcuts(shortcuts)

  return (
    <div className="p-8">
      <div className="mx-auto max-w-4xl">
        <h1 className="mb-6 text-3xl font-bold">Keyboard Shortcuts Demo</h1>

        {/* Last Action Display */}
        {lastAction && (
          <div className="mb-6 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-800 dark:bg-blue-900/20">
            <p className="text-sm text-blue-800 dark:text-blue-200">
              Last action: <strong>{lastAction}</strong>
            </p>
          </div>
        )}

        {/* Quick Reference */}
        <div className="mb-8 rounded-lg bg-gray-50 p-6 dark:bg-gray-900">
          <h2 className="mb-4 text-xl font-semibold">Quick Reference</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="flex items-center gap-3">
              <kbd className="rounded border border-gray-300 bg-white px-3 py-1 font-mono text-sm dark:border-gray-600 dark:bg-gray-800">
                ⌘K
              </kbd>
              <span className="text-gray-700 dark:text-gray-300">Global Search</span>
            </div>
            <div className="flex items-center gap-3">
              <kbd className="rounded border border-gray-300 bg-white px-3 py-1 font-mono text-sm dark:border-gray-600 dark:bg-gray-800">
                ⌘S
              </kbd>
              <span className="text-gray-700 dark:text-gray-300">Save</span>
            </div>
            <div className="flex items-center gap-3">
              <kbd className="rounded border border-gray-300 bg-white px-3 py-1 font-mono text-sm dark:border-gray-600 dark:bg-gray-800">
                ⌘N
              </kbd>
              <span className="text-gray-700 dark:text-gray-300">New Workflow</span>
            </div>
            <div className="flex items-center gap-3">
              <kbd className="rounded border border-gray-300 bg-white px-3 py-1 font-mono text-sm dark:border-gray-600 dark:bg-gray-800">
                ⌘E
              </kbd>
              <span className="text-gray-700 dark:text-gray-300">Execute Workflow</span>
            </div>
          </div>
        </div>

        {/* Settings Button */}
        <button
          onClick={() => setShowSettings(true)}
          className="rounded-lg bg-blue-500 px-6 py-3 text-white transition-colors hover:bg-blue-600"
        >
          Open Keyboard Settings
        </button>

        {/* Search Modal (Demo) */}
        {searchOpen && (
          <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-24">
            <div className="mx-4 w-full max-w-2xl rounded-lg bg-white shadow-xl dark:bg-gray-800">
              <div className="border-b border-gray-200 p-4 dark:border-gray-700">
                <input
                  type="text"
                  placeholder="Search..."
                  className="w-full rounded-lg bg-gray-100 px-4 py-2 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none dark:bg-gray-900"
                  autoFocus
                />
              </div>
              <div className="p-4">
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  Press{' '}
                  <kbd className="rounded bg-gray-100 px-2 py-1 font-mono dark:bg-gray-900">
                    Esc
                  </kbd>{' '}
                  to close
                </p>
              </div>
              <button
                onClick={() => setSearchOpen(false)}
                className="absolute top-4 right-4 text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
              >
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>
          </div>
        )}

        {/* Settings Modal */}
        <ShortcutSettings isOpen={showSettings} onClose={() => setShowSettings(false)} />
      </div>
    </div>
  )
}
