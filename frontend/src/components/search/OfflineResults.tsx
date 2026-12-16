import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ChevronDown, FileText, WifiOff } from 'lucide-react';
import { lastSynced, loadSearchItems, searchOffline, type OfflineHit, type SearchItem } from '../../services/offlineLibrary';
import { searchWiki, wikiItems } from '../../services/wikiPack';
import { semanticSearch } from '../../services/semantic';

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
export function OfflineResults({ query, reason }: { query: string; reason: 'offline' | 'server' | 'mode' }) {
  const [docs, setDocs] = useState<SearchItem[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [wiki, setWiki] = useState<SearchItem[]>([]);
  useEffect(() => {
    loadSearchItems().then(setDocs, () => setDocs([]));
    // Offline Wikipedia articles for this search (if the pack is downloaded).
    Promise.all([
      searchWiki(query, 8).then(wikiItems).catch(() => []),
      semanticSearch(query, 6).catch(() => []),
    ]).then(([byWords, byMeaning]) => {
      const all = [...byWords];
      for (const h of byMeaning) if (h.score > 0.4 && !all.some((x) => x.key === h.item.key)) all.push(h.item);
      setWiki(all);
    });
  }, [query]);
  // Items found by meaning may share no words with the question: keep them, with their opening as snippet.
  const byWordHits: OfflineHit[] = wiki.length ? searchOffline(wiki, query, 10) : [];
  const wikiHits: OfflineHit[] = [
    ...byWordHits,
    ...wiki
      .filter((w) => !byWordHits.some((h) => h.doc.key === w.key))
      .map((w) => ({ doc: w, score: 0, matched: [], snippet: `${w.text.slice(0, 260)} …`, highlights: [] })),
  ].slice(0, 10);
  const hits: OfflineHit[] = docs ? searchOffline(docs, query) : [];
  const synced = lastSynced();

  return (
    <section className="mt-8 max-w-[860px]" data-testid="offline-results" aria-label="Offline results">
      <div className="mb-4 flex flex-wrap items-center gap-2 border border-amber/40 bg-amber/[0.06] px-4 py-3 text-sm text-ink">
        <WifiOff className="h-4 w-4 shrink-0 text-amber" aria-hidden />
        <span>
          {reason === 'offline' ? 'You are offline.' : reason === 'mode' ? 'Offline mode is on.' : 'The NEXUS server cannot be reached right now.'} Searching the copy of your library saved on this
          device{synced ? ` (updated ${new Date(synced).toLocaleString()})` : ''}.
        </span>
      </div>
      {docs == null ? null : docs.length === 0 && wikiHits.length === 0 ? (
        <p className="text-sm text-ink-2">
          No saved copy yet. Open NEXUS once while online (ideally as the installed app) and your documents are saved here for offline search. Web pages you save with “Save offline” are searched here too.
        </p>
      ) : hits.length === 0 && wikiHits.length > 0 ? null : hits.length === 0 ? (
        <p className="text-sm text-ink-2">
          Nothing saved on this device matches “{query}”. {docs.length} saved document{docs.length === 1 ? '' : 's'} and page{docs.length === 1 ? '' : 's'} searched.
        </p>
      ) : (
        <ol className="border-t border-line/70">
          {hits.map((h, i) => (
            <motion.li
              key={h.doc.key}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(i, 8) * 0.04 }}
              className="border-b border-line/70 px-4 py-5"
              data-testid="search-result"
            >
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">
                {String(i + 1).padStart(2, '0')} · {h.doc.fileType} · {h.doc.where}
              </p>
              <h3 className="mt-1.5">
                <button
                  type="button"
                  onClick={() => setOpen((o) => (o === h.doc.key ? null : h.doc.key))}
                  className="flex w-full items-center gap-2 text-left text-lg text-ink transition-colors hover:text-cyan"
                  aria-expanded={open === h.doc.key}
                >
                  <FileText className="h-4 w-4 shrink-0 text-amber" aria-hidden />
                  <span className="min-w-0 flex-1 break-words">{h.doc.title}</span>
                  <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${open === h.doc.key ? 'rotate-180' : ''}`} aria-hidden />
                </button>
              </h3>
              <p className="mt-2 text-[13.5px] leading-relaxed text-ink-2">
                <Marked text={h.snippet} highlights={h.highlights} />
              </p>
              {open === h.doc.key && (
                <div className="mt-3 max-h-96 overflow-y-auto whitespace-pre-line border border-line/60 bg-abyss/50 p-4 text-[13px] leading-relaxed text-ink-2 scrollbar-thin">
                  {h.doc.text}
                </div>
              )}
            </motion.li>
          ))}
        </ol>
      )}
      {wikiHits.length > 0 && (
        <div className="mt-8" data-testid="offline-wiki">
          <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.2em] text-cyan">From offline Wikipedia · saved on this device</p>
          <ol className="border-t border-line/70">
            {wikiHits.map((h) => (
              <li key={h.doc.key} className="border-b border-line/70 px-4 py-4" data-testid="search-result">
                <h3>
                  <button
                    type="button"
                    onClick={() => setOpen((o) => (o === h.doc.key ? null : h.doc.key))}
                    className="flex w-full items-center gap-2 text-left text-lg text-ink transition-colors hover:text-cyan"
                    aria-expanded={open === h.doc.key}
                  >
                    <span className="min-w-0 flex-1 break-words">{h.doc.title}</span>
                    <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${open === h.doc.key ? 'rotate-180' : ''}`} aria-hidden />
                  </button>
                </h3>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-2">
                  <Marked text={h.snippet} highlights={h.highlights} />
                </p>
                {open === h.doc.key && (
                  <div className="mt-3 max-h-[480px] overflow-y-auto whitespace-pre-line border border-line/60 bg-abyss/50 p-4 text-[13px] leading-relaxed text-ink-2 scrollbar-thin">
                    {h.doc.text}
                  </div>
                )}
              </li>
            ))}
          </ol>
          <p className="mt-2 font-mono text-[9.5px] uppercase tracking-[0.14em] text-ink-3">Text from Wikipedia, available under CC BY-SA 4.0</p>
        </div>
      )}
    </section>
  );
}
