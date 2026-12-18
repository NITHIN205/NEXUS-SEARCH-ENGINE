import { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, FileText, RefreshCw, WifiOff } from 'lucide-react';
import { describeError, isAbortError, request } from '../../services/api';

function fileName(title: string) {
  return (title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'nexus-document') + '.pdf';
}

/** Search result for "generate a pdf about …": the AI writes the document and it becomes a PDF to read and download. */
export function GeneratedPdf({ request: ask }: { request: string }) {
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [pages, setPages] = useState(0);
  const [url, setUrl] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    if (!navigator.onLine) {
      setBusy(false);
      setError('offline');
      return;
    }
    const ctrl = new AbortController();
    setBusy(true);
    setError(null);
    setElapsed(0);
    const started = Date.now();
    const tick = window.setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000);
    request<{ title: string; markdown: string }>('/api/pdf/write', {
      method: 'POST',
      body: JSON.stringify({ request: ask }),
      signal: ctrl.signal,
    })
      .then(async (res) => {
        const { markdownToPdf } = await import('../../lib/markdownPdf');
        if (ctrl.signal.aborted) return;
        const doc = markdownToPdf(res.markdown, res.title || ask);
        const blob = doc.output('blob');
        const next = URL.createObjectURL(blob);
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = next;
        setTitle(res.title || ask);
        setPages(doc.getNumberOfPages());
        setUrl(next);
      })
      .catch((err) => {
        if (!isAbortError(err)) setError(describeError(err));
      })
      .finally(() => {
        window.clearInterval(tick);
        if (!ctrl.signal.aborted) setBusy(false);
      });
    return () => {
      ctrl.abort();
      window.clearInterval(tick);
    };
  }, [ask, attempt]);

  useEffect(() => () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
  }, []);

  return (
    <section className="panel hud-corners p-5" data-testid="generated-pdf" aria-label="Generated PDF">
      <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-cyan">
        <FileText className="h-3.5 w-3.5" aria-hidden /> Generated PDF
      </p>
      <h2 className="mt-3 font-display text-[22px] font-semibold leading-snug text-ink">{title || ask}</h2>
      {url && !busy && <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-3">{pages} page{pages === 1 ? '' : 's'} · A4</p>}

      <div className="relative mt-4 overflow-hidden border border-line/60 bg-void/60" style={{ height: url && !error ? 680 : 260 }}>
        {url && !error && (
          <iframe title={title || 'Generated PDF'} src={`${url}#view=FitH&toolbar=0`} className={`h-full w-full bg-white transition-opacity ${busy ? 'opacity-30' : ''}`} />
        )}
        {busy && (
          <div className="absolute inset-0 grid place-items-center">
            <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px animate-scan bg-gradient-to-r from-transparent via-cyan to-transparent" />
            <p className="font-mono text-[10.5px] uppercase tracking-[0.2em] text-ink-2" role="status">
              Writing your PDF… {elapsed > 0 ? `${elapsed}s` : ''}
            </p>
          </div>
        )}
        {!busy && error && (
          <div className="absolute inset-0 grid place-items-center p-6 text-center">
            {error === 'offline' ? (
              <p className="flex items-center gap-2 text-[13.5px] text-ink-2"><WifiOff className="h-4 w-4 text-amber" aria-hidden /> Writing a PDF needs an internet connection.</p>
            ) : (
              <p className="max-w-sm text-[13.5px] leading-relaxed text-amber">{error}</p>
            )}
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {url && !error && (
          <>
            <a className="btn btn-primary" href={url} download={fileName(title || ask)} data-testid="pdf-download">
              <Download className="h-3.5 w-3.5" aria-hidden /> Download PDF
            </a>
            <a className="btn" href={url} target="_blank" rel="noreferrer">
              <ExternalLink className="h-3.5 w-3.5" aria-hidden /> Open
            </a>
          </>
        )}
        <button type="button" className="btn" disabled={busy} onClick={() => setAttempt((a) => a + 1)} data-testid="pdf-rewrite">
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden /> {error && error !== 'offline' ? 'Try again' : 'Write again'}
        </button>
      </div>
      <p className="mt-3 font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">Written by AI · check important facts</p>
    </section>
  );
}
