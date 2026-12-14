'use client'

/**
 * Shortcut Search Component
 * Opens with Ctrl+/ and allows searching through all shortcuts
 */

import React, { useState, useEffect, useCallback } from 'react'
import { shortcutManager } from '@/lib/keyboard/shortcut-manager'
import { Shortcut } from '@/lib/keyboard/shortcut-registry'
import ShortcutTooltip from './ShortcutTooltip'

interface ShortcutSearchProps {
  isOpen?: boolean
  onClose?: () => void
  onShortcutTriggered?: (shortcut: Shortcut) => void
}

export default function ShortcutSearch({
  isOpen = false,
  onClose,
  onShortcutTriggered,
}: ShortcutSearchProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [filteredShortcuts, setFilteredShortcuts] = useState<Shortcut[]>([])

  // Filter shortcuts based on search query
  useEffect(() => {
    if (!isOpen) {
      setSearchQuery('')
      setSelectedIndex(0)
      return
    }

    const shortcuts = shortcutManager.search(searchQuery)
    setFilteredShortcuts(shortcuts)
    setSelectedIndex(0)
  }, [isOpen, searchQuery])

  // Handle shortcut selection
  const handleShortcutSelect = useCallback(
    (shortcut: Shortcut) => {
      if (shortcut.enabled !== false) {
        shortcut.action()
        onShortcutTriggered?.(shortcut)
      }
      onClose?.()
    },
    [onShortcutTriggered, onClose]
  )

  // Handle keyboard navigation
  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (!isOpen) return

      switch (event.key) {
        case 'ArrowDown':
          event.preventDefault()
          setSelectedIndex(prev => (prev < filteredShortcuts.length - 1 ? prev + 1 : prev))
          break
        case 'ArrowUp':
          event.preventDefault()
          setSelectedIndex(prev => (prev > 0 ? prev - 1 : 0))
          break
        case 'Enter':
          event.preventDefault()
          if (filteredShortcuts[selectedIndex]) {
            handleShortcutSelect(filteredShortcuts[selectedIndex])
          }
          break
        case 'Escape':
          event.preventDefault()
          onClose?.()
          break
      }
    },
    [isOpen, filteredShortcuts, selectedIndex, onClose, handleShortcutSelect]
  )

  useEffect(() => {
    if (isOpen) {
      document.addEventListener('keydown', handleKeyDown)
      return () => document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, handleKeyDown])

  // Group shortcuts by category
  const groupedShortcuts = filteredShortcuts.reduce(
    (acc, shortcut) => {
      if (!acc[shortcut.category]) {
        acc[shortcut.category] = []
      }
      acc[shortcut.category].push(shortcut)
      return acc
    },
    {} as Record<string, Shortcut[]>
  )

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-[15vh] backdrop-blur-sm">
      <div className="mx-4 w-full max-w-2xl overflow-hidden rounded-xl bg-white shadow-2xl dark:bg-gray-800">
        {/* Search Input */}
        <div className="border-b border-gray-200 p-4 dark:border-gray-700">
          <div className="relative">
            <svg
              className="absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2 text-gray-400"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
              />
            </svg>
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search shortcuts..."
              className="w-full rounded-lg bg-gray-100 py-3 pr-4 pl-10 text-gray-900 placeholder-gray-500 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none dark:bg-gray-900 dark:text-white"
              autoFocus
            />
          </div>
          <div className="mt-2 flex items-center gap-4 text-xs text-gray-500 dark:text-gray-400">
            <span className="flex items-center gap-1">
              <kbd className="rounded bg-gray-200 px-1.5 py-0.5 text-[10px] dark:bg-gray-700">
                ↑↓
              </kbd>
              Navigate
            </span>
            <span className="flex items-center gap-1">
              <kbd className="rounded bg-gray-200 px-1.5 py-0.5 text-[10px] dark:bg-gray-700">
                ↵
              </kbd>
              Select
            </span>
            <span className="flex items-center gap-1">
              <kbd className="rounded bg-gray-200 px-1.5 py-0.5 text-[10px] dark:bg-gray-700">
                Esc
              </kbd>
              Close
            </span>
          </div>
        </div>

        {/* Results */}
        <div className="max-h-[60vh] overflow-y-auto">
          {filteredShortcuts.length === 0 ? (
            <div className="p-8 text-center">
              <svg
                className="mx-auto mb-4 h-12 w-12 text-gray-400"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
              <p className="text-gray-500 dark:text-gray-400">
                No shortcuts found for "{searchQuery}"
              </p>
            </div>
          ) : (
            Object.entries(groupedShortcuts).map(([category, shortcuts]) => (
              <div
                key={category}
                className="border-b border-gray-200 last:border-b-0 dark:border-gray-700"
              >
                <div className="bg-gray-50 px-4 py-2 dark:bg-gray-900/50">
                  <h3 className="text-xs font-semibold tracking-wider text-gray-600 uppercase dark:text-gray-400">
                    {category}
                  </h3>
                </div>
                {shortcuts.map((shortcut, _index) => {
                  const globalIndex = filteredShortcuts.indexOf(shortcut)
                  const isSelected = globalIndex === selectedIndex
                  const isDisabled = shortcut.enabled === false

                  return (
                    <button
                      key={shortcut.key}
                      onClick={() => handleShortcutSelect(shortcut)}
                      disabled={isDisabled}
                      className={`flex w-full items-center justify-between px-4 py-3 transition-colors duration-150 ${
                        isSelected
                          ? 'border-l-4 border-blue-500 bg-blue-50 dark:bg-blue-900/20'
                          : 'border-l-4 border-transparent hover:bg-gray-50 dark:hover:bg-gray-900/50'
                      } ${isDisabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'} `}
                    >
                      <div className="flex-1 text-left">
                        <p
                          className={`font-medium ${isSelected ? 'text-blue-700 dark:text-blue-300' : 'text-gray-900 dark:text-white'}`}
                        >
                          {shortcut.description}
                        </p>
                        {isDisabled && (
                          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                            Disabled
                          </p>
                        )}
                      </div>
                      <ShortcutTooltip shortcut={shortcut.key} size="sm" />
                    </button>
                  )
                })}
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-900">
          <p className="text-center text-xs text-gray-500 dark:text-gray-400">
            {filteredShortcuts.length} shortcut{filteredShortcuts.length !== 1 ? 's' : ''} found
          </p>
        </div>
      </div>
    </div>
  )
}

/**
 * Hook to use shortcut search
 */
export function useShortcutSearch() {
  const [isOpen, setIsOpen] = useState(false)

  const open = useCallback(() => setIsOpen(true), [])
  const close = useCallback(() => setIsOpen(false), [])

  return {
    isOpen,
    open,
    close,
  }
}
