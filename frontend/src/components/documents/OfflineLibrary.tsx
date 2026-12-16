import { useEffect, useState } from 'react';
import { ChevronDown, FileText, HardDrive, Sparkles } from 'lucide-react';
import { lastSynced, loadOfflineDocs, type OfflineDoc } from '../../services/offlineLibrary';
import { useDeviceDocs } from '../../services/deviceDocs';

interface Row {
  key: string;
  title: string;
  filename: string;
  fileType: string;
  text: string;
  addedOffline: boolean;
  pending: boolean;
}

/** Opens the search page with the AI on this device answering about one document. */
function analyse(row: Row, question?: string) {
  const params = new URLSearchParams({
    q: question || `Summarize the document "${row.title}" and list its key points`,
    doc: row.key,
    algo: 'BM25',
    limit: '10',
  });
  window.location.hash = `#/search?${params.toString()}`;
  window.scrollTo({ top: 0, behavior: 'auto' });
}

/**
 * Offline: the library kept on this device. Every document can be read, searched and analysed by the
 * AI on this device; files added offline upload to the server by themselves when the internet is back.
 */
export function OfflineLibrary({ onRetry }: { onRetry: () => void }) {
  const [docs, setDocs] = useState<OfflineDoc[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [ask, setAsk] = useState('');
  useEffect(() => {
    loadOfflineDocs().then(setDocs, () => setDocs([]));
  }, []);
  const device = useDeviceDocs();
  const synced = lastSynced();

  const rows: Row[] = [
    ...(device ?? [])
      .filter((d) => d.status === 'saved')
      .map((d) => ({ key: `device-${d.id}`, title: d.title, filename: d.filename, fileType: d.fileType, text: d.text, addedOffline: true, pending: d.pending })),
    ...(docs ?? []).map((d) => ({ key: `doc-${d.id}`, title: d.title, filename: d.filename, fileType: d.fileType, text: d.text, addedOffline: false, pending: false })),
  ];
  const pending = rows.filter((r) => r.pending).length;

  return (
    <div data-testid="offline-library">
      <div className="mb-3 flex flex-wrap items-start gap-3 border border-cyan/30 bg-cyan/[0.04] px-4 py-3 text-sm text-ink">
        <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-cyan" aria-hidden />
        <span className="flex-1">
          <span className="font-medium">Offline library · {rows.length} document{rows.length === 1 ? '' : 's'} on this device.</span>{' '}
          <span className="text-ink-2">
            Open any document to read it, or press <span className="text-cyan">Analyse with AI</span> to summarise it or ask questions about it, all without internet.
            {pending > 0 && ` ${pending} file${pending === 1 ? '' : 's'} uploaded offline will also be copied to the online server automatically when you reconnect.`}
            {synced ? ` Library copy from ${new Date(synced).toLocaleString()}.` : ''}
          </span>
        </span>
        <button type="button" onClick={onRetry} className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3 hover:text-cyan">
          Check connection
        </button>
      </div>
      {docs && rows.length === 0 && (
        <p className="px-1 text-sm text-ink-3">No documents on this device yet. Add files above, or open NEXUS once while online to copy your library here.</p>
      )}
      <ul className="divide-y divide-line/40 border-y border-line/40" data-testid="offline-library-list">
        {rows.map((d) => (
          <li key={d.key} className="py-3" data-testid={d.addedOffline ? 'offline-library-added' : undefined}>
            <button type="button" onClick={() => { setOpen((o) => (o === d.key ? null : d.key)); setAsk(''); }} className="flex w-full items-center gap-2 text-left" aria-expanded={open === d.key}>
              <FileText className={`h-4 w-4 shrink-0 ${d.addedOffline ? 'text-cyan' : 'text-amber'}`} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] text-ink">{d.title}</span>
                <span className="block truncate font-mono text-[10.5px] text-ink-3">
                  {d.fileType} · {d.filename} · {d.text.length.toLocaleString()} characters
                  {d.addedOffline && <span className="text-cyan"> · uploaded offline{d.pending ? ' · server copy when online' : ''}</span>}
                </span>
              </span>
              <ChevronDown className={`h-4 w-4 shrink-0 text-ink-3 transition-transform ${open === d.key ? 'rotate-180' : ''}`} aria-hidden />
            </button>
            {open === d.key && (
              <div className="mt-3 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className="btn btn-primary" onClick={() => analyse(d)} data-testid="analyse-doc">
                    <Sparkles className="h-3.5 w-3.5" aria-hidden /> Analyse with AI
                  </button>
                  <form
                    className="flex min-w-[240px] flex-1 items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (ask.trim()) analyse(d, ask.trim());
                    }}
                  >
                    <input
                      value={ask}
                      onChange={(e) => setAsk(e.target.value)}
                      placeholder="Ask a question about this document…"
                      className="w-full border border-line/60 bg-abyss/50 px-3 py-2 text-[13px] text-ink placeholder:text-ink-3 focus:border-cyan/60 focus:outline-none"
                      data-testid="ask-doc"
                    />
                    <button type="submit" className="btn" disabled={!ask.trim()}>
                      Ask
                    </button>
                  </form>
                </div>
                <div className="max-h-96 overflow-y-auto whitespace-pre-line border border-line/60 bg-abyss/50 p-4 text-[13px] leading-relaxed text-ink-2 scrollbar-thin">{d.text}</div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
