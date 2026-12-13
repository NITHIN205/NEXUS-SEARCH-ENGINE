import { request } from './api';

export interface WebResultItem {
  title: string;
  url: string;
  site: string;
  snippet: string;
  published: string | null;
}

export interface WebResultsResponse {
  query: string;
  page: number;
  results: WebResultItem[];
  hasMore: boolean;
  note: string | null;
}

/** One page (10 or so) of ordinary web results, like a search engine's results list. */
export function searchWeb(query: string, page = 1, signal?: AbortSignal): Promise<WebResultsResponse> {
  return request<WebResultsResponse>(`/api/web/search?q=${encodeURIComponent(query)}&page=${page}`, { signal });
}

/** Small site icon, loaded from DuckDuckGo's public icon service. */
export function faviconUrl(site: string): string {
  return `https://icons.duckduckgo.com/ip3/${encodeURIComponent(site)}.ico`;
}
