import type { SearchHistoryEntry, SearchRequest, SearchResponse } from '../types/api';
import { request } from './api';

export function search(body: SearchRequest, signal?: AbortSignal): Promise<SearchResponse> {
  return request<SearchResponse>('/api/search', {
    method: 'POST',
    body: JSON.stringify(body),
    signal,
  });
}

/** Executed searches recorded by the backend (search_history table), newest first. */
export function getSearchHistory(limit = 50, signal?: AbortSignal): Promise<SearchHistoryEntry[]> {
  return request<SearchHistoryEntry[]>(`/api/search/history?limit=${limit}`, { signal });
}
