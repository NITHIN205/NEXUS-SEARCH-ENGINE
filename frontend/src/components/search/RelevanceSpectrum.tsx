import { useState } from 'react';
import { motion } from 'framer-motion';
import type { SearchResult } from '../../types/api';
import { formatScore, pad2 } from '../../utils/format';

/** Real scores of the returned results, drawn relative to the top score. Hover a bar for details. */
export function RelevanceSpectrum({ results, onSelect }: { results: SearchResult[]; onSelect: (rank: number) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const top = results[0]?.score ?? 0;
  const total = results.reduce((s, r) => s + r.score, 0);
  const focus = hover == null ? null : results[hover];

  return (
    <section className="panel p-5" aria-label="Relevance spectrum" data-testid="relevance-spectrum">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="label">Relevance spectrum</h3>
        <p className="truncate font-mono text-[10.5px] text-ink-3">
          {focus ? `#${focus.rank} ${focus.title} · ${formatScore(focus.score)}` : 'score relative to rank 1'}
        </p>
      </div>
      <div className="mt-4 flex h-28 items-end gap-1.5" role="list">
        {results.map((r, i) => {
          const h = top > 0 ? Math.max(4, (r.score / top) * 100) : 4;
          return (
            <button
              key={r.documentId}
              role="listitem"
              onClick={() => onSelect(r.rank)}
              onPointerEnter={() => setHover(i)}
              onPointerLeave={() => setHover(null)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              className="group relative flex h-full min-w-0 flex-1 flex-col justify-end"
              aria-label={`Rank ${r.rank}: ${r.title}, score ${formatScore(r.score)}`}
            >
              <motion.span
                className={`block w-full rounded-t-[3px] ${i === 0 ? 'bg-gradient-to-t from-cyan/40 to-cyan' : 'bg-gradient-to-t from-cyan-dim/25 to-cyan-dim'} ${
                  hover === i ? 'shadow-[0_0_18px_rgba(0,229,255,0.6)]' : ''
                }`}
                initial={{ height: 0 }}
                animate={{ height: `${h}%` }}
                transition={{ delay: 0.1 + i * 0.05, duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
              />
              <span className="mt-1.5 text-center font-mono text-[9.5px] text-ink-3 group-hover:text-ink">{pad2(r.rank)}</span>
            </button>
          );
        })}
      </div>
      {results.length > 1 && total > 0 && (
        <p className="mt-3 font-mono text-[10.5px] text-ink-3">
          Rank 1 carries {Math.round((top / total) * 100)}% of the returned score mass.
        </p>
      )}
    </section>
  );
}
