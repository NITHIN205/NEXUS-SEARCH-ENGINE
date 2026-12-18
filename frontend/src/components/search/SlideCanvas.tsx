import { useEffect, useRef, useState } from 'react';
import { H, W, type DesignedSlide } from '../../lib/deck';

const FONTS: Record<string, string> = {
  Arial: 'Arial, "Helvetica Neue", Helvetica, sans-serif',
  Georgia: 'Georgia, "Times New Roman", serif',
};

const rgba = (hex: string, alpha = 0) => {
  const n = parseInt(hex, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${1 - alpha / 100})`;
};

/** Draws one designed slide at any size; 1 inch = width / 13.333. */
export function SlideCanvas({ slide, images }: { slide: DesignedSlide; images: Map<string, string> }) {
  const ref = useRef<HTMLDivElement>(null);
  const [px, setPx] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPx(el.clientWidth / W));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const u = px;
  const pt = (size: number) => (size / 72) * u;

  return (
    <div ref={ref} className="relative w-full overflow-hidden" style={{ aspectRatio: `${W} / ${H}`, background: `#${slide.bg}` }}>
      {u > 0 && slide.els.map((el, i) => {
        const box = { left: el.x * u, top: el.y * u, width: el.w * u, height: Math.max(el.h * u, 1) } as const;
        switch (el.kind) {
          case 'rect':
          case 'ellipse':
            return (
              <div key={i} className="absolute" style={{
                ...box, background: rgba(el.fill, el.alpha),
                borderRadius: el.kind === 'ellipse' ? '50%' : el.radius ? el.radius * u : 0,
                border: el.line ? `${Math.max(1, u / 96)}px solid #${el.line}` : undefined,
              }} />
            );
          case 'line':
            return <div key={i} className="absolute" style={{ left: box.left, top: el.y * u - (el.width / 72) * u / 2, width: box.width, height: Math.max(1, (el.width / 72) * u), background: `#${el.color}` }} />;
          case 'image': {
            const src = images.get(el.ref);
            return src ? <img key={i} src={src} alt="" className="absolute object-cover" style={box} /> : null;
          }
          case 'text': {
            const paras = el.paras.filter((p) => p.trim());
            if (!paras.length) return null;
            return (
              <div key={i} className="absolute flex flex-col" style={{
                ...box, color: rgba(el.color, el.alpha), fontFamily: FONTS[el.font] ?? FONTS.Arial, fontSize: pt(el.size),
                fontWeight: el.bold ? 700 : 400, fontStyle: el.italic ? 'italic' : 'normal', textAlign: el.align ?? 'left',
                justifyContent: el.valign === 'middle' ? 'center' : el.valign === 'bottom' ? 'flex-end' : 'flex-start',
                lineHeight: (el.spacing ?? 1.05) * 1.17, letterSpacing: el.letter ? pt(el.letter) : undefined, overflow: 'hidden',
              }}>
                {paras.map((p, k) => (
                  <div key={k} style={{ display: 'flex', gap: pt(el.size) * 0.55, marginBottom: el.bullet ? pt(el.size) * 0.55 : 0 }}>
                    {el.bullet && <span style={{ color: `#${el.bulletColor ?? el.color}`, fontSize: pt(el.size) * 0.6, lineHeight: 2 }}>■</span>}
                    <span style={{ flex: 1, whiteSpace: 'pre-wrap' }}>{p}</span>
                  </div>
                ))}
              </div>
            );
          }
        }
      })}
    </div>
  );
}
