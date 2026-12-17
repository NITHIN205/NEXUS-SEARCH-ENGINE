/// <reference lib="webworker" />
// Voice search on the device: turns recorded speech into text with the Whisper model
// (ONNX, runs on the CPU via WebAssembly). Used in browsers whose built-in speech recognition
// doesn't work (Brave, Firefox) or when there's no internet. The model is downloaded once,
// kept in the browser's cache, and works offline after that.
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';

const MODEL = 'Xenova/whisper-base.en';

env.allowLocalModels = false;
env.allowRemoteModels = true;
env.useBrowserCache = true;
const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number } };
if (onnx.wasm) {
  onnx.wasm.wasmPaths = { mjs: '/ort/ort-wasm-simd-threaded.asyncify.mjs', wasm: '/ort/ort-wasm-simd-threaded.asyncify.wasm' };
  onnx.wasm.numThreads = 1;
}

let asr: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
function load(): Promise<AutomaticSpeechRecognitionPipeline> {
  return (asr ??= (async () =>
    (await pipeline('automatic-speech-recognition', MODEL, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (p: unknown) => self.postMessage({ type: 'progress', p }),
    })) as AutomaticSpeechRecognitionPipeline)());
}

self.onmessage = async (e: MessageEvent<{ id: number; type: 'load' | 'transcribe'; audio?: Float32Array }>) => {
  const { id, type, audio } = e.data;
  try {
    const model = await load();
    if (type === 'load') {
      self.postMessage({ id, ok: true });
      return;
    }
    const out = (await model(audio ?? new Float32Array(0))) as { text?: string } | { text?: string }[];
    const text = (Array.isArray(out) ? out.map((o) => o.text ?? '').join(' ') : out.text ?? '').trim();
    self.postMessage({ id, ok: true, text });
  } catch (err) {
    asr = null;
    self.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
