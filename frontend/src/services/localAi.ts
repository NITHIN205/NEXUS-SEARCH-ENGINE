import { useSyncExternalStore } from 'react';
import type { MLCEngineInterface, ChatCompletionMessageParam } from '@mlc-ai/web-llm';

/**
 * Local AI: an open-weight language model (Qwen, Llama, Gemma) that runs inside the browser on the
 * device's graphics chip (WebGPU, via WebLLM). The model is downloaded once while online and kept in
 * the browser's storage; after that, answers are generated on this device with no internet and no
 * cloud AI. Nothing typed into the local AI leaves the device.
 */

export interface LocalModel {
  id: string;
  name: string;
  note: string;
  /** Graphics memory needed, from WebLLM's model list (MB). */
  vramMB: number;
}

/** Models offered in NEXUS (all 4-bit, instruction-tuned). The first is the default. */
const MODELS: Omit<LocalModel, 'vramMB'>[] = [
  { id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 · 1.5B', note: 'Recommended · good answers, explanations and code' },
  { id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 · 0.5B', note: 'Smallest and fastest · phones and older laptops' },
  { id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC', name: 'Llama 3.2 · 1B', note: 'Meta · fast general answers' },
  { id: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 Coder · 1.5B', note: 'Best for coding help' },
  { id: 'gemma-2-2b-it-q4f16_1-MLC-1k', name: 'Gemma 2 · 2B', note: 'Google · short conversations' },
  { id: 'Qwen2.5-3B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 · 3B', note: 'Smartest · needs a strong graphics chip' },
];

const MODEL_KEY = 'nexus.localAi.model';

export type Support = 'checking' | 'ok' | 'no-webgpu' | 'no-adapter';
export type EngineStatus = 'idle' | 'downloading' | 'loading' | 'ready' | 'generating' | 'error';

export interface LocalAiState {
  support: Support;
  models: LocalModel[];
  /** The model the user picked (used for local answers). */
  model: string;
  /** Which models are fully downloaded on this device. */
  cached: Record<string, boolean>;
  status: EngineStatus;
  /** The model currently loaded on the graphics chip. */
  loaded: string | null;
  progress: number;
  progressText: string;
  error: string | null;
}

function savedModel(): string {
  try {
    const m = localStorage.getItem(MODEL_KEY);
    if (m && MODELS.some((x) => x.id === m)) return m;
  } catch {
    /* ignore */
  }
  return MODELS[0].id;
}

let state: LocalAiState = {
  support: 'checking',
  models: MODELS.map((m) => ({ ...m, vramMB: 0 })),
  model: savedModel(),
  cached: {},
  status: 'idle',
  loaded: null,
  progress: 0,
  progressText: '',
  error: null,
};
const listeners = new Set<() => void>();
function set(patch: Partial<LocalAiState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export function localAiState(): LocalAiState {
  return state;
}
export function useLocalAi(): LocalAiState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}

export function modelName(id: string | null | undefined): string {
  return MODELS.find((m) => m.id === id)?.name ?? id ?? '';
}

type WebLlm = typeof import('@mlc-ai/web-llm');
let lib: Promise<WebLlm> | null = null;
const webllm = () => (lib ??= import('@mlc-ai/web-llm'));

let started = false;
/** Checks WebGPU support and which models are already on this device. Safe to call many times. */
export function initLocalAi(): void {
  if (started) return;
  started = true;
  void (async () => {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
    if (!gpu) {
      set({ support: 'no-webgpu' });
      return;
    }
    try {
      const adapter = await gpu.requestAdapter();
      if (!adapter) {
        set({ support: 'no-adapter' });
        return;
      }
    } catch {
      set({ support: 'no-adapter' });
      return;
    }
    set({ support: 'ok' });
    // The AI library is large: only load it at start when a model was downloaded on this device before.
    if (hadModel()) await checkModels();
  })();
}

const HAD_KEY = 'nexus.localAi.hasModel';
function hadModel(): boolean {
  try {
    return localStorage.getItem(HAD_KEY) === '1';
  } catch {
    return false;
  }
}

let checked: Promise<void> | null = null;
/** Looks up which models are downloaded (loads the AI library once). */
export function checkModels(): Promise<void> {
  return (checked ??= refreshCached());
}

async function refreshCached(): Promise<void> {
  try {
    const w = await webllm();
    const list = w.prebuiltAppConfig.model_list;
    const models = MODELS.map((m) => ({ ...m, vramMB: Math.round(list.find((x) => x.model_id === m.id)?.vram_required_MB ?? 0) }));
    const cached: Record<string, boolean> = {};
    await Promise.all(
      MODELS.map(async (m) => {
        cached[m.id] = await w.hasModelInCache(m.id).catch(() => false);
      }),
    );
    set({ models, cached });
  } catch {
    /* the library could not load (offline before it was ever cached): leave as is */
  }
}

export function selectModel(id: string): void {
  try {
    localStorage.setItem(MODEL_KEY, id);
  } catch {
    /* ignore */
  }
  set({ model: id, error: null });
}

/** True when the picked model is on this device (answers can be given offline). */
export function localReady(s: LocalAiState = state): boolean {
  return s.support === 'ok' && !!s.cached[s.model];
}

let engine: MLCEngineInterface | null = null;
const ENGINE_MISSING =
  'The local AI engine is not saved in this browser yet. Open NEXUS once with internet and wait a minute; after that it works offline. Meanwhile the answer box above answers from offline Wikipedia.';
let preparing: Promise<void> | null = null;

/**
 * Downloads the model (first time, needs internet) and loads it onto the graphics chip.
 * Progress is reported through the state (progress / progressText).
 */
export function prepareModel(id: string = state.model): Promise<void> {
  if (state.loaded === id && engine) return Promise.resolve();
  if (preparing) return preparing;
  preparing = (async () => {
    if (state.support !== 'ok') throw new Error(supportMessage(state.support));
    const wasCached = !!state.cached[id];
    if (!wasCached && !navigator.onLine) {
      throw new Error('This model is not on this device yet. Connect to the internet once to download it.');
    }
    set({ status: wasCached ? 'loading' : 'downloading', progress: 0, progressText: wasCached ? 'Loading model…' : 'Starting download…', error: null });
    // Ask the browser to keep the model even when the disk gets full.
    void navigator.storage?.persist?.().catch(() => false);
    let w: WebLlm;
    try {
      w = await webllm();
    } catch {
      set({ status: 'error', error: ENGINE_MISSING });
      throw new Error(ENGINE_MISSING);
    }
    // Watch for a stall: no progress for a long time means something is wrong; say so instead of waiting forever.
    let lastProgress = Date.now();
    const onProgress = (r: { progress: number; text: string }) => {
      lastProgress = Date.now();
      set({ progress: r.progress, progressText: r.text });
    };
    let stallTimer = 0;
    const stalled = new Promise<never>((_, reject) => {
      stallTimer = window.setInterval(() => {
        if (Date.now() - lastProgress > (wasCached ? 120_000 : 300_000)) reject(new Error('STALLED'));
      }, 5000);
    });
    try {
      if (!engine) {
        const worker = new Worker(new URL('./localAi.worker.ts', import.meta.url), { type: 'module' });
        // A worker whose code cannot be loaded (offline and not saved yet) only fires "error": catch it.
        const workerFailed = new Promise<never>((_, reject) =>
          worker.addEventListener('error', (ev) => {
            ev.preventDefault();
            reject(new Error('ENGINE_MISSING'));
          }),
        );
        try {
          engine = await Promise.race([w.CreateWebWorkerMLCEngine(worker, id, { initProgressCallback: onProgress }), workerFailed, stalled]);
        } catch (err) {
          worker.terminate();
          throw err;
        }
      } else {
        engine.setInitProgressCallback(onProgress);
        await Promise.race([engine.reload(id), stalled]);
      }
      window.clearInterval(stallTimer);
      try {
        localStorage.setItem(HAD_KEY, '1');
      } catch {
        /* ignore */
      }
      set({ status: 'ready', loaded: id, progress: 1, progressText: '', cached: { ...state.cached, [id]: true } });
      // Keep the rest of NEXUS (readers, OCR) on the device too, for full offline use.
      void import('./pwa').then((m) => m.warmOfflineReaders()).catch(() => undefined);
    } catch (e) {
      window.clearInterval(stallTimer);
      engine = null;
      const msg = e instanceof Error ? e.message : String(e);
      set({
        status: 'error',
        loaded: null,
        error: msg === 'ENGINE_MISSING'
          ? ENGINE_MISSING
          : msg === 'STALLED'
            ? 'Loading the model is taking far too long. Pick a smaller model (Qwen 2.5 · 1.5B) in the AI chip, or reload the page.'
            : /fetch|network|Failed to fetch/i.test(msg) && !navigator.onLine
              ? 'Part of this model is not on this device. Connect to the internet once and click Get again to finish the download.'
              : /fetch|network|Failed to fetch/i.test(msg)
          ? 'The download was interrupted. Check the internet connection and try again (it continues where it stopped).'
          : /memory|OOM|device lost|allocate/i.test(msg)
            ? 'This device does not have enough graphics memory for this model. Pick a smaller one (Qwen 2.5 · 0.5B).'
            : msg,
      });
      throw e;
    }
  })().finally(() => {
    preparing = null;
  });
  return preparing;
}

/** Deletes a downloaded model from this device. */
export async function removeModel(id: string): Promise<void> {
  const w = await webllm();
  if (state.loaded === id && engine) {
    await engine.unload().catch(() => undefined);
    set({ loaded: null, status: 'idle' });
  }
  await w.deleteModelAllInfoInCache(id);
  set({ cached: { ...state.cached, [id]: false } });
}

export function supportMessage(s: Support): string {
  return s === 'no-webgpu'
    ? 'This browser cannot run local AI (it needs WebGPU). Use Chrome, Edge or Brave on a laptop, or Chrome on a recent Android phone.'
    : s === 'no-adapter'
      ? 'Local AI needs a graphics chip (WebGPU) and none is available. Turn on hardware acceleration in the browser settings.'
      : 'Checking whether this device can run local AI…';
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Streams an answer from the local model. Runs one generation at a time; aborting the signal stops it.
 * Never touches the network once the model is on the device.
 */
export function generateLocal(
  messages: ChatCompletionMessageParam[],
  onDelta: (text: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  const run = async () => {
    await prepareModel(state.model);
    if (!engine) throw new Error('The local model is not loaded.');
    if (signal?.aborted) return '';
    set({ status: 'generating' });
    let full = '';
    const stop = () => void engine?.interruptGenerate();
    signal?.addEventListener('abort', stop);
    try {
      const stream = await engine.chat.completions.create({ messages, stream: true, temperature: 0.4, max_tokens: 1200 });
      for await (const chunk of stream) {
        const d = chunk.choices[0]?.delta?.content ?? '';
        if (d) {
          full += d;
          onDelta(d);
        }
        if (signal?.aborted) break;
      }
      return full;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/device lost|disposed/i.test(msg)) {
        engine = null;
        set({ loaded: null });
      }
      throw e;
    } finally {
      signal?.removeEventListener('abort', stop);
      if (state.status === 'generating') set({ status: 'ready' });
    }
  };
  const p = queue.then(run, run);
  queue = p.catch(() => undefined);
  return p;
}
