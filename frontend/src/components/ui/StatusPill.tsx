import { TriangleAlert, CircleCheck, LoaderCircle, CircleX } from 'lucide-react';
import type { DocumentStatus } from '../../types/api';

const STYLES: Record<DocumentStatus, { label: string; className: string; Icon: typeof CircleCheck; spin?: boolean }> = {
  INDEXED: { label: 'Indexed', className: 'text-cyan border-cyan/35 bg-cyan/5', Icon: CircleCheck },
  INDEXING: { label: 'Indexing', className: 'text-electric border-electric/40 bg-electric/5', Icon: LoaderCircle, spin: true },
  PENDING: { label: 'Pending', className: 'text-amber border-amber/40 bg-amber/5', Icon: TriangleAlert },
  FAILED: { label: 'Failed', className: 'text-[#ff8aa0] border-signal/45 bg-signal/5', Icon: CircleX },
};

/** Status is always icon + label, never colour alone. */
export function StatusPill({ status }: { status: DocumentStatus }) {
  const { label, className, Icon, spin } = STYLES[status];
  return (
    <span className={`inline-flex items-center gap-1.5 border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.16em] ${className}`}>
      <Icon className={`h-3 w-3 ${spin ? 'animate-spin' : ''}`} aria-hidden />
      {label}
    </span>
  );
}
