import { useSyncExternalStore } from 'react';
import keyboardUrl from '../assets/sounds/keyboard.mp3';
import { KEYBOARD_KEYS } from '../assets/sounds/keyboardKeys';

/**
 * Real keyboard sound while an AI answer is typed out letter by letter. Every letter plays a recording
 * of that very key being pressed and released (Cherry MX Brown keyboard, from the MIT-licensed Mechvibes
 * sound pack), at a human typing rhythm. The recording is part of the site, so it also works offline.
 * On by default; the choice is remembered on this device.
 */
const KEY = 'nexus.typingSound';
const listeners = new Set<() => void>();

let enabled = (() => {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
})();

export function setTypingSound(on: boolean): void {
  enabled = on;
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    /* storage unavailable */
  }
  listeners.forEach((l) => l());
}

export function useTypingSound(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => enabled,
    () => enabled,
  );
}

type Clip = [number, number]; // start and length, in seconds
let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let buffer: AudioBuffer | null = null;
let clips: Record<string, Clip[]> = {};
let loading: Promise<void> | null = null;
let next = 0;

function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  // Browsers only allow sound after the user has clicked or typed on the page.
  const act = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  if (act && !act.hasBeenActive) return null;
  try {
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      out = ctx.createGain();
      out.gain.value = 0.6;
      out.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/**
 * Loads the recording once. Audio decoders can shift the start a few milliseconds, so each keystroke's
 * exact start is found in the decoded sound (the first moment it gets loud) rather than trusted blindly.
 */
function load(ac: AudioContext): void {
  if (loading) return;
  loading = (async () => {
    const data = await (await fetch(keyboardUrl)).arrayBuffer();
    const buf = await new Promise<AudioBuffer>((res, rej) => ac.decodeAudioData(data, res, rej));
    const ch = buf.getChannelData(0);
    const sr = buf.sampleRate;
    const found: Record<string, Clip[]> = {};
    for (const [name, parts] of Object.entries(KEYBOARD_KEYS)) {
      found[name] = parts.map(([startMs, lenMs]) => {
        const from = Math.max(0, Math.floor(((startMs - 5) / 1000) * sr));
        const to = Math.min(ch.length, Math.floor(((startMs + lenMs + 60) / 1000) * sr));
        let peak = 0;
        for (let i = from; i < to; i++) peak = Math.max(peak, Math.abs(ch[i]));
        let onset = from;
        while (onset < to && Math.abs(ch[onset]) < peak * 0.04) onset++;
        const start = Math.max(0, onset / sr - 0.003);
        return [start, lenMs / 1000] as Clip;
      });
    }
    clips = found;
    buffer = buf;
  })().catch(() => {
    loading = null; // try again next time
  });
}

function play(ac: AudioContext, name: string, part: 0 | 1, at: number, volume: number) {
  const clip = clips[name]?.[part];
  if (!clip || !buffer || !out) return;
  const src = ac.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = 0.98 + Math.random() * 0.04;
  const g = ac.createGain();
  g.gain.value = volume;
  src.connect(g).connect(out);
  src.start(at, clip[0], clip[1]);
}

const DIGITS = ['Digit1', 'Digit2', 'Digit5', 'Digit9', 'Digit0'];
const LETTERS = Object.keys(KEYBOARD_KEYS).filter((k) => /^Key[A-Z]$/.test(k));
const PUNCT: Record<string, string> = { ',': 'Comma', '.': 'Period', '?': 'Slash', '/': 'Slash', ';': 'Semicolon', ':': 'Semicolon', "'": 'Quote', '"': 'Quote', '-': 'Minus', _: 'Minus' };

/** Which key a letter of the answer is typed with. */
function keyFor(ch: string): string {
  if (ch === ' ') return 'Space';
  if (ch === '\n') return 'Enter';
  if (/[a-z]/i.test(ch)) return `Key${ch.toUpperCase()}`;
  if (/[0-9]/.test(ch)) return DIGITS[Math.floor(Math.random() * DIGITS.length)];
  return PUNCT[ch] ?? LETTERS[Math.floor(Math.random() * LETTERS.length)];
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/**
 * Called as letters appear, with the newest letter. Keys are struck at a human rhythm (uneven gaps,
 * a short pause after punctuation and new lines), each with its own press and, a moment later, release.
 */
export function typingClick(ch = 'a'): void {
  if (!enabled || document.hidden) return;
  const now = performance.now();
  if (now < next) return;
  const ac = audio();
  if (!ac) return;
  if (!buffer) {
    load(ac);
    return;
  }
  const key = keyFor(ch);
  const at = ac.currentTime + 0.01;
  const force = rand(0.7, 1); // no two keys hit with the same force
  if (/[A-Z?:"_!]/.test(ch)) play(ac, 'ShiftLeft', 0, at - 0.05 < ac.currentTime ? at : at - 0.05, force * 0.7);
  play(ac, key, 0, at, force);
  play(ac, key, 1, at + rand(0.055, 0.1), force * 0.8);
  let gap = rand(115, 190);
  if (Math.random() < 0.12) gap += rand(60, 150); // the odd hesitation
  if (/[.,!?;:]/.test(ch)) gap += rand(150, 280);
  if (ch === '\n') gap += rand(150, 300);
  next = now + gap;
}
