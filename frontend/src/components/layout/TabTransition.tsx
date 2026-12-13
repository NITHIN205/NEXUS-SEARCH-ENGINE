import { useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { NexusGlyph } from './BootScreen';

const LABELS: Record<string, string> = {
  search: 'Opening Search',
  '/documents': 'Opening Documents',
  '/insights': 'Opening Insights',
  '/dashboard': 'Opening Dashboard',
  '/vault': 'Opening Vault',
  '/history': 'Opening History',
  '/chat': 'Opening Ask AI',
  '/certify': 'Opening Certify',
};

/** How long the tab-switch sequence stays on screen (the full boot sequence is ~1.7 s). */
const SHOW_MS = 1150;

/** Which top-level tab a route belongs to; moving within Search (new query) is not a tab switch. */
export function tabOf(path: string): string {
  return path === '/' || path === '/search' || path === '/chat' ? 'search' : path;
}

/**
 * A short version of the NEXUS boot sequence, shown whenever the user switches between tabs. It covers
 * the screen completely; `onCoverChange(true)` tells the app to keep the new page hidden (it still loads
 * its data underneath) until the sequence has finished.
 */
export function TabTransition({ tab, onCoverChange }: { tab: string; onCoverChange?: (covering: boolean) => void }) {
  const reduce = useReducedMotion();
  const previous = useRef(tab);
  const [shown, setShown] = useState<string | null>(null);
  const report = useRef(onCoverChange);
  report.current = onCoverChange;

  // Layout effect: the cover is in place before the browser paints the new page even once.
  useLayoutEffect(() => {
    if (previous.current === tab) return;
    previous.current = tab;
    setShown(tab);
    report.current?.(true);
    const t = window.setTimeout(() => {
      setShown(null);
      report.current?.(false);
    }, reduce ? 250 : SHOW_MS);
    return () => window.clearTimeout(t);
  }, [tab, reduce]);

  return (
    <AnimatePresence>
      {shown && (
        <motion.div
          key={`tab-${shown}`}
          className="fixed inset-0 z-[998] flex items-center justify-center"
          initial={{ opacity: 1 }}
          animate={{ opacity: 1 }}
          style={{ backgroundColor: '#000' }}
          exit={{ opacity: 0, transition: { duration: reduce ? 0.1 : 0.45, ease: [0.22, 1, 0.36, 1] } }}
          transition={{ duration: 0.25 }}
          role="status"
          aria-live="polite"
          aria-label={LABELS[shown] ?? 'Opening'}
          data-testid="tab-transition"
        >
          <div className="w-[260px] max-w-[calc(100vw-32px)]">
            <NexusGlyph animated={!reduce} />
            <p className="mt-3 text-center font-display text-[1.05rem] font-bold uppercase tracking-[0.12em] text-white" style={{ textShadow: '0 0 18px rgb(0 217 245 / 0.25)' }} data-testid="tab-transition-label">
              {LABELS[shown] ?? 'Opening'}
            </p>
            <div className="mx-auto mt-4 h-[2px] w-full max-w-[240px] overflow-hidden" style={{ background: '#071a24' }}>
              <motion.div
                className="h-full"
                style={{ background: 'linear-gradient(90deg, #0a7cff 0%, #00d9f5 100%)', boxShadow: '0 0 10px rgb(0 217 245 / 0.7)' }}
                initial={{ width: '8%' }}
                animate={{ width: '100%' }}
                transition={{ duration: reduce ? 0.2 : (SHOW_MS - 150) / 1000, ease: 'easeInOut' }}
              />
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
