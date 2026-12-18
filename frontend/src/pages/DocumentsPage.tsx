import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CircleCheck, FolderOpen, Hammer, LoaderCircle, Lock, LogIn, RefreshCw, X } from 'lucide-react';
import type { DocumentSummary, RebuildResponse } from '../types/api';
import { deleteDocument, listDocuments, rebuildIndex } from '../services/documentService';
import { describeError, isAbortError } from '../services/api';
import { useHealth } from '../hooks/useHealth';
import { PageHeader } from '../components/ui/PageHeader';
import { ErrorNotice } from '../components/ui/ErrorNotice';
import { UploadZone } from '../components/documents/UploadZone';
import { DocumentTable } from '../components/documents/DocumentTable';
import { SavedPages } from '../components/pages/SavedPages';
import { DeviceDocuments } from '../components/documents/DeviceDocuments';
import { OfflineLibrary } from '../components/documents/OfflineLibrary';
import { ApiError } from '../services/api';
import { DocumentDrawer } from '../components/documents/DocumentDrawer';
import { formatNumber } from '../utils/format';
import { useVault } from '../services/vault';

type Notice = { kind: 'success' | 'error'; text: string } | null;

export function DocumentsPage() {
  const vault = useVault();
  if (!vault.token) return <SignedOutDocuments />;
  return <MyDocuments />;
}

/** Documents are private to each account, so signed-out visitors are asked to sign in. */
function SignedOutDocuments() {
  return (
    <div className="relative z-10 mx-auto w-full max-w-[1100px] px-4 pb-24 pt-10 md:px-8" data-testid="documents">
      <PageHeader
        eyebrow="Corpus // ingestion"
        title="Documents"
        description="Your documents are private. Only the account that uploads a document can see it, search it or ask NEXUS AI about it."
      />
      <div className="panel mt-10 flex flex-col items-center gap-4 px-6 py-14 text-center" data-testid="documents-signed-out">
        <Lock className="h-7 w-7 text-cyan" aria-hidden />
        <p className="font-display text-lg font-light text-ink">Sign in to see your documents</p>
        <p className="max-w-md text-sm text-ink-2">
          Create a free account or sign in to upload TXT, PDF, DOCX files and photos. Nobody else, signed in or not, can see what you upload.
        </p>
        <a className="btn btn-primary" href="#/vault" data-testid="documents-sign-in">
          <LogIn className="h-3.5 w-3.5" aria-hidden /> Sign in or create account
        </a>
      </div>

      <DeviceDocuments />

      <SavedPages />
    </div>
  );
}

function MyDocuments() {
  const { health, refresh: refreshHealth } = useHealth();
  const [documents, setDocuments] = useState<DocumentSummary[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [openDoc, setOpenDoc] = useState<number | null>(null);
  const [rebuilding, setRebuilding] = useState(false);
  const [confirmRebuild, setConfirmRebuild] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const controller = useRef<AbortController | null>(null);

  const load = useCallback(() => {
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    setLoading(true);
    listDocuments(ctrl.signal)
      .then((docs) => {
        setDocuments(docs);
        setLoadError(null);
      })
      .catch((err) => {
        if (!isAbortError(err)) setLoadError(err);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
  }, []);

  useEffect(() => {
    load();
    return () => controller.current?.abort();
  }, [load]);

  const onUploaded = useCallback(() => {
    load();
    refreshHealth();
  }, [load, refreshHealth]);

  const onDelete = async (id: number) => {
    setDeletingId(id);
    try {
      await deleteDocument(id);
      setDocuments((prev) => prev?.filter((d) => d.id !== id) ?? null);
      setNotice({ kind: 'success', text: `Document #${id} deleted and removed from the index.` });
      if (openDoc === id) setOpenDoc(null);
      refreshHealth();
    } catch (err) {
      setNotice({ kind: 'error', text: describeError(err) });
      load();
    } finally {
      setDeletingId(null);
    }
  };

  const onRebuild = async () => {
    setConfirmRebuild(false);
    setRebuilding(true);
    try {
      const result: RebuildResponse = await rebuildIndex();
      setNotice({
        kind: result.documentsFailed > 0 ? 'error' : 'success',
        text:
          `Index rebuilt in ${formatNumber(result.durationMs)} ms: ${result.documentsIndexed} indexed` +
          (result.documentsFailed ? `, ${result.documentsFailed} failed` : '') +
          ` · ${formatNumber(result.vocabularySize)} terms · ${formatNumber(result.totalPostings)} postings.`,
      });
      load();
      refreshHealth();
    } catch (err) {
      setNotice({ kind: 'error', text: describeError(err) });
    } finally {
      setRebuilding(false);
    }
  };

  const indexed = documents?.filter((d) => d.status === 'INDEXED').length ?? 0;
  const closeDoc = useCallback(() => setOpenDoc(null), []);

  return (
    <div className="relative z-10 mx-auto w-full max-w-[1100px] px-4 pb-24 pt-10 md:px-8" data-testid="documents">
      <PageHeader
        eyebrow="Corpus // ingestion"
        title="Documents"
        description="Upload TXT, PDF and DOCX files, or photos and screenshots (PNG, JPG, WEBP) whose text is read with OCR. Only you can see and search the documents you upload. Text is extracted, normalized, stop-word filtered, Porter-stemmed and written to the inverted index."
        actions={
          <>
            <button className="btn" onClick={load} disabled={loading} data-testid="refresh-documents">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden /> Refresh
            </button>
            {confirmRebuild ? (
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-ink-2">Re-extract all?</span>
                <button className="btn btn-primary" onClick={onRebuild} data-testid="confirm-rebuild">
                  Rebuild
                </button>
                <button className="btn" onClick={() => setConfirmRebuild(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button className="btn" onClick={() => setConfirmRebuild(true)} disabled={rebuilding} data-testid="rebuild-index">
                {rebuilding ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Hammer className="h-3.5 w-3.5" aria-hidden />}
                {rebuilding ? 'Rebuilding…' : 'Rebuild index'}
              </button>
            )}
          </>
        }
      />

      <dl className="mt-8 grid grid-cols-2 divide-x divide-line/70 border-y border-line/70 sm:grid-cols-4">
        {[
          ['Documents stored', documents ? String(documents.length) : '…'],
          ['Searchable', documents ? `${indexed} / ${documents.length}` : '…'],
          ['Index state', health?.index ?? '…'],
          ['Backend', health?.database === 'UP' ? 'Online' : health ? 'Degraded' : '…'],
        ].map(([label, value]) => (
          <div key={label} className="px-4 py-3.5">
            <dt className="font-mono text-[9px] uppercase tracking-[0.16em] text-ink-3">{label}</dt>
            <dd className="mt-1.5 font-mono text-[12px] text-ink">{value}</dd>
          </div>
        ))}
      </dl>

      <AnimatePresence>
        {notice && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            role="status"
            data-testid="documents-notice"
            className={`panel mt-8 flex items-start gap-3 px-4 py-3 text-sm ${
              notice.kind === 'success' ? 'text-ink' : 'border-signal/40 text-[#ff8aa0]'
            }`}
          >
            {notice.kind === 'success' && <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-cyan" aria-hidden />}
            <span className="flex-1">{notice.text}</span>
            <button onClick={() => setNotice(null)} aria-label="Dismiss" className="text-ink-3 hover:text-ink">
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="mt-10">
        <UploadZone onUploaded={onUploaded} />
      </div>

      <div className="mt-14 flex items-end justify-between">
        <h2 className="label">
          Index registry {documents && `· ${documents.length} documents · ${indexed} searchable`}
        </h2>
      </div>

      <div className="mt-4">
        {loadError != null && documents == null && (!navigator.onLine || (loadError instanceof ApiError && loadError.isNetworkError)) ? (
          <OfflineLibrary onRetry={load} />
        ) : loadError != null && documents == null ? (
          <ErrorNotice error={loadError} onRetry={load} />
        ) : documents == null ? (
          <div className="panel flex items-center gap-3 p-6 font-mono text-xs text-ink-3">
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> Loading documents…
          </div>
        ) : documents.length === 0 ? (
          <div className="panel flex flex-col items-center gap-3 px-6 py-14 text-center" data-testid="documents-empty">
            <FolderOpen className="h-7 w-7 text-ink-3" aria-hidden />
            <p className="font-display text-lg font-light text-ink">The index is empty</p>
            <p className="max-w-md text-sm text-ink-2">Upload a document above and it becomes searchable as soon as it is indexed.</p>
          </div>
        ) : (
          <>
            {loadError != null && <ErrorNotice error={loadError} compact onRetry={load} />}
            <DocumentTable documents={documents} deletingId={deletingId} onView={setOpenDoc} onDelete={onDelete} />
          </>
        )}
      </div>

      <DeviceDocuments />

      <SavedPages />

      <DocumentDrawer documentId={openDoc} onClose={closeDoc} />
    </div>
  );
}
