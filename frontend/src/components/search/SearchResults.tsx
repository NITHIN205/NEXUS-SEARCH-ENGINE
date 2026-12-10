import { useMemo } from 'react';
import { motion } from 'framer-motion';
import { Database, SearchX } from 'lucide-react';
import type { SearchResponse, SearchResult } from '../../types/api';
import { formatMs, formatNumber } from '../../utils/format';
import { ResultCard } from './ResultCard';

interface Props {
  response: SearchResponse;
  onOpenDocument: (id: number) => void;
  onGoToDocuments: () => void;
}

/** Results with server-measured statistics; nothing here is computed from anything but the response. */
export function SearchResults({ response, onOpenDocument, onGoToDocuments }: Props) {
  // Defensive: never render the same document twice.
  const results = useMemo(() => {
    const seen = new Set<number>();
    return response.results.filter((r: SearchResult) => (seen.has(r.documentId) ? false : (seen.add(r.documentId), true)));
  }, [response.results]);
  const topScore = results[0]?.score ?? 0;
  const otherMs = Math.max(0, response.executionTimeMs - response.rankingTimeMs);
  const rankShare = response.executionTimeMs > 0 ? Math.min(1, response.rankingTimeMs / response.executionTimeMs) : 0;

  return (
    <div data-testid="search-results" className="space-y-8">
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
        <p className="type-label flex items-center gap-3">
          <span className="h-px w-7 bg-cyan/60" aria-hidden />
          Retrieval complete
        </p>
        <h2 className="type-query-title mt-4 break-words text-ink">“{response.query}”</h2>

        <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <span className="type-label mr-1">Analyzed terms</span>
          {response.queryTerms.length === 0 ? (
            <span className="type-meta">none — every word was a stop word</span>
          ) : (
            response.queryTerms.map((t) => (
              <span key={t} className="type-tag inline-flex items-center border border-line px-2 py-0.5 text-ink-2">
                {t}
              </span>
            ))
          )}
        </div>

        {response.meaningMethod && (
          <div data-testid="meaning-terms" className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span className="type-label mr-1">Also searched by meaning</span>
            {(response.meaningTerms ?? []).length === 0 ? (
              <span className="type-meta">no related wording found — showing word matches</span>
            ) : (
              (response.meaningTerms ?? []).map((t) => (
                <span key={t} className="type-tag inline-flex items-center border border-cyan/50 bg-cyan/5 px-2 py-0.5 text-ink">
                  {t}
                </span>
              ))
            )}
            <span className="type-meta">
              {response.meaningMethod === 'ai' ? '· rewritten by AI into textbook wording' : '· related words from your own documents (offline)'}
            </span>
          </div>
        )}

        <dl className="mt-7 grid grid-cols-2 divide-x divide-line/70 border-y border-line/70 sm:grid-cols-3 lg:grid-cols-5">
          <Stat label="Matching documents" value={formatNumber(response.totalResults)} testId="result-count" />
          <Stat label="Ranking" value={response.algorithm} accent />
          <Stat label="Execution time" value={formatMs(response.executionTimeMs)} />
          <Stat label="Index scan" value={formatMs(response.rankingTimeMs)} />
          <Stat label="Documents scanned" value={`${formatNumber(response.indexedDocuments)} indexed`} />
        </dl>

        <div className="mt-4" aria-label="Server time breakdown">
          <div className="flex h-px overflow-hidden bg-line/60">
            <motion.span
              className="h-full bg-cyan"
              initial={{ width: 0 }}
              animate={{ width: `${rankShare * 100}%` }}
              transition={{ duration: 0.8, delay: 0.2 }}
            />
            <motion.span
              className="h-full bg-ink-3/60"
              initial={{ width: 0 }}
              animate={{ width: `${(1 - rankShare) * 100}%` }}
              transition={{ duration: 0.8, delay: 0.35 }}
            />
          </div>
          <div className="mt-2 flex flex-wrap justify-between gap-2">
            <span className="type-micro flex items-center gap-1.5">
              <span className="inline-block h-1.5 w-1.5 bg-cyan" />
              index scan + scoring {formatMs(response.rankingTimeMs)}
            </span>
            <span className="type-micro flex items-center gap-1.5">
              <span className="inline-block h-1.5 w-1.5 bg-ink-3/60" />
              snippets + metadata {formatMs(otherMs)}
            </span>
            <span className="type-micro">
              showing {results.length} of {formatNumber(response.totalResults)}
            </span>
          </div>
        </div>
      </motion.div>

      {results.length === 0 ? (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="panel flex flex-col items-start gap-5 border-dashed p-8 md:p-10"
          data-testid="search-empty"
        >
          <SearchX className="h-7 w-7 text-ink-3" aria-hidden />
          <div>
            <h3 className="type-section">No documents matched</h3>
            <p className="type-snippet mt-2 max-w-xl">
              {response.indexedDocuments === 0
                ? 'The index is empty. Upload documents to start searching.'
                : response.queryTerms.length === 0
                  ? 'Your query only contained stop words, which are not indexed. Try more specific words.'
                  : `None of the ${formatNumber(response.indexedDocuments)} indexed documents contain these terms. Try fewer or different words.`}
            </p>
          </div>
          <button className="btn" onClick={onGoToDocuments}>
            <Database className="h-3.5 w-3.5" aria-hidden /> Manage documents
          </button>
        </motion.div>
      ) : (
        <>
          <ol className="border-t border-line" aria-label="Search results">
            {results.map((r, i) => (
              <ResultCard
                key={r.documentId}
                result={r}
                topScore={topScore}
                nextScore={results[1]?.score ?? null}
                index={i}
                onOpen={onOpenDocument}
              />
            ))}
          </ol>

          <section className="border-t border-line/70 pt-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h3 className="type-label">Ranking function · {response.algorithm}</h3>
                {response.algorithm === 'BM25' ? (
                  <p className="type-meta mt-2 normal-case tracking-normal">
                    Σ IDF·tf·(k1+1) / (tf + k1·(1 − b + b·|d|/avgdl))
                    <br />
                    <span className="text-ink-3">IDF = ln(1 + (N − df + 0.5)/(df + 0.5))</span>
                  </p>
                ) : (
                  <p className="type-meta mt-2 normal-case tracking-normal">
                    Σ (tf / |d|) · IDF
                    <br />
                    <span className="text-ink-3">IDF = ln((N + 1)/(df + 1)) + 1</span>
                  </p>
                )}
              </div>
              <p className="type-micro">Scores and timings reported by the backend</p>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, accent = false, testId }: { label: string; value: string; accent?: boolean; testId?: string }) {
  return (
    <div className="px-3 py-3.5 sm:px-4">
      <dt className="type-label">{label}</dt>
      <dd className={`mt-1.5 font-mono text-xs tabular-nums ${accent ? 'text-cyan' : 'text-ink'}`} data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}
