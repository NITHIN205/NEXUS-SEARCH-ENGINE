import { motion } from 'framer-motion';
import { useCountUp } from '../../hooks/useCountUp';
import { formatNumber } from '../../utils/format';

interface Props {
  label: string;
  value: number;
  /** Custom formatter (default: integer with separators). */
  format?: (n: number) => string;
  hint?: string;
  index?: number;
  accent?: 'cyan' | 'red';
}

/** A single headline number. Thin separators instead of a bulky dashboard card. */
export function MetricTile({ label, value, format = formatNumber, hint, index = 0, accent = 'cyan' }: Props) {
  const shown = useCountUp(value);
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.04, duration: 0.45 }}
      className="relative border-l border-line/60 px-4 py-4 first:border-l-0 sm:px-5"
      data-testid="metric-tile"
    >
      <span className={`absolute left-0 top-0 h-px w-8 ${accent === 'red' ? 'bg-signal' : 'bg-cyan'}`} aria-hidden />
      <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-ink-3">{label}</p>
      <p className={`mt-2 font-mono text-xl tabular-nums md:text-2xl ${accent === 'red' ? 'text-signal' : 'text-ink'}`}>
        {format(shown)}
      </p>
      {hint && <p className="mt-1 font-mono text-[9px] uppercase tracking-[0.1em] text-ink-3/80">{hint}</p>}
    </motion.div>
  );
}
