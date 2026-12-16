import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ChevronDown, FileText, WifiOff } from 'lucide-react';
import { lastSynced, loadOfflineDocs, searchOffline, type OfflineDoc, type OfflineHit } from '../../services/offlineLibrary';

function Marked({ text, highlights }: { text: string; highlights: { start: number; end: number }[] }) {
  const parts: (string | { hit: string })[] = [];
  let at = 0;
  for (const h of highlights) {
    if (h.start > at) parts.push(text.slice(at, h.start));
    parts.push({ hit: text.slice(h.start, h.end) });
    at = h.end;
  }
  parts.push(text.slice(at));
  return (
    <>
      {parts.map((p, i) =>
        typeof p === 'string' ? (
          <span key={i}>{p}</span>
        ) : (
          <mark key={i} className="mark-hit">
            {p.hit}
          </mark>
        ),
      )}
    </>
  );
}

/**
 * Results from the copy of your library saved on this device, shown when there is no internet
 * (or the NEXUS server cannot be reached). Ranked with BM25 right here in the browser.
 */
export function OfflineResults({ query, reason }: { query: string; reason: 'offline' | 'server' }) {
  const [docs, setDocs] = useState<OfflineDoc[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    loadOfflineDocs().then(setDocs, () => setDocs([]));
  }, []);
  const hits: OfflineHit[] = docs ? searchOffline(docs, query) : [];
  const synced = lastSynced();

  return (
    <section className="mt-8 max-w-[860px]" data-testid="offline-results" aria-label="Offline results">
      <div className="mb-4 flex flex-wrap items-center gap-2 border border-amber/40 bg-amber/[0.06] px-4 py-3 text-sm text-ink">
        <WifiOff className="h-4 w-4 shrink-0 text-amber" aria-hidden />
        <span>
          {reason === 'offline' ? 'You are offline.' : 'The NEXUS server cannot be reached right now.'} Searching the copy of your library saved on this
          device{synced ? ` (updated ${new Date(synced).toLocaleString()})` : ''}.
        </span>
      </div>
      {docs == null ? null : docs.length === 0 ? (
        <p className="text-sm text-ink-2">
          No saved copy yet. Open NEXUS once while online (ideally as the installed app) and your documents are saved here for offline search.
        </p>
      ) : hits.length === 0 ? (
        <p className="text-sm text-ink-2">
          No saved document matches “{query}”. {docs.length} document{docs.length === 1 ? '' : 's'} searched on this device.
        </p>
      ) : (
        <ol className="border-t border-line/70">
          {hits.map((h, i) => (
            <motion.li
              key={h.doc.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(i, 8) * 0.04 }}
              className="border-b border-line/70 px-4 py-5"
              data-testid="search-result"
            >
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">
                {String(i + 1).padStart(2, '0')} · {h.doc.fileType} · {h.doc.filename}
              </p>
              <h3 className="mt-1.5">
                <button
                  type="button"
                  onClick={() => setOpen((o) => (o === h.doc.id ? null : h.doc.id))}
                  className="flex w-full items-center gap-2 text-left text-lg text-ink transition-colors hover:text-cyan"
                  aria-expanded={open === h.doc.id}
                >
                  <FileText className="h-4 w-4 shrink-0 text-amber" aria-hidden />
                  <span className="min-w-0 flex-1 break-words">{h.doc.title}</span>
                  <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${open === h.doc.id ? 'rotate-180' : ''}`} aria-hidden />
                </button>
              </h3>
              <p className="mt-2 text-[13.5px] leading-relaxed text-ink-2">
                <Marked text={h.snippet} highlights={h.highlights} />
              </p>
              {open === h.doc.id && (
                <div className="mt-3 max-h-96 overflow-y-auto whitespace-pre-line border border-line/60 bg-abyss/50 p-4 text-[13px] leading-relaxed text-ink-2 scrollbar-thin">
                  {h.doc.text}
                </div>
              )}
            </motion.li>
          ))}
        </ol>
      )}
    </section>
  );
}
