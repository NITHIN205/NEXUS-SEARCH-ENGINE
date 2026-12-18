/// <reference lib="webworker" />
import { asyncBufferFromUrl, cachedAsyncBuffer, parquetMetadataAsync, parquetReadObjects } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';
import { ENCYCLOPEDIA, openDb, terms } from './offlineDb';
import type { EncFile, EncRecord, FromWorker, ToWorker } from './encyclopediaTypes';

/**
 * Background download of "All of Wikipedia": the opening section (lead) of every English Wikipedia
 * article, read from Wikimedia's official Structured Contents dataset on Hugging Face
 * (wikimedia/structured-wikipedia, Parquet, CC BY-SA 4.0). Only the title, short description and
 * abstract columns are fetched, with HTTP range requests, so the other ~40 GB of the dataset is never
 * downloaded. Work is saved row group by row group, so a stopped download continues where it was.
 */

const HF = 'https://huggingface.co';
const REPO = 'wikimedia/structured-wikipedia';
const MAX_ABSTRACT = 1400;
const BATCH = 2000;

const post = (m: FromWorker) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);
let stopping = false;

/** fetch that refuses to fall back to downloading a whole (multi-gigabyte) file when ranges are ignored. */
const rangeOnlyFetch: typeof fetch = async (input, init) => {
  const res = await fetch(input, init);
  const wantedRange = new Headers(init?.headers).has('Range');
  if (wantedRange && res.status === 200) {
    void res.body?.cancel();
    throw new Error('The download server ignored partial requests.');
  }
  return res;
};

interface TreeEntry {
  type: 'file' | 'directory';
  path: string;
  size?: number;
  lfs?: { size: number };
}

async function tree(path: string, recursive: boolean): Promise<TreeEntry[]> {
  const out: TreeEntry[] = [];
  let url: string | null = `${HF}/api/datasets/${REPO}/tree/main${path ? `/${path}` : ''}${recursive ? '?recursive=true' : ''}`;
  for (let page = 0; url && page < 50; page++) {
    const res: Response = await fetch(url);
    if (!res.ok) throw new Error(`Hugging Face answered ${res.status} while listing the Wikipedia files.`);
    out.push(...((await res.json()) as TreeEntry[]));
    const next = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') ?? '');
    url = next ? next[1] : null;
  }
  return out;
}

const isEnglish = (p: string) => /^enwiki/i.test(p) || /(^|[._-])en$/i.test(p) || /(^|\/)enwiki[^/]*\.parquet$/i.test(p);

/** The English article files of the newest edition in the dataset. */
async function listEnglishFiles(): Promise<EncFile[]> {
  const root = await tree('', false);
  const asFiles = (entries: TreeEntry[]) =>
    entries
      .filter((e) => e.type === 'file' && e.path.endsWith('.parquet'))
      .map((e) => ({ path: e.path, size: e.lfs?.size ?? e.size ?? 0 }))
      .filter((f) => f.size > 0)
      .sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }));
  const rootFiles = asFiles(root).filter((f) => isEnglish(f.path));
  if (rootFiles.length) return rootFiles;
  const dirs = root
    .filter((e) => e.type === 'directory' && isEnglish(e.path.split('/').pop() ?? ''))
    .map((e) => e.path)
    // The current edition's folder first, then the newest dated one.
    .sort((a, b) => (a === 'enwiki_namespace_0' ? -1 : b === 'enwiki_namespace_0' ? 1 : b.localeCompare(a, 'en', { numeric: true })));
  for (const dir of dirs) {
    const files = asFiles(await tree(dir, true));
    if (files.length) return files;
  }
  throw new Error('Could not find the English Wikipedia files in the Wikimedia dataset.');
}

/** Names of the top-level columns of a Parquet file. */
function topLevelColumns(schema: { name: string; num_children?: number }[]): string[] {
  const names: string[] = [];
  let i = 1;
  const skip = (): void => {
    const n = schema[i].num_children ?? 0;
    i++;
    for (let c = 0; c < n; c++) skip();
  };
  const rootChildren = schema[0]?.num_children ?? 0;
  for (let c = 0; c < rootChildren && i < schema.length; c++) {
    names.push(schema[i].name);
    skip();
  }
  return names;
}

function cleanAbstract(text: string): string {
  let t = text.replace(/\s+\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
  if (t.length > MAX_ABSTRACT) {
    const cut = t.lastIndexOf('. ', MAX_ABSTRACT);
    t = t.slice(0, cut > MAX_ABSTRACT * 0.5 ? cut + 1 : MAX_ABSTRACT).trim();
  }
  return t;
}

function toRecord(row: Record<string, unknown>): EncRecord | null {
  const title = typeof row.name === 'string' ? row.name.trim() : '';
  const abstract = typeof row.abstract === 'string' ? cleanAbstract(row.abstract) : '';
  if (!title || abstract.length < 40) return null;
  const desc = typeof row.description === 'string' ? row.description.trim() : '';
  let tw = [...new Set(terms(title))];
  if (tw.length === 0) tw = [...new Set(title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
  return { id: title.toLowerCase(), t: title, d: desc || undefined, x: abstract, tw };
}

async function write(records: EncRecord[]): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ENCYCLOPEDIA, 'readwrite');
      const s = tx.objectStore(ENCYCLOPEDIA);
      for (const r of records) s.put(r);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('The device ran out of space for offline Wikipedia.'));
    });
  } finally {
    db.close();
  }
}

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  let last: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (!navigator.onLine || stopping) break;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw last;
}

async function run(given: EncFile[] | null, done: Record<string, number>): Promise<void> {
  const files = given?.length ? given : await listEnglishFiles();
  if (!given?.length) post({ type: 'files', files });
  for (let fi = 0; fi < files.length && !stopping; fi++) {
    const f = files[fi];
    const url = `${HF}/datasets/${REPO}/resolve/main/${f.path.split('/').map(encodeURIComponent).join('/')}`;
    // Not cached: each row group's columns are read once and then dropped, so memory stays small.
    const file = await asyncBufferFromUrl({ url, byteLength: f.size, fetch: rangeOnlyFetch });
    const metadata = await withRetry(() => parquetMetadataAsync(cachedAsyncBuffer(file)));
    const groups = metadata.row_groups;
    post({ type: 'file', path: f.path, index: fi, rowGroups: groups.length });
    const available = new Set(topLevelColumns(metadata.schema as { name: string; num_children?: number }[]));
    if (!available.has('name') || !available.has('abstract')) throw new Error('The Wikipedia files have an unexpected layout.');
    const columns = ['name', 'abstract', ...(available.has('description') ? ['description'] : [])];
    let rowStart = 0;
    for (let g = 0; g < groups.length && !stopping; g++) {
      const rows = Number(groups[g].num_rows);
      const rowEnd = rowStart + rows;
      if (g >= (done[f.path] ?? 0)) {
        const start = rowStart;
        const data = await withRetry(() => parquetReadObjects({ file, metadata, columns, rowStart: start, rowEnd, compressors }));
        let added = 0;
        let batch: EncRecord[] = [];
        for (const row of data) {
          const r = toRecord(row);
          if (!r) continue;
          batch.push(r);
          if (batch.length >= BATCH) {
            await write(batch);
            added += batch.length;
            batch = [];
          }
        }
        if (batch.length) {
          await write(batch);
          added += batch.length;
        }
        post({ type: 'progress', path: f.path, rowGroupsDone: g + 1, added });
      }
      rowStart = rowEnd;
    }
  }
  post({ type: 'finished', stopped: stopping });
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  if (e.data.type === 'stop') {
    stopping = true;
    return;
  }
  stopping = false;
  run(e.data.files, e.data.done).catch((err: unknown) => {
    const message = !navigator.onLine
      ? 'The internet went away. Click Continue when you are back online.'
      : err instanceof Error
        ? err.message
        : String(err);
    post({ type: 'error', message });
  });
};
