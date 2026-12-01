import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import type { Algorithm, SearchRequest, SearchResponse } from '../types/api';
import { search as searchApi } from '../services/searchService';
import { ApiError, isAbortError } from '../services/api';

export type SearchStatus = 'idle' | 'loading' | 'success' | 'error';

interface SearchState {
  query: string;
  algorithm: Algorithm;
  limit: number;
  status: SearchStatus;
  response: SearchResponse | null;
  error: ApiError | null;
  lastRequest: SearchRequest | null;
  setQuery: (q: string) => void;
  setAlgorithm: (a: Algorithm) => void;
  setLimit: (n: number) => void;
  run: (request: SearchRequest) => void;
  /** Runs the request unless it is the one already shown (avoids duplicate searches on re-mount). */
  ensure: (request: SearchRequest) => void;
  reset: () => void;
}

const SearchContext = createContext<SearchState | null>(null);

const keyOf = (r: SearchRequest) => `${r.algorithm}|${r.limit}|${r.query}`;

/** Search state shared across pages, so results survive switching to Documents and back. */
export function SearchProvider({ children }: { children: ReactNode }) {
  const [query, setQuery] = useState('');
  const [algorithm, setAlgorithm] = useState<Algorithm>('BM25');
  const [limit, setLimit] = useState(10);
  const [status, setStatus] = useState<SearchStatus>('idle');
  const [response, setResponse] = useState<SearchResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [lastRequest, setLastRequest] = useState<SearchRequest | null>(null);
  const inflight = useRef<AbortController | null>(null);
  const lastKey = useRef<string | null>(null);

  const run = useCallback((request: SearchRequest) => {
    lastKey.current = keyOf(request);
    inflight.current?.abort();
    const ctrl = new AbortController();
    inflight.current = ctrl;
    setLastRequest(request);
    setStatus('loading');
    setError(null);
    searchApi(request, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted) return;
        setResponse(res);
        setStatus('success');
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        setResponse(null);
        setError(err instanceof ApiError ? err : new ApiError(-1, 'CLIENT_ERROR', String(err)));
        setStatus('error');
      });
  }, []);

  const ensure = useCallback(
    (request: SearchRequest) => {
      if (lastKey.current !== keyOf(request)) run(request);
    },
    [run],
  );

  const reset = useCallback(() => {
    lastKey.current = null;
    inflight.current?.abort();
    setStatus('idle');
    setResponse(null);
    setError(null);
    setLastRequest(null);
  }, []);

  return (
    <SearchContext.Provider
      value={{ query, algorithm, limit, status, response, error, lastRequest, setQuery, setAlgorithm, setLimit, run, ensure, reset }}
    >
      {children}
    </SearchContext.Provider>
  );
}

export function useSearch(): SearchState {
  const ctx = useContext(SearchContext);
  if (!ctx) throw new Error('useSearch must be used inside SearchProvider');
  return ctx;
}
