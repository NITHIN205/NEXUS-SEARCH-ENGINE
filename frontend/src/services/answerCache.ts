import { terms } from './offlineLibrary';
import { vaultState } from './vault';

/**
 * Answers the cloud AI gave while online, kept on this device so the same (or a very similar) question
 * gets the same answer offline, marked with the time it was saved. Not kept in private mode.
 */
export interface SavedAnswer {
  question: string;
  answer: string;
  sources: { title: string; url: string | null; site: string | null }[];
  savedAt: string;
}

const KEY = 'nexus.savedAnswers.v1';
const MAX = 300;

function read(): SavedAnswer[] {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as SavedAnswer[]) : [];
  } catch {
    return [];
  }
}

/** Same meaning, different words ("ipl 2026 winner" = "who won the ipl 2026"). */
const SAME: Record<string, string> = { winner: 'won', win: 'won', wins: 'won', champion: 'won', pm: 'prime', cm: 'chief', usa: 'us', america: 'us', cost: 'price', rate: 'price' };
const words = (q: string) => terms(q).map((w) => SAME[w] ?? w);

const normal = (q: string) => q.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function saveAnswer(question: string, answer: string, sources: SavedAnswer['sources']): void {
  if (!question.trim() || answer.trim().length < 20 || vaultState().privateMode) return;
  try {
    const all = read().filter((a) => normal(a.question) !== normal(question));
    all.unshift({ question: question.trim(), answer: answer.slice(0, 12000), sources: sources.slice(0, 8), savedAt: new Date().toISOString() });
    let list = all.slice(0, MAX);
    // Storage full: drop the oldest until it fits.
    for (;;) {
      try {
        localStorage.setItem(KEY, JSON.stringify(list));
        break;
      } catch {
        if (list.length <= 10) break;
        list = list.slice(0, Math.floor(list.length * 0.8));
      }
    }
  } catch {
    /* ignore */
  }
}

/** The saved answer for this question: the same question, or one with almost the same meaningful words. */
export function findAnswer(query: string): SavedAnswer | null {
  const all = read();
  if (!all.length) return null;
  const n = normal(query);
  const exact = all.find((a) => normal(a.question) === n);
  if (exact) return exact;
  const q = new Set(words(query));
  if (q.size === 0) return null;
  let best: SavedAnswer | null = null;
  let bestScore = 0;
  for (const a of all) {
    const t = new Set(words(a.question));
    if (!t.size) continue;
    const inter = [...q].filter((w) => t.has(w)).length;
    const score = inter / (q.size + t.size - inter);
    if (score > bestScore) {
      bestScore = score;
      best = a;
    }
  }
  // Every meaningful word must match (so "president of india" never answers "president of usa").
  return best && bestScore >= 0.99 ? best : best && bestScore >= 0.75 && [...q].every((w) => new Set(words(best!.question)).has(w)) ? best : null;
}

export function savedAnswerCount(): number {
  return read().length;
}
