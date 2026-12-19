import { useSyncExternalStore } from 'react';

/**
 * Soft keyboard clicks while an AI answer is typed out letter by letter. The sound is made in the
 * browser (Web Audio), so there is no file to download and it works offline too.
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

let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;
let last = 0;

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
      // A short burst of noise: the "tick" of a key.
      const len = Math.floor(ctx.sampleRate * 0.03);
      noise = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** One key click. Called as letters appear; clicks are spaced out so they sound like typing, not a buzz. */
export function typingClick(): void {
  if (!enabled || document.hidden) return;
  const now = performance.now();
  if (now - last < 55 + Math.random() * 35) return;
  last = now;
  const ac = audio();
  if (!ac || !noise) return;
  const src = ac.createBufferSource();
  src.buffer = noise;
  src.playbackRate.value = 0.8 + Math.random() * 0.5;
  const filter = ac.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 1800 + Math.random() * 1400;
  filter.Q.value = 1.2;
  const gain = ac.createGain();
  gain.gain.value = 0.09 + Math.random() * 0.05;
  src.connect(filter).connect(gain).connect(ac.destination);
  src.start();
}
