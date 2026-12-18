/** Messages and records shared by the offline-Wikipedia worker and the page. */

export interface EncFile {
  path: string;
  size: number;
}

export type ToWorker = { type: 'start'; files: EncFile[] | null; done: Record<string, number> } | { type: 'stop' };

export type FromWorker =
  | { type: 'files'; files: EncFile[] }
  | { type: 'file'; path: string; index: number; rowGroups: number }
  | { type: 'progress'; path: string; rowGroupsDone: number; added: number }
  | { type: 'finished'; stopped: boolean }
  | { type: 'error'; message: string };

export interface EncRecord {
  /** Lower-case title (key). */
  id: string;
  t: string;
  d?: string;
  x: string;
  /** Title words (search index). */
  tw: string[];
}

