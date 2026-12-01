import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, ExternalLink, FileText, LoaderCircle, Star } from 'lucide-react';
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

const META_KEYS = ['author', 'created', 'wordCount'] as const;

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

  // One metadata row with identical ordering and typography for every result.
  const metadata: { key: string; text: string; icon?: boolean }[] = [
    { key: 'type', text: result.fileType, icon: true },
    { key: 'id', text: `#${result.documentId}` },
    { key: 'size', text: formatBytes(result.fileSize) },
    { key: 'tokens', text: `${formatNumber(result.tokenCount)} tokens` },
    { key: 'date', text: formatDate(result.uploadedAt) },
    ...(result.metadata.pages
      ? [{ key: 'pages', text: `${result.metadata.pages} ${Number(result.metadata.pages) === 1 ? 'page' : 'pages'}` }]
      : []),
    ...META_KEYS.filter((k) => result.metadata[k]).map((k) => ({ key: k, text: `${k} ${result.metadata[k]}` })),
  ];

  return (
    <motion.li
      id={`result-${result.rank}`}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.1 + Math.min(index, 10) * 0.05, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      className={`group relative scroll-mt-24 border-b border-l border-line/70 border-l-transparent transition-colors hover:bg-cyan/[0.02] ${
        featured ? 'border-l-cyan/60' : ''
      }`}
      data-testid="search-result"
      data-rank={result.rank}
    >
      <div className="grid grid-cols-1 gap-x-8 gap-y-5 px-4 py-6 md:grid-cols-[minmax(0,1fr)_9.5rem] md:px-5 md:py-7">
        {/* LEFT: identity, metadata, snippet, terms, actions */}
        <div className="min-w-0">
          <div className="flex h-5 items-center gap-3">
            <span className={`font-mono text-[11px] leading-none tabular-nums ${featured ? 'text-cyan' : 'text-ink-3'}`}>
              {pad2(result.rank)}
            </span>
            {featured && (
              <span className="inline-flex items-center gap-1 border border-cyan/35 bg-cyan/[0.06] px-1.5 py-0.5 font-mono text-[9px] uppercase leading-none tracking-[0.16em] text-cyan">
                <Star className="h-2.5 w-2.5" aria-hidden /> Top match
              </span>
            )}
          </div>

          <h3 className="mt-2 min-w-0">
            <button
              onClick={() => onOpen(result.documentId)}
              className="type-doc-title block w-full break-words text-left text-ink transition-colors hover:text-cyan"
            >
              {result.title}
            </button>
          </h3>

          <p className="type-meta mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
            {metadata.map((item, i) => (
              <span key={item.key} className="inline-flex items-center gap-2">
                {i > 0 && (
                  <span aria-hidden className="text-ink-3/40">
                    ·
                  </span>
                )}
                {item.icon ? (
                  <span className="inline-flex items-center gap-1.5 text-ink-2">
                    <FileText className="h-3 w-3" aria-hidden />
                    {item.text}
                  </span>
                ) : (
                  <span>{item.text}</span>
                )}
              </span>
            ))}
          </p>

          <div className="mt-3">
            <HighlightedSnippet text={result.snippet} highlights={result.highlights} />
          </div>

          <div className="mt-3 flex min-h-6 flex-wrap items-center gap-1.5">
            {result.matchingTerms.length > 0 && <span className="type-micro mr-1">Matched</span>}
            {result.matchingTerms.map((t) => (
              <span key={t} className="type-tag inline-flex items-center border border-cyan/20 bg-cyan/[0.04] px-1.5 py-0.5">
                {t}
              </span>
            ))}

            {/* Explainable ranking — Phase 1 */}
            {result.explanation != null && (
              <div className="mt-2 text-[10px] uppercase tracking-[0.1em] text-cyan/60">
                <span className="font-mono text-[10px]">{result.explanation}</span>
              </div>
            )}

            {result.contributingTerms != null && result.contributingTerms.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {result.contributingTerms.map((t, i) => (
                  <span key={i} className="type-tag inline-flex items-center border border-cyan/20 bg-cyan/[0.04] px-1.5 py-0.5 text-[9px]">
                    {t}
                  </span>
                ))}
              </div>
            )}

          </div>

          <div className="mt-4 flex items-center gap-2">
            <button type="button" className="result-action" onClick={toggle} aria-expanded={open} data-testid="toggle-preview">
              {loading ? (
                <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden />
              ) : (
                <ChevronDown className={`h-3 w-3 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
              )}
              Preview
            </button>
            <button type="button" className="result-action" onClick={() => onOpen(result.documentId)}>
              <ExternalLink className="h-3 w-3" aria-hidden /> Details
            </button>
          </div>
        </div>

        {/* RIGHT: relevance column — identical for every rank */}
        <div className="min-w-0 border-t border-line/60 pt-3 md:border-t-0 md:pt-0 md:text-right">
          <div className="flex items-center justify-between gap-3 md:block">
            <p className="type-label">Relevance score</p>
            <p className="type-score md:mt-1" data-testid="result-score">
              {formatScore(result.score)}
            </p>
          </div>
          <div className="relative mt-2 h-px w-full bg-line/70" aria-hidden>
            <motion.div
              className={`absolute inset-y-0 left-0 ${featured ? 'bg-cyan' : 'bg-cyan-dim'}`}
              initial={{ width: 0 }}
              animate={{ width: `${Math.max(2, relative * 100)}%` }}
              transition={{ delay: 0.25 + Math.min(index, 10) * 0.05, duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
            />
          </div>
          <p className="type-micro mt-2">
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
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden border-t border-line/70"
            data-testid="result-preview"
          >
            <div className="grid gap-6 px-4 py-5 md:grid-cols-[minmax(0,1fr)_14rem] md:px-5">
              {error ? (
                <p className="type-snippet text-[#ff8aa0]">{error}</p>
              ) : !detail ? (
                <p className="type-meta flex items-center gap-2">
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> Loading indexed content…
                </p>
              ) : (
                <>
                  <div className="min-w-0">
                    <p className="type-label">Indexed content · {formatNumber(detail.contentLength)} characters</p>
                    <pre className="type-snippet mt-3 max-h-72 overflow-y-auto whitespace-pre-wrap scrollbar-thin">
                      <MarkedPreview text={detail.contentPreview || 'No text was extracted.'} terms={result.matchingTerms} />
                    </pre>
                  </div>
                  <div>
                    <p className="type-label">Top index terms</p>
                    <ul className="mt-3 space-y-1.5">
                      {detail.topTerms.slice(0, 8).map((t) => (
                        <li key={t.term} className="grid grid-cols-[1fr_auto] gap-3 font-mono text-[10.5px] leading-5">
                          <span className="relative truncate text-ink-2">
                            <span
                              className="absolute inset-y-0 left-0 bg-cyan/10"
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
