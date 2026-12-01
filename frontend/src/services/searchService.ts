import type { SearchHistoryEntry, SearchRequest, SearchResponse } from '../types/api';
import { request } from './api';
import { getDashboardStats } from './dashboardService';

export function search(body: SearchRequest, signal?: AbortSignal): Promise<SearchResponse> {
  return request<SearchResponse>('/api/search', {
    method: 'POST',
    body: JSON.stringify(body),
    signal,
  });
}

/**
 * Executed searches recorded by the backend, newest first.
 *
 * This running backend build exposes its search log through /api/dashboard/stats
 * (recentSearches), so the archive is sourced from that real data. No mock entries are used.
 */
export async function getSearchHistory(limit = 50, signal?: AbortSignal): Promise<SearchHistoryEntry[]> {
  const stats = await getDashboardStats(signal);
  return stats.recentSearches.slice(0, limit);
}
