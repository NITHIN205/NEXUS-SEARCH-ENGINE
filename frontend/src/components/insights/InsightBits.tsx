import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { ExternalLink, LoaderCircle } from 'lucide-react';
import type { DocumentSummary } from '../../types/api';
import { openDocument } from '../../services/documentService';
import type { SourceRef } from '../../services/insightsService';
import { HudFrame } from '../ui/HudFrame';

/* ------------------------------------------------------------------ shared bits */

export function DocPicker({ docs, selected, onChange, label }: { docs: DocumentSummary[]; selected: number[]; onChange: (ids: number[]) => void; label: string }) {
  return (
    <div>
      <p className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">{label}</p>
      <div className="mt-2 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto scrollbar-thin">
        {docs.map((d) => {
          const on = selected.includes(d.id);
          return (
            <button
              key={d.id}
              type="button"
              onClick={() => onChange(on ? selected.filter((x) => x !== d.id) : [...selected, d.id])}
              aria-pressed={on}
              className={`border px-2 py-1 text-xs transition-colors ${on ? 'border-cyan/60 bg-cyan/10 text-ink' : 'border-line/70 text-ink-2 hover:border-line-strong'}`}
            >
              {d.title}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function SourceLink({ source, prefix }: { source: SourceRef; prefix?: string }) {
  return (
    <button
      type="button"
      onClick={() => void openDocument(source.documentId, source.page ?? undefined).catch(() => undefined)}
      className="result-action !w-auto max-w-full !px-3 whitespace-nowrap"
      title={source.filename}
      data-testid="insight-source"
    >
      <ExternalLink className="h-3 w-3" aria-hidden />
      {prefix}
      {source.title}
      {source.page != null ? ` · p. ${source.page}` : ''}
    </button>
  );
}

export function Refs({ ids, sources }: { ids: number[]; sources: SourceRef[] }) {
  return (
    <span className="mt-1.5 flex flex-wrap gap-1.5">
      {ids.map((n) => sources[n - 1]).filter(Boolean).map((s) => <SourceLink key={s.n} source={s} />)}
    </span>
  );
}

export function Busy({ text }: { text: string }) {
  return (
    <p className="mt-6 flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.16em] text-cyan/80">
      <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> {text}
    </p>
  );
}

export function Panel({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }} className="mt-6" data-testid={testId}>
      <HudFrame className="panel border-cyan/20 p-5 md:p-6">{children}</HudFrame>
    </motion.div>
  );
}

