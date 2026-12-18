import { jsPDF } from 'jspdf';

/**
 * Turns the AI's Markdown (headings, paragraphs, **bold**, bullet and numbered lists, code blocks) into a clean A4 PDF.
 * The built-in PDF fonts only cover Western characters, so other characters are swapped for close equivalents.
 */

type Run = { text: string; bold: boolean; italic: boolean };
type Block =
  | { kind: 'h1' | 'h2' | 'h3' | 'p'; runs: Run[] }
  | { kind: 'li'; marker: string; depth: number; runs: Run[] }
  | { kind: 'code'; lines: string[] }
  | { kind: 'hr' }
  | { kind: 'gap' };

const REPLACE: [RegExp, string | ((c: string) => string)][] = [
  [/[\u2018\u2019\u201A\u2032]/g, "'"], [/[\u201C\u201D\u201E\u2033]/g, '"'], [/[\u2013\u2014\u2212]/g, '-'],
  [/\u2026/g, '...'], [/[\u2022\u25CF\u25AA\u2023]/g, '-'], [/\u00A0/g, ' '], [/\u2192/g, '->'], [/\u2190/g, '<-'],
  [/\u2264/g, '<='], [/\u2265/g, '>='], [/\u2260/g, '!='], [/\u00D7/g, 'x'], [/\u221A/g, 'sqrt'], [/\u03C0/g, 'pi'],
  [/\u20B9/g, 'Rs.'], [/\u2713|\u2714/g, 'v'], [/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu, ''],
  [/[\u2010\u2011\u2012\u2043]/g, '-'], [/[\u2002-\u200A\u202F\u205F]/g, ' '], [/[\u200B-\u200D\u2060\uFEFF]/g, ''],
  [/\u2248/g, '~'], [/\u221E/g, 'infinity'], [/\u00B1/g, '+/-'], [/\u2194/g, '<->'], [/[\u21D2\u27F6]/g, '=>'],
  [/\u207A/g, '+'], [/\u207B/g, '-'], [/\u208A/g, '+'], [/\u208B/g, '-'],
  [/[\u2080-\u2089]/g, (c: string) => String(c.charCodeAt(0) - 0x2080)],
  [/[\u2070\u2074-\u2079]/g, (c: string) => String(c.charCodeAt(0) - 0x2070)],
  [/\u03B1/g, 'alpha'], [/\u03B2/g, 'beta'], [/\u03B3/g, 'gamma'], [/[\u03B4]/g, 'delta'], [/\u0394/g, 'Delta'],
  [/\u03BB/g, 'lambda'], [/\u03B8/g, 'theta'], [/\u03C3/g, 'sigma'], [/\u03A3/g, 'Sigma'], [/\u03A9/g, 'Ohm'], [/\u03C9/g, 'omega'],
];

export function cleanText(s: string): string {
  let t = s;
  for (const [re, rep] of REPLACE) t = t.replace(re, rep as (c: string) => string);
  // Anything the standard fonts cannot draw becomes '?', instead of garbage glyphs.
  return t.replace(/[^\x09\x0A\x0D\x20-\x7E\u00A1-\u00FF]/g, '?');
}

function runs(text: string): Run[] {
  const out: Run[] = [];
  const re = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*]*\*|`[^`]+`)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index), bold: false, italic: false });
    const tok = m[0];
    if (tok.startsWith('**') || tok.startsWith('__')) out.push({ text: tok.slice(2, -2), bold: true, italic: false });
    else if (tok.startsWith('`')) out.push({ text: tok.slice(1, -1), bold: false, italic: false });
    else out.push({ text: tok.slice(1, -1), bold: false, italic: true });
    last = m.index! + tok.length;
  }
  if (last < text.length) out.push({ text: text.slice(last), bold: false, italic: false });
  return out.map((r) => ({ ...r, text: cleanText(r.text) }));
}

export function parseMarkdown(md: string): Block[] {
  const blocks: Block[] = [];
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: 'p', runs: runs(para.join(' ')) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      flush();
      const code: string[] = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(cleanText(lines[i]));
      blocks.push({ kind: 'code', lines: code });
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      flush();
      const level = h[1].length;
      blocks.push({ kind: level === 1 ? 'h1' : level === 2 ? 'h2' : 'h3', runs: runs(h[2].replace(/\s*#+\s*$/, '')) });
      continue;
    }
    if (/^\s*(?:-\s*){3,}$|^\s*(?:\*\s*){3,}$|^\s*(?:_\s*){3,}$/.test(line)) {
      flush();
      blocks.push({ kind: 'hr' });
      continue;
    }
    const li = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (li) {
      flush();
      const depth = Math.min(3, Math.floor(li[1].replace(/\t/g, '    ').length / 2));
      blocks.push({ kind: 'li', marker: /\d/.test(li[2]) ? li[2].replace(')', '.') : '-', depth, runs: runs(li[3]) });
      continue;
    }
    if (!line.trim()) {
      flush();
      if (blocks.length && blocks[blocks.length - 1].kind !== 'gap') blocks.push({ kind: 'gap' });
      continue;
    }
    // A "**Q1.** …" or "**Answer:** …" line stays its own paragraph.
    if (/^\s*\*\*(Q\d+|Question|Answer|Ans|A\d*)\b/i.test(line)) {
      flush();
      blocks.push({ kind: 'p', runs: runs(line.trim()) });
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return blocks;
}

const PAGE = { w: 210, h: 297, left: 20, right: 20, top: 22, bottom: 22 };
const INK: [number, number, number] = [25, 28, 33];
const ACCENT: [number, number, number] = [0, 120, 150];
const MUTED: [number, number, number] = [110, 116, 125];

export function markdownToPdf(markdown: string, fallbackTitle: string): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const width = PAGE.w - PAGE.left - PAGE.right;
  let y = PAGE.top;
  const blocks = parseMarkdown(markdown);
  if (!blocks.some((b) => b.kind === 'h1')) blocks.unshift({ kind: 'h1', runs: runs(fallbackTitle) });

  const ensure = (needed: number) => {
    if (y + needed > PAGE.h - PAGE.bottom) {
      doc.addPage();
      y = PAGE.top;
    }
  };

  /** Writes styled runs with word wrapping; returns nothing, moves y. */
  const write = (rs: Run[], size: number, x: number, maxW: number, color: [number, number, number], forceBold = false) => {
    const lh = size * 0.3528 * 1.45;
    doc.setFontSize(size);
    doc.setTextColor(...color);
    const words: Run[] = [];
    for (const r of rs) {
      for (const part of r.text.split(/(\s+)/)) if (part) words.push({ ...r, text: part });
    }
    let line: Run[] = [];
    let lineW = 0;
    const style = (r: Run) => (forceBold || r.bold ? (r.italic ? 'bolditalic' : 'bold') : r.italic ? 'italic' : 'normal');
    const measure = (r: Run) => {
      doc.setFont('helvetica', style(r));
      return doc.getTextWidth(r.text);
    };
    const emit = () => {
      while (line.length && !line[line.length - 1].text.trim()) line.pop();
      ensure(lh);
      let cx = x;
      for (const r of line) {
        doc.setFont('helvetica', style(r));
        doc.text(r.text, cx, y + size * 0.3528);
        cx += doc.getTextWidth(r.text);
      }
      y += lh;
      line = [];
      lineW = 0;
    };
    for (const w of words) {
      const ww = measure(w);
      if (!w.text.trim() && !line.length) continue;
      if (lineW + ww > maxW && line.length) {
        emit();
        if (!w.text.trim()) continue;
      }
      if (ww > maxW) {
        // A very long word (a URL): split it by characters.
        let rest = w.text;
        while (rest) {
          let n = rest.length;
          while (n > 1 && measure({ ...w, text: rest.slice(0, n) }) > maxW - lineW) n--;
          line.push({ ...w, text: rest.slice(0, n) });
          lineW += measure({ ...w, text: rest.slice(0, n) });
          rest = rest.slice(n);
          if (rest) emit();
        }
        continue;
      }
      line.push(w);
      lineW += ww;
    }
    if (line.length) emit();
  };

  let first = true;
  for (const b of blocks) {
    switch (b.kind) {
      case 'h1':
        ensure(20);
        write(b.runs, 20, PAGE.left, width, INK, true);
        if (first) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8.5);
          doc.setTextColor(...MUTED);
          doc.text(`Generated by NEXUS AI  ·  ${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`.replace('·', '-'), PAGE.left, y + 2);
          y += 5;
          doc.setDrawColor(...ACCENT);
          doc.setLineWidth(0.6);
          doc.line(PAGE.left, y, PAGE.left + 30, y);
          y += 6;
        } else y += 2;
        first = false;
        break;
      case 'h2':
        ensure(16);
        y += 3;
        write(b.runs, 14.5, PAGE.left, width, ACCENT, true);
        y += 1.5;
        break;
      case 'h3':
        ensure(12);
        y += 2;
        write(b.runs, 12, PAGE.left, width, INK, true);
        y += 0.5;
        break;
      case 'p':
        write(b.runs, 11, PAGE.left, width, INK);
        y += 1.8;
        break;
      case 'li': {
        const indent = 6 + b.depth * 6;
        ensure(6);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.setTextColor(...ACCENT);
        const marker = b.marker === '-' ? '\u2022' : b.marker;
        doc.text(b.marker === '-' ? '-' : marker, PAGE.left + indent - (b.marker === '-' ? 4 : 6), y + 11 * 0.3528);
        write(b.runs, 11, PAGE.left + indent, width - indent, INK);
        y += 1;
        break;
      }
      case 'code': {
        doc.setFont('courier', 'normal');
        doc.setFontSize(9.5);
        const lh = 9.5 * 0.3528 * 1.4;
        const wrapped = b.lines.flatMap((l) => (l ? (doc.splitTextToSize(l, width - 8) as string[]) : ['']));
        let i = 0;
        y += 1;
        while (i < wrapped.length) {
          ensure(lh * 2);
          const room = Math.max(1, Math.floor((PAGE.h - PAGE.bottom - y - 4) / lh));
          const chunk = wrapped.slice(i, i + room);
          doc.setFillColor(242, 244, 247);
          doc.rect(PAGE.left, y, width, chunk.length * lh + 4, 'F');
          doc.setTextColor(...INK);
          doc.setFont('courier', 'normal');
          chunk.forEach((l, k) => doc.text(l, PAGE.left + 4, y + 2 + (k + 0.8) * lh));
          y += chunk.length * lh + 4;
          i += chunk.length;
        }
        y += 3;
        break;
      }
      case 'hr':
        ensure(6);
        doc.setDrawColor(210, 214, 220);
        doc.setLineWidth(0.3);
        doc.line(PAGE.left, y + 2, PAGE.w - PAGE.right, y + 2);
        y += 6;
        break;
      case 'gap':
        y += 1.5;
        break;
    }
  }

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...MUTED);
    doc.text('NEXUS', PAGE.left, PAGE.h - 10);
    doc.text(`Page ${p} of ${pages}`, PAGE.w - PAGE.right, PAGE.h - 10, { align: 'right' });
  }
  return doc;
}
