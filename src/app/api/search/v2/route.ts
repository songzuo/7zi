/**
 * @fileoverview Enhanced Search API Route
 * @description API endpoint for advanced search with filtering, sorting, and multiple engines
 */

import { NextRequest } from 'next/server'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { getGlobalUnifiedSearchManager } from '@/lib/search/unified-search'
import type { UnifiedSearchOptions, SearchEngineType } from '@/lib/search/unified-search'
import type { SearchFilters, UnifiedEntity } from '@/lib/search/types'
import { createErrorResponse, createSuccessResponse } from '@/lib/api/error-handler'
import { logger } from '@/lib/logger'
import {
  parseBoundedFloatParam,
  parseBoundedIntParam,
  SEARCH_LIST_MAX_LIMIT,
  SEARCH_LIST_MAX_OFFSET,
} from '../params'

/**
 * GET /api/search/v2 - Perform advanced search
 */
export async function GET(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { searchParams } = new URL(request.url)

    // Parse query parameters
    const query = searchParams.get('q') || ''
    const targets = searchParams.get('targets')?.split(',') as UnifiedEntity['type'][] | undefined
    const limit = parseBoundedIntParam(searchParams.get('limit'), {
      defaultValue: 50,
      min: 1,
      max: SEARCH_LIST_MAX_LIMIT,
    })
    const offset = parseBoundedIntParam(searchParams.get('offset'), {
      defaultValue: 0,
      min: 0,
      max: SEARCH_LIST_MAX_OFFSET,
    })
    // T1005：engine 白名单回落 fuse（下游未知值本就回落 fuse，此处显式收口）
    const ENGINES: SearchEngineType[] = ['memory', 'fuse', 'sqlite-fts']
    const engineRaw = searchParams.get('engine')
    const engine: SearchEngineType = engineRaw && ENGINES.includes(engineRaw as SearchEngineType)
      ? engineRaw as SearchEngineType
      : 'fuse'
    if (engineRaw && !ENGINES.includes(engineRaw as SearchEngineType)) {
      logger.warn('Ignored invalid search engine', { engine: engineRaw })
    }
    const sort = searchParams.get('sort') || 'relevance'
    const includeHighlights = searchParams.get('highlights') !== 'false'
    const fuzzySearch = searchParams.get('fuzzy') !== 'false'
    const fuzzyThreshold = parseBoundedFloatParam(searchParams.get('fuzzyThreshold'), {
      defaultValue: 0.3,
      min: 0,
      max: 1,
    })

    // Parse filters
    const filters: SearchFilters = {}
    const status = searchParams.get('status')
    const priority = searchParams.get('priority')
    const labels = searchParams.get('labels')
    const assignees = searchParams.get('assignees')
    const createdAfter = searchParams.get('createdAfter')
    const createdBefore = searchParams.get('createdBefore')
    const updatedAfter = searchParams.get('updatedAfter')
    const updatedBefore = searchParams.get('updatedBefore')

    if (status) filters.status = status.split(',')
    if (priority) filters.priority = priority.split(',')
    if (labels) filters.labels = labels.split(',')
    if (assignees) filters.assignees = assignees.split(',')
    if (createdAfter) filters.createdAfter = createdAfter
    if (createdBefore) filters.createdBefore = createdBefore
    if (updatedAfter) filters.updatedAfter = updatedAfter
    if (updatedBefore) filters.updatedBefore = updatedBefore

    // Parse custom filters
    const customFilters = searchParams.get('custom')
    if (customFilters) {
      try {
        filters.custom = JSON.parse(customFilters)
      } catch (error) {
        logger.warn('Failed to parse custom filters', { error, customFilters })
      }
    }

    // Build search options
    const searchOptions: UnifiedSearchOptions = {
      query,
      targets,
      filters: Object.keys(filters).length > 0 ? filters : undefined,
      sort,
      limit,
      offset,
      engine,
      includeHighlights,
      fuzzySearch,
      fuzzyThreshold,
    }

    // Get search manager
    const searchManager = getGlobalUnifiedSearchManager()

    // Perform search
    const { results, pagination, statistics } = await searchManager.search(searchOptions)

    // Build response
    const response = {
      results,
      pagination,
      statistics,
      query,
      filters,
      sort,
      engine,
    }

    return createSuccessResponse(response)
  } catch (error) {
    logger.error('Search API v2 error:', error instanceof Error ? error : new Error(String(error)), {
      category: 'search',
    })
    return createErrorResponse(error instanceof Error ? error : new Error('Search failed'))
  }
}

/**
 * POST /api/search/v2 - Perform advanced search with JSON body
 */
export async function POST(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const body = await request.json()

    // Parse request body
    const query = body.query || ''
    const targets = body.targets as UnifiedEntity['type'][] | undefined
    const filters = body.filters as SearchFilters | undefined
    const sort = body.sort || 'relevance'
    // Note: explicit 0 must hit the floor (limit->1, offset->0), not the
    // default — `body.limit || 50` previously turned limit=0 into 50.
    const limit = parseBoundedIntParam(body.limit, {
      defaultValue: 50,
      min: 1,
      max: SEARCH_LIST_MAX_LIMIT,
    })
    const offset = parseBoundedIntParam(body.offset, {
      defaultValue: 0,
      min: 0,
      max: SEARCH_LIST_MAX_OFFSET,
    })
    const engine = (body.engine || 'fuse') as SearchEngineType
    const includeHighlights = body.includeHighlights !== false
    const fuzzySearch = body.fuzzySearch !== false
    const fuzzyThreshold = parseBoundedFloatParam(body.fuzzyThreshold, {
      defaultValue: 0.3,
      min: 0,
      max: 1,
    })

    // Build search options
    const searchOptions: UnifiedSearchOptions = {
      query,
      targets,
      filters,
      sort,
      limit,
      offset,
      engine,
      includeHighlights,
      fuzzySearch,
      fuzzyThreshold,
    }

    // Get search manager
    const searchManager = getGlobalUnifiedSearchManager()

    // Perform search
    const { results, pagination, statistics } = await searchManager.search(searchOptions)

    // Build response
    const response = {
      results,
      pagination,
      statistics,
      query,
      filters,
      sort,
      engine,
    }

    return createSuccessResponse(response)
  } catch (error) {
    logger.error('Search API v2 POST error:', error instanceof Error ? error : new Error(String(error)), {
      category: 'search',
    })
    return createErrorResponse(error instanceof Error ? error : new Error('Search failed'))
  }
}