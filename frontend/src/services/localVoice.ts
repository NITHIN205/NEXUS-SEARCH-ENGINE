/**
 * On-device voice input: records from the microphone until the user stops speaking, then turns the
 * speech into text with Whisper in a background worker (see whisper.worker.ts). Used when the
 * browser's built-in speech recognition is missing or broken (Brave, Firefox, or no internet).
 */

const SAMPLE_RATE = 16000; // what Whisper expects
const MAX_MS = 15000; // longest recording
const NO_SPEECH_MS = 7000; // give up if nothing is said
const SILENCE_AFTER_SPEECH_MS = 1300; // stop this long after the user goes quiet

export function localVoiceSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof Worker !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof (window.AudioContext ?? (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext) !== 'undefined'
  );
}

export interface Recording {
  /** Resolves with 16 kHz mono audio once recording ends (silence, time limit or stop()). */
  done: Promise<Float32Array | null>;
  stop: () => void;
  cancel: () => void;
}

/** Starts recording. Rejects (via done) with a DOMException if microphone access fails. */
export function record(onSpeechStart?: () => void): Recording {
  let stopFn: () => void = () => {};
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
    stopFn();
  };

  const done = (async () => {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    await ctx.resume().catch(() => {});
    const source = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const chunks: Float32Array[] = [];
    const started = performance.now();
    let heardSpeech = false;
    let lastLoud = started;
    let noise = 0.004;

    return await new Promise<Float32Array | null>((resolve) => {
      let finished = false;
      const finish = async () => {
        if (finished) return;
        finished = true;
        proc.disconnect();
        source.disconnect();
        stream.getTracks().forEach((t) => t.stop());
        const rate = ctx.sampleRate;
        await ctx.close().catch(() => {});
        if (cancelled || !heardSpeech || chunks.length === 0) return resolve(null);
        const total = chunks.reduce((n, c) => n + c.length, 0);
        const all = new Float32Array(total);
        let off = 0;
        for (const c of chunks) {
          all.set(c, off);
          off += c.length;
        }
        resolve(await resample(all, rate));
      };
      stopFn = () => void finish();

      proc.onaudioprocess = (ev) => {
        const data = new Float32Array(ev.inputBuffer.getChannelData(0));
        chunks.push(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
        const rms = Math.sqrt(sum / data.length);
        const now = performance.now();
        if (rms > Math.max(0.012, noise * 3)) {
          if (!heardSpeech) onSpeechStart?.();
          heardSpeech = true;
          lastLoud = now;
        } else if (!heardSpeech) {
          noise = noise * 0.9 + rms * 0.1; // learn the room's background level
        }
        const elapsed = now - started;
        if (elapsed > MAX_MS) void finish();
        else if (!heardSpeech && elapsed > NO_SPEECH_MS) void finish();
        else if (heardSpeech && now - lastLoud > SILENCE_AFTER_SPEECH_MS) void finish();
      };
      source.connect(proc);
      proc.connect(ctx.destination); // outputs silence; needed for the processor to run
    });
  })();

  return { done, stop: () => stopFn(), cancel };
}

async function resample(input: Float32Array, rate: number): Promise<Float32Array> {
  if (rate === SAMPLE_RATE) return input;
  const length = Math.ceil((input.length * SAMPLE_RATE) / rate);
  const off = new OfflineAudioContext(1, length, SAMPLE_RATE);
  const buf = off.createBuffer(1, input.length, rate);
  buf.copyToChannel(input, 0);
  const src = off.createBufferSource();
  src.buffer = buf;
  src.connect(off.destination);
  src.start();
  return new Float32Array((await off.startRendering()).getChannelData(0));
}

/* ------------------------------------------------------------------ worker */

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (text: string) => void; reject: (e: Error) => void }>();
const files = new Map<string, { loaded: number; total: number }>();
let progressListener: ((pct: number) => void) | null = null;

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./whisper.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<{ id?: number; ok?: boolean; text?: string; error?: string; type?: string; p?: unknown }>) => {
    const m = e.data;
    if (m.type === 'progress') {
      const p = m.p as { status?: string; file?: string; loaded?: number; total?: number };
      if (p?.status === 'progress' && p.file && p.total) {
        files.set(p.file, { loaded: p.loaded ?? 0, total: p.total });
        let l = 0;
        let t = 0;
        for (const f of files.values()) {
          l += f.loaded;
          t += f.total;
        }
        progressListener?.(t ? Math.min(99, Math.round((l / t) * 100)) : 0);
      }
      return;
    }
    if (m.id == null) return;
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.ok) p.resolve(m.text ?? '');
    else p.reject(new Error(m.error ?? 'Voice recognition failed'));
  };
  worker.onerror = (ev) => {
    ev.preventDefault();
    for (const p of pending.values()) p.reject(new Error('The voice engine could not start.'));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

/** Turns 16 kHz mono audio into text. onDownload reports 0–99 % while the model downloads (first use only). */
export function transcribe(audio: Float32Array, onDownload?: (pct: number) => void): Promise<string> {
  progressListener = onDownload ?? null;
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, type: 'transcribe', audio }, [audio.buffer]);
  });
}

/** Starts downloading/loading the model early so the first transcription is faster. */
export function preloadVoiceModel(): void {
  const id = nextId++;
  pending.set(id, { resolve: () => {}, reject: () => {} });
  getWorker().postMessage({ id, type: 'load' });
}
