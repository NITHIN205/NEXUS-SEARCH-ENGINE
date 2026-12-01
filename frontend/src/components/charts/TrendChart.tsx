import { useId, useState } from 'react';
import { motion } from 'framer-motion';
import { useElementWidth } from '../../hooks/useElementWidth';
import { GRID, SINGLE, TICK } from './palette';

export interface TrendPoint {
  label: string; // x-axis label (e.g. "Nov 30")
  value: number;
}

interface Props {
  data: TrendPoint[];
  variant?: 'area' | 'columns';
  height?: number;
  color?: string;
  unit?: string; // tooltip unit, e.g. "searches"
  ariaLabel: string;
}

const PAD = { top: 12, right: 12, bottom: 24, left: 34 };

function niceMax(v: number) {
  if (v <= 4) return 4;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

/** Single-series time trend in hand-built SVG: area+line or columns, crosshair tooltip on hover. */
export function TrendChart({ data, variant = 'area', height = 220, color = SINGLE, unit = '', ariaLabel }: Props) {
  const { ref, width } = useElementWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const gid = useId().replace(/:/g, '');
  const max = niceMax(Math.max(0, ...data.map((d) => d.value)));
  const w = Math.max(0, width - PAD.left - PAD.right);
  const h = height - PAD.top - PAD.bottom;
  const step = data.length > 1 ? w / (data.length - 1) : w;
  const colW = data.length > 0 ? w / data.length : w;
  const x = (i: number) => PAD.left + (variant === 'columns' ? colW * i + colW / 2 : step * i);
  const y = (v: number) => PAD.top + h - (v / max) * h;

  const { line, area } = (() => {
    if (data.length === 0 || w <= 0) return { line: '', area: '' };
    // Monotone-ish smoothing with short horizontal control handles.
    let d = `M${x(0)},${y(data[0].value)}`;
    for (let i = 1; i < data.length; i++) {
      const cx = (x(i - 1) + x(i)) / 2;
      d += ` C${cx},${y(data[i - 1].value)} ${cx},${y(data[i].value)} ${x(i)},${y(data[i].value)}`;
    }
    return { line: d, area: `${d} L${x(data.length - 1)},${PAD.top + h} L${x(0)},${PAD.top + h} Z` };
  })();

  const ticks = [0, max / 2, max];
  const labelEvery = Math.max(1, Math.ceil(data.length / Math.max(1, Math.floor(w / 64))));
  const onMove = (clientX: number, rectLeft: number) => {
    const px = clientX - rectLeft - PAD.left;
    const i = variant === 'columns' ? Math.floor(px / colW) : Math.round(px / step);
    setHover(i >= 0 && i < data.length ? i : null);
  };

  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={ariaLabel}
          onPointerMove={(e) => onMove(e.clientX, e.currentTarget.getBoundingClientRect().left)}
          onPointerLeave={() => setHover(null)}
        >
          <defs>
            <linearGradient id={`fill-${gid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.38" />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke={GRID} />
              <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fill={TICK} fontSize="10" fontFamily="JetBrains Mono, monospace">
                {Number.isInteger(t) ? t : t.toFixed(1)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const last = data.length - 1;
            // Always label the newest point; skip regular ticks that would collide with it.
            const show = i === last || (i % labelEvery === 0 && last - i >= labelEvery);
            if (!show) return null;
            const anchor = variant === 'area' && i === last ? 'end' : variant === 'area' && i === 0 ? 'start' : 'middle';
            return (
              <text key={d.label + i} x={x(i)} y={height - 6} textAnchor={anchor} fill={TICK} fontSize="10" fontFamily="JetBrains Mono, monospace">
                {d.label}
              </text>
            );
          })}

          {variant === 'area' ? (
            <>
              <motion.path d={area} fill={`url(#fill-${gid})`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8, delay: 0.3 }} />
              <motion.path
                d={line}
                fill="none"
                stroke={color}
                strokeWidth="2"
                strokeLinecap="round"
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 1.2, ease: [0.65, 0, 0.35, 1] }}
              />
            </>
          ) : (
            data.map((d, i) => {
              const bw = Math.max(2, Math.min(28, colW - 6));
              const bh = Math.max(d.value > 0 ? 2 : 0, PAD.top + h - y(d.value));
              return (
                <motion.rect
                  key={d.label + i}
                  x={x(i) - bw / 2}
                  width={bw}
                  rx="2"
                  fill={color}
                  opacity={hover == null || hover === i ? 1 : 0.45}
                  initial={{ y: PAD.top + h, height: 0 }}
                  animate={{ y: PAD.top + h - bh, height: bh }}
                  transition={{ duration: 0.7, delay: 0.1 + i * 0.03, ease: [0.22, 1, 0.36, 1] }}
                />
              );
            })
          )}

          {hover != null && data[hover] && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + h} stroke="rgba(0,217,245,0.32)" />
              {variant === 'area' && <circle cx={x(hover)} cy={y(data[hover].value)} r="4.5" fill={color} stroke="#030303" strokeWidth="2" />}
            </g>
          )}
        </svg>
      )}
      {hover != null && data[hover] && (
        <div
          className="glass pointer-events-none absolute top-0 z-10 -translate-x-1/2 px-3 py-2 font-mono text-[11px] whitespace-nowrap"
          style={{ left: Math.min(Math.max(x(hover), 70), width - 70) }}
        >
          <p className="text-ink-3">{data[hover].label}</p>
          <p className="text-ink">
            {data[hover].value} {unit}
          </p>
        </div>
      )}
    </div>
  );
}
