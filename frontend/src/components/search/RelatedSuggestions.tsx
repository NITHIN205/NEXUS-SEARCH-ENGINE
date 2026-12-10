import { vaultState } from '../../services/vault';
import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowUpRight, Lightbulb, Search, SpellCheck } from 'lucide-react';
import type { RelatedResponse } from '../../types/api';
import { getRelated } from '../../services/suggestService';
import { isAbortError } from '../../services/api';

interface Props {
  query: string;
  onSearch: (query: string) => void;
}

/**
 * AI search suggestions for the current query: "Did you mean", related questions the documents can
 * answer, and alternative search terms. Hidden quietly if AI is unavailable — search is unaffected.
 */
export function RelatedSuggestions({ query, onSearch }: Props) {
  const [data, setData] = useState<RelatedResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const ctrl = new AbortController();
    setData(null);
    if (vaultState().privateMode) {
      setLoading(false); // private mode: no AI suggestions
      return;
    }
    setLoading(true);
    getRelated(query, ctrl.signal)
      .then((res) => {
        if (!ctrl.signal.aborted) setData(res);
      })
      .catch((err) => {
        if (!isAbortError(err)) setData(null);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [query]);

  const empty = !data || (!data.didYouMean && data.relatedQuestions.length === 0 && data.alternativeTerms.length === 0);
  if (!loading && empty) return null;

  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="mb-10 border border-line/70 bg-abyss/40 px-5 py-4"
      aria-label="AI search suggestions"
      data-testid="ai-related"
    >
      {loading ? (
        <div className="flex items-center gap-3" aria-hidden>
          <Lightbulb className="h-3.5 w-3.5 text-violet/80" />
          <div className="flex flex-1 gap-2">
            {[28, 22, 30, 18].map((w, i) => (
              <div key={i} className="h-6 animate-pulse rounded-sm bg-violet/[0.07]" style={{ width: `${w}%` }} />
            ))}
          </div>
        </div>
      ) : (
        data && (
          <div className="space-y-4">
            {data.didYouMean && (
              <p className="flex flex-wrap items-center gap-2 text-sm text-ink-2" data-testid="did-you-mean">
                <SpellCheck className="h-4 w-4 text-amber" aria-hidden />
                Did you mean
                <button type="button" onClick={() => onSearch(data.didYouMean!)} className="font-medium text-cyan underline-offset-4 hover:underline">
                  {data.didYouMean}
                </button>
                ?
              </p>
            )}

            {data.relatedQuestions.length > 0 && (
              <div>
                <p className="type-label mb-2 flex items-center gap-2 !text-violet">
                  <Lightbulb className="h-3.5 w-3.5" aria-hidden /> Related questions
                </p>
                <div className="flex flex-wrap gap-2">
                  {data.relatedQuestions.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => onSearch(q)}
                      className="group inline-flex items-center gap-1.5 border border-violet/30 bg-violet/[0.05] px-3 py-1.5 text-left text-[13px] text-ink transition-colors hover:border-violet/70 hover:bg-violet/[0.12]"
                      data-testid="related-question"
                    >
                      {q}
                      <ArrowUpRight className="h-3 w-3 shrink-0 text-violet/70 transition-transform group-hover:-translate-y-px group-hover:translate-x-px" aria-hidden />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {data.alternativeTerms.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="type-label mr-1 flex items-center gap-2">
                  <Search className="h-3.5 w-3.5" aria-hidden /> Try also
                </span>
                {data.alternativeTerms.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => onSearch(t)}
                    className="border border-line-strong/70 px-2.5 py-1 font-mono text-[11px] text-ink-2 transition-colors hover:border-cyan/60 hover:text-cyan"
                    data-testid="alternative-term"
                  >
                    {t}
                  </button>
                ))}
              </div>
            )}
          </div>
        )
      )}
    </motion.section>
  );
}
