import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, Crown, ExternalLink, FileText, LoaderCircle } from 'lucide-react';
import type { DocumentDetail, SearchResult } from '../../types/api';
import { getDocument } from '../../services/documentService';
import { describeError } from '../../services/api';
import { formatBytes, formatDate, formatNumber, formatScore, pad2 } from '../../utils/format';
import { HighlightedSnippet } from './HighlightedSnippet';

interface Props {
  result: SearchResult;
  topScore: number;
  /** Score of the next-ranked result, used to show the lead of the top result. */
  nextScore: number | null;
  index: number;
  onOpen: (documentId: number) => void;
}

const META_KEYS = ['author', 'pages', 'created', 'wordCount'] as const;

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Marks the matched words (surface forms reported by the server) inside the preview text. */
function MarkedPreview({ text, terms }: { text: string; terms: string[] }) {
  if (terms.length === 0) return <>{text}</>;
  const re = new RegExp(`\\b(${terms.map(escapeRegExp).join('|')})\\b`, 'gi');
  const parts = text.split(re);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="mark-hit">
            {p}
          </mark>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

export function ResultCard({ result, topScore, nextScore, index, onOpen }: Props) {
  const featured = result.rank === 1;
  const relative = topScore > 0 ? result.score / topScore : 0;
  const lead = featured && nextScore && nextScore > 0 ? (result.score - nextScore) / nextScore : null;
  const extraMeta = META_KEYS.filter((k) => result.metadata[k]).map((k) => `${k} ${result.metadata[k]}`);
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && !detail && !loading) {
      setLoading(true);
      setError(null);
      getDocument(result.documentId)
        .then(setDetail)
        .catch((err) => setError(describeError(err)))
        .finally(() => setLoading(false));
    }
  };

  return (
    <motion.li
      id={`result-${result.rank}`}
      initial={{ opacity: 0, y: 24, filter: 'blur(6px)' }}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      transition={{ delay: 0.12 + Math.min(index, 10) * 0.07, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
      className={`panel sheen group relative scroll-mt-24 transition-shadow duration-300 focus-within:shadow-[0_0_0_1px_rgba(0,229,255,0.4)] hover:shadow-[0_18px_60px_-30px_rgba(0,229,255,0.5)] ${
        featured ? 'shadow-[0_0_80px_-40px_rgba(0,229,255,0.7)]' : ''
      }`}
      data-testid="search-result"
      data-rank={result.rank}
    >
      {featured && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan to-transparent"
        />
      )}
      <div className={`grid grid-cols-[auto_1fr] gap-x-5 gap-y-4 ${featured ? 'p-6 md:grid-cols-[auto_1fr_13rem] md:p-8' : 'p-5 md:grid-cols-[auto_1fr_11rem] md:p-6'}`}>
        {/* Rank */}
        <div className="flex flex-col items-center gap-2">
          <span
            className={`flex items-center justify-center border font-mono ${
              featured ? 'h-12 w-12 border-cyan/60 bg-cyan/10 text-base text-cyan shadow-[0_0_24px_rgba(0,229,255,0.35)]' : 'h-9 w-9 border-line-strong text-xs text-ink-2'
            }`}
          >
            {pad2(result.rank)}
          </span>
          {featured && <Crown className="h-3.5 w-3.5 text-cyan" aria-label="Top match" />}
        </div>

        {/* Body */}
        <div className="min-w-0">
          {featured && <p className="label mb-2 !text-[10px] !text-cyan">Top match</p>}
          <button
            onClick={() => onOpen(result.documentId)}
            className={`text-left font-display font-light leading-snug text-ink transition-colors hover:text-cyan ${featured ? 'text-2xl md:text-3xl' : 'text-lg md:text-xl'}`}
          >
            {result.title}
          </button>
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10.5px] uppercase tracking-[0.14em] text-ink-3">
            <span className="inline-flex items-center gap-1.5 text-ink-2">
              <FileText className="h-3 w-3" aria-hidden />
              {result.fileType}
            </span>
            <span>#{result.documentId}</span>
            <span>{formatBytes(result.fileSize)}</span>
            <span>{formatNumber(result.tokenCount)} tokens</span>
            <span>{formatDate(result.uploadedAt)}</span>
            {extraMeta.map((m) => (
              <span key={m} className="normal-case tracking-normal">
                {m}
              </span>
            ))}
          </p>
          <div className={`mt-4 ${featured ? 'text-[15px]' : ''}`}>
            <HighlightedSnippet text={result.snippet} highlights={result.highlights} />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {result.matchingTerms.length > 0 && <span className="label !text-[10px]">Matched</span>}
            {result.matchingTerms.map((t) => (
              <span key={t} className="border border-cyan/25 bg-cyan/5 px-2 py-0.5 font-mono text-[11px] text-cyan">
                {t}
              </span>
            ))}
            <span className="ml-auto flex gap-2">
              <button className="btn !px-2.5 !py-1.5 !text-[10.5px]" onClick={toggle} aria-expanded={open} data-testid="toggle-preview">
                {loading ? <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden /> : <ChevronDown className={`h-3 w-3 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />}
                Preview
              </button>
              <button className="btn !px-2.5 !py-1.5 !text-[10.5px]" onClick={() => onOpen(result.documentId)}>
                <ExternalLink className="h-3 w-3" aria-hidden /> Details
              </button>
            </span>
          </div>
        </div>

        {/* Relevance */}
        <div className="col-span-2 md:col-span-1 md:text-right">
          <p className="label !text-[10px]">{featured ? 'Relevance score' : 'Score'}</p>
          <p className={`mt-1 font-mono text-ink ${featured ? 'text-3xl' : 'text-lg'}`} data-testid="result-score">
            {formatScore(result.score)}
          </p>
          <div className="relative mt-3 h-1 w-full bg-line md:ml-auto" aria-hidden>
            <motion.div
              className="absolute inset-y-0 right-auto left-0 bg-gradient-to-r from-cyan/50 to-cyan shadow-[0_0_10px_rgba(0,229,255,0.8)] md:left-auto md:right-0 md:bg-gradient-to-l"
              initial={{ width: 0 }}
              animate={{ width: `${Math.max(2, relative * 100)}%` }}
              transition={{ delay: 0.3 + Math.min(index, 10) * 0.07, duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
            />
          </div>
          <p className="mt-2 font-mono text-[10px] text-ink-3">
            {featured
              ? lead != null
                ? `${lead >= 0 ? '+' : ''}${Math.round(lead * 100)}% ahead of rank 2`
                : 'only match'
              : `${Math.round(relative * 100)}% of top score`}
          </p>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden border-t border-line"
            data-testid="result-preview"
          >
            <div className="grid gap-6 p-5 md:grid-cols-[1fr_15rem] md:p-6">
              {error ? (
                <p className="text-sm text-[#ff8aa0]">{error}</p>
              ) : !detail ? (
                <p className="flex items-center gap-2 font-mono text-xs text-ink-3">
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> Loading indexed content…
                </p>
              ) : (
                <>
                  <div className="min-w-0">
                    <p className="label !text-[10px]">Indexed content · {formatNumber(detail.contentLength)} characters</p>
                    <pre className="mt-3 max-h-72 overflow-y-auto whitespace-pre-wrap font-sans text-[13px] leading-relaxed text-ink-2 scrollbar-thin">
                      <MarkedPreview text={detail.contentPreview || 'No text was extracted.'} terms={result.matchingTerms} />
                    </pre>
                  </div>
                  <div>
                    <p className="label !text-[10px]">Top index terms</p>
                    <ul className="mt-3 space-y-1.5">
                      {detail.topTerms.slice(0, 8).map((t) => (
                        <li key={t.term} className="grid grid-cols-[1fr_auto] gap-3 font-mono text-[11px]">
                          <span className="relative truncate text-ink-2">
                            <span
                              className="absolute inset-y-0 left-0 -z-0 bg-cyan/10"
                              style={{ width: `${(t.frequency / (detail.topTerms[0]?.frequency || 1)) * 100}%` }}
                            />
                            <span className="relative pl-1">{t.term}</span>
                          </span>
                          <span className="text-ink-3">{t.frequency}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.li>
  );
}
