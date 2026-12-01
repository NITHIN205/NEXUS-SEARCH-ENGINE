import { useEffect, useState } from 'react';
import type { DashboardStats } from '../../types/api';
import { useHealth } from '../../hooks/useHealth';
import { useCountUp } from '../../hooks/useCountUp';
import { getDashboardStats } from '../../services/dashboardService';
import { isAbortError } from '../../services/api';
import { formatMs, formatNumber } from '../../utils/format';

/** Live telemetry strip: every figure comes from /api/health and /api/dashboard/stats. */
export function SystemPanel() {
  const { connection, health } = useHealth();
  const [stats, setStats] = useState<DashboardStats | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    getDashboardStats(ctrl.signal)
      .then(setStats)
      .catch((err) => {
        if (!isAbortError(err)) setStats(null);
      });
    return () => ctrl.abort();
  }, [health?.indexedDocuments, health?.vocabularySize]);

  const offline = connection === 'offline';
  const rows: { label: string; value: string | number; format?: (n: number) => string; hint: string; accent?: boolean }[] = [
    { label: 'Indexed documents', value: health?.indexedDocuments ?? 0, hint: 'searchable corpus' },
    { label: 'Vocabulary', value: health?.vocabularySize ?? 0, hint: 'unique stemmed terms' },
    { label: 'Indexed terms', value: stats?.totalTokens ?? 0, hint: 'tokens across corpus' },
    { label: 'Search requests', value: stats?.totalSearches ?? 0, hint: 'all time' },
    {
      label: 'Avg execution',
      value: stats?.averageExecutionTimeMs ?? 0,
      format: formatMs,
      hint: 'server measured',
      accent: true,
    },
  ];

  return (
    <aside aria-label="System telemetry" data-testid="system-panel" className="w-full">
      <div className="mb-3 flex items-center justify-between gap-3 font-mono text-[9px] uppercase tracking-[0.2em] text-ink-3">
        <span className="flex items-center gap-2">
          <span className={`h-1 w-1 rounded-full ${offline ? 'bg-signal' : 'bg-cyan'}`} />
          System telemetry
        </span>
        <span className="hidden sm:inline">{offline ? 'No link to backend' : 'Live from index + database'}</span>
      </div>
      <dl className="grid grid-cols-2 divide-x divide-line/70 border-y border-line/70 sm:grid-cols-3 lg:grid-cols-5">
        {rows.map((row) => (
          <Readout key={row.label} {...row} offline={offline} />
        ))}
      </dl>
    </aside>
  );
}

function Readout({
  label,
  value,
  format,
  hint,
  accent,
  offline,
}: {
  label: string;
  value: string | number;
  format?: (n: number) => string;
  hint: string;
  accent?: boolean;
  offline: boolean;
}) {
  const numeric = typeof value === 'number' ? value : 0;
  const shown = useCountUp(numeric, 1100);
  const text = typeof value === 'string' ? value : format ? format(shown) : formatNumber(shown);

  return (
    <div className="px-4 py-4 sm:px-5">
      <dt className="font-mono text-[9px] uppercase tracking-[0.18em] text-ink-3">{label}</dt>
      <dd className={`mt-2 font-mono text-lg tabular-nums sm:text-xl ${accent ? 'text-signal' : 'text-ink'}`}>
        {offline && typeof value === 'number' ? '—' : text}
      </dd>
      <dd className="mt-1 font-mono text-[9px] uppercase tracking-[0.12em] text-ink-3/80">{hint}</dd>
    </div>
  );
}
