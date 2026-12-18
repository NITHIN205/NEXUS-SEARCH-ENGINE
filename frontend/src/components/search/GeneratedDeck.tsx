import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Presentation, RefreshCw, WifiOff } from 'lucide-react';
import { API_BASE_URL, describeError, isAbortError, request } from '../../services/api';
import { designDeck, imageRequests, THEMES, themeOf, type DeckPlan, type ThemeName } from '../../lib/deck';
import { SlideCanvas } from './SlideCanvas';

/** Fetches a generated picture and crops it to the frame it will fill, as a JPEG data: URL. */
async function picture(prompt: string, aspect: number, signal: AbortSignal): Promise<string> {
  const q = new URLSearchParams({ prompt: `${prompt}, cinematic lighting, high detail, no text, no words, no letters`, seed: String(Date.now() % 100000) });
  const res = await fetch(`${API_BASE_URL}/api/images/generate?${q}`, { signal });
  if (!res.ok) throw new Error(`image ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob());
  let sw = bitmap.width;
  let sh = bitmap.height;
  if (sw / sh > aspect) sw = Math.round(sh * aspect);
  else sh = Math.round(sw / aspect);
  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  canvas.getContext('2d')!.drawImage(bitmap, (bitmap.width - sw) / 2, (bitmap.height - sh) / 2, sw, sh, 0, 0, sw, sh);
  return canvas.toDataURL('image/jpeg', 0.88);
}

/** Fades a picture's left edge into a colour, so the cover picture melts into the slide background. */
async function fadeLeft(dataUrl: string, hex: string): Promise<string> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  const n = parseInt(hex, 16);
  const rgb = `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
  const g = ctx.createLinearGradient(0, 0, canvas.width * 0.42, 0);
  g.addColorStop(0, `rgba(${rgb}, 1)`);
  g.addColorStop(0.35, `rgba(${rgb}, 0.75)`);
  g.addColorStop(1, `rgba(${rgb}, 0)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.88);
}

function fileName(title: string) {
  return (title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'nexus-presentation') + '.pptx';
}

/** Search result for "make a ppt on …": the AI plans the deck, NEXUS designs it, adds pictures and builds a .pptx. */
export function GeneratedDeck({ request: ask }: { request: string }) {
  const [attempt, setAttempt] = useState(0);
  const [plan, setPlan] = useState<DeckPlan | null>(null);
  const [raw, setRaw] = useState<Map<string, string>>(new Map());
  const [images, setImages] = useState<Map<string, string>>(new Map());
  const [pending, setPending] = useState(0);
  const [theme, setTheme] = useState<ThemeName | null>(null);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [index, setIndex] = useState(0);
  const thumbs = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!navigator.onLine) {
      setBusy(false);
      setError('offline');
      return;
    }
    const ctrl = new AbortController();
    setBusy(true);
    setError(null);
    setPlan(null);
    setRaw(new Map());
    setImages(new Map());
    setTheme(null);
    setIndex(0);
    setElapsed(0);
    const started = Date.now();
    const tick = window.setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000);
    request<DeckPlan>('/api/ppt/write', { method: 'POST', body: JSON.stringify({ request: ask }), signal: ctrl.signal })
      .then((p) => {
        setPlan(p);
        setBusy(false);
        // Pictures arrive one by one; the deck is usable (and downloadable) before they do.
        const wanted = imageRequests(p);
        setPending(wanted.length);
        wanted.forEach((w) => {
          picture(w.prompt, w.aspect, ctrl.signal)
            .then((data) => setRaw((m) => new Map(m).set(w.ref, data)))
            .catch(() => undefined)
            .finally(() => setPending((n) => Math.max(0, n - 1)));
        });
      })
      .catch((err) => {
        if (!isAbortError(err)) {
          setError(describeError(err));
          setBusy(false);
        }
      })
      .finally(() => window.clearInterval(tick));
    return () => {
      ctrl.abort();
      window.clearInterval(tick);
    };
  }, [ask, attempt]);

  const t = plan ? themeOf(plan, theme ?? undefined) : null;

  // The cover picture is faded into the current theme's background; other pictures are used as they are.
  useEffect(() => {
    if (!t) return;
    let live = true;
    const cover = raw.get('cover');
    (cover ? fadeLeft(cover, t.bg) : Promise.resolve(null)).then((faded) => {
      if (!live) return;
      const next = new Map(raw);
      if (faded) next.set('cover', faded);
      setImages(next);
    }).catch(() => live && setImages(new Map(raw)));
    return () => {
      live = false;
    };
  }, [raw, t]);
  const slides = useMemo(() => (plan && t ? designDeck(plan, t, new Set(images.keys())) : []), [plan, t, images]);
  const current = slides[Math.min(index, slides.length - 1)];

  useEffect(() => {
    thumbs.current?.querySelector(`[data-i="${index}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [index]);

  const download = async () => {
    if (!plan) return;
    setSaving(true);
    try {
      const { deckToPptx } = await import('../../lib/deckPptx');
      const blob = await deckToPptx(slides, images, plan.title || ask);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName(plan.title || ask);
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="panel hud-corners p-5" data-testid="generated-deck" aria-label="Generated presentation"
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') setIndex((i) => Math.min(slides.length - 1, i + 1));
        if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1));
      }} tabIndex={-1}>
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-cyan">
          <Presentation className="h-3.5 w-3.5" aria-hidden /> Generated presentation
        </p>
        {plan && (
          <div className="ml-auto flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Theme">
            {(Object.keys(THEMES) as ThemeName[]).map((name) => {
              const th = THEMES[name];
              const on = t?.name === name;
              return (
                <button key={name} type="button" role="radio" aria-checked={on} title={th.label} onClick={() => setTheme(name)}
                  className={`h-6 w-6 rounded-full border-2 transition-transform hover:scale-110 ${on ? 'border-cyan' : 'border-transparent'}`}
                  style={{ background: `linear-gradient(135deg, #${th.bg} 0 50%, #${th.accent} 50% 75%, #${th.accent2} 75%)` }} />
              );
            })}
          </div>
        )}
      </div>
      <h2 className="mt-3 font-display text-[22px] font-semibold leading-snug text-ink">{plan?.title || ask}</h2>
      {plan && (
        <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-3">
          {slides.length} slides · 16:9 · {t?.label} theme{pending > 0 ? ` · adding ${pending} picture${pending === 1 ? '' : 's'}…` : ''}
        </p>
      )}

      <div className="relative mt-4 overflow-hidden border border-line/60 bg-void/60">
        {current && t ? (
          <>
            <SlideCanvas slide={current} images={images} />
            <button type="button" aria-label="Previous slide" disabled={index === 0} onClick={() => setIndex((i) => Math.max(0, i - 1))}
              className="absolute left-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/50 text-white backdrop-blur transition hover:bg-black/70 disabled:opacity-0">
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button type="button" aria-label="Next slide" disabled={index >= slides.length - 1} onClick={() => setIndex((i) => Math.min(slides.length - 1, i + 1))}
              className="absolute right-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/50 text-white backdrop-blur transition hover:bg-black/70 disabled:opacity-0">
              <ChevronRight className="h-5 w-5" />
            </button>
          </>
        ) : (
          <div className="grid aspect-video place-items-center p-6 text-center">
            <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px animate-scan bg-gradient-to-r from-transparent via-cyan to-transparent" />
            {busy ? (
              <p className="font-mono text-[10.5px] uppercase tracking-[0.2em] text-ink-2" role="status">Designing your slides… {elapsed > 0 ? `${elapsed}s` : ''}</p>
            ) : error === 'offline' ? (
              <p className="flex items-center gap-2 text-[13.5px] text-ink-2"><WifiOff className="h-4 w-4 text-amber" aria-hidden /> Making a presentation needs an internet connection.</p>
            ) : (
              <p className="max-w-sm text-[13.5px] leading-relaxed text-amber">{error}</p>
            )}
          </div>
        )}
      </div>

      {slides.length > 0 && (
        <div ref={thumbs} className="mt-3 flex gap-2 overflow-x-auto pb-2">
          {slides.map((s, i) => (
            <button key={i} type="button" data-i={i} onClick={() => setIndex(i)} aria-label={`Slide ${i + 1}`}
              className={`w-36 shrink-0 overflow-hidden border-2 transition ${i === index ? 'border-cyan' : 'border-transparent opacity-70 hover:opacity-100'}`}>
              <SlideCanvas slide={s} images={images} />
            </button>
          ))}
        </div>
      )}
      {current?.notes && (
        <p className="mt-2 border-l-2 border-cyan/50 pl-3 text-[13px] leading-relaxed text-ink-2"><span className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">Speaker notes · </span>{current.notes}</p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {plan && (
          <button type="button" className="btn btn-primary" onClick={() => void download()} disabled={saving} data-testid="ppt-download">
            <Download className="h-3.5 w-3.5" aria-hidden /> {saving ? 'Building file…' : 'Download PowerPoint'}
          </button>
        )}
        <button type="button" className="btn" disabled={busy} onClick={() => setAttempt((a) => a + 1)} data-testid="ppt-rewrite">
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden /> {error && error !== 'offline' && !plan ? 'Try again' : 'Make another version'}
        </button>
      </div>
      <p className="mt-3 font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">Written by AI · opens in PowerPoint, Keynote and Google Slides · check important facts</p>
    </section>
  );
}
