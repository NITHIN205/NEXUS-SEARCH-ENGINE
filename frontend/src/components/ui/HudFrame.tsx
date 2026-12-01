import type { ReactNode } from 'react';

interface Props {
  children: ReactNode;
  className?: string;
  /** Corner bracket length in px. */
  size?: number;
  tone?: 'cyan' | 'red';
}

/** Thin corner brackets that frame a panel like a heads-up display. */
export function HudFrame({ children, className = '', size = 12, tone = 'cyan' }: Props) {
  const color = tone === 'red' ? 'border-signal/70' : 'border-cyan/60';
  const corner = `pointer-events-none absolute ${color}`;
  const style = { width: size, height: size };
  return (
    <div className={`relative ${className}`}>
      <span aria-hidden className={`${corner} left-0 top-0 border-l border-t`} style={style} />
      <span aria-hidden className={`${corner} right-0 top-0 border-r border-t`} style={style} />
      <span aria-hidden className={`${corner} bottom-0 left-0 border-b border-l`} style={style} />
      <span aria-hidden className={`${corner} bottom-0 right-0 border-b border-r`} style={style} />
      {children}
    </div>
  );
}
