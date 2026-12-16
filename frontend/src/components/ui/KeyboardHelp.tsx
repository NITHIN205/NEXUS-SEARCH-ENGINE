import { AnimatePresence, motion } from 'framer-motion';
import { Keyboard, X } from 'lucide-react';
import { SHORTCUTS } from '../../hooks/useKeyboardShortcuts';

/** The "?" overlay listing every keyboard shortcut. */
export function KeyboardHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 px-4 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onPointerDown={(e) => e.target === e.currentTarget && onClose()}
          data-testid="keyboard-help"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Keyboard shortcuts"
            initial={{ y: 12, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 8, opacity: 0 }}
            className="glass w-full max-w-md border-cyan/30 !bg-[#080b0f]/95 p-6"
          >
            <div className="mb-4 flex items-center justify-between">
              <p className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-cyan">
                <Keyboard className="h-4 w-4" aria-hidden /> Keyboard shortcuts
              </p>
              <button type="button" onClick={onClose} className="p-1 text-ink-3 hover:text-ink" aria-label="Close shortcuts">
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            <ul className="space-y-2.5">
              {SHORTCUTS.map(([keys, what]) => (
                <li key={what} className="flex items-center justify-between gap-4 text-sm text-ink-2">
                  <span>{what}</span>
                  <span className="flex shrink-0 gap-1">
                    {keys.map((k) => (
                      <kbd key={k} className="min-w-7 border border-line-strong bg-abyss px-1.5 py-0.5 text-center font-mono text-[11px] text-ink">
                        {k}
                      </kbd>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
