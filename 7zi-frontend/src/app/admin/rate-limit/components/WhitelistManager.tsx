/**
 * Whitelist Manager Component
 *
 * Manage IP addresses and API keys whitelist
 *
 * @version 1.12.0
 */

import { useState } from 'react'
import { Globe, Plus, Trash2, Search, Filter, AlertTriangle, CheckCircle } from 'lucide-react'
import { useWhitelist, type WhitelistEntry } from '../hooks/useRateLimitApi'

export function WhitelistManager() {
  const { entries, loading, error, addEntry, removeEntry } = useWhitelist()
  const [showAddForm, setShowAddForm] = useState(false)
  const [filter, setFilter] = useState<'all' | 'ip' | 'apiKey' | 'userId'>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [newEntry, setNewEntry] = useState({
    type: 'ip' as 'ip' | 'apiKey' | 'userId',
    value: '',
    description: '',
  })
  const [formError, setFormError] = useState<string | null>(null)

  const filteredEntries = entries.filter(entry => {
    if (filter !== 'all' && entry.type !== filter) return false
    if (searchQuery && !entry.value.toLowerCase().includes(searchQuery.toLowerCase())) {
      return false
    }
    return true
  })

  const handleAddEntry = async () => {
    setFormError(null)

    if (!newEntry.value.trim()) {
      setFormError('Value is required')
      return
    }

    // Validate IP address format for IP type
    if (newEntry.type === 'ip') {
      const ipv4Regex = /^(\d{1,3}\.){3}\d{1,3}$/
      const ipv6Regex = /^([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}$/
      const cidrRegex = /^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/

      if (
        !ipv4Regex.test(newEntry.value) &&
        !ipv6Regex.test(newEntry.value) &&
        !cidrRegex.test(newEntry.value)
      ) {
        setFormError('Invalid IP address format')
        return
      }
    }

    const success = await addEntry(newEntry)
    if (success) {
      setNewEntry({ type: 'ip', value: '', description: '' })
      setShowAddForm(false)
    }
  }

  const handleRemoveEntry = async (id: string) => {
    if (confirm('Are you sure you want to remove this entry?')) {
      await removeEntry(id)
    }
  }

  const getTypeBadgeColor = (type: WhitelistEntry['type']): string => {
    switch (type) {
      case 'ip':
        return 'bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200'
      case 'apiKey':
        return 'bg-purple-100 dark:bg-purple-900 text-purple-800 dark:text-purple-200'
      case 'userId':
        return 'bg-green-100 dark:bg-green-900 text-green-800 dark:text-green-200'
      default:
        return 'bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-200'
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <Globe className="h-6 w-6 text-blue-600 dark:text-blue-400" />
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
            Whitelist Management
          </h2>
        </div>
        <button
          onClick={() => setShowAddForm(!showAddForm)}
          className="inline-flex items-center rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-blue-700"
        >
          <Plus className="mr-2 h-4 w-4" />
          Add Entry
        </button>
      </div>

      {/* Add Entry Form */}
      {showAddForm && (
        <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <h3 className="mb-4 text-lg font-medium text-gray-900 dark:text-white">
            Add New Whitelist Entry
          </h3>

          {formError && (
            <div className="mb-4 flex items-center rounded-md border border-red-200 bg-red-50 p-3 dark:border-red-800 dark:bg-red-900/20">
              <AlertTriangle className="mr-2 h-4 w-4 text-red-500" />
              <span className="text-sm text-red-600 dark:text-red-300">{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {/* Type Selector */}
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">
                Type
              </label>
              <select
                value={newEntry.type}
                onChange={e =>
                  setNewEntry({ ...newEntry, type: e.target.value as typeof newEntry.type })
                }
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-gray-900 focus:border-transparent focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
              >
                <option value="ip">IP Address</option>
                <option value="apiKey">API Key</option>
                <option value="userId">User ID</option>
              </select>
            </div>

            {/* Value Input */}
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">
                Value
              </label>
              <input
                type="text"
                value={newEntry.value}
                onChange={e => setNewEntry({ ...newEntry, value: e.target.value })}
                placeholder={
                  newEntry.type === 'ip' ? 'e.g., 192.168.1.1 or 10.0.0.0/24' : 'Enter value...'
                }
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-gray-900 placeholder-gray-400 focus:border-transparent focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
              />
            </div>

            {/* Description Input */}
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">
                Description (Optional)
              </label>
              <input
                type="text"
                value={newEntry.description}
                onChange={e => setNewEntry({ ...newEntry, description: e.target.value })}
                placeholder="Enter description..."
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-gray-900 placeholder-gray-400 focus:border-transparent focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
              />
            </div>
          </div>

          <div className="mt-4 flex justify-end space-x-3">
            <button
              onClick={() => {
                setShowAddForm(false)
                setFormError(null)
                setNewEntry({ type: 'ip', value: '', description: '' })
              }}
              className="px-4 py-2 text-sm font-medium text-gray-700 transition-colors hover:text-gray-900 dark:text-gray-300 dark:hover:text-white"
            >
              Cancel
            </button>
            <button
              onClick={handleAddEntry}
              className="inline-flex items-center rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-blue-700"
            >
              <CheckCircle className="mr-2 h-4 w-4" />
              Add Entry
            </button>
          </div>
        </div>
      )}

      {/* Filters and Search */}
      <div className="flex flex-col gap-4 sm:flex-row">
        {/* Search */}
        <div className="relative flex-1">
          <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search entries..."
            className="w-full rounded-md border border-gray-300 bg-white py-2 pr-4 pl-10 text-gray-900 placeholder-gray-400 focus:border-transparent focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
          />
        </div>

        {/* Filter */}
        <div className="flex items-center space-x-2">
          <Filter className="h-4 w-4 text-gray-400" />
          <select
            value={filter}
            onChange={e => setFilter(e.target.value as typeof filter)}
            className="rounded-md border border-gray-300 bg-white px-3 py-2 text-gray-900 focus:border-transparent focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
          >
            <option value="all">All Types</option>
            <option value="ip">IP Addresses</option>
            <option value="apiKey">API Keys</option>
            <option value="userId">User IDs</option>
          </select>
        </div>
      </div>

      {/* Error Display */}
      {error && (
        <div className="flex items-center rounded-lg border border-red-200 bg-red-50 p-4 dark:border-red-800 dark:bg-red-900/20">
          <AlertTriangle className="mr-3 h-5 w-5 text-red-500" />
          <span className="text-sm text-red-600 dark:text-red-300">{error.message}</span>
        </div>
      )}

      {/* Entries Table */}
      <div className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800">
        {loading ? (
          <div className="p-12 text-center">
            <div className="mx-auto h-8 w-8 animate-spin rounded-full border-b-2 border-blue-600" />
          </div>
        ) : filteredEntries.length > 0 ? (
          <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
            <thead className="bg-gray-50 dark:bg-gray-900">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase dark:text-gray-400">
                  Type
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase dark:text-gray-400">
                  Value
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase dark:text-gray-400">
                  Description
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase dark:text-gray-400">
                  Created
                </th>
                <th className="px-6 py-3 text-right text-xs font-medium tracking-wider text-gray-500 uppercase dark:text-gray-400">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 bg-white dark:divide-gray-700 dark:bg-gray-800">
              {filteredEntries.map(entry => (
                <tr key={entry.id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-medium ${getTypeBadgeColor(entry.type)}`}
                    >
                      {entry.type === 'apiKey'
                        ? 'API Key'
                        : entry.type === 'userId'
                          ? 'User ID'
                          : 'IP Address'}
                    </span>
                  </td>
                  <td className="px-6 py-4 font-mono text-sm font-medium whitespace-nowrap text-gray-900 dark:text-white">
                    {entry.value}
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-500 dark:text-gray-400">
                    {entry.description || '-'}
                  </td>
                  <td className="px-6 py-4 text-sm whitespace-nowrap text-gray-500 dark:text-gray-400">
                    {new Date(entry.createdAt).toLocaleDateString()}
                  </td>
                  <td className="px-6 py-4 text-right whitespace-nowrap">
                    <button
                      onClick={() => handleRemoveEntry(entry.id)}
                      className="p-1 text-red-500 transition-colors hover:text-red-700 dark:hover:text-red-400"
                      title="Remove entry"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="p-12 text-center text-gray-500 dark:text-gray-400">
            <Globe className="mx-auto mb-4 h-12 w-12 opacity-50" />
            <p className="text-lg font-medium">No whitelist entries</p>
            <p className="text-sm">Add entries to bypass rate limiting for trusted sources</p>
          </div>
        )}
      </div>
    </div>
  )
}
