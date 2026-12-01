import type { DashboardStats, HealthResponse } from '../types/api';
import { API_BASE_URL, errorFromResponse, request, unreachableError } from './api';

export function getDashboardStats(signal?: AbortSignal): Promise<DashboardStats> {
  return request<DashboardStats>('/api/dashboard/stats', { signal });
}

/** Health returns 503 with a body when the database is down, so read the body either way. */
export async function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/health`, { signal, headers: { Accept: 'application/json' } });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw unreachableError();
  }
  if (response.ok || response.status === 503) {
    try {
      return (await response.json()) as HealthResponse;
    } catch {
      // fall through to the generic error below
    }
  }
  throw await errorFromResponse(response);
}
