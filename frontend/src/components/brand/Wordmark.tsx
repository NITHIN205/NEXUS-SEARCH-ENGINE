import { motion, useReducedMotion } from 'framer-motion';

/**
 * Typographic NEXUS wordmark. Precise geometric letterforms, the X carrying the cyan signal.
 * No oversized graphic effects: one accent, one thin scan, plenty of negative space.
 */
export function Wordmark({ className = '' }: { className?: string }) {
  const reduce = useReducedMotion();
  const letters = ['N', 'E', 'X', 'U', 'S'];

  return (
    <div
      className={`relative flex select-none items-baseline justify-center font-display font-semibold leading-[0.82] tracking-[-0.045em] ${className}`}
      role="img"
      aria-label="NEXUS"
      data-testid="wordmark"
    >
      {letters.map((letter, i) => (
        <motion.span
          key={letter}
          aria-hidden
          initial={reduce ? false : { opacity: 0, y: 18, filter: 'blur(10px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          transition={{ duration: 0.8, delay: 0.08 + i * 0.075, ease: [0.22, 1, 0.36, 1] }}
          className={letter === 'X' ? 'relative text-cyan' : 'text-ink'}
        >
          {letter}
          {letter === 'X' && (
            <motion.span
              aria-hidden
              className="absolute -right-[0.06em] bottom-[0.08em] h-[0.055em] w-[0.3em] bg-signal/90"
              initial={reduce ? false : { scaleX: 0, opacity: 0 }}
              animate={{ scaleX: 1, opacity: 1 }}
              transition={{ duration: 0.5, delay: 1.05, ease: [0.22, 1, 0.36, 1] }}
              style={{ transformOrigin: 'left center' }}
            />
          )}
        </motion.span>
      ))}
    </div>
  );
}
