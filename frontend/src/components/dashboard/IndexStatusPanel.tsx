import type { DashboardStats, HealthResponse } from '../../types/api';
import { formatBytes, formatDateTime, formatNumber } from '../../utils/format';
import { ChartPanel } from '../charts/ChartPanel';

const STATUS_COPY: Record<DashboardStats['indexStatus'], { text: string; className: string }> = {
  READY: { text: 'Ready', className: 'text-cyan' },
  REBUILDING: { text: 'Rebuilding', className: 'text-electric' },
  INITIALIZING: { text: 'Loading', className: 'text-amber' },
  ERROR: { text: 'Error', className: 'text-[#ff8aa0]' },
};

/** Index and database health: live index state from the stats endpoint, database from /api/health. */
export function IndexStatusPanel({ stats, health }: { stats: DashboardStats; health: HealthResponse | null }) {
  const status = STATUS_COPY[stats.indexStatus];
  const dbUp = health?.database === 'UP';
  const rows: [string, string][] = [
    ['Indexed tokens', formatNumber(stats.totalTokens)],
    ['Avg document length', `${stats.averageDocumentLength.toFixed(1)} tokens`],
    ['Failed documents', formatNumber(stats.failedDocuments)],
    ['Pending documents', formatNumber(stats.pendingDocuments)],
    ['Stored originals', formatBytes(stats.storageBytes)],
    ['Last indexed', formatDateTime(stats.lastIndexedAt)],
    ['Last rebuild', stats.lastRebuildAt ? formatDateTime(stats.lastRebuildAt) : 'not since start'],
  ];
  return (
    <ChartPanel title="Index & database health" subtitle="Live state of the inverted index and PostgreSQL" testId="health-panel">
      <div className="grid grid-cols-2 gap-px bg-line">
        <div className="bg-void/80 p-4">
          <p className="label !text-[10px]">Inverted index</p>
          <p className={`mt-2 font-display text-2xl font-light ${status.className}`} data-testid="index-status">
            {status.text}
          </p>
        </div>
        <div className="bg-void/80 p-4">
          <p className="label !text-[10px]">Database</p>
          <p className={`mt-2 flex items-center gap-2 font-display text-2xl font-light ${dbUp ? 'text-cyan' : 'text-[#ff8aa0]'}`}>
            <span className={`h-2 w-2 rounded-full ${dbUp ? 'animate-blink bg-cyan' : 'bg-signal'}`} aria-hidden />
            {health ? (dbUp ? 'Online' : 'Down') : 'Unknown'}
          </p>
        </div>
      </div>
      <dl className="mt-4 divide-y divide-line border-y border-line">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-center justify-between py-2">
            <dt className="text-xs text-ink-3">{k}</dt>
            <dd className="font-mono text-xs text-ink">{v}</dd>
          </div>
        ))}
      </dl>
    </ChartPanel>
  );
}
