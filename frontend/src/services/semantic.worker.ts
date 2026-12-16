/// <reference lib="webworker" />
// Meaning search: turns text into vectors with the MiniLM model (ONNX, runs on the CPU via WebAssembly).
// Model and runtime are served by NEXUS itself (/models, /ort), so this works offline once saved.
import { env, pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';

env.allowLocalModels = true;
env.localModelPath = '/models/';
env.allowRemoteModels = true; // falls back to Hugging Face if this deploy has no local copy
const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number } };
if (onnx.wasm) {
  onnx.wasm.wasmPaths = { mjs: '/ort/ort-wasm-simd-threaded.asyncify.mjs', wasm: '/ort/ort-wasm-simd-threaded.asyncify.wasm' };
  onnx.wasm.numThreads = 1;
}

let extractor: Promise<FeatureExtractionPipeline> | null = null;
function load(): Promise<FeatureExtractionPipeline> {
  return (extractor ??= (async () => {
    // Use NEXUS's own copy when this deploy has it (a real JSON file, not a fallback page).
    try {
      const r = await fetch('/models/Xenova/all-MiniLM-L6-v2/config.json');
      env.allowLocalModels = r.ok && (r.headers.get('content-type') ?? '').includes('json');
    } catch {
      env.allowLocalModels = true; // offline: whatever was saved is local
    }
    return (await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (p: unknown) => self.postMessage({ type: 'progress', p }),
    })) as FeatureExtractionPipeline;
  })());
}

self.onmessage = async (e: MessageEvent<{ id: number; type: 'load' | 'embed'; texts?: string[] }>) => {
  const { id, type, texts } = e.data;
  try {
    const ex = await load();
    if (type === 'load') {
      self.postMessage({ id, ok: true });
      return;
    }
    const out = await ex(texts ?? [], { pooling: 'mean', normalize: true });
    const data = out.data as Float32Array;
    self.postMessage({ id, ok: true, data, dims: out.dims }, [data.buffer]);
  } catch (err) {
    extractor = null;
    self.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
