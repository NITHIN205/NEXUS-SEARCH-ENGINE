import { useSyncExternalStore } from 'react';
import { request } from './api';

/**
 * Class pulse, on the device. Struggle signals (questions NEXUS could not answer, searches with no
 * results, wrong quiz answers, questions asked again) are counted here, in this browser only. When the
 * user joins a class and allows sharing, at most once a day a few topic words are sent — each one swapped
 * for a random word with probability 1 − keep (randomized response) and with no user or device id.
 */
const KEY = 'nexus.classPulse';
const STOP = new Set(['what', 'when', 'where', 'which', 'while', 'with', 'from', 'that', 'this', 'there', 'their', 'about', 'between',
  'explain', 'define', 'definition', 'difference', 'differences', 'compare', 'example', 'examples', 'does', 'have', 'into', 'some',
  'than', 'then', 'they', 'them', 'these', 'those', 'your', 'mine', 'notes', 'document', 'documents', 'give', 'tell', 'show', 'used', 'using']);

export interface PulseState {
  classCode: string | null;
  sharing: boolean;
  /** topic word -> how many times it came up as a struggle on this device */
  signals: Record<string, number>;
  lastReport: number | null;
  recentQuestions: string[];
}

const listeners = new Set<() => void>();
function load(): PulseState {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as PulseState | null;
    if (s) return { classCode: s.classCode ?? null, sharing: Boolean(s.sharing), signals: s.signals ?? {}, lastReport: s.lastReport ?? null, recentQuestions: s.recentQuestions ?? [] };
  } catch {
    // ignore
  }
  return { classCode: null, sharing: false, signals: {}, lastReport: null, recentQuestions: [] };
}
let state = load();
function save(next: PulseState) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // storage unavailable
  }
  listeners.forEach((l) => l());
}

export function usePulse(): PulseState {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state, () => state);
}
export function pulseState(): PulseState {
  return state;
}

/** Topic words of a question or search: lowercase, 4+ letters, not filler words. */
export function topicWords(text: string, max = 3): string[] {
  const out: string[] = [];
  for (const w of text.toLowerCase().split(/[^\p{L}\p{N}-]+/u)) {
    if (w.length >= 4 && !STOP.has(w) && /^\p{L}/u.test(w) && !out.includes(w)) out.push(w);
    if (out.length >= max) break;
  }
  return out;
}

const recentlyRecorded = new Map<string, number>();

/** Records a struggle signal on this device only (the same text counts once per 10 minutes). */
export function recordStruggle(text: string, weight = 1) {
  const key = text.trim().toLowerCase();
  const last = recentlyRecorded.get(key);
  if (last && Date.now() - last < 10 * 60 * 1000) return;
  recentlyRecorded.set(key, Date.now());
  const words = topicWords(text);
  if (!words.length) return;
  const signals = { ...state.signals };
  words.forEach((w) => (signals[w] = (signals[w] ?? 0) + weight));
  // keep the local list small
  const top = Object.entries(signals).sort((a, b) => b[1] - a[1]).slice(0, 60);
  save({ ...state, signals: Object.fromEntries(top) });
}

/** A question asked again counts as a struggle with its topic. */
export function noteQuestion(q: string) {
  const key = q.trim().toLowerCase();
  if (!key) return;
  if (state.recentQuestions.includes(key)) recordStruggle(key);
  save({ ...state, recentQuestions: [key, ...state.recentQuestions.filter((x) => x !== key)].slice(0, 30) });
}

export function joinClass(code: string, sharing: boolean) {
  save({ ...state, classCode: code.trim() || null, sharing, lastReport: null });
}
export function leaveClass() {
  save({ ...state, classCode: null, sharing: false });
}
export function setSharing(sharing: boolean) {
  save({ ...state, sharing });
}
export function clearSignals() {
  save({ ...state, signals: {}, recentQuestions: [] });
}

export function classHeader(): Record<string, string> {
  return state.classCode ? { 'X-Nexus-Class': state.classCode } : {};
}

/** Builds the noisy report: up to 5 top topics, each kept with probability `keep`, else a random word. */
export function noisyTopics(signals: Record<string, number>, candidates: string[], keep: number, rand = Math.random): string[] {
  const top = Object.entries(signals).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([w]) => w);
  return top.map((w) => (rand() < keep || candidates.length === 0 ? w : candidates[Math.floor(rand() * candidates.length)]));
}

const DAY = 24 * 60 * 60 * 1000;

/** Sends today's anonymous report when the user joined a class and allowed sharing. */
export async function maybeReport(force = false): Promise<boolean> {
  const s = state;
  if (!s.classCode || !s.sharing || Object.keys(s.signals).length === 0) return false;
  if (!force && s.lastReport && Date.now() - s.lastReport < DAY) return false;
  const { candidates, keepProbability } = await request<{ candidates: string[]; keepProbability: number }>('/api/class/candidates');
  const topics = noisyTopics(s.signals, candidates, keepProbability);
  await request('/api/class/report', { method: 'POST', body: JSON.stringify({ classCode: s.classCode, topics }) });
  save({ ...state, lastReport: Date.now() });
  return true;
}

export interface ClassInsights {
  reports: number;
  topics: { topic: string; reports: number; estimatedShare: number }[];
  keepProbability: number;
  minReports: number;
}

export const classInsights = (code: string) => request<ClassInsights>(`/api/class/insights?classCode=${encodeURIComponent(code)}`);
