import type { ErrorBody } from '../types/api';
import { setVault, vaultHeaders, vaultState } from './vault';

/** Backend origin, configurable through VITE_API_BASE_URL (see .env.example). */
export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8080').replace(/\/+$/, '');

/** An error from the API, or a network failure (status 0). Never swallowed into fake data. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: string[];

  constructor(status: number, code: string, message: string, details: string[] = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  get isNetworkError(): boolean {
    return this.status === 0;
  }
}

export function unreachableError(): ApiError {
  return new ApiError(
    0,
    'BACKEND_UNREACHABLE',
    `Cannot reach the NEXUS backend at ${API_BASE_URL}. Make sure the Spring Boot server is running.`,
  );
}

export async function errorFromResponse(response: Response): Promise<ApiError> {
  let body: ErrorBody | null = null;
  try {
    body = (await response.json()) as ErrorBody;
  } catch {
    body = null;
  }
  const message = body?.message ?? `Request failed with HTTP ${response.status}.`;
  return new ApiError(response.status, body?.error ?? `HTTP_${response.status}`, message, body?.details ?? []);
}

export function errorFromStatusAndText(status: number, text: string): ApiError {
  try {
    const body = JSON.parse(text) as ErrorBody;
    return new ApiError(status, body.error ?? `HTTP_${status}`, body.message ?? `Request failed with HTTP ${status}.`, body.details ?? []);
  } catch {
    return new ApiError(status, `HTTP_${status}`, `Request failed with HTTP ${status}.`);
  }
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
        ...vaultHeaders(),
        ...init.headers,
      },
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw unreachableError();
  }
  if (!response.ok) {
    const error = await errorFromResponse(response);
    // Session expired or access removed: fall back to the user's own library (or signed out) instead of failing everywhere.
    if ((error.status === 401 && vaultState().token && !path.startsWith('/api/vault/login')) ||
        (error.status === 403 && error.code === 'NO_ACCESS' && vaultState().workspaceId != null && !path.startsWith('/api/vault'))) {
      setVault(error.status === 401 ? { token: null } : { workspaceId: null });
    }
    throw error;
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

export function describeError(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Something went wrong.';
}
