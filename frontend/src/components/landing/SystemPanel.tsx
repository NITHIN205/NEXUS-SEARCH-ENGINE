import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import type { DashboardStats } from '../../types/api';
import { useHealth } from '../../hooks/useHealth';
import { useCountUp } from '../../hooks/useCountUp';
import { getDashboardStats } from '../../services/dashboardService';
import { isAbortError } from '../../services/api';
import { formatMs, formatNumber } from '../../utils/format';

/** Live system panel: every figure comes from /api/health and /api/dashboard/stats. */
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
  const rows: { label: string; value: number | null; format?: (n: number) => string }[] = [
    { label: 'Indexed documents', value: health ? health.indexedDocuments : null },
    { label: 'Vocabulary', value: health ? health.vocabularySize : null },
    { label: 'Postings', value: stats ? stats.totalPostings : null },
    { label: 'Searches served', value: stats ? stats.totalSearches : null },
  ];

  return (
    <motion.aside
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.8, delay: 0.9, ease: [0.22, 1, 0.36, 1] }}
      className="panel w-full max-w-[300px] p-4 lg:w-[280px]"
      aria-label="System status"
      data-testid="system-panel"
    >
      <div className="flex items-center justify-between">
        <p className="label !text-[10px]">System telemetry</p>
        <span className={`flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] ${offline ? 'text-[#ff8aa0]' : 'text-cyan'}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${offline ? 'bg-signal' : 'animate-blink bg-cyan'}`} />
          {offline ? 'No link' : connection === 'checking' ? 'Linking' : 'Live'}
        </span>
      </div>

      <dl className="mt-4 space-y-3">
        {rows.map((r) => (
          <Readout key={r.label} label={r.label} value={r.value} offline={offline} />
        ))}
      </dl>

      <div className="mt-5 grid grid-cols-3 gap-px bg-line">
        <State label="Index" value={health?.index ?? (offline ? 'N/A' : '…')} good={health?.index === 'READY'} />
        <State label="Database" value={health?.database ?? (offline ? 'N/A' : '…')} good={health?.database === 'UP'} />
        <State label="Latency" value={stats && stats.totalSearches > 0 ? formatMs(stats.averageExecutionTimeMs) : '—'} good />
      </div>
    </motion.aside>
  );
}

function Readout({ label, value, offline }: { label: string; value: number | null; offline: boolean }) {
  const shown = useCountUp(value ?? 0, 1200);
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line/60 pb-2">
      <dt className="text-xs text-ink-3">{label}</dt>
      <dd className="font-display text-xl font-light tabular-nums text-ink">{value == null ? (offline ? '—' : '…') : formatNumber(shown)}</dd>
    </div>
  );
}

function State({ label, value, good }: { label: string; value: string; good: boolean }) {
  return (
    <div className="bg-void/80 px-2.5 py-2">
      <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-ink-3">{label}</p>
      <p className={`mt-0.5 truncate font-mono text-[11px] ${good ? 'text-ink' : 'text-[#ff8aa0]'}`}>{value}</p>
    </div>
  );
}
