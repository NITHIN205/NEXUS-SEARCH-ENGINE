import { useHealth } from '../../hooks/useHealth';

const LABELS = {
  checking: { text: 'System linking', dot: 'bg-ink-3', textClass: 'text-ink-2' },
  online: { text: 'System online', dot: 'bg-cyan', textClass: 'text-cyan' },
  degraded: { text: 'System degraded', dot: 'bg-amber', textClass: 'text-amber' },
  offline: { text: 'System offline', dot: 'bg-signal', textClass: 'text-[#ff8aa0]' },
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
      className="flex items-center gap-2 px-1 py-1.5 sm:px-2"
      title={title}
      role="status"
      aria-live="polite"
      data-testid="system-status"
    >
      <span className="relative flex h-1.5 w-1.5">
        {connection === 'online' && (
          <span className={`absolute inline-flex h-full w-full animate-ping rounded-full ${style.dot} opacity-40`} />
        )}
        <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${style.dot}`} />
      </span>
      <span className={`font-mono text-[9px] uppercase tracking-[0.16em] sm:text-[9.5px] sm:tracking-[0.2em] ${style.textClass}`}>
        <span className="hidden md:inline">{style.text}</span>
        <span className="md:hidden">{style.text.replace('System ', '')}</span>
      </span>
    </div>
  );
}
