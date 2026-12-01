import { useHealth } from '../../hooks/useHealth';

const LABELS = {
  checking: { text: 'Linking', dot: 'bg-ink-3', ring: 'border-ink-3/40', textClass: 'text-ink-2' },
  online: { text: 'Online', dot: 'bg-cyan', ring: 'border-cyan/30', textClass: 'text-cyan' },
  degraded: { text: 'Degraded', dot: 'bg-amber', ring: 'border-amber/40', textClass: 'text-amber' },
  offline: { text: 'Offline', dot: 'bg-signal', ring: 'border-signal/40', textClass: 'text-[#ff8aa0]' },
} as const;

/** Live backend state from GET /api/health (polled). */
export function StatusIndicator() {
  const { connection, health, error } = useHealth();
  const style = LABELS[connection];
  const title =
    connection === 'offline'
      ? error ?? `Database ${health?.database ?? 'unknown'}`
      : health
        ? `Database ${health.database} · Index ${health.index} · ${health.indexedDocuments} docs`
        : 'Checking backend…';

  return (
    <div
      className={`flex items-center gap-2 border ${style.ring} bg-void/60 px-3 py-1.5`}
      title={title}
      role="status"
      aria-live="polite"
      data-testid="system-status"
    >
      <span className="relative flex h-2 w-2">
        {connection === 'online' && (
          <span className={`absolute inline-flex h-full w-full animate-ping rounded-full ${style.dot} opacity-50`} />
        )}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${style.dot}`} />
      </span>
      <span className={`font-mono text-[10px] uppercase tracking-[0.2em] ${style.textClass}`}>
        <span className="hidden sm:inline">System </span>
        {style.text}
      </span>
    </div>
  );
}
