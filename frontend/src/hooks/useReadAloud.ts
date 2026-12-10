import { useCallback, useEffect, useRef, useState } from 'react';
import { API_BASE_URL, request } from '../services/api';

const KEY = 'nexus.readAloud';

function load(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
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
  statusPromise ??= request<VoiceStatus>('/api/voice/status').catch(() => {
    statusPromise = null;
    return null;
  });
  return statusPromise;
}

async function teacherScript(question: string, answer: string): Promise<string> {
  try {
    const res = await request<{ script: string }>('/api/voice/narrate', {
      method: 'POST',
      body: JSON.stringify({ question, answer }),
    });
    return res.script?.trim() || speakableText(answer);
  } catch {
    return speakableText(answer);
  }
}

async function neuralAudio(text: string): Promise<string | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/voice/speak`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: text.slice(0, 2400) }),
    });
    if (!res.ok) return null;
    return URL.createObjectURL(await res.blob());
  } catch {
    return null;
  }
}

export type ReadAloudState = 'idle' | 'preparing' | 'speaking';

/**
 * Reads answers aloud like a teacher explaining to a student, in an Indian-English voice:
 * the answer is rewritten as a short spoken lesson, then played with the natural server voice
 * when configured, otherwise with the best Indian voice the browser has. The on/off choice is remembered.
 */
export function useReadAloud() {
  const supported = typeof window !== 'undefined' && ('speechSynthesis' in window || 'Audio' in window);
  const [enabled, setEnabledState] = useState(load);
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
      if (status?.neuralVoice) {
        const url = await neuralAudio(script);
        if (id !== run.current) {
          if (url) URL.revokeObjectURL(url);
          return;
        }
        if (url) {
          const a = new Audio(url);
          audio.current = a;
          a.onended = () => {
            if (id === run.current) setState('idle');
            URL.revokeObjectURL(url);
          };
          setVoiceName(`${status.voice ?? 'Natural'} (Indian English)`);
          try {
            await a.play();
            setState('speaking');
            return;
          } catch {
            // autoplay blocked or decode failed: fall back to the browser voice
            audio.current = null;
            URL.revokeObjectURL(url);
          }
        }
      }
      await speakBrowser(script, id);
    },
    [speakBrowser],
  );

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
        localStorage.setItem(KEY, on ? 'on' : 'off');
      } catch {
        // storage unavailable: the choice lasts for this page only
      }
      if (!on) stop();
    },
    [stop],
  );

  useEffect(() => () => stop(), [stop]);

  return { supported, enabled, setEnabled, state, speaking: state !== 'idle', voiceName, speak, say, stop };
}
