import { useMemo } from 'react';
import { motion } from 'framer-motion';
import { Database, SearchX } from 'lucide-react';
import type { SearchResponse, SearchResult } from '../../types/api';
import { formatMs, formatNumber } from '../../utils/format';
import { ResultCard } from './ResultCard';
import { RelevanceSpectrum } from './RelevanceSpectrum';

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

  const scrollTo = (rank: number) => document.getElementById(`result-${rank}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });

  return (
    <div data-testid="search-results">
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="grid gap-6 lg:grid-cols-[1fr_auto] lg:items-end"
      >
        <div className="min-w-0">
          <p className="label">Retrieval complete</p>
          <h2 className="mt-2 break-words font-display text-3xl font-light text-ink md:text-4xl">“{response.query}”</h2>
          <div className="mt-4 flex flex-wrap items-center gap-2 font-mono text-[11px] text-ink-3">
            <span className="label !text-[10px]">Analyzed terms</span>
            {response.queryTerms.length === 0 ? (
              <span>none — every word was a stop word</span>
            ) : (
              response.queryTerms.map((t) => (
                <span key={t} className="border border-line px-2 py-0.5 text-ink-2">
                  {t}
                </span>
              ))
            )}
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-px bg-line sm:grid-cols-4">
          <Stat label="Matches" value={formatNumber(response.totalResults)} testId="result-count" />
          <Stat label="Ranking" value={response.algorithm} accent />
          <Stat label="Server time" value={formatMs(response.executionTimeMs)} />
          <Stat label="Corpus (N)" value={`${formatNumber(response.indexedDocuments)} docs`} />
        </dl>
      </motion.div>

      {/* Timing breakdown from the server's own measurements */}
      <div className="mt-6" aria-label="Server time breakdown">
        <div className="flex h-1.5 overflow-hidden bg-line">
          <motion.span
            className="h-full bg-cyan shadow-[0_0_10px_rgba(0,229,255,0.8)]"
            initial={{ width: 0 }}
            animate={{ width: `${rankShare * 100}%` }}
            transition={{ duration: 0.8, delay: 0.2 }}
          />
          <motion.span
            className="h-full bg-ultra/70"
            initial={{ width: 0 }}
            animate={{ width: `${(1 - rankShare) * 100}%` }}
            transition={{ duration: 0.8, delay: 0.35 }}
          />
        </div>
        <div className="mt-2 flex flex-wrap justify-between gap-2 font-mono text-[10.5px] text-ink-3">
          <span>
            <span className="mr-1.5 inline-block h-2 w-2 bg-cyan align-middle" />
            index scan + scoring {formatMs(response.rankingTimeMs)}
          </span>
          <span>
            <span className="mr-1.5 inline-block h-2 w-2 bg-ultra/70 align-middle" />
            snippets, metadata, analytics {formatMs(otherMs)}
          </span>
          <span>
            showing {results.length} of {formatNumber(response.totalResults)}
          </span>
        </div>
      </div>

      {results.length === 0 ? (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="panel mt-10 flex flex-col items-start gap-5 p-8 md:p-10"
          data-testid="search-empty"
        >
          <SearchX className="h-7 w-7 text-ink-3" aria-hidden />
          <div>
            <h3 className="font-display text-xl font-light text-ink">No documents matched</h3>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-ink-2">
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
        <div className="mt-10 grid gap-6 xl:grid-cols-[1fr_300px] xl:items-start">
          <ol className="space-y-4" aria-label="Search results">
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
          <div className="space-y-4 xl:sticky xl:top-24">
            <RelevanceSpectrum results={results} onSelect={scrollTo} />
            <section className="panel p-5">
              <h3 className="label">Ranking function</h3>
              {response.algorithm === 'BM25' ? (
                <p className="mt-3 font-mono text-[11px] leading-relaxed text-ink-2">
                  Σ IDF·tf·(k1+1) / (tf + k1·(1 − b + b·|d|/avgdl))
                  <br />
                  <span className="text-ink-3">IDF = ln(1 + (N − df + 0.5)/(df + 0.5))</span>
                </p>
              ) : (
                <p className="mt-3 font-mono text-[11px] leading-relaxed text-ink-2">
                  Σ (tf / |d|) · IDF
                  <br />
                  <span className="text-ink-3">IDF = ln((N + 1)/(df + 1)) + 1</span>
                </p>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, accent = false, testId }: { label: string; value: string; accent?: boolean; testId?: string }) {
  return (
    <div className="bg-void/85 px-4 py-3">
      <dt className="label !text-[10px]">{label}</dt>
      <dd className={`mt-1 font-mono text-sm ${accent ? 'text-cyan' : 'text-ink'}`} data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}
