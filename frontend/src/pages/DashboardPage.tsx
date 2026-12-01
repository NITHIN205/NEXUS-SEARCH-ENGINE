import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LoaderCircle, RefreshCw } from 'lucide-react';
import type { Algorithm, DashboardStats, DocumentSummary } from '../types/api';
import type { RoutePath } from '../hooks/useHashRoute';
import { getDashboardStats } from '../services/dashboardService';
import { listDocuments } from '../services/documentService';
import { isAbortError } from '../services/api';
import { useHealth } from '../hooks/useHealth';
import { PageHeader } from '../components/ui/PageHeader';
import { ErrorNotice } from '../components/ui/ErrorNotice';
import { MetricTile } from '../components/dashboard/MetricTile';
import { RecentSearches } from '../components/dashboard/RecentSearches';
import { IndexStatusPanel } from '../components/dashboard/IndexStatusPanel';
import { ChartPanel } from '../components/charts/ChartPanel';
import { TrendChart } from '../components/charts/TrendChart';
import { BarList } from '../components/charts/BarList';
import { AlgorithmComparison } from '../components/charts/AlgorithmComparison';
import { formatMs, formatNumber } from '../utils/format';

interface Props {
  navigate: (path: RoutePath, params?: Record<string, string>) => void;
}

const REFRESH_MS = 20000;
const DAYS = 14;
const dayLabel = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** Uploads per UTC day for the last 14 days, counted from the real document list. */
function ingestionPerDay(documents: DocumentSummary[]) {
  const counts = new Map<string, number>();
  for (const d of documents) {
    const day = d.uploadedAt.slice(0, 10);
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  const today = new Date();
  const out = [];
  for (let i = DAYS - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i));
    const iso = d.toISOString().slice(0, 10);
    out.push({ label: dayLabel(iso), value: counts.get(iso) ?? 0 });
  }
  return out;
}

export function DashboardPage({ navigate }: Props) {
  const { health } = useHealth();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [documents, setDocuments] = useState<DocumentSummary[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const controller = useRef<AbortController | null>(null);

  const load = useCallback(() => {
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    setLoading(true);
    Promise.all([getDashboardStats(ctrl.signal), listDocuments(ctrl.signal)])
      .then(([s, d]) => {
        setStats(s);
        setDocuments(d);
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
    const id = window.setInterval(load, REFRESH_MS);
    return () => {
      window.clearInterval(id);
      controller.current?.abort();
    };
  }, [load]);

  const ingestion = useMemo(() => (documents ? ingestionPerDay(documents) : []), [documents]);
  const byType = useMemo(() => {
    const m = new Map<string, { n: number; bytes: number }>();
    for (const d of documents ?? []) {
      const e = m.get(d.fileType) ?? { n: 0, bytes: 0 };
      m.set(d.fileType, { n: e.n + 1, bytes: e.bytes + d.fileSize });
    }
    return [...m.entries()].map(([label, v]) => ({ label, value: v.n, detail: `${(v.bytes / 1024).toFixed(1)} KB stored` }));
  }, [documents]);

  const rerun = (query: string, algorithm: string) => navigate('/search', { q: query, algo: algorithm as Algorithm, limit: '10' });

  return (
    <div className="relative z-10 mx-auto w-full max-w-[1100px] px-4 pb-24 pt-10 md:px-8" data-testid="dashboard">
      <PageHeader
        eyebrow="Telemetry // intelligence"
        title="Dashboard"
        description="Live figures from PostgreSQL and the in-memory inverted index. Refreshes every 20 seconds."
        actions={
          <button className="btn" onClick={load} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden /> Refresh
          </button>
        }
      />

      <div className="mt-10">
        {error != null && !stats ? (
          <ErrorNotice error={error} onRetry={load} />
        ) : !stats || !documents ? (
          <div className="panel flex items-center gap-3 p-6 font-mono text-xs text-ink-3">
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> Loading statistics…
          </div>
        ) : (
          <div className="space-y-6">
            {error != null && <ErrorNotice error={error} compact onRetry={load} title="Showing last known figures" />}
            <div className="grid grid-cols-2 border-y border-line/70 sm:grid-cols-3 xl:grid-cols-6">
              <MetricTile index={0} label="Indexed documents" value={stats.indexedDocuments} hint={`${formatNumber(stats.totalDocuments)} stored`} />
              <MetricTile index={1} label="Vocabulary" value={stats.vocabularySize} hint="unique stemmed terms" />
              <MetricTile index={2} label="Indexed terms" value={stats.totalTokens} hint="tokens across corpus" />
              <MetricTile index={3} label="Postings" value={stats.totalPostings} hint="term → document entries" />
              <MetricTile index={4} label="Searches" value={stats.totalSearches} hint="all time" />
              <MetricTile index={5} label="Avg latency" value={stats.averageExecutionTimeMs} format={(n) => formatMs(n)} hint="server-measured" accent="red" />
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
              <ChartPanel
                title="Search activity"
                subtitle={`Searches per day (UTC), last ${stats.searchesPerDay.length} days`}
                className="lg:col-span-2"
                testId="search-activity"
              >
                <TrendChart
                  data={stats.searchesPerDay.map((d) => ({ label: dayLabel(d.date), value: d.count }))}
                  unit="searches"
                  height={300}
                  ariaLabel="Searches per day"
                />
              </ChartPanel>
              <IndexStatusPanel stats={stats} health={health} />
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
              <ChartPanel title="BM25 vs TF-IDF" subtitle="Usage and performance per ranking function" testId="algorithm-panel">
                <AlgorithmComparison usage={stats.algorithmUsage} />
              </ChartPanel>
              <ChartPanel title="Document ingestion" subtitle="Uploads per day (UTC) and stored formats" testId="ingestion-panel">
                <TrendChart data={ingestion} variant="columns" height={150} color="#0B93A8" unit="uploads" ariaLabel="Uploads per day" />
                <div className="mt-4">
                  {byType.length === 0 ? (
                    <p className="font-mono text-xs text-ink-3">No documents stored.</p>
                  ) : (
                    <BarList items={byType} ariaLabel="Documents by file type" />
                  )}
                </div>
              </ChartPanel>
              <ChartPanel title="Most widespread terms" subtitle="Stemmed terms by document frequency (df)" testId="terms-panel">
                {stats.topTerms.length === 0 ? (
                  <p className="py-10 text-center font-mono text-xs text-ink-3">The index has no terms yet.</p>
                ) : (
                  <BarList
                    items={stats.topTerms.map((t) => ({ label: t.term, value: t.documentFrequency, detail: `${t.totalFrequency} occurrences in total` }))}
                    format={(n) => `${n} docs`}
                    ariaLabel="Top terms by document frequency"
                  />
                )}
              </ChartPanel>
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
              <RecentSearches data={stats.recentSearches} onRun={rerun} />
              <ChartPanel title="Search history" subtitle="Full query log with filters">
                <p className="text-sm leading-relaxed text-ink-2">
                  {formatNumber(stats.totalSearches)} searches recorded. Open the history to filter by algorithm and re-run any query.
                </p>
                <button className="btn mt-5" onClick={() => navigate('/history')}>
                  Open history
                </button>
              </ChartPanel>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
