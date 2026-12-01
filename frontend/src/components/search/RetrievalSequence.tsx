import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';

const STAGES = ['Analyze query', 'Probe inverted index', 'Score postings', 'Rank top-K', 'Extract snippets'];

/**
 * Shown while the backend request is in flight. It is a progress indicator, not a simulation:
 * it shows no counts or scores, only the pipeline the server runs and the real elapsed time.
 */
export function RetrievalSequence({ query, algorithm, limit }: { query: string; algorithm: string; limit: number }) {
  const [elapsed, setElapsed] = useState(0);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const start = performance.now();
    const tick = window.setInterval(() => {
      const ms = performance.now() - start;
      setElapsed(ms);
      // Indeterminate: a light travels along the pipeline until the response arrives.
      setActive(Math.floor(ms / 220) % STAGES.length);
    }, 60);
    return () => window.clearInterval(tick);
  }, [query, algorithm, limit]);

  return (
    <div role="status" aria-live="polite" className="panel relative overflow-hidden p-6 md:p-8" data-testid="search-loading">
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        <div className="absolute inset-y-0 w-1/2 animate-scan bg-gradient-to-r from-transparent via-cyan/10 to-transparent" />
      </div>
      <div className="relative flex flex-wrap items-center justify-between gap-4">
        <p className="label !text-cyan">
          <span className="animate-blink">■</span> Retrieval in progress
        </p>
        <p className="font-mono text-[11px] text-ink-3">
          {algorithm} · top {limit} · “{query}” · {(elapsed / 1000).toFixed(2)} s
        </p>
      </div>

      <ol className="relative mt-8 grid grid-cols-1 gap-3 sm:grid-cols-5 sm:gap-0">
        {STAGES.map((stage, i) => {
          const done = false;
          const current = i === active;
          return (
            <li key={stage} className="relative flex items-center gap-3 sm:flex-col sm:items-start sm:gap-3 sm:pr-4">
              <div className="relative flex w-full items-center">
                <motion.span
                  className={`relative z-10 flex h-3 w-3 shrink-0 items-center justify-center rounded-full border ${
                    done ? 'border-cyan bg-cyan' : current ? 'border-cyan' : 'border-line-strong'
                  }`}
                  animate={current ? { scale: [1, 1.35, 1] } : { scale: 1 }}
                  transition={current ? { repeat: Infinity, duration: 0.9 } : { duration: 0.2 }}
                >
                  {current && <span className="absolute inset-0 animate-ping rounded-full bg-cyan/60" />}
                </motion.span>
                {i < STAGES.length - 1 && (
                  <span className="relative ml-2 hidden h-px flex-1 overflow-hidden bg-line sm:block">
                    <span className="conduit absolute inset-0 opacity-50" />
                  </span>
                )}
              </div>
              <span className={`font-mono text-[11px] uppercase tracking-[0.14em] ${done || current ? 'text-ink' : 'text-ink-3'}`}>{stage}</span>
            </li>
          );
        })}
      </ol>

      <div className="relative mt-8 space-y-5">
        {[0, 1].map((i) => (
          <div key={i} className="flex gap-5">
            <div className="skeleton h-10 w-10 shrink-0" />
            <div className="flex-1 space-y-2.5">
              <div className="skeleton h-4" style={{ width: `${58 - i * 12}%` }} />
              <div className="skeleton h-3 w-full" />
              <div className="skeleton h-3" style={{ width: `${80 - i * 10}%` }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
