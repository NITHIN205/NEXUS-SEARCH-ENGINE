import { motion, useReducedMotion } from 'framer-motion';
import { useId } from 'react';

/**
 * Custom-drawn NEXUS letterforms (no font dependency): chamfered geometric glyphs filled with a
 * holographic gradient, an offset ghost outline, a travelling scan band and a faded floor reflection.
 */
const GLYPHS = [
  'M0 200V0h40l94 132V0h36v200h-40L36 68v132z', // N
  'M222 0h130v34H242v48h88v34h-88v50h110v34H202V20z', // E
  'M384 0h46l42 70 42-70h46l-64 100 64 100h-46l-42-70-42 70h-46l64-100z', // X
  'M592 0h40v156q0 10 10 10h70q10 0 10-10V0h40v170l-30 30H622l-30-30z', // U
  'M824 0h140v34H834v48h100l30 30v58l-30 30H794v-34h130v-50H824l-30-30V30z', // S
];

export function Wordmark({ className = '' }: { className?: string }) {
  const id = useId().replace(/:/g, '');
  const reduce = useReducedMotion();
  const fill = `wm-fill-${id}`;
  const clip = `wm-clip-${id}`;
  const fade = `wm-fade-${id}`;
  const scan = `wm-scan-${id}`;

  return (
    <svg viewBox="0 -8 964 330" className={className} role="img" aria-label="NEXUS" data-testid="wordmark">
      <defs>
        <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="45%" stopColor="#EAFBFF" />
          <stop offset="82%" stopColor="#7FEFFF" />
          <stop offset="100%" stopColor="#00B8D4" />
        </linearGradient>
        <linearGradient id={scan} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#00E5FF" stopOpacity="0" />
          <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#00E5FF" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={fade} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fff" stopOpacity="0.28" />
          <stop offset="70%" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <clipPath id={clip}>
          {GLYPHS.map((d) => (
            <path key={d} d={d} />
          ))}
        </clipPath>
        <mask id={`${fade}-m`}>
          <rect x="0" y="206" width="964" height="120" fill={`url(#${fade})`} />
        </mask>
      </defs>

      {/* Ghost outline, offset for depth */}
      <g transform="translate(10 8)" fill="none" stroke="#7C3AED" strokeOpacity="0.45" strokeWidth="1.2">
        {GLYPHS.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>

      {/* Main glyphs: outline draws in, then the fill resolves */}
      {GLYPHS.map((d, i) => (
        <g key={d}>
          <motion.path
            d={d}
            fill="none"
            stroke="#00E5FF"
            strokeWidth="1.5"
            initial={reduce ? false : { pathLength: 0, opacity: 1 }}
            animate={{ pathLength: 1, opacity: 0.9 }}
            transition={{ duration: 1.1, delay: 0.1 + i * 0.08, ease: [0.65, 0, 0.35, 1] }}
          />
          <motion.path
            d={d}
            fill={`url(#${fill})`}
            initial={reduce ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.9, delay: 0.75 + i * 0.08 }}
          />
        </g>
      ))}

      {/* Scan band travelling through the letters */}
      <g clipPath={`url(#${clip})`} style={{ mixBlendMode: 'screen' }}>
        <rect x="0" y="0" width="964" height="38" fill={`url(#${scan})`} opacity="0.85">
          {!reduce && <animate attributeName="y" values="-40;210;-40" dur="7s" repeatCount="indefinite" />}
        </rect>
      </g>

      {/* Floor reflection */}
      <g mask={`url(#${fade}-m)`} transform="translate(0 412) scale(1 -1)" opacity="0.55">
        {GLYPHS.map((d) => (
          <path key={d} d={d} fill={`url(#${fill})`} />
        ))}
      </g>
    </svg>
  );
}
