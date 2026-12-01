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

/** A single headline number with an animated count-up. */
export function MetricTile({ label, value, format = formatNumber, hint, index = 0, accent }: Props) {
  const shown = useCountUp(value);
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.05, duration: 0.5 }}
      className="panel relative overflow-hidden px-5 py-5"
      data-testid="metric-tile"
    >
      <span
        className={`absolute left-0 top-0 h-px w-10 ${accent === 'red' ? 'bg-signal' : 'bg-cyan'}`}
        aria-hidden
      />
      <p className="label !text-[10px]">{label}</p>
      <p className="mt-3 font-display text-3xl font-light tabular-nums text-ink md:text-[2.1rem]">{format(shown)}</p>
      {hint && <p className="mt-1 font-mono text-[10.5px] text-ink-3">{hint}</p>}
    </motion.div>
  );
}
