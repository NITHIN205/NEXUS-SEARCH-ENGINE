import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Eye, FileText, LoaderCircle, Trash2 } from 'lucide-react';
import type { DocumentSummary } from '../../types/api';
import { formatBytes, formatDateTime, formatNumber } from '../../utils/format';
import { StatusPill } from '../ui/StatusPill';

interface Props {
  documents: DocumentSummary[];
  deletingId: number | null;
  onView: (id: number) => void;
  onDelete: (id: number) => void;
}

/** Document listing. Deletion uses an inline two-step confirmation (no blocking browser dialogs). */
export function DocumentTable({ documents, deletingId, onView, onDelete }: Props) {
  const [confirmId, setConfirmId] = useState<number | null>(null);

  return (
    <div className="overflow-x-auto border-y border-line/70 scrollbar-thin">
      <table className="w-full min-w-[820px] border-collapse text-left" data-testid="document-table">
        <thead>
          <tr className="border-b border-line">
            {['Document', 'Type', 'Size', 'Uploaded', 'Index', 'Status', ''].map((h, i) => (
              <th key={i} scope="col" className={`label !text-[10px] px-4 py-3 font-normal ${i === 6 ? 'text-right' : ''}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <AnimatePresence initial={false}>
            {documents.map((doc) => {
              const confirming = confirmId === doc.id;
              const deleting = deletingId === doc.id;
              return (
                <motion.tr
                  key={doc.id}
                  layout
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, x: 24 }}
                  className="group border-b border-line/60 last:border-b-0 hover:bg-cyan/[0.025]"
                  data-testid="document-row"
                >
                  <td className="max-w-[340px] px-4 py-3.5">
                    <button onClick={() => onView(doc.id)} className="flex w-full min-w-0 max-w-[320px] items-center gap-3 text-left">
                      <FileText className="h-4 w-4 shrink-0 text-ink-3 group-hover:text-cyan" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-ink group-hover:text-cyan" title={doc.title}>{doc.title}</span>
                        <span className="block truncate font-mono text-[10.5px] text-ink-3" title={doc.originalFilename}>{doc.originalFilename}</span>
                      </span>
                    </button>
                    {doc.status === 'FAILED' && doc.errorMessage && (
                      <p className="mt-1 pl-7 text-xs text-[#ff8aa0]">{doc.errorMessage}</p>
                    )}
                  </td>
                  <td className="px-4 py-3.5 font-mono text-xs text-ink-2">{doc.fileType}</td>
                  <td className="px-4 py-3.5 font-mono text-xs text-ink-2">{formatBytes(doc.fileSize)}</td>
                  <td className="px-4 py-3.5 font-mono text-xs text-ink-2">{formatDateTime(doc.uploadedAt)}</td>
                  <td className="px-4 py-3.5 font-mono text-xs text-ink-2">
                    {doc.status === 'INDEXED' ? `${formatNumber(doc.tokenCount)} tok · ${formatNumber(doc.uniqueTerms)} terms` : '—'}
                  </td>
                  <td className="px-4 py-3.5">
                    <StatusPill status={doc.status} />
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="flex items-center justify-end gap-2">
                      {confirming ? (
                        <>
                          <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-[#ff8aa0]">Delete?</span>
                          <button
                            className="btn btn-danger !px-2.5 !py-1.5"
                            onClick={() => {
                              setConfirmId(null);
                              onDelete(doc.id);
                            }}
                            data-testid="confirm-delete"
                          >
                            Yes
                          </button>
                          <button className="btn !px-2.5 !py-1.5" onClick={() => setConfirmId(null)}>
                            No
                          </button>
                        </>
                      ) : (
                        <>
                          <button className="btn !px-2.5 !py-1.5" onClick={() => onView(doc.id)} aria-label={`View ${doc.title}`}>
                            <Eye className="h-3.5 w-3.5" aria-hidden />
                          </button>
                          <button
                            className="btn btn-danger !px-2.5 !py-1.5"
                            onClick={() => setConfirmId(doc.id)}
                            disabled={deleting}
                            aria-label={`Delete ${doc.title}`}
                            data-testid="delete-button"
                          >
                            {deleting ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Trash2 className="h-3.5 w-3.5" aria-hidden />}
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </motion.tr>
              );
            })}
          </AnimatePresence>
        </tbody>
      </table>
    </div>
  );
}
