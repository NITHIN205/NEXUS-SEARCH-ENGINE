import type { CompletionResponse, PredictResponse, RelatedResponse } from '../types/api';
import { request } from './api';

/** Word/phrase completions from the indexed documents (fast, no AI). */
export function getCompletions(query: string, signal?: AbortSignal): Promise<CompletionResponse> {
  return request<CompletionResponse>(`/api/suggest/complete?q=${encodeURIComponent(query)}&limit=4`, { signal });
}

/** AI-predicted full queries for partially typed text. */
export function predictQueries(query: string, signal?: AbortSignal): Promise<PredictResponse> {
  return request<PredictResponse>('/api/suggest/predict', { method: 'POST', body: JSON.stringify({ query }), signal });
}

/** AI related questions, alternative terms and spelling correction for a query. */
export function getRelated(query: string, signal?: AbortSignal): Promise<RelatedResponse> {
  return request<RelatedResponse>('/api/suggest/related', { method: 'POST', body: JSON.stringify({ query }), signal });
}
