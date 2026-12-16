import { useSyncExternalStore } from 'react';
import { syncOfflineLibrary } from './offlineLibrary';
import { downloadPack, loadCoreKnowledge, refreshWikiCount, wikiState } from './wikiPack';
import { buildSemanticIndex } from './semantic';
import { checkModels, initLocalAi, localAiState, prepareModel, selectModel } from './localAi';
import { warmOfflineReaders } from './pwa';

/**
 * "Make NEXUS work offline": one button that prepares everything on this device, in order of
 * usefulness: the library copy, Wikipedia knowledge (full articles), meaning search, the local AI
 * model, and the app's own files. Each step is resumable; a failed step does not stop the others.
 */

export type StepId = 'library' | 'knowledge' | 'meaning' | 'ai' | 'files';
export interface Step {
  id: StepId;
  label: string;
  status: 'waiting' | 'running' | 'done' | 'skipped' | 'failed';
  note?: string;
}

const DONE_KEY = 'nexus.offline.setupDone';
const STEPS: Omit<Step, 'status'>[] = [
  { id: 'library', label: 'Your documents' },
  { id: 'knowledge', label: 'Wikipedia knowledge (full articles)' },
  { id: 'meaning', label: 'Meaning search' },
  { id: 'ai', label: 'Offline AI model' },
  { id: 'files', label: 'NEXUS app files' },
];

interface SetupState {
  running: boolean;
  steps: Step[];
  done: boolean;
}

function wasDone(): boolean {
  try {
    return localStorage.getItem(DONE_KEY) === '1';
  } catch {
    return false;
  }
}

let state: SetupState = { running: false, steps: STEPS.map((s) => ({ ...s, status: 'waiting' })), done: wasDone() };
const listeners = new Set<() => void>();
function set(p: Partial<SetupState>) {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}
function step(id: StepId, p: Partial<Step>) {
  set({ steps: state.steps.map((s) => (s.id === id ? { ...s, ...p } : s)) });
}
export function useOfflineSetup(): SetupState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}

/** A model that suits this device: small on phones and low-memory devices, Qwen 1.5B elsewhere. */
function pickModel(): string {
  const current = localAiState();
  if (current.cached[current.model]) return current.model;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  const phone = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  return phone || mem < 6 ? 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC' : 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC';
}

async function waitForSupport(): Promise<string> {
  initLocalAi();
  for (let i = 0; i < 50 && localAiState().support === 'checking'; i++) await new Promise((r) => setTimeout(r, 100));
  return localAiState().support;
}

export async function runOfflineSetup(): Promise<void> {
  if (state.running) return;
  if (!navigator.onLine) return;
  set({ running: true, steps: STEPS.map((s) => ({ ...s, status: 'waiting' })) });
  const run = async (id: StepId, fn: () => Promise<string | void>) => {
    step(id, { status: 'running' });
    try {
      const note = await fn();
      step(id, { status: 'done', note: note || undefined });
    } catch (e) {
      step(id, { status: 'failed', note: e instanceof Error ? e.message : String(e) });
    }
  };

  await run('library', async () => {
    await syncOfflineLibrary(true);
  });
  await run('knowledge', async () => {
    await loadCoreKnowledge();
    for (const pack of ['vital', 'science'] as const) {
      await downloadPack(pack);
      if (wikiState().error) throw new Error(wikiState().error!);
    }
    await refreshWikiCount();
    return `${wikiState().count.toLocaleString()} articles on this device`;
  });
  await run('meaning', async () => {
    await buildSemanticIndex();
  });
  const support = await waitForSupport();
  if (support !== 'ok') {
    step('ai', { status: 'skipped', note: 'This browser cannot run a local AI model; answers come from the saved knowledge instead.' });
  } else {
    await run('ai', async () => {
      await checkModels();
      const id = pickModel();
      selectModel(id);
      await prepareModel(id);
    });
  }
  await run('files', async () => {
    await warmOfflineReaders();
  });
  const ok = state.steps.every((s) => s.status === 'done' || s.status === 'skipped');
  try {
    if (ok) localStorage.setItem(DONE_KEY, '1');
  } catch {
    /* ignore */
  }
  set({ running: false, done: ok });
}
