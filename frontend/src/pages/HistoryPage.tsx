import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { LoaderCircle, Play, RefreshCw } from 'lucide-react';
import type { Algorithm, SearchHistoryEntry } from '../types/api';
import type { RoutePath } from '../hooks/useHashRoute';
import { getSearchHistory } from '../services/searchService';
import { isAbortError } from '../services/api';
import { PageHeader } from '../components/ui/PageHeader';
import { ErrorNotice } from '../components/ui/ErrorNotice';
import { SERIES } from '../components/charts/palette';
import { formatDateTime, formatMs, formatNumber } from '../utils/format';

interface Props {
  navigate: (path: RoutePath, params?: Record<string, string>) => void;
}

type Filter = 'ALL' | Algorithm;

/** Every executed search, read from the backend's search_history table. */
export function HistoryPage({ navigate }: Props) {
  const [entries, setEntries] = useState<SearchHistoryEntry[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<Filter>('ALL');
  const controller = useRef<AbortController | null>(null);

  const load = useCallback(() => {
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    setLoading(true);
    getSearchHistory(200, ctrl.signal)
      .then((h) => {
        setEntries(h);
        setError(null);
      })
      .catch((err) => {
        if (!isAbortError(err)) setError(err);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
  }, []);

  useEffect(() => {
    load();
    return () => controller.current?.abort();
  }, [load]);

  const visible = useMemo(() => (entries ?? []).filter((e) => filter === 'ALL' || e.algorithm === filter), [entries, filter]);
  const maxMs = Math.max(1, ...visible.map((e) => e.executionTimeMs));

  const rerun = (e: SearchHistoryEntry) => navigate('/search', { q: e.query, algo: e.algorithm, limit: '10' });

  return (
    <div className="relative z-10 mx-auto w-full max-w-[1100px] px-4 pb-24 pt-10 md:px-8" data-testid="history">
      <PageHeader
        eyebrow="Archive // query log"
        title="History"
        description="The latest searches recorded by the engine, newest first, with the server-measured time and match count. Select one to run it again."
        actions={
          <button className="btn" onClick={load} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden /> Refresh
          </button>
        }
      />

      <div className="mt-10 flex flex-wrap items-center gap-2" role="tablist" aria-label="Filter by algorithm">
        {(['ALL', 'BM25', 'TF-IDF'] as Filter[]).map((f) => (
          <button
            key={f}
            role="tab"
            aria-selected={filter === f}
            onClick={() => setFilter(f)}
            className={`relative px-4 py-2 font-mono text-[11px] uppercase tracking-[0.18em] ${filter === f ? 'text-ink' : 'text-ink-3 hover:text-ink-2'}`}
          >
            {filter === f && <motion.span layoutId="history-filter" className="absolute inset-0 border border-cyan/50 bg-cyan/[0.06]" />}
            <span className="relative">{f === 'ALL' ? 'All' : f}</span>
          </button>
        ))}
        {entries && (
          <span className="ml-auto font-mono text-[11px] text-ink-3">
            {formatNumber(visible.length)} of {formatNumber(entries.length)} searches
          </span>
        )}
      </div>

      <div className="mt-5">
        {error != null && !entries ? (
          <ErrorNotice error={error} onRetry={load} />
        ) : !entries ? (
          <div className="panel flex items-center gap-3 p-6 font-mono text-xs text-ink-3">
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> Loading history…
          </div>
        ) : visible.length === 0 ? (
          <div className="panel px-6 py-14 text-center" data-testid="history-empty">
            <p className="font-display text-lg font-light text-ink">No searches recorded yet</p>
            <p className="mt-2 text-sm text-ink-2">Run a search and it will appear here.</p>
          </div>
        ) : (
          <ol className="divide-y divide-line/70 border-y border-line/70">
            {visible.map((e, i) => (
              <motion.li
                key={e.id}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: Math.min(i, 15) * 0.025 }}
                className="group"
                data-testid="history-row"
              >
                <button
                  onClick={() => rerun(e)}
                  className="grid w-full grid-cols-[1fr_auto] items-center gap-x-6 gap-y-2 px-5 py-4 text-left transition-colors hover:bg-cyan/[0.03] md:grid-cols-[1fr_7rem_6rem_12rem_10rem]"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <Play className="h-3 w-3 shrink-0 text-ink-3 group-hover:text-cyan" aria-hidden />
                    <span className="truncate text-sm text-ink group-hover:text-cyan">{e.query}</span>
                  </span>
                  <span className="flex items-center gap-2 font-mono text-[11px] text-ink-2">
                    <span className="inline-block h-2 w-2" style={{ background: SERIES[e.algorithm] }} aria-hidden />
                    {e.algorithm}
                  </span>
                  <span className="hidden font-mono text-[11px] text-ink-2 md:block">{e.resultCount} hits</span>
                  <span className="hidden items-center gap-2 md:flex">
                    <span className="h-1 flex-1 bg-line">
                      <span className="block h-1 bg-cyan-dim" style={{ width: `${(e.executionTimeMs / maxMs) * 100}%` }} />
                    </span>
                    <span className="w-16 text-right font-mono text-[11px] text-ink-2">{formatMs(e.executionTimeMs)}</span>
                  </span>
                  <span className="hidden text-right font-mono text-[11px] text-ink-3 md:block">{formatDateTime(e.searchedAt)}</span>
                </button>
              </motion.li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
