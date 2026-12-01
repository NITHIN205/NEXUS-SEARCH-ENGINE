import { motion } from 'framer-motion';
import type { DashboardStats } from '../../types/api';
import { formatMs } from '../../utils/format';
import { SERIES } from './palette';

/**
 * BM25 vs TF-IDF across three real metrics. Each metric is scaled to its own maximum (no shared
 * axis between different units); both bars carry direct value labels and a legend names the series.
 */
export function AlgorithmComparison({ usage }: { usage: DashboardStats['algorithmUsage'] }) {
  const find = (a: 'BM25' | 'TF-IDF') => usage.find((u) => u.algorithm === a);
  const bm = find('BM25');
  const tf = find('TF-IDF');
  const metrics: { label: string; values: [number, number]; format: (n: number) => string }[] = [
    { label: 'Searches', values: [bm?.searches ?? 0, tf?.searches ?? 0], format: (n) => String(n) },
    { label: 'Avg server time', values: [bm?.averageExecutionTimeMs ?? 0, tf?.averageExecutionTimeMs ?? 0], format: formatMs },
    { label: 'Avg matches', values: [bm?.averageResults ?? 0, tf?.averageResults ?? 0], format: (n) => n.toFixed(1) },
  ];
  const total = (bm?.searches ?? 0) + (tf?.searches ?? 0);
  const bmShare = total > 0 ? Math.round(((bm?.searches ?? 0) / total) * 100) : 0;

  return (
    <div data-testid="algorithm-comparison">
      <div className="flex items-center gap-4 font-mono text-[10.5px] text-ink-2">
        {(['BM25', 'TF-IDF'] as const).map((a) => (
          <span key={a} className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-2" style={{ background: SERIES[a] }} aria-hidden />
            {a}
          </span>
        ))}
      </div>

      {/* Share of searches */}
      <div className="mt-4 flex h-2 overflow-hidden bg-line" aria-label="Share of searches">
        {total > 0 && (
          <>
            <motion.span style={{ background: SERIES.BM25 }} initial={{ width: 0 }} animate={{ width: `${((bm?.searches ?? 0) / total) * 100}%` }} transition={{ duration: 0.8 }} />
            <span className="w-[2px] bg-void" />
            <motion.span style={{ background: SERIES['TF-IDF'] }} initial={{ width: 0 }} animate={{ width: `${((tf?.searches ?? 0) / total) * 100}%` }} transition={{ duration: 0.8, delay: 0.1 }} />
          </>
        )}
      </div>
      <p className="mt-1.5 font-mono text-[10px] text-ink-3">
        {total > 0 ? `${bmShare}% BM25 · ${100 - bmShare}% TF-IDF` : 'No searches recorded yet'}
      </p>

      <div className="mt-5 space-y-5">
        {metrics.map((m) => {
          const max = Math.max(...m.values, 1e-9);
          return (
            <div key={m.label}>
              <p className="label !text-[10px]">{m.label}</p>
              <div className="mt-2 space-y-1.5">
                {(['BM25', 'TF-IDF'] as const).map((a, i) => (
                  <div key={a} className="grid grid-cols-[1fr_4.5rem] items-center gap-3">
                    <span className="relative h-2.5 bg-line/60">
                      <motion.span
                        className="absolute inset-y-0 left-0 rounded-r-[4px]"
                        style={{ background: SERIES[a] }}
                        initial={{ width: 0 }}
                        animate={{ width: `${(m.values[i] / max) * 100}%` }}
                        transition={{ duration: 0.8, delay: 0.1 * i, ease: [0.22, 1, 0.36, 1] }}
                      />
                    </span>
                    <span className="text-right font-mono text-[11px] text-ink">{m.format(m.values[i])}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
