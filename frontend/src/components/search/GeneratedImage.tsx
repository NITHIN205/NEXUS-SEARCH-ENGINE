import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Download, ExternalLink, ImageIcon, RefreshCw, Square, RectangleHorizontal, RectangleVertical, WifiOff } from 'lucide-react';
import { API_BASE_URL, errorFromStatusAndText, describeError, isAbortError } from '../../services/api';

const SIZES = [
  { id: 'square', label: 'Square', w: 1024, h: 1024, icon: Square },
  { id: 'wide', label: 'Wide', w: 1344, h: 768, icon: RectangleHorizontal },
  { id: 'tall', label: 'Tall', w: 768, h: 1344, icon: RectangleVertical },
] as const;
type SizeId = (typeof SIZES)[number]['id'];

function fileName(prompt: string) {
  const base = prompt.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'image';
  return `nexus-${base}`;
}

/** Search result for "generate an image of …", "draw …": the picture, plus new version, shape and download. */
export function GeneratedImage({ prompt }: { prompt: string }) {
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1_000_000));
  const [size, setSize] = useState<SizeId>('square');
  const [url, setUrl] = useState<string | null>(null);
  const [type, setType] = useState('image/jpeg');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const urlRef = useRef<string | null>(null);
  const shape = SIZES.find((s) => s.id === size)!;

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
    const q = new URLSearchParams({ prompt, width: String(shape.w), height: String(shape.h), seed: String(seed) });
    fetch(`${API_BASE_URL}/api/images/generate?${q}`, { signal: ctrl.signal })
      .then(async (res) => {
        if (!res.ok) throw errorFromStatusAndText(res.status, await res.text());
        const blob = await res.blob();
        const next = URL.createObjectURL(blob);
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = next;
        setType(blob.type || 'image/jpeg');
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
  }, [prompt, seed, shape.w, shape.h]);

  useEffect(() => () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
  }, []);

  const ext = type.includes('png') ? 'png' : type.includes('svg') ? 'svg' : 'jpg';

  return (
    <section className="panel hud-corners p-5" data-testid="generated-image" aria-label="Generated image">
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-cyan">
          <ImageIcon className="h-3.5 w-3.5" aria-hidden /> Generated image
        </p>
        <div className="ml-auto flex border border-line/70" role="radiogroup" aria-label="Image shape">
          {SIZES.map((s) => (
            <button key={s.id} type="button" role="radio" aria-checked={size === s.id} disabled={busy}
              onClick={() => setSize(s.id)} title={s.label}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 font-mono text-[9.5px] uppercase tracking-[0.14em] transition-colors disabled:opacity-50 ${size === s.id ? 'bg-cyan/[0.1] text-cyan' : 'text-ink-3 hover:text-ink'}`}>
              <s.icon className="h-3 w-3" aria-hidden /> {s.label}
            </button>
          ))}
        </div>
      </div>

      <p className="mt-3 text-[14px] leading-relaxed text-ink-2">“{prompt}”</p>

      <div className="relative mt-4 overflow-hidden border border-line/60 bg-void/60"
        style={{ aspectRatio: `${shape.w} / ${shape.h}`, maxHeight: 620 }}>
        <AnimatePresence mode="wait">
          {url && !error && (
            <motion.img key={url} src={url} alt={prompt}
              initial={{ opacity: 0, scale: 1.02 }} animate={{ opacity: busy ? 0.35 : 1, scale: 1 }} exit={{ opacity: 0 }}
              transition={{ duration: 0.45 }} className="h-full w-full object-contain" />
          )}
        </AnimatePresence>
        {busy && (
          <div className="absolute inset-0 grid place-items-center">
            <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px animate-scan bg-gradient-to-r from-transparent via-cyan to-transparent" />
            <p className="font-mono text-[10.5px] uppercase tracking-[0.2em] text-ink-2" role="status">
              Creating image… {elapsed > 0 ? `${elapsed}s` : ''}
            </p>
          </div>
        )}
        {!busy && error && (
          <div className="absolute inset-0 grid place-items-center p-6 text-center">
            {error === 'offline' ? (
              <p className="flex items-center gap-2 text-[13.5px] text-ink-2"><WifiOff className="h-4 w-4 text-amber" aria-hidden /> Making images needs an internet connection.</p>
            ) : (
              <p className="max-w-sm text-[13.5px] leading-relaxed text-amber">{error}</p>
            )}
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="btn" disabled={busy} onClick={() => setSeed(Math.floor(Math.random() * 1_000_000))} data-testid="image-regenerate">
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden /> {error && error !== 'offline' ? 'Try again' : 'New version'}
        </button>
        {url && !error && (
          <>
            <a className="btn" href={url} download={`${fileName(prompt)}.${ext}`} data-testid="image-download">
              <Download className="h-3.5 w-3.5" aria-hidden /> Download
            </a>
            <a className="btn" href={url} target="_blank" rel="noreferrer">
              <ExternalLink className="h-3.5 w-3.5" aria-hidden /> Full size
            </a>
          </>
        )}
      </div>
      <p className="mt-3 font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">Made by AI · Pollinations</p>
    </section>
  );
}
