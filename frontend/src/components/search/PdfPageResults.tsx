import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { BookOpen, ExternalLink, FileText, LoaderCircle, ScanText, Sparkles } from 'lucide-react';
import type { PdfPageHit, PdfPageSearchResponse } from '../../types/api';
import { pdfPageUrl, searchPdfPages } from '../../services/pdfSearchService';
import { openDocument } from '../../services/documentService';
import { vaultState } from '../../services/vault';
import { describeError, isAbortError } from '../../services/api';
import { HighlightedText } from './HighlightedText';

const PAGE_SIZE = 8;

const MATCH_LABEL: Record<PdfPageHit['matchType'], string> = {
  ALL_TERMS: 'All terms',
  SOME_TERMS: 'Some terms',
  RELATED_CONCEPT: 'Related concept',
};

/**
 * PDF content search: the pages of uploaded PDFs that match the query, each with filename, exact page
 * number, section heading, the matching paragraph and relevance. "Open page" opens the original PDF
 * at that page. Shown above the regular results; hidden when there are no PDF pages to search.
 */
export function PdfPageResults({ query, hideWhenEmpty = false }: { query: string; hideWhenEmpty?: boolean }) {
  const [semantic, setSemantic] = useState(true);
  const [data, setData] = useState<PdfPageSearchResponse | null>(null);
  const [hits, setHits] = useState<PdfPageHit[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error' | 'more'>('loading');
  const [error, setError] = useState<unknown>(null);
  const ctrl = useRef<AbortController | null>(null);

  const load = useCallback(
    (offset: number) => {
      ctrl.current?.abort();
      const c = new AbortController();
      ctrl.current = c;
      setStatus(offset === 0 ? 'loading' : 'more');
      searchPdfPages(query, { limit: PAGE_SIZE, offset, semantic }, c.signal)
        .then((res) => {
          if (c.signal.aborted) return;
          setData(res);
          setHits((prev) => (offset === 0 ? res.results : [...prev, ...res.results]));
          setStatus('ready');
        })
        .catch((err) => {
          if (isAbortError(err) || c.signal.aborted) return;
          setError(err);
          setStatus('error');
        });
    },
    [query, semantic],
  );

  useEffect(() => {
    setHits([]);
    load(0);
    return () => ctrl.current?.abort();
  }, [load]);

  // Older backend without this endpoint, or no PDF pages indexed at all: stay out of the way.
  if (status === 'error') {
    const code = (error as { status?: number })?.status;
    if (code === 404 || code === 405) return null;
  }
  if (status === 'ready' && data && data.pagesIndexed === 0 && data.pdfsWithoutPages === 0) return null;
  // On the All tab: show this section only when a page in the user's PDFs matches.
  if (hideWhenEmpty && (status === 'loading' || status === 'error' || hits.length === 0)) return null;

  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="mb-10"
      aria-label="PDF content search"
      data-testid="pdf-page-results"
    >
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="label flex items-center gap-2 !text-cyan">
            <BookOpen className="h-3.5 w-3.5" aria-hidden /> PDF content
          </p>
          <p className="type-micro mt-1.5">
            {status === 'loading'
              ? 'Searching every page of your PDFs…'
              : data
                ? `${data.totalPages.toLocaleString()} matching page${data.totalPages === 1 ? '' : 's'} in ${data.totalDocuments.toLocaleString()} PDF${
                    data.totalDocuments === 1 ? '' : 's'
                  } · ${data.pagesIndexed.toLocaleString()} pages indexed · ${Math.round(data.executionMs)} ms`
                : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSemantic((s) => !s)}
          aria-pressed={semantic}
          className={`inline-flex items-center gap-2 border px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.16em] transition-colors ${
            semantic ? 'border-cyan/60 bg-cyan/[0.08] text-cyan' : 'border-line-strong/70 text-ink-3 hover:text-ink-2'
          }`}
          title="Also find pages that use related concepts, not only the exact words"
          data-testid="pdf-semantic-toggle"
        >
          <Sparkles className="h-3 w-3" aria-hidden /> Semantic {semantic ? 'on' : 'off'}
        </button>
      </div>

      {semantic && data && data.relatedTerms.length > 0 && (
        <p className="type-micro mb-3">Also matching related concepts: {data.relatedTerms.join(', ')}</p>
      )}

      {status === 'loading' && (
        <div className="space-y-2" aria-hidden>
          {[0, 1].map((i) => (
            <div key={i} className="h-24 animate-pulse border border-line/60 bg-cyan/[0.03]" />
          ))}
        </div>
      )}

      {status === 'error' && <p className="text-sm text-ink-2">PDF content search failed: {describeError(error)}</p>}

      {status !== 'loading' && data && hits.length === 0 && status !== 'error' && (
        <p className="border border-line/60 px-4 py-3 text-sm text-ink-2">No page in your PDFs mentions this topic.</p>
      )}

      {hits.length > 0 && (
        <ol className="space-y-3">
          {hits.map((hit) => (
            <PageHitCard key={`${hit.documentId}-${hit.pageNumber}`} hit={hit} />
          ))}
        </ol>
      )}

      {data && hits.length < data.totalPages && hits.length > 0 && (
        <button type="button" className="btn mt-4" onClick={() => load(hits.length)} disabled={status === 'more'}>
          {status === 'more' && <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden />}
          Show more pages ({(data.totalPages - hits.length).toLocaleString()} more)
        </button>
      )}

      {data && data.pdfsWithoutPages > 0 && (
        <p className="type-micro mt-3">
          {data.pdfsWithoutPages} PDF{data.pdfsWithoutPages === 1 ? ' was' : 's were'} uploaded before page search existed and{' '}
          {data.pdfsWithoutPages === 1 ? 'its' : 'their'} original file is no longer stored — upload{' '}
          {data.pdfsWithoutPages === 1 ? 'it' : 'them'} again to search {data.pdfsWithoutPages === 1 ? 'its' : 'their'} pages.
        </p>
      )}
    </motion.section>
  );
}

function PageHitCard({ hit }: { hit: PdfPageHit }) {
  const pct = Math.round(hit.relevance * 100);
  return (
    <li className="border border-line/70 bg-abyss/40 p-4 transition-colors hover:border-cyan/35" data-testid="pdf-page-hit">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 items-center gap-2 text-sm text-ink">
            <span className="font-mono text-[10px] text-ink-3">{String(hit.rank).padStart(2, '0')}</span>
            <FileText className="h-3.5 w-3.5 shrink-0 text-violet" aria-hidden />
            <span className="truncate font-medium" title={hit.filename} data-testid="pdf-hit-filename">
              {hit.filename}
            </span>
          </p>
          <p className="type-micro mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-cyan" data-testid="pdf-hit-page">
              Page {hit.pageNumber}
              {hit.pageCount > 0 ? ` of ${hit.pageCount}` : ''}
            </span>
            {hit.section && <span className="normal-case tracking-normal text-ink-2">§ {hit.section}</span>}
            <span className={hit.matchType === 'RELATED_CONCEPT' ? 'text-amber' : ''}>{MATCH_LABEL[hit.matchType]}</span>
            {hit.ocr && (
              <span className="inline-flex items-center gap-1" title="Text recognised from a scanned page (OCR)">
                <ScanText className="h-3 w-3" aria-hidden /> OCR
              </span>
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <div className="w-24 text-right" title={`Relevance score ${hit.score}`}>
            <p className="font-mono text-[11px] tabular-nums text-ink-2">{pct < 1 ? '<1' : pct}%</p>
            <div className="mt-1 h-px w-full bg-line">
              <div className="h-px bg-cyan" style={{ width: `${Math.max(4, pct)}%` }} />
            </div>
          </div>
          <a
            href={pdfPageUrl(hit.documentId, hit.pageNumber)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              if (vaultState().workspaceId != null) {
                e.preventDefault(); // private documents open through a short-lived ticket
                void openDocument(hit.documentId, hit.pageNumber).catch(() => undefined);
              }
            }}
            className="result-action whitespace-nowrap"
            data-testid="pdf-open-page"
          >
            <ExternalLink className="h-3 w-3" aria-hidden /> Open page {hit.pageNumber}
          </a>
        </div>
      </div>
      <p className="mt-3 whitespace-pre-line text-[13px] leading-relaxed text-ink-2">
        <HighlightedText text={hit.paragraph} terms={hit.matchedTerms} />
      </p>
    </li>
  );
}
