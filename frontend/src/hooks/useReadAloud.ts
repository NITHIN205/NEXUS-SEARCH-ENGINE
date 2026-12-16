import { useCallback, useEffect, useRef, useState } from 'react';
import { API_BASE_URL, request } from '../services/api';
import { vaultHeaders, vaultState } from '../services/vault';

const KEY = 'nexus.readAloud';

function load(key: string): boolean {
  try {
    return localStorage.getItem(key) !== 'off';
  } catch {
    return true;
  }
}

/** Converts model citation styles such as 【1†L1-L9】 into [1]. */
export function normalizeCitations(text: string): string {
  return text.replace(/【\s*(\d{1,2})(?:\s*†[^】]*)?】/g, '[$1]');
}

/** Turns an AI answer (Markdown with [n] citations) into plain sentences for speech. */
export function speakableText(markdown: string): string {
  return normalizeCitations(markdown)
    .replace(/\[\d{1,2}(?:\s*[,;]\s*\d{1,2})*\]/g, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\s][^*]*)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,4}\s+/gm, '')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/\.(\s*\.)+/g, '.')
    .replace(/[:;]\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,!?])/g, '$1')
    .trim();
}

/* ---------- Indian-English voice selection (browser speech) ---------- */

/** Best Indian voices first: natural/neural ones, then Google, Apple, Hindi (reads English with an Indian accent), then any en-IN. */
const PREFERRED = [
  /neerja.*(natural|online)/i,
  /prabhat.*(natural|online)/i,
  /(natural|online).*(india|en-in)/i,
  /google.*(india|en-in)/i,
  /(rishi|veena|isha|sangeeta).*(enhanced|premium)/i,
  /\b(rishi|isha|veena|sangeeta)\b/i,
];

export function pickIndianVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  for (const re of PREFERRED) {
    const v = voices.find((x) => re.test(`${x.name} ${x.lang}`));
    if (v) return v;
  }
  const enIn = voices.filter((v) => /^en[-_]IN/i.test(v.lang));
  const remote = enIn.find((v) => !v.localService);
  if (remote) return remote;
  const googleHindi = voices.find((v) => /^hi[-_]IN/i.test(v.lang) && /google/i.test(v.name));
  if (googleHindi) return googleHindi;
  return enIn[0] ?? null;
}

function voicesReady(): Promise<SpeechSynthesisVoice[]> {
  const now = window.speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => resolve(window.speechSynthesis.getVoices());
    window.speechSynthesis.addEventListener('voiceschanged', done, { once: true });
    window.setTimeout(done, 1500);
  });
}

/** Sentence-sized chunks so speech has natural pauses and long answers never get cut off. */
function sentences(text: string): string[] {
  const parts = text.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) ?? [text];
  const out: string[] = [];
  for (const p of parts.map((s) => s.trim()).filter(Boolean)) {
    if (out.length && (out[out.length - 1].length + p.length < 60)) out[out.length - 1] += ` ${p}`;
    else out.push(p);
  }
  return out;
}

/* ---------- backend helpers ---------- */


type VoiceStatus = { neuralVoice: boolean; voice: string | null; teacherMode: boolean };
let statusPromise: Promise<VoiceStatus | null> | null = null;
function voiceStatus(): Promise<VoiceStatus | null> {
  if (vaultState().privateMode) return Promise.resolve(null); // private mode: browser voice only
  statusPromise ??= request<VoiceStatus>('/api/voice/status').catch(() => {
    statusPromise = null;
    return null;
  });
  return statusPromise;
}

/* ---------- natural voice kept on this device (plays offline in the same voice) ---------- */

const VOICE_CACHE = 'nexus-voice-v1';
const SCRIPT_KEY = 'nexus.voiceScripts.v1';

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36) + text.length.toString(36);
}
const answerKey = (answer: string) => hash(answer.replace(/\s+/g, ' ').trim());

function readScripts(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(SCRIPT_KEY) || '{}') as Record<string, string>;
  } catch {
    return {};
  }
}
function saveScript(answer: string, script: string) {
  if (vaultState().privateMode) return;
  try {
    const all = readScripts();
    all[answerKey(answer)] = script;
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 300))) delete all[k];
    localStorage.setItem(SCRIPT_KEY, JSON.stringify(all));
  } catch {
    /* storage full */
  }
}

async function cachedAudio(text: string): Promise<string | null> {
  try {
    if (typeof caches === 'undefined') return null;
    const hit = await (await caches.open(VOICE_CACHE)).match(`/voice-cache/${hash(text)}.mp3`);
    return hit ? URL.createObjectURL(await hit.blob()) : null;
  } catch {
    return null;
  }
}

async function keepAudio(text: string, blob: Blob) {
  try {
    if (typeof caches === 'undefined' || vaultState().privateMode) return;
    await (await caches.open(VOICE_CACHE)).put(`/voice-cache/${hash(text)}.mp3`, new Response(blob, { headers: { 'Content-Type': 'audio/mpeg' } }));
  } catch {
    /* storage full: it still plays now */
  }
}

async function teacherScript(question: string, answer: string): Promise<string> {
  const saved = readScripts()[answerKey(answer)];
  // Offline (or saved before): the same spoken lesson as last time, so the saved recordings match.
  if (saved && (!navigator.onLine || (await hasAudio(saved)))) return saved;
  try {
    const res = await request<{ script: string }>('/api/voice/narrate', {
      method: 'POST',
      body: JSON.stringify({ question, answer }),
    });
    const script = res.script?.trim() || speakableText(answer);
    saveScript(answer, script);
    return script;
  } catch {
    return saved || speakableText(answer);
  }
}

/** True when every part of this script was recorded in the natural voice on this device. */
async function hasAudio(script: string): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  try {
    const cache = await caches.open(VOICE_CACHE);
    for (const part of audioChunks(script)) if (!(await cache.match(`/voice-cache/${hash(part)}.mp3`))) return false;
    return true;
  } catch {
    return false;
  }
}

async function neuralAudio(text: string): Promise<string | null> {
  const saved = await cachedAudio(text);
  if (saved) return saved;
  if (!navigator.onLine) return null;
  try {
    const res = await fetch(`${API_BASE_URL}/api/voice/speak`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...vaultHeaders() },
      body: JSON.stringify({ text: text.slice(0, 2400) }),
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    void keepAudio(text, blob);
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

/** First chunk is one short sentence (fast to generate); later chunks are a few sentences each. */
function audioChunks(text: string): string[] {
  const parts = sentences(text);
  if (parts.length <= 1) return [text];
  const out: string[] = [parts[0]];
  let cur = '';
  for (const p of parts.slice(1)) {
    if (cur && cur.length + p.length > 450) {
      out.push(cur);
      cur = p;
    } else cur = cur ? `${cur} ${p}` : p;
  }
  if (cur) out.push(cur);
  return out;
}

export type ReadAloudState = 'idle' | 'preparing' | 'speaking';

/**
 * Reads answers aloud like a teacher explaining to a student, in an Indian-English voice:
 * the answer is rewritten as a short spoken lesson, then played with the natural server voice
 * when configured, otherwise with the best Indian voice the browser has. The on/off choice is remembered.
 */
export function useReadAloud(storageKey: string = KEY) {
  const supported = typeof window !== 'undefined' && ('speechSynthesis' in window || 'Audio' in window);
  const [enabled, setEnabledState] = useState(() => load(storageKey));
  const [state, setState] = useState<ReadAloudState>('idle');
  const [voiceName, setVoiceName] = useState<string | null>(null);
  const run = useRef(0);
  const audio = useRef<HTMLAudioElement | null>(null);

  const stop = useCallback(() => {
    run.current++;
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    if (audio.current) {
      audio.current.pause();
      URL.revokeObjectURL(audio.current.src);
      audio.current = null;
    }
    setState('idle');
  }, []);

  const speakBrowser = useCallback(async (text: string, id: number) => {
    if (!('speechSynthesis' in window)) return setState('idle');
    const voice = pickIndianVoice(await voicesReady());
    if (id !== run.current) return;
    setVoiceName(voice ? voice.name : null);
    const chunks = sentences(text);
    const synth = window.speechSynthesis;
    // Chrome/Brave can get stuck paused, and a speak() right after cancel() is sometimes dropped.
    synth.cancel();
    synth.resume();
    await new Promise((r) => window.setTimeout(r, 60));
    if (id !== run.current) return;
    try {
    chunks.forEach((chunk, i) => {
      const u = new SpeechSynthesisUtterance(chunk);
      u.lang = voice?.lang ?? 'en-IN';
      if (voice) u.voice = voice;
      u.rate = 0.92;
      u.pitch = 1;
      if (i === chunks.length - 1) {
        u.onend = () => id === run.current && setState('idle');
      }
      u.onerror = () => id === run.current && setState('idle');
      window.speechSynthesis.speak(u);
    });
    setState('speaking');
    } catch {
      setState('idle');
    }
  }, []);

  /** Plays text as-is: the natural Indian voice when the server has one, otherwise the best browser voice. */
  const play = useCallback(
    async (script: string, id: number) => {
      const status = await voiceStatus();
      if (id !== run.current) return;
      // Offline: the natural voice still plays when this was recorded before.
      const recorded = !status?.neuralVoice && (await hasAudio(script));
      if (id !== run.current) return;
      if (status?.neuralVoice || recorded) {
        // Short first part so speech starts quickly; the rest is generated while it plays.
        const pending = audioChunks(script).map((p) => neuralAudio(p));
        const discard = (from: number) => pending.slice(from).forEach((u) => void u.then((x) => x && URL.revokeObjectURL(x)));
        let started = false;
        for (let i = 0; i < pending.length; i++) {
          const url = await pending[i];
          if (id !== run.current) {
            if (url) URL.revokeObjectURL(url);
            discard(i + 1);
            return;
          }
          if (!url) {
            if (!started) {
              discard(i + 1);
              break; // natural voice unavailable: use the browser voice
            }
            continue;
          }
          if (!started) setVoiceName(`${status?.voice ?? 'Natural'} (Indian English)${recorded ? ' · saved on this device' : ''}`);
          const ok = await playUrl(url, id, !started);
          URL.revokeObjectURL(url);
          if (!ok) {
            discard(i + 1);
            if (!started && id === run.current) break; // autoplay blocked: browser voice
            return;
          }
          started = true;
        }
        if (started) {
          if (id === run.current) {
            audio.current = null;
            setState('idle');
          }
          return;
        }
      }
      await speakBrowser(script, id);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [speakBrowser],
  );

  /** Plays one audio clip to the end; false if it could not start or was stopped. */
  const playUrl = useCallback((url: string, id: number, first: boolean) => {
    return new Promise<boolean>((resolve) => {
      const a = new Audio(url);
      audio.current = a;
      a.onended = () => resolve(id === run.current);
      a.onerror = () => resolve(false);
      a.onpause = () => {
        if (!a.ended) resolve(false);
      };
      a.play().then(
        () => {
          if (first) setState('speaking');
        },
        () => {
          audio.current = null;
          resolve(false);
        },
      );
    });
  }, []);

  /** Explains the answer aloud. */
  const speak = useCallback(
    async (question: string, answer: string) => {
      if (!supported || !answer) return;
      stop();
      const id = run.current;
      setState('preparing');
      const script = await teacherScript(question, answer);
      if (id !== run.current) return;
      await play(script, id);
    },
    [supported, stop, play],
  );

  /**
   * Adds text to the end of what is being spoken, without interrupting it (browser voice, starts instantly).
   * Used to speak an answer sentence by sentence while it is still being written.
   */
  const chain = useRef<Promise<void>>(Promise.resolve());
  const queue = useCallback((text: string) => {
    if (!('speechSynthesis' in window)) return;
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const id = run.current;
    chain.current = chain.current.then(async () => {
      const voice = pickIndianVoice(await voicesReady());
      if (id !== run.current) return;
      setVoiceName(voice ? voice.name : null);
      const synth = window.speechSynthesis;
      synth.resume();
      for (const chunk of sentences(clean)) {
        const u = new SpeechSynthesisUtterance(chunk);
        if (voice) {
          u.voice = voice;
          u.lang = voice.lang;
        }
        u.rate = 1;
        const done = () =>
          window.setTimeout(() => {
            if (id === run.current && !synth.speaking && !synth.pending) setState('idle');
          }, 80);
        u.onend = done;
        u.onerror = done;
        synth.speak(u);
      }
      setState('speaking');
    });
  }, []);

  /** Reads a message aloud exactly as written (e.g. a popup), in the same voice. */
  const say = useCallback(
    async (text: string) => {
      const clean = text.replace(/#(\d+)/g, 'number $1').replace(/\s+/g, ' ').trim();
      if (!supported || !clean) return;
      stop();
      const id = run.current;
      setState('preparing');
      await play(clean, id);
    },
    [supported, stop, play],
  );

  const setEnabled = useCallback(
    (on: boolean) => {
      setEnabledState(on);
      try {
        localStorage.setItem(storageKey, on ? 'on' : 'off');
      } catch {
        // storage unavailable: the choice lasts for this page only
      }
      if (!on) stop();
    },
    [stop, storageKey],
  );

  useEffect(() => () => stop(), [stop]);

  return { supported, enabled, setEnabled, state, speaking: state !== 'idle', voiceName, speak, say, queue, stop };
}
