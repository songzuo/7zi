/**
 * @fileoverview Search history API route
 * @description API endpoint for search history management
 */

import { NextRequest } from 'next/server';
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { getGlobalHistoryManager } from '@/lib/search/history-manager';
import type { SearchHistoryEntry } from '@/lib/search/types';
import { createSuccessResponse, createErrorResponse, createValidationError } from '@/lib/api/error-handler';
import { logger } from '@/lib/logger';
import { readJsonBody } from '@/lib/api/read-json-body'
import { parseBoundedIntParam, SEARCH_LIST_MAX_LIMIT } from '../params';

/**
 * R329-B: POST /api/search/history 的 body 形状。
 */
interface SearchHistoryPostBody {
  query?: string
  resultCount?: number
  target?: SearchHistoryEntry['target']
}

/**
 * GET /api/search/history - Get search history
 */
export async function GET(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { searchParams } = new URL(request.url);
    const limit = parseBoundedIntParam(searchParams.get('limit'), {
      defaultValue: 20,
      min: 1,
      max: SEARCH_LIST_MAX_LIMIT,
    });
    // T1005：type/target 白名单回落（非法 type 走 recent 分支、非法 target 视为未传）
    const typeRaw = searchParams.get('type');
    const type = typeRaw === 'popular' || typeRaw === 'trending' ? typeRaw : 'recent';
    if (typeRaw && typeRaw !== 'recent' && typeRaw !== 'popular' && typeRaw !== 'trending') {
      logger.warn('Ignored invalid history type', { type: typeRaw });
    }
    const TARGETS = ['all', 'tasks', 'projects', 'members', 'agents'] as const;
    const targetRaw = searchParams.get('target');
    const target = targetRaw && (TARGETS as readonly string[]).includes(targetRaw)
      ? targetRaw as (typeof TARGETS)[number]
      : null;
    if (targetRaw && !(TARGETS as readonly string[]).includes(targetRaw)) {
      logger.warn('Ignored invalid history target', { target: targetRaw });
    }

    const historyManager = getGlobalHistoryManager();

    let entries: SearchHistoryEntry[] = [];

    switch (type) {
      case 'popular': {
        const popular = await historyManager.getPopular(limit);
        // Map popular queries back to history entries
        const allHistory = await historyManager.getAll();
        entries = popular
          .map(p => allHistory.find(h => h.query.toLowerCase() === p.query))
          .filter((h): h is NonNullable<typeof h> => h !== undefined);
        break;
      }

      case 'trending': {
        const trending = await historyManager.getTrending(limit);
        // Map trending queries back to history entries
        const allHistory = await historyManager.getAll();
        entries = trending
          .map(t => allHistory.find(h => h.query.toLowerCase() === t.query))
          .filter((h): h is NonNullable<typeof h> => h !== undefined);
        break;
      }

      case 'recent':
      default: {
        if (target) {
          entries = (await historyManager.getByTarget(target)).slice(0, limit);
        } else {
          entries = await historyManager.getRecent(limit);
        }
        break;
      }
    }

    return createSuccessResponse({
      entries,
      type,
      limit,
      total: entries.length,
    });
  } catch (error) {
    logger.error('History API error:', error instanceof Error ? error : new Error(String(error)), { category: 'search' });

    return createErrorResponse(error instanceof Error ? error : new Error('Failed to get history'));
  }
}

/**
 * POST /api/search/history - Add entry to history
 */
export async function POST(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const parsed = await readJsonBody<SearchHistoryPostBody>(request);
    if (!parsed.ok) {
      return createValidationError(
        parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
      );
    }
    const body = parsed.data;
    const { query, resultCount, target } = body;

    if (!query || typeof query !== 'string') {
      return createValidationError('query is required and must be a string');
    }

    const historyManager = getGlobalHistoryManager();

    historyManager.add({
      query,
      resultCount: resultCount || 0,
      target: target || 'all',
    });

    return createSuccessResponse({
      message: 'Search added to history',
      entry: {
        query,
        resultCount,
        target,
      },
    });
  } catch (error) {
    logger.error('Add history API error:', error instanceof Error ? error : new Error(String(error)), { category: 'search' });

    return createErrorResponse(new Error('Failed to add to history'));
  }
}

/**
 * DELETE /api/search/history - Clear search history
 */
export async function DELETE(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { searchParams } = new URL(request.url);
    const query = searchParams.get('query');

    const historyManager = getGlobalHistoryManager();

    if (query) {
      // Remove specific entry
      await historyManager.remove(query);

      return createSuccessResponse({
        message: `Search "${query}" removed from history`,
      });
    } else {
      // Clear all history
      await historyManager.clear();

      return createSuccessResponse({
        message: 'Search history cleared',
      });
    }
  } catch (error) {
    logger.error('Clear history API error:', error instanceof Error ? error : new Error(String(error)), { category: 'search' });

    return createErrorResponse(new Error('Failed to clear history'));
  }
}
