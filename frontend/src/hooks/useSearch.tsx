import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import type { Algorithm, SearchRequest, SearchResponse } from '../types/api';
import { search as searchApi } from '../services/searchService';
import { ApiError, isAbortError } from '../services/api';

export type SearchStatus = 'idle' | 'loading' | 'success' | 'error';

/** The three rankings compared in comparison mode, in display order. */
export const COMPARISON_ALGORITHMS: Algorithm[] = ['BM25', 'TF-IDF', 'SEMANTIC'];

interface SearchState {
  query: string;
  algorithm: Algorithm;
  limit: number;
  status: SearchStatus;
  response: SearchResponse | null;
  error: ApiError | null;
  lastRequest: SearchRequest | null;
  /** Comparison mode: one real backend search per algorithm for the same query. */
  compareMode: boolean;
  setCompareMode: (enabled: boolean) => void;
  comparison: SearchResponse[] | null;
  comparisonStatus: SearchStatus;
  comparisonError: ApiError | null;
  lastComparisonRequest: SearchRequest | null;
  setQuery: (q: string) => void;
  setAlgorithm: (a: Algorithm) => void;
  setLimit: (n: number) => void;
  run: (request: SearchRequest) => void;
  /** Runs the request unless it is the one already shown (avoids duplicate searches on re-mount). */
  ensure: (request: SearchRequest) => void;
  runComparison: (request: SearchRequest) => void;
  ensureComparison: (request: SearchRequest) => void;
  reset: () => void;
}

const SearchContext = createContext<SearchState | null>(null);

const keyOf = (r: SearchRequest) => `${r.algorithm}|${r.limit}|${r.query}`;
const comparisonKeyOf = (r: SearchRequest) => `compare|${r.limit}|${r.query}`;

/** Search state shared across pages, so results survive switching to Documents and back. */
export function SearchProvider({ children }: { children: ReactNode }) {
  const [query, setQuery] = useState('');
  const [algorithm, setAlgorithm] = useState<Algorithm>('BM25');
  const [limit, setLimit] = useState(10);
  const [status, setStatus] = useState<SearchStatus>('idle');
  const [response, setResponse] = useState<SearchResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [lastRequest, setLastRequest] = useState<SearchRequest | null>(null);
  const [compareMode, setCompareMode] = useState(false);
  const [comparison, setComparison] = useState<SearchResponse[] | null>(null);
  const [comparisonStatus, setComparisonStatus] = useState<SearchStatus>('idle');
  const [comparisonError, setComparisonError] = useState<ApiError | null>(null);
  const [lastComparisonRequest, setLastComparisonRequest] = useState<SearchRequest | null>(null);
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

  const runComparison = useCallback((request: SearchRequest) => {
    lastKey.current = comparisonKeyOf(request);
    inflight.current?.abort();
    const ctrl = new AbortController();
    inflight.current = ctrl;
    setLastComparisonRequest(request);
    setComparisonStatus('loading');
    setComparisonError(null);
    setComparison(null);
    Promise.all(
      COMPARISON_ALGORITHMS.map((algorithmName) =>
        searchApi({ query: request.query, algorithm: algorithmName, limit: request.limit }, ctrl.signal),
      ),
    )
      .then((responses) => {
        if (ctrl.signal.aborted) return;
        setComparison(responses);
        setComparisonStatus('success');
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        setComparison(null);
        setComparisonError(err instanceof ApiError ? err : new ApiError(-1, 'CLIENT_ERROR', String(err)));
        setComparisonStatus('error');
      });
  }, []);

  const ensure = useCallback(
    (request: SearchRequest) => {
      if (lastKey.current !== keyOf(request)) run(request);
    },
    [run],
  );

  const ensureComparison = useCallback(
    (request: SearchRequest) => {
      if (lastKey.current !== comparisonKeyOf(request)) runComparison(request);
    },
    [runComparison],
  );

  const reset = useCallback(() => {
    lastKey.current = null;
    inflight.current?.abort();
    setStatus('idle');
    setResponse(null);
    setError(null);
    setLastRequest(null);
    setComparison(null);
    setComparisonStatus('idle');
    setComparisonError(null);
    setLastComparisonRequest(null);
  }, []);

  return (
    <SearchContext.Provider
      value={{
        query,
        algorithm,
        limit,
        status,
        response,
        error,
        lastRequest,
        compareMode,
        setCompareMode,
        comparison,
        comparisonStatus,
        comparisonError,
        lastComparisonRequest,
        setQuery,
        setAlgorithm,
        setLimit,
        run,
        ensure,
        runComparison,
        ensureComparison,
        reset,
      }}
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
