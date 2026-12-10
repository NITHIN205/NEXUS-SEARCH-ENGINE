import { useMemo } from 'react';
import { motion } from 'framer-motion';
import { GitCompare } from 'lucide-react';
import type { Algorithm, SearchResponse } from '../../types/api';
import { formatMs, formatNumber, formatScore, pad2 } from '../../utils/format';
import { HighlightedSnippet } from './HighlightedSnippet';

interface Props {
  responses: SearchResponse[];
  onOpenDocument: (documentId: number) => void;
}

const ORDER: Algorithm[] = ['BM25', 'TF-IDF', 'SEMANTIC'];

const HEADING: Record<Algorithm, { name: string; sub: string }> = {
  BM25: { name: 'BM25', sub: 'Probabilistic keyword ranking' },
  'TF-IDF': { name: 'TF-IDF', sub: 'Term frequency × rarity' },
  SEMANTIC: { name: 'MEANING', sub: 'Meaning search fused with BM25 (SEMANTIC)' },
};

const ACCENT: Record<Algorithm, string> = {
  BM25: 'text-cyan',
  'TF-IDF': 'text-ink-2',
  SEMANTIC: 'text-ink',
};

const TOP_BORDER: Record<Algorithm, string> = {
  BM25: 'border-t-cyan/60',
  'TF-IDF': 'border-t-ink-2/40',
  SEMANTIC: 'border-t-ink/30',
};

interface DocumentRank {
  rank: number;
  score: number;
}

interface DocumentAggregate {
  documentId: number;
  title: string;
  ranks: Partial<Record<Algorithm, DocumentRank>>;
}

function minRank(d: DocumentAggregate): number {
  const values = ORDER.map((a) => d.ranks[a]?.rank).filter((r): r is number => typeof r === 'number');
  return values.length ? Math.min(...values) : Number.MAX_SAFE_INTEGER;
}

/** Compact placeholder row used when an algorithm returned no documents. */
function EmptyColumn({ text }: { text: string }) {
  return (
    <div className="flex min-h-32 items-center justify-center border border-dashed border-line/70 px-4 py-6">
      <p className="type-meta text-center normal-case tracking-normal">{text}</p>
    </div>
  );
}

/**
 * Comparison mode: three independently executed backend searches for the same query, shown side
 * by side. Every number (matches, timings, scores, ranks, terms) comes from the SearchResponse;
 * nothing is estimated in the browser.
 */
export function SearchComparison({ responses, onOpenDocument }: Props) {
  const byAlgorithm = useMemo(() => {
    const map = new Map<Algorithm, SearchResponse>();
    for (const response of responses) map.set(response.algorithm, response);
    return map;
  }, [responses]);

  const aggregates = useMemo(() => {
    const docs = new Map<number, DocumentAggregate>();
    for (const response of responses) {
      for (const result of response.results) {
        let doc = docs.get(result.documentId);
        if (!doc) {
          doc = { documentId: result.documentId, title: result.title, ranks: {} };
          docs.set(result.documentId, doc);
        }
        doc.ranks[response.algorithm] = { rank: result.rank, score: result.score };
      }
    }
    return [...docs.values()];
  }, [responses]);

  const sharedIds = useMemo(
    () => new Set(aggregates.filter((d) => ORDER.every((a) => d.ranks[a])).map((d) => d.documentId)),
    [aggregates],
  );
  const shared = aggregates.filter((d) => sharedIds.has(d.documentId));
  const multiAlgorithm = aggregates
    .filter((d) => ORDER.filter((a) => d.ranks[a]).length >= 2)
    .sort((a, b) => minRank(a) - minRank(b) || a.title.localeCompare(b.title));

  const mostResults = Math.max(...responses.map((r) => r.totalResults));
  const mostWinners = responses.filter((r) => r.totalResults === mostResults);
  const fastestMs = Math.min(...responses.map((r) => r.executionTimeMs));
  const fastestWinners = responses.filter((r) => r.executionTimeMs === fastestMs);
  const query = responses[0]?.query ?? '';
  const queryTerms = responses[0]?.queryTerms ?? [];

  return (
    <div data-testid="search-comparison" className="space-y-8">
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
        <p className="type-label flex items-center gap-3 text-cyan">
          <GitCompare className="h-3.5 w-3.5" aria-hidden />
          Comparison mode
        </p>
        <h2 className="type-query-title mt-4 break-words text-ink">“{query}”</h2>

        <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <span className="type-label mr-1">Analyzed terms</span>
          {queryTerms.length === 0 ? (
            <span className="type-meta">none — every word was a stop word</span>
          ) : (
            queryTerms.map((t) => (
              <span key={t} className="type-tag inline-flex items-center border border-line px-2 py-0.5 text-ink-2">
                {t}
              </span>
            ))
          )}
        </div>

        <dl className="mt-7 grid grid-cols-1 divide-y divide-line/70 border-y border-line/70 sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
          <SummaryTile
            label="Most matches"
            value={formatNumber(mostResults)}
            detail={mostWinners.map((r) => HEADING[r.algorithm].name).join(' · ')}
            testId="comparison-most-results"
          />
          <SummaryTile
            label="Fastest execution"
            value={formatMs(fastestMs)}
            detail={fastestWinners.map((r) => HEADING[r.algorithm].name).join(' · ')}
            testId="comparison-fastest"
          />
          <SummaryTile
            label="In all three sets"
            value={formatNumber(shared.length)}
            detail={shared.length === 0 ? 'no shared documents' : 'same document ids'}
            testId="comparison-shared-count"
          />
          <SummaryTile
            label="Ranked documents"
            value={formatNumber(responses.reduce((sum, r) => sum + r.results.length, 0))}
            detail="returned in the three top-K lists"
          />
        </dl>

        {shared.length > 0 && (
          <p className="type-meta mt-3 normal-case tracking-normal">
            <span className="text-ink-3">In all three: </span>
            <span className="text-ink-2">{shared.map((d) => d.title).join(' · ')}</span>
          </p>
        )}
      </motion.div>

      <motion.section
        className="panel p-5 md:p-6"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.08 }}
        aria-label="Ranking positions across algorithms"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="type-label">Ranking position by document</h3>
          <p className="type-micro">positions are the backend rank field</p>
        </div>
        {multiAlgorithm.length === 0 ? (
          <p className="type-meta mt-4 normal-case tracking-normal">
            No document was returned by more than one algorithm, so there are no positions to compare.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto scrollbar-thin">
            <table className="w-full min-w-[600px] border-collapse text-left">
              <thead>
                <tr className="type-micro border-b border-line/60">
                  <th className="py-2 pr-4 font-normal">Document</th>
                  {ORDER.map((algorithmName) => (
                    <th key={algorithmName} className="px-3 py-2 font-normal">
                      {HEADING[algorithmName].name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {multiAlgorithm.map((doc) => (
                  <tr key={doc.documentId} className="border-b border-line/40 last:border-b-0">
                    <td className="max-w-[320px] py-2 pr-4">
                      <button
                        type="button"
                        onClick={() => onOpenDocument(doc.documentId)}
                        className="block max-w-full truncate text-left font-sans text-xs text-ink transition-colors hover:text-cyan"
                        title={doc.title}
                      >
                        {doc.title}
                      </button>
                    </td>
                    {ORDER.map((algorithmName) => {
                      const rank = doc.ranks[algorithmName];
                      return (
                        <td
                          key={algorithmName}
                          className={`px-3 py-2 font-mono text-xs tabular-nums ${rank ? ACCENT[algorithmName] : 'text-ink-3'}`}
                        >
                          {rank ? `#${pad2(rank.rank)}` : '—'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </motion.section>

      <div className="grid gap-5 lg:grid-cols-3">
        {ORDER.map((algorithmName, index) => {
          const response = byAlgorithm.get(algorithmName);
          const heading = HEADING[algorithmName];
          return (
            <motion.section
              key={algorithmName}
              className={`panel border-t-2 ${TOP_BORDER[algorithmName]} p-4 md:p-5`}
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.12 + index * 0.06 }}
              data-testid={`comparison-algorithm-${algorithmName}`}
              aria-label={`${heading.name} results`}
            >
              <header className="flex items-start justify-between gap-3 border-b border-line/70 pb-3">
                <div className="min-w-0">
                  <p className={`font-mono text-[11px] uppercase tracking-[0.18em] ${ACCENT[algorithmName]}`}>
                    {heading.name}
                  </p>
                  <p className="type-micro mt-1 normal-case tracking-normal">{heading.sub}</p>
                </div>
                {response && (
                  <div className="shrink-0 text-right">
                    <p className="font-mono text-xs text-ink" data-testid={`comparison-count-${algorithmName}`}>
                      {formatNumber(response.totalResults)} matches
                    </p>
                    <p className="type-micro mt-1">{formatMs(response.executionTimeMs)}</p>
                  </div>
                )}
              </header>

              {!response ? (
                <EmptyColumn text="This algorithm did not return a response." />
              ) : response.results.length === 0 ? (
                <EmptyColumn text="No documents matched this query." />
              ) : (
                <ol className="mt-1" aria-label={`${heading.name} ranked results`}>
                  {response.results.map((result) => (
                    <li
                      key={result.documentId}
                      className="border-b border-line/50 py-4 last:border-b-0"
                      data-testid={`comparison-result-${algorithmName}-${result.documentId}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => onOpenDocument(result.documentId)}
                          className="min-w-0 break-words text-left font-sans text-[13px] font-medium leading-snug text-ink transition-colors hover:text-cyan"
                        >
                          {result.title}
                        </button>
                        <span className="shrink-0 font-mono text-[10px] tabular-nums text-ink-3">#{pad2(result.rank)}</span>
                      </div>

                      <div className="mt-1.5 flex items-baseline justify-between gap-3">
                        <span className="type-micro">Relevance</span>
                        <span
                          className="font-mono text-xs tabular-nums text-cyan"
                          data-testid={`comparison-score-${algorithmName}-${result.documentId}`}
                        >
                          {formatScore(result.score)}
                        </span>
                      </div>

                      <div className="mt-2 line-clamp-3">
                        <HighlightedSnippet text={result.snippet} highlights={result.highlights} />
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {sharedIds.has(result.documentId) && (
                          <span className="type-micro border border-cyan/30 bg-cyan/[0.05] px-1.5 py-0.5 text-cyan">
                            Same document
                          </span>
                        )}
                        {result.matchingTerms.slice(0, 6).map((term) => (
                          <span
                            key={term}
                            className="type-tag inline-flex items-center border border-cyan/20 bg-cyan/[0.04] px-1.5 py-0.5 text-[9px]"
                          >
                            {term}
                          </span>
                        ))}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </motion.section>
          );
        })}
      </div>
    </div>
  );
}

function SummaryTile({
  label,
  value,
  detail,
  testId,
}: {
  label: string;
  value: string;
  detail: string;
  testId?: string;
}) {
  return (
    <div className="px-3 py-3.5 sm:px-4">
      <dt className="type-label">{label}</dt>
      <dd className="mt-1.5 font-mono text-xs tabular-nums text-ink" data-testid={testId}>
        {value}
      </dd>
      <dd className="type-micro mt-1 normal-case tracking-normal">{detail}</dd>
    </div>
  );
}
