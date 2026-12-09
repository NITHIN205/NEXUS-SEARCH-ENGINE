import type { PdfPageSearchResponse } from '../types/api';
import { API_BASE_URL, request } from './api';

/** Page-level search across the text of every indexed PDF. */
export function searchPdfPages(
  query: string,
  options: { limit?: number; offset?: number; semantic?: boolean } = {},
  signal?: AbortSignal,
): Promise<PdfPageSearchResponse> {
  const params = new URLSearchParams({
    q: query,
    limit: String(options.limit ?? 8),
    offset: String(options.offset ?? 0),
    semantic: String(options.semantic ?? true),
  });
  return request<PdfPageSearchResponse>(`/api/pdf-search?${params.toString()}`, { signal });
}

/** URL that opens the original PDF in the browser's viewer at the given page. */
export function pdfPageUrl(documentId: number, page: number): string {
  return `${API_BASE_URL}/api/documents/${documentId}/view#page=${page}`;
}
