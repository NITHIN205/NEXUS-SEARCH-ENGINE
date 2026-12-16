import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CircleCheck, CircleX, CloudUpload, Copy, LoaderCircle, WifiOff, X } from 'lucide-react';
import { MAX_UPLOAD_BYTES, findExisting, uploadDocument, validateFile } from '../../services/documentService';
import { describeError } from '../../services/api';
import { useHealth } from '../../hooks/useHealth';
import { formatBytes, formatNumber } from '../../utils/format';
import { STAGES, failedStageFor, stageStates, type UploadState } from './pipeline';
import { IngestionDiagram } from './IngestionDiagram';
import { useReadAloud } from '../../hooks/useReadAloud';
import { addDeviceFiles, deleteDeviceDoc, useDeviceDocs } from '../../services/deviceDocs';

/** Camera shots all arrive as "image.jpg"; give each a readable, unique name before upload. */
function cameraFiles(list: FileList): File[] {
  const ext: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '-');
  return Array.from(list).map((f, i) => {
    const e = ext[f.type];
    if (!e) return f; // other formats (e.g. HEIC) keep their name and get the normal format check
    return new File([f], `Scan ${stamp}${list.length > 1 ? ` ${i + 1}` : ''}.${e}`, { type: f.type, lastModified: f.lastModified });
  });
}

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
  /** Server note, e.g. duplicate skipped or scanned PDF being read with OCR. */
  note?: string | null;
  /** Scanned PDF: indexed after OCR finishes on the server. */
  ocrPending?: boolean;
  /** Same content was already uploaded; nothing new was stored. */
  duplicate?: boolean;
}

/** A file the user tried to upload again. */
interface DuplicateNotice {
  name: string;
  existing: string | null;
}

const fileKey = (f: File) => `${f.name}|${f.size}|${f.lastModified}`;

const CONCURRENCY = 2;

/** Ingestion terminal: drag-and-drop / picker, real byte progress, server outcome per pipeline stage. */
export function UploadZone({ onUploaded }: { onUploaded: () => void }) {
  const { health, connection } = useHealth();
  const serverDown = connection === 'offline';
  const [netOnline, setNetOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const up = () => setNetOnline(true);
    const down = () => setNetOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  /** No internet or no NEXUS server: files are read on this device and uploaded later. */
  const offline = !netOnline || serverDown;
  const deviceDocs = useDeviceDocs();
  const [offlineSince, setOfflineSince] = useState<string | null>(null);
  const offlineAdded = offlineSince ? (deviceDocs ?? []).filter((d) => d.addedAt >= offlineSince) : [];
  const [items, setItems] = useState<UploadItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const active = useRef(0);
  const queue = useRef<UploadItem[]>([]);
  const [waiting, setWaiting] = useState(0);
  const refreshTimer = useRef<number | null>(null);
  const lastRefresh = useRef(0);
  const [duplicates, setDuplicates] = useState<DuplicateNotice[]>([]);
  const inFlight = useRef(new Set<string>());
  const reportDuplicate = useCallback((notice: DuplicateNotice) => {
    setDuplicates((prev) => (prev.some((d) => d.name === notice.name) ? prev : [...prev, notice]));
  }, []);

  // During bulk uploads (up to 1,000 files) refresh the document list at most every few seconds.
  const refreshSoon = useCallback(() => {
    const now = Date.now();
    if (queue.current.length === 0 || now - lastRefresh.current > 4000) {
      lastRefresh.current = now;
      onUploaded();
      return;
    }
    if (refreshTimer.current == null) {
      refreshTimer.current = window.setTimeout(() => {
        refreshTimer.current = null;
        lastRefresh.current = Date.now();
        onUploaded();
      }, 4000);
    }
  }, [onUploaded]);

  const patch = useCallback((id: string, changes: Partial<UploadItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...changes } : it)));
  }, []);

  const pump = useCallback(() => {
    while (active.current < CONCURRENCY && queue.current.length > 0) {
      const item = queue.current.shift()!;
      active.current++;
      patch(item.id, { state: 'uploading', progress: 0 });
      // Duplicate? Check the file's fingerprint first so an existing file is never sent again.
      findExisting(item.file)
        .then((existing) => {
          if (existing) {
            return {
              uploaded: 0,
              failed: 0,
              results: [{
                fileName: item.file.name,
                success: true,
                document: existing,
                error: null,
                duplicate: true,
                note: `This file already exists as "${existing.originalFilename}" (document #${existing.id}). Please upload a new file.`,
              }],
            };
          }
          return uploadDocument(item.file, (fraction) => {
            patch(item.id, fraction >= 1 ? { progress: 1, state: 'processing' } : { progress: fraction });
          });
        })
        .then((res) => {
          const doc = res.results[0]?.document;
          const note = res.results[0]?.note;
          const isDuplicate = res.results[0]?.duplicate || /^(already indexed as document|this file already exists)/i.test(note ?? '');
          if (isDuplicate) {
            patch(item.id, {
              state: 'done',
              progress: 1,
              duplicate: true,
              documentId: doc?.id,
              message: null,
              note: note && /^this file already exists/i.test(note) ? note : 'This file already exists. Please upload a new file.',
            });
            reportDuplicate({ name: item.file.name, existing: doc ? `${doc.originalFilename} (document #${doc.id})` : null });
            return;
          }
          patch(item.id, {
            state: 'done',
            progress: 1,
            documentId: doc?.id,
            tokens: doc?.tokenCount,
            terms: doc?.uniqueTerms,
            message: doc ? `Document #${doc.id} is searchable` : 'Indexed',
            note: note ?? null,
            ocrPending: doc?.status === 'INDEXING',
          });
        })
        .catch((err) => patch(item.id, { state: 'error', message: describeError(err), failedStage: failedStageFor(err) }))
        .finally(() => {
          inFlight.current.delete(fileKey(item.file));
          active.current--;
          setWaiting(queue.current.length);
          refreshSoon();
          pump();
        });
    }
    setWaiting(queue.current.length);
  }, [refreshSoon, patch, reportDuplicate]);

  const addFiles = useCallback(
    (files: FileList | File[]) => {
      // No internet or NEXUS server: read the files on this device instead (they upload when back online).
      if (!navigator.onLine || serverDown) {
        setOfflineSince((s) => s ?? new Date(Date.now() - 1000).toISOString());
        void addDeviceFiles(files);
        return;
      }
      const next: UploadItem[] = Array.from(files).map((file): UploadItem => {
        const problem = validateFile(file);
        // Same file dropped again while the first copy is still uploading.
        if (!problem && inFlight.current.has(fileKey(file))) {
          reportDuplicate({ name: file.name, existing: null });
          return {
            id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 8)}`,
            file,
            state: 'done',
            progress: 1,
            message: null,
            failedStage: null,
            duplicate: true,
            note: 'This file is already being uploaded. Please upload a new file.',
          };
        }
        if (!problem) inFlight.current.add(fileKey(file));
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
    [pump, reportDuplicate, serverDown],
  );

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  };

  const busy = waiting > 0 || items.some((i) => i.state === 'uploading' || i.state === 'processing' || i.state === 'queued');
  const stageLoad = STAGES.map((_, s) => items.filter((it) => stageStates(it.state, it.failedStage)[s] === 'active').length);

  return (
    <section aria-label="Upload documents" className="grid gap-6 xl:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]">
      {/* Terminal */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`panel hud-corners relative flex min-h-[330px] flex-col overflow-hidden transition-[border-color,box-shadow] duration-300 ${
          dragging ? 'border-cyan/70 shadow-[0_0_60px_-20px_rgba(0,217,245,0.45)]' : 'border-cyan/20'
        }`}
        data-testid="upload-portal"
      >
        <div className="flex items-center justify-between border-b border-line/70 px-4 py-2.5 font-mono text-[9px] uppercase tracking-[0.18em]">
          <span className="text-ink-2">Ingestion terminal</span>
          <span className="flex items-center gap-1.5 text-ink-3">
            <span className={`h-1 w-1 rounded-full ${!offline && health?.index === 'READY' ? 'bg-cyan' : 'bg-amber'}`} />
            {offline ? 'Offline library · ready' : health?.index ?? 'Linking'}
          </span>
        </div>

        <div className="relative flex flex-1 flex-col items-center justify-center gap-5 px-6 py-8 text-center">
          <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
            <div className="absolute inset-x-0 top-0 h-px animate-scan bg-gradient-to-r from-transparent via-cyan/30 to-transparent" />
          </div>

          <div className="relative flex h-24 w-24 items-center justify-center">
            <span className={`absolute inset-0 border border-dashed ${dragging ? 'border-cyan' : 'border-cyan/25'}`} />
            <span className="absolute inset-2 border border-line/60" />
            <span className="conduit absolute inset-x-0 top-0 h-px opacity-40" />
            <motion.span
              className="absolute inset-2 overflow-hidden"
              aria-hidden
            >
              <span className="absolute inset-x-0 top-0 h-px animate-scan-y bg-cyan/70" />
            </motion.span>
            <CloudUpload className={`relative h-7 w-7 ${dragging ? 'text-ink' : 'text-cyan'}`} aria-hidden />
          </div>

          <div className="relative">
            <p className="font-display text-lg font-light text-ink">{dragging ? 'Release to ingest' : 'Drop documents into the index'}</p>
            <p className="mt-2 font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">
              TXT · PDF · DOCX · PNG · JPG · WEBP (read with OCR) — up to {formatBytes(MAX_UPLOAD_BYTES)} each
            </p>
          </div>

          <div className="relative flex flex-wrap items-center justify-center gap-2">
            <button type="button" className="btn btn-primary relative" onClick={() => inputRef.current?.click()} data-testid="upload-button">
              Select files
            </button>
            {/* Phones open the camera: photograph a page, receipt or notes and its text becomes searchable. */}
            <button type="button" className="btn relative" onClick={() => cameraRef.current?.click()} data-testid="camera-button">
              Scan with camera
            </button>
          </div>

          {offline ? (
            <p className="relative flex max-w-sm items-start gap-2 border border-amber/40 bg-amber/[0.06] px-3 py-2 text-left text-[12.5px] leading-snug text-ink-2" data-testid="upload-offline-note">
              <WifiOff className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber" aria-hidden />
              You are offline. Files are uploaded to the offline library on this device: text extracted, indexed and searchable right away. They are copied to the online server automatically when you reconnect.
            </p>
          ) : (
            <p className="relative font-mono text-[8.5px] uppercase tracking-[0.14em] text-ink-3/80">
              Document → text extraction → tokenization → inverted index
            </p>
          )}

          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".txt,.pdf,.docx,.png,.jpg,.jpeg,.webp,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/png,image/jpeg,image/webp"
            className="sr-only"
            data-testid="upload-input"
            onChange={(e) => {
              if (e.target.files?.length) addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            data-testid="camera-input"
            onChange={(e) => {
              if (e.target.files?.length) addFiles(cameraFiles(e.target.files));
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {/* Pipeline + queue */}
      <div className="flex min-w-0 flex-col gap-4">
        <IngestionDiagram load={stageLoad} />
        {offlineAdded.length > 0 && (
          <div data-testid="offline-upload-queue">
            <p className="label mb-2 !text-[9px]">Uploaded offline · offline library on this device</p>
            <ul className="panel divide-y divide-line/70">
              {offlineAdded.map((d) => (
                <li key={d.id} className="flex items-start gap-3 px-4 py-3">
                  {d.status === 'reading' ? (
                    <LoaderCircle className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-cyan" aria-hidden />
                  ) : d.status === 'failed' ? (
                    <CircleX className="mt-0.5 h-4 w-4 shrink-0 text-signal" aria-hidden />
                  ) : (
                    <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-cyan" aria-hidden />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13.5px] text-ink">{d.filename}</p>
                    <p className={`text-xs ${d.status === 'failed' ? 'text-[#ff8aa0]' : 'text-ink-2'}`}>
                      {d.status === 'reading'
                        ? d.note || 'Uploading to the offline library… reading the text'
                        : d.status === 'failed'
                          ? d.note || 'This file could not be read.'
                          : `Uploaded ✓ · text extracted (${d.text.length.toLocaleString()} characters) · indexed · searchable and ready for the AI${d.pending ? ' · copied to the online server automatically when you reconnect' : ''}`}
                    </p>
                  </div>
                  {d.status !== 'reading' && (
                    <button type="button" onClick={() => void deleteDeviceDoc(d.id)} aria-label={`Remove ${d.filename}`} className="text-ink-3 hover:text-ink">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        <AnimatePresence initial={false}>
          {items.length > 0 && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
              <div className="mb-2 flex items-center justify-between">
                <p className="label !text-[9px]">
                  Ingestion queue{waiting > 0 && <span className="text-cyan"> · {waiting.toLocaleString()} more waiting</span>}
                </p>
                {!busy && (
                  <button className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3 hover:text-ink" onClick={() => setItems([])}>
                    Clear
                  </button>
                )}
              </div>
              <ul className="panel max-h-[420px] divide-y divide-line/70 overflow-y-auto scrollbar-thin" data-testid="upload-queue">
                {items.map((item) => (
                  <UploadRow key={item.id} item={item} onDismiss={() => setItems((p) => p.filter((i) => i.id !== item.id))} />
                ))}
              </ul>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <DuplicateDialog notices={duplicates} onClose={() => setDuplicates([])} onPickNew={() => {
        setDuplicates([]);
        inputRef.current?.click();
      }} />
    </section>
  );
}

/** Popup shown when the user uploads a file that is already in the index. */
function DuplicateDialog({ notices, onClose, onPickNew }: { notices: DuplicateNotice[]; onClose: () => void; onPickNew: () => void }) {
  const open = notices.length > 0;
  const closeRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  const one = notices.length === 1;
  const title = one ? 'This file already exists' : `${notices.length} files already exist`;
  const desc = `${one ? 'It is already in the index, so it was not uploaded again.' : 'They are already in the index, so they were not uploaded again.'} Please upload a new file.`;

  // Read the popup aloud, word for word, in the same voice as the AI answers.
  const voice = useReadAloud();
  // Read only the popup's heading and message, ending at "Please upload a new file."
  const message = open ? `${title}. ${desc}` : '';
  const { say, stop: stopVoice, enabled: voiceOn } = voice;
  useEffect(() => {
    if (!message) {
      stopVoice();
      return;
    }
    if (!voiceOn) return;
    const t = window.setTimeout(() => void say(message), 250); // let a batch of duplicates collect first
    return () => window.clearTimeout(t);
  }, [message, voiceOn, say, stopVoice]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-void/70 px-4 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="dup-title"
            aria-describedby="dup-desc"
            data-testid="duplicate-dialog"
            className="panel hud-corners w-full max-w-md border-amber/40 p-6 text-left shadow-[0_0_60px_-20px_rgba(255,190,60,0.35)]"
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center border border-amber/40 text-amber">
                <Copy className="h-4 w-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <h2 id="dup-title" className="font-display text-lg font-light text-ink">
                  {title}
                </h2>
                <p id="dup-desc" className="mt-1.5 text-sm text-ink-2">
                  {desc}
                </p>
              </div>
              <button type="button" onClick={onClose} aria-label="Close" className="text-ink-3 hover:text-ink">
                <X className="h-4 w-4" />
              </button>
            </div>
            <ul className="mt-4 max-h-44 space-y-1.5 overflow-y-auto border-t border-line/70 pt-3 scrollbar-thin">
              {notices.map((n) => (
                <li key={n.name} className="text-sm">
                  <span className="text-ink">{n.name}</span>
                  {n.existing && <span className="block font-mono text-[10px] text-ink-3">Already uploaded as {n.existing}</span>}
                </li>
              ))}
            </ul>
            <div className="mt-5 flex justify-end gap-2">
              <button ref={closeRef} type="button" className="btn" onClick={onClose} data-testid="duplicate-ok">
                OK
              </button>
              <button type="button" className="btn btn-primary" onClick={onPickNew}>
                Upload a new file
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function UploadRow({ item, onDismiss }: { item: UploadItem; onDismiss: () => void }) {
  const states = stageStates(item.state, item.failedStage);
  const label: Record<UploadState, string> = {
    queued: 'Queued',
    uploading: `Uploading ${Math.round(item.progress * 100)}%`,
    processing: 'Server indexing',
    done: item.duplicate ? 'Already exists' : item.ocrPending ? 'Reading scan (OCR)' : 'Searchable',
    error: `Failed · ${STAGES[item.failedStage ?? 0]}`,
  };
  const color = item.state === 'error' ? 'text-[#ff8aa0]' : item.duplicate ? 'text-amber' : item.state === 'done' ? 'text-cyan' : 'text-ink-2';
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
        {item.duplicate ? (
          <Copy className="h-4 w-4 shrink-0 text-amber" aria-hidden />
        ) : item.state === 'done' ? (
          <CircleCheck className="h-4 w-4 shrink-0 text-cyan" aria-hidden />
        ) : item.state === 'error' ? (
          <CircleX className="h-4 w-4 shrink-0 text-signal" aria-hidden />
        ) : (
          <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-ink-3" aria-hidden />
        )}
        <span className="min-w-0 flex-1 truncate text-sm text-ink">{item.file.name}</span>
        <span className={`text-right font-mono text-[9.5px] uppercase tracking-[0.12em] ${color}`}>{label[item.state]}</span>
        {(item.state === 'done' || item.state === 'error') && (
          <button onClick={onDismiss} aria-label={`Dismiss ${item.file.name}`} className="text-ink-3 hover:text-ink">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <ol className="mt-3 grid grid-cols-6 gap-1" aria-label={`Pipeline for ${item.file.name}`}>
        {STAGES.map((stage, i) => {
          const s = states[i];
          return (
            <li key={stage} className="min-w-0" title={stage} data-stage={s}>
              <div className="relative h-px overflow-hidden bg-line">
                {s === 'done' && <span className="absolute inset-0 bg-cyan" />}
                {s === 'failed' && <span className="absolute inset-0 bg-signal" />}
                {s === 'active' && i === 0 && (
                  <span className="absolute inset-y-0 left-0 bg-cyan transition-[width] duration-200" style={{ width: `${Math.max(4, item.progress * 100)}%` }} />
                )}
                {s === 'active' && i > 0 && <span className="conduit absolute inset-0" />}
              </div>
              <p className={`mt-1.5 truncate font-mono text-[8.5px] uppercase tracking-[0.08em] ${s === 'idle' ? 'text-ink-3/60' : s === 'failed' ? 'text-[#ff8aa0]' : 'text-ink-2'}`}>
                {stage}
              </p>
              {metrics[i] && s === 'done' && <p className="truncate font-mono text-[9px] text-ink">{metrics[i]}</p>}
            </li>
          );
        })}
      </ol>
      {item.state === 'error' && item.message && <p className="mt-2 text-xs text-[#ff8aa0]">{item.message}</p>}
      {item.state === 'done' && item.note && (
        <p className={`mt-2 text-xs ${item.duplicate ? 'text-amber' : 'text-ink-2'}`} data-testid="upload-note">
          {item.note}
        </p>
      )}
    </motion.li>
  );
}
