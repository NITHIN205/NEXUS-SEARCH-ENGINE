import { loadOfflineDocs, stem, terms } from './offlineLibrary';
import { listDeviceDocs } from './deviceDocs';

/** One page of a PDF on this device, for page-by-page search offline (like "PDF content" online). */
export interface PdfPage {
  docKey: string;
  title: string;
  filename: string;
  page: number;
  pageCount: number;
  text: string;
}

export async function loadPdfPages(): Promise<PdfPage[]> {
  const [docs, device] = await Promise.all([loadOfflineDocs().catch(() => []), listDeviceDocs().catch(() => [])]);
  const out: PdfPage[] = [];
  for (const d of docs) {
    if (d.fileType !== 'PDF') continue;
    if (d.pages?.length) {
      for (const [n, text] of d.pages) out.push({ docKey: `doc-${d.id}`, title: d.title, filename: d.filename, page: n, pageCount: d.pageCount ?? d.pages.length, text });
    }
  }
  for (const d of device) {
    if (d.fileType !== 'PDF' || d.status !== 'saved' || !d.text.includes('\f')) continue;
    const parts = d.text.split('\f');
    parts.forEach((text, i) => out.push({ docKey: `device-${d.id}`, title: d.title, filename: d.filename, page: i + 1, pageCount: parts.length, text: text.trim() }));
  }
  return out;
}

export interface PageHit {
  page: PdfPage;
  score: number;
  /** 0–100, relative to the best page. */
  percent: number;
  lines: string[];
  matched: number;
  wanted: number;
}

/** BM25 over pages, with the lines that contain the search words. */
export function searchPages(pages: PdfPage[], query: string, limit = 10): PageHit[] {
  const q = [...new Set(terms(query))];
  if (!q.length || !pages.length) return [];
  const tokenized = pages.map((p) => terms(p.text));
  const avg = tokenized.reduce((a, t) => a + t.length, 0) / tokenized.length || 1;
  const df = new Map<string, number>();
  for (const t of tokenized) for (const w of new Set(t)) if (q.includes(w)) df.set(w, (df.get(w) ?? 0) + 1);
  const N = pages.length;
  const scored: { i: number; score: number; matched: number }[] = [];
  tokenized.forEach((toks, i) => {
    if (!toks.length) return;
    const tf = new Map<string, number>();
    for (const w of toks) if (q.includes(w)) tf.set(w, (tf.get(w) ?? 0) + 1);
    if (!tf.size) return;
    let score = 0;
    for (const [w, f] of tf) {
      const idf = Math.log(1 + (N - (df.get(w) ?? 0) + 0.5) / ((df.get(w) ?? 0) + 0.5));
      score += (idf * f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (toks.length / avg)));
    }
    // Pages with every word of the question come first.
    score *= 1 + tf.size / q.length;
    scored.push({ i, score, matched: tf.size });
  });
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0]?.score || 1;
  const want = new Set(q);
  return scored.slice(0, limit).map(({ i, score, matched }) => {
    const p = pages[i];
    const lines = p.text
      .split(/\n+/)
      .map((l) => l.trim())
      .filter((l) => l.length > 2 && (l.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).some((w) => want.has(stem(w))))
      .slice(0, 4)
      .map((l) => (l.length > 260 ? `${l.slice(0, 257)}…` : l));
    return { page: p, score, percent: Math.max(1, Math.round((score / best) * 100)), lines, matched, wanted: q.length };
  });
}
