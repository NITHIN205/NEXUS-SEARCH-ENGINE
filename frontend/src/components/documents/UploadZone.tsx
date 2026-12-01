import { useCallback, useRef, useState, type DragEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CircleCheck, CircleX, CloudUpload, LoaderCircle, X } from 'lucide-react';
import { MAX_UPLOAD_BYTES, uploadDocument, validateFile } from '../../services/documentService';
import { describeError } from '../../services/api';
import { formatBytes, formatNumber } from '../../utils/format';
import { STAGES, failedStageFor, stageStates, type UploadState } from './pipeline';
import { IngestionDiagram } from './IngestionDiagram';

interface UploadItem {
  id: string;
  file: File;
  state: UploadState;
  progress: number;
  message: string | null;
  failedStage: number | null;
  documentId?: number;
  tokens?: number;
  terms?: number;
}

const CONCURRENCY = 2;

/** Ingestion portal: drag-and-drop / picker, real byte progress, server outcome per pipeline stage. */
export function UploadZone({ onUploaded }: { onUploaded: () => void }) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const active = useRef(0);
  const queue = useRef<UploadItem[]>([]);

  const patch = useCallback((id: string, changes: Partial<UploadItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...changes } : it)));
  }, []);

  const pump = useCallback(() => {
    while (active.current < CONCURRENCY && queue.current.length > 0) {
      const item = queue.current.shift()!;
      active.current++;
      patch(item.id, { state: 'uploading', progress: 0 });
      uploadDocument(item.file, (fraction) => {
        patch(item.id, fraction >= 1 ? { progress: 1, state: 'processing' } : { progress: fraction });
      })
        .then((res) => {
          const doc = res.results[0]?.document;
          patch(item.id, {
            state: 'done',
            progress: 1,
            documentId: doc?.id,
            tokens: doc?.tokenCount,
            terms: doc?.uniqueTerms,
            message: doc ? `Document #${doc.id} is searchable` : 'Indexed',
          });
        })
        .catch((err) => patch(item.id, { state: 'error', message: describeError(err), failedStage: failedStageFor(err) }))
        .finally(() => {
          active.current--;
          onUploaded();
          pump();
        });
    }
  }, [onUploaded, patch]);

  const addFiles = useCallback(
    (files: FileList | File[]) => {
      const next: UploadItem[] = Array.from(files).map((file): UploadItem => {
        const problem = validateFile(file);
        return {
          id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 8)}`,
          file,
          state: problem ? 'error' : 'queued',
          progress: 0,
          message: problem,
          failedStage: problem ? 0 : null,
        };
      });
      setItems((prev) => [...next, ...prev].slice(0, 40));
      queue.current.push(...next.filter((n) => n.state === 'queued'));
      pump();
    },
    [pump],
  );

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  };

  const busy = items.some((i) => i.state === 'uploading' || i.state === 'processing' || i.state === 'queued');
  const stageLoad = STAGES.map((_, s) => items.filter((it) => stageStates(it.state, it.failedStage)[s] === 'active').length);

  return (
    <section aria-label="Upload documents" className="grid gap-6 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
      {/* Portal */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`panel relative flex min-h-[340px] flex-col items-center justify-center gap-5 overflow-hidden px-6 py-10 text-center transition-shadow duration-500 ${
          dragging ? 'shadow-[0_0_0_1px_rgba(0,229,255,0.7),0_0_80px_-10px_rgba(0,229,255,0.5)]' : ''
        }`}
        data-testid="upload-portal"
      >
        <div className="grid-floor pointer-events-none absolute inset-0 opacity-70" aria-hidden />
        <div className="pointer-events-none relative h-40 w-40" aria-hidden>
          <span className={`absolute inset-0 rounded-full border border-dashed ${dragging ? 'border-cyan' : 'border-cyan/30'} animate-spin-slow`} />
          <span className="absolute inset-4 animate-spin-reverse rounded-full border border-ultra/40 [border-top-color:transparent]" />
          <span className="absolute inset-9 rounded-full border border-cyan/20" />
          <span
            className={`absolute inset-12 rounded-full transition-all duration-500 ${dragging ? 'scale-125 bg-cyan/30' : 'bg-cyan/10'}`}
            style={{ boxShadow: '0 0 60px rgba(0,229,255,0.35)' }}
          />
          <motion.span
            className="absolute inset-0 flex items-center justify-center"
            animate={dragging ? { y: [0, -6, 0] } : { y: 0 }}
            transition={dragging ? { repeat: Infinity, duration: 1.2 } : { duration: 0.3 }}
          >
            <CloudUpload className={`h-9 w-9 ${dragging ? 'text-ice' : 'text-cyan'}`} />
          </motion.span>
        </div>
        <div className="relative">
          <p className="font-display text-xl font-light text-ink">{dragging ? 'Release to ingest' : 'Drop documents into the core'}</p>
          <p className="mt-2 font-mono text-[11px] uppercase tracking-[0.18em] text-ink-3">
            TXT · PDF · DOCX — up to {formatBytes(MAX_UPLOAD_BYTES)} each
          </p>
        </div>
        <button type="button" className="btn btn-primary relative" onClick={() => inputRef.current?.click()} data-testid="upload-button">
          Select files
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".txt,.pdf,.docx,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          className="sr-only"
          data-testid="upload-input"
          onChange={(e) => {
            if (e.target.files?.length) addFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {/* Pipeline + queue */}
      <div className="flex min-w-0 flex-col gap-4">
        <IngestionDiagram load={stageLoad} />
        <AnimatePresence initial={false}>
          {items.length > 0 && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
              <div className="mb-2 flex items-center justify-between">
                <p className="label">Ingestion queue</p>
                {!busy && (
                  <button className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink-3 hover:text-ink" onClick={() => setItems([])}>
                    Clear
                  </button>
                )}
              </div>
              <ul className="panel max-h-[420px] divide-y divide-line overflow-y-auto scrollbar-thin" data-testid="upload-queue">
                {items.map((item) => (
                  <UploadRow key={item.id} item={item} onDismiss={() => setItems((p) => p.filter((i) => i.id !== item.id))} />
                ))}
              </ul>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}

function UploadRow({ item, onDismiss }: { item: UploadItem; onDismiss: () => void }) {
  const states = stageStates(item.state, item.failedStage);
  const label: Record<UploadState, string> = {
    queued: 'Queued',
    uploading: `Uploading ${Math.round(item.progress * 100)}%`,
    processing: 'Server indexing',
    done: 'Searchable',
    error: `Failed · ${STAGES[item.failedStage ?? 0]}`,
  };
  const color = item.state === 'error' ? 'text-[#ff8aa0]' : item.state === 'done' ? 'text-cyan' : 'text-ink-2';
  const metrics: (string | null)[] = [
    formatBytes(item.file.size),
    null,
    null,
    item.tokens != null ? `${formatNumber(item.tokens)} tokens` : null,
    item.terms != null ? `${formatNumber(item.terms)} terms` : null,
    item.documentId != null ? `#${item.documentId}` : null,
  ];

  return (
    <motion.li layout className="px-4 py-3.5" data-state={item.state}>
      <div className="flex items-center gap-3">
        {item.state === 'done' ? (
          <CircleCheck className="h-4 w-4 shrink-0 text-cyan" aria-hidden />
        ) : item.state === 'error' ? (
          <CircleX className="h-4 w-4 shrink-0 text-signal" aria-hidden />
        ) : (
          <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-ink-3" aria-hidden />
        )}
        <span className="min-w-0 flex-1 truncate text-sm text-ink">{item.file.name}</span>
        <span className={`text-right font-mono text-[10.5px] uppercase tracking-[0.12em] ${color}`}>{label[item.state]}</span>
        {(item.state === 'done' || item.state === 'error') && (
          <button onClick={onDismiss} aria-label={`Dismiss ${item.file.name}`} className="text-ink-3 hover:text-ink">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Per-document pipeline track */}
      <ol className="mt-3 grid grid-cols-6 gap-1" aria-label={`Pipeline for ${item.file.name}`}>
        {STAGES.map((stage, i) => {
          const s = states[i];
          return (
            <li key={stage} className="min-w-0" title={stage} data-stage={s}>
              <div className="relative h-1 overflow-hidden bg-line">
                {s === 'done' && <span className="absolute inset-0 bg-cyan shadow-[0_0_8px_rgba(0,229,255,0.8)]" />}
                {s === 'failed' && <span className="absolute inset-0 bg-signal" />}
                {s === 'active' && i === 0 && (
                  <span className="absolute inset-y-0 left-0 bg-cyan transition-[width] duration-200" style={{ width: `${Math.max(4, item.progress * 100)}%` }} />
                )}
                {s === 'active' && i > 0 && <span className="conduit absolute inset-0" />}
              </div>
              <p className={`mt-1.5 truncate font-mono text-[9px] uppercase tracking-[0.1em] ${s === 'idle' ? 'text-ink-3/60' : s === 'failed' ? 'text-[#ff8aa0]' : 'text-ink-2'}`}>
                {stage}
              </p>
              {metrics[i] && s === 'done' && <p className="truncate font-mono text-[9.5px] text-ink">{metrics[i]}</p>}
            </li>
          );
        })}
      </ol>
      {item.state === 'error' && item.message && <p className="mt-2 text-xs text-[#ff8aa0]">{item.message}</p>}
    </motion.li>
  );
}
