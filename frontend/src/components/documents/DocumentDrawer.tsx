import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Download, LoaderCircle, X } from 'lucide-react';
import type { DocumentDetail } from '../../types/api';
import { downloadUrl, getDocument, openDocument } from '../../services/documentService';
import { vaultState } from '../../services/vault';
import { isAbortError } from '../../services/api';
import { formatBytes, formatDateTime, formatNumber } from '../../utils/format';
import { ErrorNotice } from '../ui/ErrorNotice';
import { StatusPill } from '../ui/StatusPill';

interface Props {
  documentId: number | null;
  onClose: () => void;
}

/** Slide-in panel with a document's metadata, top index terms and extracted text preview. */
export function DocumentDrawer({ documentId, onClose }: Props) {
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (documentId == null) return;
    const ctrl = new AbortController();
    setDetail(null);
    setError(null);
    getDocument(documentId, ctrl.signal)
      .then(setDetail)
      .catch((err) => {
        if (!isAbortError(err)) setError(err);
      });
    return () => ctrl.abort();
  }, [documentId, attempt]);

  useEffect(() => {
    if (documentId == null) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [documentId, onClose]);

  const maxTf = detail?.topTerms[0]?.frequency ?? 1;

  // Portal to <body> so page-level transforms never re-anchor the fixed drawer.
  return createPortal(
    <AnimatePresence>
      {documentId != null && (
        <>
          <motion.div
            key="scrim"
            className="fixed inset-0 z-40 bg-void/70 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.aside
            key="drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Document details"
            data-testid="document-drawer"
            className="glass fixed inset-y-0 right-0 z-50 flex w-full max-w-xl flex-col border-y-0 border-r-0"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 260, damping: 32 }}
          >
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <p className="label">Document #{documentId}</p>
              <button onClick={onClose} className="text-ink-3 hover:text-ink" aria-label="Close details">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-6 scrollbar-thin">
              {error != null ? (
                <ErrorNotice error={error} compact onRetry={() => setAttempt((a) => a + 1)} />
              ) : !detail ? (
                <div className="flex items-center gap-3 font-mono text-xs text-ink-3">
                  <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> Loading document…
                </div>
              ) : (
                <div className="space-y-8">
                  <div>
                    <StatusPill status={detail.document.status} />
                    <h2 className="mt-3 font-display text-2xl font-light leading-tight text-ink">{detail.document.title}</h2>
                    <p className="mt-1 font-mono text-xs text-ink-3">{detail.document.originalFilename}</p>
                    {detail.document.errorMessage && <p className="mt-3 text-sm text-[#ff8aa0]">{detail.document.errorMessage}</p>}
                  </div>

                  <dl className="grid grid-cols-2 gap-px bg-line">
                    {[
                      ['Type', detail.document.fileType],
                      ['Size', formatBytes(detail.document.fileSize)],
                      ['Tokens', formatNumber(detail.document.tokenCount)],
                      ['Unique terms', formatNumber(detail.document.uniqueTerms)],
                      ['Uploaded', formatDateTime(detail.document.uploadedAt)],
                      ['Indexed', formatDateTime(detail.document.indexedAt)],
                      ['In live index', detail.inIndex ? 'Yes' : 'No'],
                      ['Characters', formatNumber(detail.contentLength)],
                    ].map(([k, v]) => (
                      <div key={k} className="bg-abyss px-4 py-3">
                        <dt className="label !text-[10px]">{k}</dt>
                        <dd className="mt-1 font-mono text-sm text-ink">{v}</dd>
                      </div>
                    ))}
                  </dl>

                  {Object.keys(detail.metadata).length > 0 && (
                    <section>
                      <h3 className="label">Extracted metadata</h3>
                      <dl className="mt-3 divide-y divide-line border-y border-line">
                        {Object.entries(detail.metadata).map(([k, v]) => (
                          <div key={k} className="flex gap-4 py-2 text-sm">
                            <dt className="w-32 shrink-0 font-mono text-xs text-ink-3">{k}</dt>
                            <dd className="min-w-0 break-words text-ink-2">{v}</dd>
                          </div>
                        ))}
                      </dl>
                    </section>
                  )}

                  {detail.topTerms.length > 0 && (
                    <section>
                      <h3 className="label">Top index terms (stemmed)</h3>
                      <ul className="mt-3 space-y-1.5">
                        {detail.topTerms.map((t) => (
                          <li key={t.term} className="grid grid-cols-[7rem_1fr_3rem] items-center gap-3 font-mono text-xs">
                            <span className="truncate text-ink-2">{t.term}</span>
                            <span className="h-1 bg-line">
                              <span className="block h-1 bg-cyan-dim" style={{ width: `${(t.frequency / maxTf) * 100}%` }} />
                            </span>
                            <span className="text-right text-ink-3">{t.frequency}</span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                  <section>
                    <h3 className="label">Extracted text</h3>
                    <pre className="mt-3 max-h-80 overflow-y-auto whitespace-pre-wrap border border-line bg-void/60 p-4 font-mono text-[11.5px] leading-relaxed text-ink-2 scrollbar-thin">
                      {detail.contentPreview || 'No text was extracted.'}
                    </pre>
                  </section>

                  <div className="flex flex-wrap items-center gap-3 border-t border-line pt-6">
                    <a className="btn" href={downloadUrl(detail.document.id)} download onClick={(e) => {
                      if (vaultState().workspaceId != null) {
                        e.preventDefault();
                        void openDocument(detail.document.id, null, 'download').catch(() => undefined);
                      }
                    }}>
                      <Download className="h-3.5 w-3.5" aria-hidden /> Original file
                    </a>
                    <span className="truncate font-mono text-[10px] text-ink-3" title={detail.checksum}>
                      sha256 {detail.checksum.slice(0, 16)}…
                    </span>
                  </div>
                </div>
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>,
    document.body,
  );
}
