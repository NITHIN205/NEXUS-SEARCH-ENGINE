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
let out: GainNode | null = null;
let noise: AudioBuffer | null = null;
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
      noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.12), ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      // Soften the whole sound a little, like a keyboard heard from a short distance.
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = 7000;
      const comp = ctx.createDynamicsCompressor();
      out = ctx.createGain();
      out.gain.value = 0.55;
      out.connect(tone).connect(comp).connect(ctx.destination);
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** A burst of filtered noise with a fast attack and a short decay. */
function burst(ac: AudioContext, at: number, type: BiquadFilterType, freq: number, q: number, peak: number, decay: number) {
  const src = ac.createBufferSource();
  src.buffer = noise;
  src.playbackRate.value = rand(0.9, 1.1);
  const f = ac.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + 0.0015);
  g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
  src.connect(f).connect(g).connect(out!);
  src.start(at, rand(0, 0.05));
  src.stop(at + decay + 0.02);
}

/** The low "thock" of the key bottoming out. */
function thump(ac: AudioContext, at: number, freq: number, peak: number, decay: number) {
  const o = ac.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(freq * 1.4, at);
  o.frequency.exponentialRampToValueAtTime(freq, at + 0.012);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
  o.connect(g).connect(out!);
  o.start(at);
  o.stop(at + decay + 0.02);
}

/** One keystroke: the press (click + body + thock) and, a moment later, the quieter release. */
function keystroke(ac: AudioContext, space: boolean) {
  const at = ac.currentTime + 0.005;
  const v = rand(0.75, 1.1); // no two keys hit with the same force
  if (space) {
    burst(ac, at, 'bandpass', rand(260, 340), 3, 0.22 * v, 0.07);
    burst(ac, at, 'highpass', rand(2500, 3200), 0.7, 0.05 * v, 0.012);
    thump(ac, at, rand(90, 110), 0.16 * v, 0.06);
    burst(ac, at + rand(0.09, 0.13), 'bandpass', rand(500, 700), 2, 0.05 * v, 0.03);
  } else {
    burst(ac, at, 'highpass', rand(3000, 4200), 0.8, 0.07 * v, 0.008); // the click
    burst(ac, at, 'bandpass', rand(420, 760), 4, 0.18 * v, 0.035); // the key body
    thump(ac, at, rand(140, 190), 0.08 * v, 0.03);
    burst(ac, at + rand(0.06, 0.1), 'bandpass', rand(900, 1500), 3, 0.04 * v, 0.018); // release
  }
}

/**
 * Called as letters appear, with the newest letter. Keys are struck at a human rhythm (not one per
 * letter shown): uneven gaps, the space bar sounding deeper, and short pauses after punctuation.
 */
export function typingClick(ch = 'a'): void {
  if (!enabled || document.hidden) return;
  const now = performance.now();
  if (now < next) return;
  const ac = audio();
  if (!ac || !noise || !out) return;
  const space = ch === ' ' || ch === '\n';
  keystroke(ac, space);
  let gap = rand(115, 190);
  if (Math.random() < 0.12) gap += rand(60, 150); // the odd hesitation
  if (/[.,!?;:]/.test(ch)) gap += rand(150, 280);
  if (ch === '\n') gap += rand(150, 300);
  next = now + gap;
}
