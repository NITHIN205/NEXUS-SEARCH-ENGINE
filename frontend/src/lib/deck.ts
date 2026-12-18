/**
 * Slide decks for "make a ppt on …". The AI plans the deck (types, text, notes, picture ideas); this file designs
 * every slide as a list of elements on a 13.333 × 7.5 inch (16:9) page. The same elements are drawn in the page
 * preview and written to the .pptx file, so the preview matches the download.
 */

export type ThemeName = 'midnight' | 'aurora' | 'ocean' | 'sunset' | 'forest' | 'mono';

export interface Theme {
  name: ThemeName;
  label: string;
  dark: boolean;
  bg: string;
  surface: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  accent2: string;
  onAccent: string;
  head: string;
  body: string;
}

export const THEMES: Record<ThemeName, Theme> = {
  midnight: { name: 'midnight', label: 'Midnight', dark: true, bg: '0B1020', surface: '141B32', border: '26304F', text: 'F1F5F9', muted: '94A3B8', accent: '22D3EE', accent2: 'A78BFA', onAccent: '0B1020', head: 'Arial', body: 'Arial' },
  aurora: { name: 'aurora', label: 'Aurora', dark: true, bg: '130A26', surface: '1F1439', border: '35275A', text: 'F5F3FF', muted: 'B3A6D6', accent: 'F472B6', accent2: '818CF8', onAccent: '130A26', head: 'Arial', body: 'Arial' },
  ocean: { name: 'ocean', label: 'Ocean', dark: false, bg: 'F2F8FB', surface: 'FFFFFF', border: 'D3E4EC', text: '0F2A3A', muted: '4B6475', accent: '0E7490', accent2: '0EA5E9', onAccent: 'FFFFFF', head: 'Arial', body: 'Arial' },
  sunset: { name: 'sunset', label: 'Sunset', dark: false, bg: 'FFF7EF', surface: 'FFFFFF', border: 'F1DCC8', text: '2B1B12', muted: '7A5C4A', accent: 'EA580C', accent2: 'DB2777', onAccent: 'FFFFFF', head: 'Georgia', body: 'Arial' },
  forest: { name: 'forest', label: 'Forest', dark: true, bg: '0D1A13', surface: '15271D', border: '254233', text: 'ECFDF5', muted: '9FBFAE', accent: '34D399', accent2: 'FBBF24', onAccent: '0D1A13', head: 'Arial', body: 'Arial' },
  mono: { name: 'mono', label: 'Classic', dark: false, bg: 'FFFFFF', surface: 'F4F5F7', border: 'E2E5EA', text: '111827', muted: '6B7280', accent: '2563EB', accent2: '111827', onAccent: 'FFFFFF', head: 'Georgia', body: 'Arial' },
};

// ---------------------------------------------------------------- the AI's plan

export interface SlidePlan {
  type: 'section' | 'bullets' | 'two_column' | 'stats' | 'timeline' | 'quote' | 'cards' | 'closing' | string;
  title?: string;
  subtitle?: string;
  bullets?: string[];
  image?: string;
  left?: { heading?: string; bullets?: string[] };
  right?: { heading?: string; bullets?: string[] };
  stats?: { value?: string; label?: string }[];
  steps?: { label?: string; text?: string }[];
  quote?: string;
  author?: string;
  cards?: { heading?: string; text?: string }[];
  notes?: string;
}

export interface DeckPlan {
  title?: string;
  subtitle?: string;
  theme?: string;
  coverImage?: string;
  slides?: SlidePlan[];
}

// ---------------------------------------------------------------- designed elements

export type El =
  | { kind: 'rect' | 'ellipse'; x: number; y: number; w: number; h: number; fill: string; alpha?: number; radius?: number; line?: string }
  | { kind: 'line'; x: number; y: number; w: number; h: number; color: string; width: number }
  | { kind: 'image'; x: number; y: number; w: number; h: number; ref: string }
  | {
      kind: 'text'; x: number; y: number; w: number; h: number; paras: string[]; size: number; color: string;
      font: string; bold?: boolean; italic?: boolean; align?: 'left' | 'center' | 'right'; valign?: 'top' | 'middle' | 'bottom';
      bullet?: boolean; bulletColor?: string; spacing?: number; letter?: number; alpha?: number;
    };

export interface DesignedSlide {
  bg: string;
  els: El[];
  notes?: string;
}

export const W = 13.333;
export const H = 7.5;
const M = 0.75;

const clip = (s: unknown, n: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};
const list = <T,>(a: T[] | undefined, n: number) => (Array.isArray(a) ? a.filter(Boolean).slice(0, n) : []);

/** Which picture each slide wants: "cover" for the cover, "s3" for slide index 3. */
export function imageRequests(plan: DeckPlan): { ref: string; prompt: string; aspect: number }[] {
  const out: { ref: string; prompt: string; aspect: number }[] = [];
  if (plan.coverImage) out.push({ ref: 'cover', prompt: plan.coverImage, aspect: 6.2 / H });
  (plan.slides ?? []).forEach((s, i) => {
    if (s.type === 'bullets' && s.image && out.length < 3) out.push({ ref: `s${i}`, prompt: s.image, aspect: 4.4 / 5.9 });
  });
  return out;
}

export function themeOf(plan: DeckPlan, override?: ThemeName): Theme {
  if (override) return THEMES[override];
  return THEMES[(plan.theme as ThemeName) in THEMES ? (plan.theme as ThemeName) : 'midnight'];
}

/** Designs the whole deck: the cover, then every planned slide. `images` holds the refs that have a picture. */
export function designDeck(plan: DeckPlan, t: Theme, images: Set<string>): DesignedSlide[] {
  const slides = (plan.slides ?? []).slice(0, 20);
  const deckTitle = clip(plan.title || 'Presentation', 70);
  const total = slides.length + 1;
  const out: DesignedSlide[] = [cover(plan, t, images.has('cover'))];
  let section = 0;
  slides.forEach((s, i) => {
    const n = i + 2;
    const chrome = (els: El[]): DesignedSlide => ({ bg: t.bg, els: [...glow(t), ...els, ...footer(t, deckTitle, n, total)], notes: s.notes });
    switch (s.type) {
      case 'section':
        section++;
        out.push(chrome(sectionSlide(s, t, section)));
        break;
      case 'two_column':
        out.push(chrome(twoColumn(s, t)));
        break;
      case 'stats':
        out.push(list(s.stats, 4).length ? chrome(stats(s, t)) : chrome(bullets(s, t, false, i)));
        break;
      case 'timeline':
        out.push(list(s.steps, 5).length >= 2 ? chrome(timeline(s, t)) : chrome(bullets(s, t, false, i)));
        break;
      case 'quote':
        out.push(s.quote ? chrome(quote(s, t)) : chrome(bullets(s, t, false, i)));
        break;
      case 'cards':
        out.push(list(s.cards, 4).length >= 2 ? chrome(cards(s, t)) : chrome(bullets(s, t, false, i)));
        break;
      case 'closing':
        out.push({ bg: t.bg, els: [...glow(t, true), ...closing(s, t), ...footer(t, deckTitle, n, total)], notes: s.notes });
        break;
      default:
        out.push(chrome(bullets(s, t, images.has(`s${i}`), i)));
    }
  });
  return out;
}

// ---------------------------------------------------------------- pieces

function glow(t: Theme, big = false): El[] {
  const a = t.dark ? 86 : 90;
  return [
    { kind: 'ellipse', x: W - (big ? 5.2 : 3.6), y: big ? -2.2 : -1.9, w: big ? 7 : 5, h: big ? 7 : 5, fill: t.accent, alpha: a },
    { kind: 'ellipse', x: W - (big ? 2.6 : 1.8), y: big ? 4.6 : 5.9, w: big ? 4 : 3, h: big ? 4 : 3, fill: t.accent2, alpha: a + 3 },
  ];
}

function footer(t: Theme, deckTitle: string, n: number, total: number): El[] {
  return [
    { kind: 'rect', x: M, y: H - 0.5, w: 0.12, h: 0.12, fill: t.accent, radius: 0.06 },
    { kind: 'text', x: M + 0.22, y: H - 0.6, w: 7, h: 0.32, paras: [deckTitle], size: 9.5, color: t.muted, font: t.body, valign: 'middle' },
    { kind: 'text', x: W - M - 2, y: H - 0.6, w: 2, h: 0.32, paras: [`${String(n).padStart(2, '0')} / ${String(total).padStart(2, '0')}`], size: 9.5, color: t.muted, font: t.body, align: 'right', valign: 'middle' },
  ];
}

function heading(title: string | undefined, t: Theme, w = W - 2 * M): El[] {
  return [
    { kind: 'text', x: M, y: 0.55, w, h: 1.0, paras: [clip(title, 70)], size: 30, color: t.text, font: t.head, bold: true, valign: 'bottom' },
    { kind: 'rect', x: M, y: 1.68, w: 0.75, h: 0.07, fill: t.accent, radius: 0.03 },
  ];
}

function cover(plan: DeckPlan, t: Theme, hasImage: boolean): DesignedSlide {
  const els: El[] = [];
  const textW = hasImage ? 6.2 : 10.5;
  if (hasImage) {
    const ix = W - 6.2;
    els.push({ kind: 'image', x: ix, y: 0, w: 6.2, h: H, ref: 'cover' });
    // The picture itself fades into the background on its left edge (see fadeLeft in GeneratedDeck).
  } else {
    els.push(...glow(t, true));
  }
  els.push(
    { kind: 'rect', x: 0, y: 0, w: 0.16, h: H, fill: t.accent },
    { kind: 'text', x: 0.9, y: 1.55, w: textW, h: 0.4, paras: ['PRESENTATION'], size: 11, color: t.accent, font: t.body, bold: true, letter: 4 },
    { kind: 'text', x: 0.9, y: 2.0, w: textW, h: 2.6, paras: [clip(plan.title || 'Presentation', 80)], size: 46, color: t.text, font: t.head, bold: true, valign: 'bottom', spacing: 0.95 },
    { kind: 'rect', x: 0.9, y: 4.85, w: 1.0, h: 0.09, fill: t.accent, radius: 0.04 },
    { kind: 'text', x: 0.9, y: 5.1, w: textW - 0.4, h: 1.0, paras: [clip(plan.subtitle, 140)], size: 18, color: t.muted, font: t.body },
    { kind: 'text', x: 0.9, y: H - 0.85, w: 6, h: 0.35, paras: [`Made with NEXUS AI  ·  ${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`], size: 10, color: t.muted, font: t.body },
  );
  return { bg: t.bg, els };
}

function sectionSlide(s: SlidePlan, t: Theme, n: number): El[] {
  return [
    { kind: 'text', x: M, y: 0.9, w: 6, h: 2.6, paras: [String(n).padStart(2, '0')], size: 150, color: t.accent, font: t.head, bold: true, alpha: 70, valign: 'bottom' },
    { kind: 'rect', x: M, y: 3.75, w: 1.0, h: 0.09, fill: t.accent2, radius: 0.04 },
    { kind: 'text', x: M, y: 3.95, w: 10.5, h: 1.4, paras: [clip(s.title, 70)], size: 42, color: t.text, font: t.head, bold: true },
    { kind: 'text', x: M, y: 5.35, w: 10, h: 0.9, paras: [clip(s.subtitle, 140)], size: 18, color: t.muted, font: t.body },
  ];
}

function bullets(s: SlidePlan, t: Theme, withImage: boolean, i: number): El[] {
  const items = list(s.bullets, 6).map((b) => clip(b, 160));
  const textW = withImage ? 6.9 : W - 2 * M;
  const els: El[] = [...heading(s.title, t, textW)];
  els.push({
    kind: 'text', x: M, y: 2.05, w: textW, h: 4.55, paras: items.length ? items : [clip(s.subtitle, 200)], bullet: items.length > 0,
    size: items.length > 4 ? 17 : 19, color: t.text, font: t.body, bulletColor: t.accent, spacing: 1.25,
  });
  if (withImage) {
    const ix = W - M - 4.4;
    els.push({ kind: 'rect', x: ix + 0.22, y: 0.82, w: 4.4, h: 5.9, fill: t.accent, alpha: 55, radius: 0.18 });
    els.push({ kind: 'image', x: ix, y: 0.6, w: 4.4, h: 5.9, ref: `s${i}` });
  }
  return els;
}

function twoColumn(s: SlidePlan, t: Theme): El[] {
  const els: El[] = [...heading(s.title, t)];
  const colW = (W - 2 * M - 0.4) / 2;
  [s.left, s.right].forEach((c, k) => {
    const x = M + k * (colW + 0.4);
    const color = k ? t.accent2 : t.accent;
    els.push(
      { kind: 'rect', x, y: 2.05, w: colW, h: 4.6, fill: t.surface, radius: 0.15, line: t.border },
      { kind: 'rect', x, y: 2.05, w: colW, h: 0.09, fill: color },
      { kind: 'text', x: x + 0.35, y: 2.35, w: colW - 0.7, h: 0.7, paras: [clip(c?.heading, 50)], size: 20, color, font: t.head, bold: true, valign: 'middle' },
      { kind: 'text', x: x + 0.35, y: 3.15, w: colW - 0.7, h: 3.3, paras: list(c?.bullets, 5).map((b) => clip(b, 120)), bullet: true, size: 17, color: t.text, font: t.body, bulletColor: color, spacing: 1.2 },
    );
  });
  return els;
}

function stats(s: SlidePlan, t: Theme): El[] {
  const items = list(s.stats, 4);
  const gap = 0.35;
  const w = (W - 2 * M - gap * (items.length - 1)) / items.length;
  const els: El[] = [...heading(s.title, t)];
  items.forEach((st, k) => {
    const x = M + k * (w + gap);
    const color = k % 2 ? t.accent2 : t.accent;
    els.push(
      { kind: 'rect', x, y: 2.3, w, h: 3.9, fill: t.surface, radius: 0.15, line: t.border },
      { kind: 'text', x: x + 0.2, y: 2.65, w: w - 0.4, h: 1.6, paras: [clip(st.value, 12)], size: items.length > 3 ? 44 : 54, color, font: t.head, bold: true, align: 'center', valign: 'middle' },
      { kind: 'rect', x: x + w / 2 - 0.3, y: 4.4, w: 0.6, h: 0.05, fill: color },
      { kind: 'text', x: x + 0.25, y: 4.6, w: w - 0.5, h: 1.4, paras: [clip(st.label, 90)], size: 16, color: t.muted, font: t.body, align: 'center' },
    );
  });
  return els;
}

function timeline(s: SlidePlan, t: Theme): El[] {
  const steps = list(s.steps, 5);
  const x0 = M + 0.3;
  const x1 = W - M - 0.3;
  const seg = (x1 - x0) / steps.length;
  const els: El[] = [...heading(s.title, t), { kind: 'line', x: x0, y: 3.95, w: x1 - x0, h: 0, color: t.border, width: 3 }];
  steps.forEach((st, k) => {
    const cx = x0 + seg * (k + 0.5);
    const color = k % 2 ? t.accent2 : t.accent;
    els.push(
      { kind: 'text', x: cx - seg / 2 + 0.1, y: 2.75, w: seg - 0.2, h: 0.85, paras: [clip(st.label, 18)], size: 22, color, font: t.head, bold: true, align: 'center', valign: 'bottom' },
      { kind: 'ellipse', x: cx - 0.24, y: 3.71, w: 0.48, h: 0.48, fill: t.bg, line: color },
      { kind: 'ellipse', x: cx - 0.13, y: 3.82, w: 0.26, h: 0.26, fill: color },
      { kind: 'text', x: cx - seg / 2 + 0.12, y: 4.45, w: seg - 0.24, h: 2.1, paras: [clip(st.text, 110)], size: 15, color: t.text, font: t.body, align: 'center' },
    );
  });
  return els;
}

function quote(s: SlidePlan, t: Theme): El[] {
  return [
    { kind: 'text', x: M, y: 0.35, w: 2.5, h: 2.4, paras: ['\u201C'], size: 190, color: t.accent, font: 'Georgia', bold: true, alpha: 35 },
    { kind: 'text', x: 1.7, y: 1.9, w: W - 3.4, h: 3.3, paras: [clip(s.quote, 260)], size: 30, color: t.text, font: t.head, italic: true, valign: 'middle', spacing: 1.15 },
    { kind: 'rect', x: 1.7, y: 5.45, w: 0.6, h: 0.06, fill: t.accent },
    { kind: 'text', x: 2.45, y: 5.25, w: 8, h: 0.45, paras: [clip(s.author, 80)], size: 17, color: t.accent, font: t.body, bold: true, valign: 'middle' },
  ];
}

function cards(s: SlidePlan, t: Theme): El[] {
  const items = list(s.cards, 4);
  const gap = 0.3;
  const w = (W - 2 * M - gap * (items.length - 1)) / items.length;
  const els: El[] = [...heading(s.title, t)];
  items.forEach((c, k) => {
    const x = M + k * (w + gap);
    const color = k % 2 ? t.accent2 : t.accent;
    els.push(
      { kind: 'rect', x, y: 2.05, w, h: 4.65, fill: t.surface, radius: 0.15, line: t.border },
      { kind: 'ellipse', x: x + 0.35, y: 2.4, w: 0.62, h: 0.62, fill: color },
      { kind: 'text', x: x + 0.35, y: 2.4, w: 0.62, h: 0.62, paras: [String(k + 1)], size: 16, color: t.onAccent, font: t.body, bold: true, align: 'center', valign: 'middle' },
      { kind: 'text', x: x + 0.35, y: 3.25, w: w - 0.7, h: 0.95, paras: [clip(c.heading, 50)], size: items.length > 3 ? 17 : 19, color: t.text, font: t.head, bold: true, valign: 'top' },
      { kind: 'text', x: x + 0.35, y: 4.2, w: w - 0.7, h: 2.3, paras: [clip(c.text, 160)], size: items.length > 3 ? 13 : 14, color: t.muted, font: t.body, spacing: 1.2 },
    );
  });
  return els;
}

function closing(s: SlidePlan, t: Theme): El[] {
  return [
    { kind: 'rect', x: 0, y: 0, w: 0.16, h: H, fill: t.accent },
    { kind: 'text', x: 0.9, y: 0.75, w: 8.5, h: 1.0, paras: [clip(s.title || 'Key takeaways', 60)], size: 34, color: t.text, font: t.head, bold: true, valign: 'bottom' },
    { kind: 'rect', x: 0.9, y: 1.88, w: 0.75, h: 0.07, fill: t.accent, radius: 0.03 },
    { kind: 'text', x: 0.9, y: 2.2, w: 8.3, h: 3.6, paras: list(s.bullets, 5).map((b) => clip(b, 140)), bullet: true, size: 18, color: t.text, font: t.body, bulletColor: t.accent, spacing: 1.25 },
    { kind: 'text', x: 0.9, y: 5.85, w: 8, h: 0.8, paras: [clip(s.subtitle || 'Thank you', 40)], size: 26, color: t.accent, font: t.head, bold: true, valign: 'middle' },
  ];
}
