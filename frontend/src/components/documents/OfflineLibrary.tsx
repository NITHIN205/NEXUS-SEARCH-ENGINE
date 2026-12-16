import { useEffect, useState } from 'react';
import { ChevronDown, FileText, WifiOff } from 'lucide-react';
import { lastSynced, loadOfflineDocs, type OfflineDoc } from '../../services/offlineLibrary';
import { useDeviceDocs } from '../../services/deviceDocs';

/** Offline: the copy of the library saved on this device, shown instead of a "backend unreachable" error. */
export function OfflineLibrary({ onRetry }: { onRetry: () => void }) {
  const [docs, setDocs] = useState<OfflineDoc[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    loadOfflineDocs().then(setDocs, () => setDocs([]));
  }, []);
  const synced = lastSynced();
  // Files added while offline are listed first, so they are easy to find.
  const added = (useDeviceDocs() ?? []).filter((d) => d.status === 'saved');
  return (
    <div data-testid="offline-library">
      <div className="mb-3 flex flex-wrap items-center gap-3 border border-amber/40 bg-amber/[0.06] px-4 py-3 text-sm text-ink">
        <WifiOff className="h-4 w-4 shrink-0 text-amber" aria-hidden />
        <span className="flex-1">
          You are offline, so the live library cannot be loaded. Showing the copy saved on this device
          {synced ? ` (updated ${new Date(synced).toLocaleString()})` : ''}. It is still searchable, and the local AI uses it.
        </span>
        <button type="button" onClick={onRetry} className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3 hover:text-cyan">
          Try again
        </button>
      </div>
      {added.length > 0 && (
        <ul className="mb-2 divide-y divide-line/40 border-y border-cyan/30" data-testid="offline-library-added">
          {added.map((d) => (
            <li key={d.id} className="flex items-center gap-2 py-3">
              <FileText className="h-4 w-4 shrink-0 text-cyan" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] text-ink">{d.title}</span>
                <span className="block truncate font-mono text-[10.5px] text-ink-3">
                  {d.fileType} · {d.filename} · {d.text.length.toLocaleString()} characters · <span className="text-cyan">added offline · {d.pending ? 'uploads when online' : 'on this device'}</span>
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {docs && docs.length === 0 && !added.length && <p className="px-1 text-sm text-ink-3">No copy of the library on this device yet. It is saved automatically the next time NEXUS is online.</p>}
      <ul className="divide-y divide-line/40 border-y border-line/40">
        {(docs ?? []).map((d) => (
          <li key={d.id} className="py-3">
            <button type="button" onClick={() => setOpen((o) => (o === d.id ? null : d.id))} className="flex w-full items-center gap-2 text-left" aria-expanded={open === d.id}>
              <FileText className="h-4 w-4 shrink-0 text-amber" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] text-ink">{d.title}</span>
                <span className="block truncate font-mono text-[10.5px] text-ink-3">
                  {d.fileType} · {d.filename} · {d.text.length.toLocaleString()} characters
                </span>
              </span>
              <ChevronDown className={`h-4 w-4 shrink-0 text-ink-3 transition-transform ${open === d.id ? 'rotate-180' : ''}`} aria-hidden />
            </button>
            {open === d.id && (
              <div className="mt-3 max-h-96 overflow-y-auto whitespace-pre-line border border-line/60 bg-abyss/50 p-4 text-[13px] leading-relaxed text-ink-2 scrollbar-thin">{d.text}</div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
