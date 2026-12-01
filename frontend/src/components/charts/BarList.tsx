import { useState } from 'react';
import { motion } from 'framer-motion';
import { SINGLE } from './palette';

export interface BarItem {
  label: string;
  value: number;
  detail?: string;
  color?: string;
}

/** Horizontal bars with direct value labels and a hover highlight. */
export function BarList({ items, format = (n) => String(n), ariaLabel }: { items: BarItem[]; format?: (n: number) => string; ariaLabel: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="space-y-2" aria-label={ariaLabel}>
      {items.map((item, i) => (
        <li
          key={item.label}
          className="grid grid-cols-[7.5rem_1fr_auto] items-center gap-3"
          onPointerEnter={() => setHover(i)}
          onPointerLeave={() => setHover(null)}
          title={item.detail}
        >
          <span className={`truncate font-mono text-[11px] ${hover === i ? 'text-ink' : 'text-ink-2'}`}>{item.label}</span>
          <span className="relative h-2.5 bg-line/60">
            <motion.span
              className="absolute inset-y-0 left-0 rounded-r-[4px]"
              style={{ background: item.color ?? SINGLE, opacity: hover == null || hover === i ? 1 : 0.5 }}
              initial={{ width: 0 }}
              animate={{ width: `${(item.value / max) * 100}%` }}
              transition={{ duration: 0.8, delay: 0.05 * i, ease: [0.22, 1, 0.36, 1] }}
            />
          </span>
          <span className="w-16 text-right font-mono text-[11px] text-ink">{format(item.value)}</span>
          {hover === i && item.detail && <span className="col-span-3 -mt-1 font-mono text-[10px] text-ink-3">{item.detail}</span>}
        </li>
      ))}
    </ul>
  );
}
