import { useEffect, useState } from 'react';
import { BookOpen, FileText, Sparkles } from 'lucide-react';
import { stem, terms } from '../../services/offlineLibrary';
import { loadPdfPages, searchPages, type PageHit } from '../../services/pdfPages';

function Marked({ text, query }: { text: string; query: string }) {
  const want = new Set(terms(query));
  return (
    <>
      {text.split(/([\p{L}\p{N}]+)/u).map((p, i) =>
        want.has(stem(p.toLowerCase())) ? (
          <span key={i} className="text-cyan underline decoration-cyan/40 underline-offset-2">
            {p}
          </span>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

/** Offline "PDF content": the best matching pages of the PDFs on this device, with page numbers. */
export function OfflinePdfContent({ query }: { query: string }) {
  const [hits, setHits] = useState<PageHit[] | null>(null);
  const [stats, setStats] = useState({ pages: 0, pdfs: 0, ms: 0 });
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const t0 = performance.now();
    loadPdfPages()
      .then((pages) => {
        if (!live) return;
        setHits(searchPages(pages, query, 10));
        setStats({ pages: pages.length, pdfs: new Set(pages.map((p) => p.docKey)).size, ms: Math.round(performance.now() - t0) });
      })
      .catch(() => live && setHits([]));
    return () => {
      live = false;
    };
  }, [query]);

  if (!hits || hits.length === 0) return null;
  const pdfsMatched = new Set(hits.map((h) => h.page.docKey)).size;
  const analyse = (h: PageHit) => {
    const params = new URLSearchParams({ q: `${query} (page ${h.page.page} of ${h.page.filename})`, doc: h.page.docKey, algo: 'BM25', limit: '10' });
    window.location.hash = `#/search?${params.toString()}`;
  };

  return (
    <section className="mb-6" aria-label="PDF content" data-testid="offline-pdf-content">
      <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-cyan">
        <BookOpen className="h-3.5 w-3.5" aria-hidden /> PDF content · on this device
      </p>
      <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">
        {hits.length} matching pages in {pdfsMatched} PDF{pdfsMatched === 1 ? '' : 's'} · {stats.pages} pages indexed offline · {stats.ms} ms
      </p>
      <ol className="mt-3 space-y-3">
        {hits.map((h, i) => {
          const id = `${h.page.docKey}-${h.page.page}`;
          return (
            <li key={id} className="panel p-4" data-testid="offline-pdf-hit">
              <div className="flex items-start gap-3">
                <span className="font-mono text-[10px] text-ink-3">{String(i + 1).padStart(2, '0')}</span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 truncate text-[14.5px] text-ink">
                    <FileText className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden /> {h.page.filename}
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.14em] text-cyan">
                    Page {h.page.page} of {h.page.pageCount}{' '}
                    <span className="text-ink-3">· {h.matched === h.wanted ? 'all terms' : 'some terms'}</span>
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <div className="flex items-center gap-2">
                    <span className="h-px w-20 bg-line">
                      <span className="block h-px bg-cyan" style={{ width: `${h.percent}%` }} />
                    </span>
                    <span className="font-mono text-[10px] text-ink-2">{h.percent}%</span>
                  </div>
                  <button type="button" className="btn !px-2.5 !py-1 !text-[9.5px]" onClick={() => setOpen((o) => (o === id ? null : id))}>
                    {open === id ? 'Close page' : `Open page ${h.page.page}`}
                  </button>
                </div>
              </div>
              <div className="mt-3 space-y-1 text-[13.5px] leading-relaxed text-ink-2">
                {(h.lines.length ? h.lines : [h.page.text.slice(0, 240)]).map((l, j) => (
                  <p key={j}>
                    <Marked text={l} query={query} />
                  </p>
                ))}
              </div>
              {open === id && (
                <div className="mt-3 space-y-2">
                  <div className="max-h-80 overflow-y-auto whitespace-pre-line border border-line/60 bg-abyss/50 p-3 text-[13px] leading-relaxed text-ink-2 scrollbar-thin">
                    <Marked text={h.page.text} query={query} />
                  </div>
                  <button type="button" className="btn" onClick={() => analyse(h)}>
                    <Sparkles className="h-3.5 w-3.5" aria-hidden /> Ask the AI about this document
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
