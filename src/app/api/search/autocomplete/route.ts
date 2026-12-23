/**
 * @fileoverview Search autocomplete API route
 * @description API endpoint for search autocomplete suggestions
 */
import { NextRequest, NextResponse } from "next/server";
import { requireBearerAuth } from '@/lib/auth/require-bearer'

import { getGlobalSearchManager } from '@/lib/search/advanced-search';
import { AUTOCOMPLETE_MAX_LIMIT, parseBoundedIntParam } from '../params';

/**
 * GET /api/search/autocomplete - Get autocomplete suggestions
 */
export async function GET(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { searchParams } = new URL(request.url);

    const query = searchParams.get('q') || '';
    // T1005：兼容既有 target=task 单数写法（映射为 tasks 索引）；其余非法值回落 all
    const TARGET_ALIASES: Record<string, string> = {
      task: 'tasks',
      project: 'projects',
      member: 'members',
    };
    const targetRaw = searchParams.get('target');
    const target = !targetRaw || targetRaw === 'all'
      ? 'all'
      : TARGET_ALIASES[targetRaw] ?? (['tasks', 'projects', 'members'] as const).includes(targetRaw as 'tasks' | 'projects' | 'members')
        ? (TARGET_ALIASES[targetRaw] ?? targetRaw)
        : 'all';
    if (targetRaw && target === 'all' && targetRaw !== 'all') {
      console.warn(`[search/autocomplete] ignored invalid target: ${targetRaw}`);
    }
    const limit = parseBoundedIntParam(searchParams.get('limit'), {
      defaultValue: 10,
      min: 1,
      max: AUTOCOMPLETE_MAX_LIMIT,
    });
    const includeHistory = searchParams.get('history') !== 'false';

    const searchManager = getGlobalSearchManager();

    const indices = target === 'all' ? undefined : [target];

    const allSuggestions = await searchManager.getAutocompleteSuggestions(query, {
      indices,
      includeHistory,
    });
    const suggestions = allSuggestions.slice(0, limit);

    return NextResponse.json({
      suggestions,
      query,
      count: suggestions.length,
      // R318-B (D5): the old judgement compared the pre-slice length with the
      // post-slice length (`allSuggestions.length > suggestions.length`),
      // which is false whenever the engine returns exactly `limit` items —
      // the client then believes there is nothing more to load.
      // The engine caps its own result set (see AUTOCOMPOTE_MAX_SUGGESTIONS
      // in @/lib/search/advanced-search) and exposes no "fetch one extra"
      // knob, so the strongest signal available at the route level is:
      // "the engine returned a full page" => there may be more.
      hasMore: allSuggestions.length >= limit,
    });
  } catch (error) {
    console.error('Autocomplete API error:', error);

    return NextResponse.json(
      {
        error: 'Failed to get suggestions',
        message: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    );
  }
}
