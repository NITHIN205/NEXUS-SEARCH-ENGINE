import { useEffect, useState } from 'react';
import { LOCAL_DOCS, withStore, syncOfflineLibrary, type SearchItem } from './offlineLibrary';
import { uploadDocument } from './documentService';
import { vaultState } from './vault';

/**
 * Documents added on this device, readable with no internet: text is extracted in the browser
 * (PDF with pdf.js, DOCX with mammoth, photos and scanned pages with Tesseract OCR). They are
 * searchable offline and used by the local AI. Files for the public library are uploaded to NEXUS
 * automatically when the internet is back.
 */

export interface DeviceDoc {
  id: string;
  title: string;
  filename: string;
  fileType: string;
  size: number;
  text: string;
  addedAt: string;
  /** reading → saved (on device) → uploading → (removed after upload; the server copy takes over) */
  status: 'reading' | 'saved' | 'uploading' | 'failed';
  /** Waiting to be uploaded to the NEXUS library when online. */
  pending: boolean;
  /** Original file, kept until it is uploaded. */
  file?: Blob;
  note?: string;
}

const SERVER_TYPES = ['txt', 'pdf', 'docx', 'png', 'jpg', 'jpeg', 'webp'];
const DEVICE_TYPES = [...SERVER_TYPES, 'md', 'csv', 'html', 'htm'];
export const DEVICE_ACCEPT = DEVICE_TYPES.map((e) => `.${e}`).join(',');
/** Most pages of a scanned PDF read with OCR on the device (OCR is slow on phones). */
const MAX_OCR_PAGES = 30;

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

export async function listDeviceDocs(): Promise<DeviceDoc[]> {
  const all = ((await withStore<DeviceDoc[]>(LOCAL_DOCS, 'readonly', (s) => s.getAll())) ?? []) as DeviceDoc[];
  return all.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
}

async function put(doc: DeviceDoc) {
  await withStore(LOCAL_DOCS, 'readwrite', (s) => s.put(doc));
  changed();
}

export async function deleteDeviceDoc(id: string): Promise<void> {
  await withStore(LOCAL_DOCS, 'readwrite', (s) => s.delete(id));
  changed();
}

export function useDeviceDocs(): DeviceDoc[] | null {
  const [docs, setDocs] = useState<DeviceDoc[] | null>(null);
  useEffect(() => {
    const load = () => void listDeviceDocs().then(setDocs, () => setDocs([]));
    load();
    listeners.add(load);
    return () => {
      listeners.delete(load);
    };
  }, []);
  return docs;
}

export function deviceDocItem(d: DeviceDoc): SearchItem {
  return { key: `device-${d.id}`, kind: 'doc', title: d.title, where: `${d.filename} (on this device)`, fileType: d.fileType, text: d.text };
}

/* ------------------------------------------------------------------ text extraction */

const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');

type OcrWorker = { recognize: (img: Blob | HTMLCanvasElement) => Promise<{ data: { text: string } }>; terminate: () => Promise<unknown> };
let ocrWorker: Promise<OcrWorker> | null = null;
function ocr(): Promise<OcrWorker> {
  return (ocrWorker ??= (async () => {
    const { createWorker } = await import('tesseract.js');
    // Engine and English data are served by NEXUS itself (cached for offline use), never a CDN.
    return (await createWorker('eng', 1, {
      workerPath: '/tesseract/worker.min.js',
      corePath: '/tesseract',
      langPath: '/tesseract/lang',
      workerBlobURL: false,
    })) as unknown as OcrWorker;
  })().catch((e) => {
    ocrWorker = null;
    throw e;
  }));
}

async function readPdf(file: Blob, onNote: (n: string) => void): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const pdf = await task.promise;
  const pages: string[] = [];
  let ocrDone = 0;
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    let text = content.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : ' ') : '')).join('');
    if (text.replace(/\s/g, '').length < 20 && ocrDone < MAX_OCR_PAGES) {
      // Scanned page: draw it and read it with OCR.
      onNote(`Reading scanned page ${i} of ${pdf.numPages} with OCR…`);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise;
      text = (await (await ocr()).recognize(canvas)).data.text;
      ocrDone++;
    }
    pages.push(text.trim());
    page.cleanup();
  }
  await task.destroy();
  // A form-feed between pages keeps the page numbers for page-by-page search.
  return pages.join('\n\f\n');
}

async function readDocx(file: Blob): Promise<string> {
  const mammoth = await import('mammoth');
  const res = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return res.value;
}

function readHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,noscript,nav,footer').forEach((n) => n.remove());
  return (doc.body?.innerText || doc.body?.textContent || '').replace(/\n{3,}/g, '\n\n');
}

export async function extractText(file: File, onNote: (n: string) => void = () => undefined): Promise<string> {
  const ext = extOf(file.name);
  if (ext === 'pdf') return readPdf(file, onNote);
  if (ext === 'docx') return readDocx(file);
  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
    onNote('Reading the text in the image with OCR…');
    return (await (await ocr()).recognize(file)).data.text;
  }
  const raw = await file.text();
  return ext === 'html' || ext === 'htm' ? readHtml(raw) : raw;
}

/* ------------------------------------------------------------------ adding and uploading */

export function deviceFileProblem(file: File): string | null {
  if (!DEVICE_TYPES.includes(extOf(file.name))) return `Unsupported format. Use ${DEVICE_TYPES.map((e) => `.${e}`).join(', ')}.`;
  if (file.size === 0) return 'The file is empty.';
  if (file.size > 60 * 1024 * 1024) return 'Files over 60 MB cannot be read on the device.';
  return null;
}

/** Reads files on this device (works offline) and keeps them in the device library. */
export async function addDeviceFiles(files: FileList | File[]): Promise<void> {
  for (const file of Array.from(files)) {
    const ext = extOf(file.name);
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const base: DeviceDoc = {
      id,
      title: file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim() || file.name,
      filename: file.name,
      fileType: ext.toUpperCase(),
      size: file.size,
      text: '',
      addedAt: new Date().toISOString(),
      status: 'reading',
      // Only the public library is uploaded later; private workspaces need the server online.
      pending: SERVER_TYPES.includes(ext) && vaultState().workspaceId == null,
      file,
    };
    const problem = deviceFileProblem(file);
    if (problem) {
      await put({ ...base, status: 'failed', pending: false, file: undefined, note: problem });
      continue;
    }
    await put(base);
    try {
      const text = (await extractText(file, (note) => void put({ ...base, note }))).replace(/\u0000/g, ' ').trim();
      if (!text) throw new Error('No readable text was found in this file.');
      await put({ ...base, text, status: 'saved', note: undefined });
    } catch (e) {
      await put({ ...base, status: 'failed', pending: false, file: undefined, note: e instanceof Error ? e.message : String(e) });
    }
  }
  void uploadPending();
}

let uploading = false;
/** When online, uploads files added offline to the NEXUS library; the server copy then replaces the device copy. */
export async function uploadPending(): Promise<void> {
  if (uploading || !navigator.onLine || vaultState().workspaceId != null) return;
  uploading = true;
  try {
    const docs = await listDeviceDocs();
    let any = false;
    for (const d of docs) {
      if (!d.pending || d.status !== 'saved' || !d.file) continue;
      await put({ ...d, status: 'uploading' });
      try {
        const res = await uploadDocument(new File([d.file], d.filename, { type: d.file.type }), () => undefined);
        if (res.results?.[0]?.success === false) throw new Error(res.results[0].error ?? 'Upload failed');
        await deleteDeviceDoc(d.id); // now in the NEXUS library (and in the offline copy after the next sync)
        any = true;
      } catch {
        await put({ ...d, status: 'saved' }); // try again next time
        if (!navigator.onLine) break;
      }
    }
    if (any) void syncOfflineLibrary(true).catch(() => undefined);
  } finally {
    uploading = false;
  }
}
