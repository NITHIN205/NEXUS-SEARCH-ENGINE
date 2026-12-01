import { motion } from 'framer-motion';
import { FileUp, FileSearch, Scissors, SpellCheck, Network, Sparkles } from 'lucide-react';
import { STAGES } from './pipeline';

const ICONS = [FileUp, FileSearch, SpellCheck, Scissors, Network, Sparkles];
const NOTES = ['multipart', 'Apache Tika', 'NFKD', 'Porter', 'postings', 'BM25 / TF-IDF'];
/**
 * The ingestion pipeline as a live diagram. `load[i]` is the number of queued documents currently
 * in stage i (from the real upload states); active stages glow and their conduits flow.
 */
export function IngestionDiagram({ load }: { load: number[] }) {
  return (
    <div className="panel p-5" data-testid="ingestion-diagram">
      <p className="label !text-[10px]">Indexing pipeline</p>
      <ol className="mt-4 grid grid-cols-3 gap-y-6 md:grid-cols-6">
        {STAGES.map((stage, i) => {
          const Icon = ICONS[i];
          const busy = load[i] > 0;
          return (
            <li key={stage} className="relative flex flex-col items-center text-center">
              {i < STAGES.length - 1 && (
                <span className="absolute left-1/2 top-5 hidden h-px w-full overflow-hidden bg-line md:block" aria-hidden>
                  {busy && <span className="conduit absolute inset-0" />}
                </span>
              )}
              <motion.span
                className={`relative z-10 flex h-10 w-10 items-center justify-center border bg-void ${
                  busy ? 'border-cyan text-cyan shadow-[0_0_24px_rgba(0,229,255,0.45)]' : 'border-line-strong text-ink-3'
                }`}
                animate={busy ? { scale: [1, 1.08, 1] } : { scale: 1 }}
                transition={busy ? { repeat: Infinity, duration: 1.1 } : { duration: 0.2 }}
              >
                <Icon className="h-4 w-4" aria-hidden />
                {busy && (
                  <span className="absolute -right-2 -top-2 flex h-4 min-w-4 items-center justify-center bg-cyan px-1 font-mono text-[9px] text-void">
                    {load[i]}
                  </span>
                )}
              </motion.span>
              <span className={`mt-2 whitespace-nowrap font-mono text-[8px] uppercase tracking-[0.05em] md:text-[8.5px] ${busy ? 'text-ink' : 'text-ink-2'}`}>{stage}</span>
              <span className="mt-0.5 whitespace-nowrap font-mono text-[8px] tracking-[0.02em] text-ink-3">{NOTES[i]}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
