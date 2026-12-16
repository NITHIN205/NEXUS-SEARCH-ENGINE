import { useSyncExternalStore } from 'react';
import { request } from './api';
import { offlineSyncEnabled } from './offlineLibrary';

/**
 * Latest news snapshot: while online, NEXUS saves the latest headlines and live cricket scores on this
 * device every 30 minutes. Offline, questions like "score of ind vs sl" or "latest news" are answered
 * from the last saved copy, always shown with the time it was saved (it is never live).
 */
export interface NewsScore {
  title: string;
  link: string;
  status?: string;
  published?: string | null;
  /** When this device last saw it in the feed. */
  seenAt: string;
}

export interface NewsHeadline {
  title: string;
  source: string;
  link: string;
  topic: string;
  published?: string | null;
}

/** Who holds an office now (President of India, Chief Minister of Tamil Nadu…). */
export interface CurrentFact {
  title: string;
  keywords: string;
  text: string;
  source: string;
}

export interface NewsSnapshot {
  fetchedAt: string;
  scores: NewsScore[];
  headlines: NewsHeadline[];
  facts?: CurrentFact[];
}

const KEY = 'nexus.news.v1';
const EVERY_MS = 30 * 60_000;
/** Finished matches drop out of the live feed; keep them this long so "who won" still works. */
const KEEP_SCORES_MS = 36 * 3600_000;

let current: NewsSnapshot | null = read();
const listeners = new Set<() => void>();

function read(): NewsSnapshot | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as NewsSnapshot) : null;
  } catch {
    return null;
  }
}

export function newsSnapshot(): NewsSnapshot | null {
  return current;
}

export function useNewsSnapshot(): NewsSnapshot | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => current,
  );
}

let running: Promise<boolean> | null = null;
let savingNow = false;
const setSaving = (v: boolean) => {
  savingNow = v;
  listeners.forEach((l) => l());
};
/** True while a snapshot is being downloaded. */
export function useNewsSaving(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => savingNow,
    () => savingNow,
  );
}

/** Saves a fresh snapshot when online and the last one is older than 30 minutes (or when forced). */
export function syncNews(force = false): Promise<boolean> {
  if (running) return running;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return Promise.resolve(false);
  if (!force && !offlineSyncEnabled()) return Promise.resolve(false);
  if (!force && current && Date.now() - Date.parse(current.fetchedAt) < EVERY_MS) return Promise.resolve(false);
  running = (async () => {
    setSaving(true);
    try {
      const res = await request<{ fetchedAt: string; scores: Omit<NewsScore, 'seenAt'>[]; headlines: NewsHeadline[]; facts?: CurrentFact[] }>('/api/news/snapshot');
      if (!res.scores?.length && !res.headlines?.length) return false;
      const now = new Date().toISOString();
      const fresh = new Map<string, NewsScore>();
      for (const s of res.scores ?? []) fresh.set(scoreKey(s), { ...s, seenAt: now });
      // Keep recently finished matches that have left the live feed.
      for (const s of current?.scores ?? []) {
        if (!fresh.has(scoreKey(s)) && Date.now() - Date.parse(s.seenAt) < KEEP_SCORES_MS) fresh.set(scoreKey(s), s);
      }
      const next: NewsSnapshot = {
        fetchedAt: now,
        scores: [...fresh.values()].slice(0, 80),
        headlines: (res.headlines ?? []).slice(0, 300),
        // Keep the previous facts if this time they could not be fetched.
        facts: res.facts?.length ? res.facts : current?.facts ?? [],
      };
      current = next;
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* storage full: keep it in memory for this visit */
      }
      listeners.forEach((l) => l());
      return true;
    } catch {
      return false;
    } finally {
      running = null;
      setSaving(false);
    }
  })();
  return running;
}

/** Keeps the snapshot fresh while the page is open and online. */
export function startNewsSync(): void {
  if (typeof window === 'undefined') return;
  void syncNews();
  window.setInterval(() => void syncNews(), 5 * 60_000);
  window.addEventListener('online', () => window.setTimeout(() => void syncNews(), 3000));
}

function scoreKey(s: { link: string; title: string }) {
  return s.link || s.title.replace(/[\d/*().\s-]+/g, ' ').trim().toLowerCase();
}

/* ------------------------------------------------------------------ matching questions */

/** Short names people type → the names the feeds use. */
const TEAMS: Record<string, string> = {
  ind: 'india', india: 'india', indw: 'india women',
  sl: 'sri lanka', srl: 'sri lanka', 'sri lanka': 'sri lanka', srilanka: 'sri lanka', lanka: 'sri lanka',
  aus: 'australia', australia: 'australia',
  eng: 'england', england: 'england',
  pak: 'pakistan', pakistan: 'pakistan',
  nz: 'new zealand', 'new zealand': 'new zealand', kiwis: 'new zealand',
  sa: 'south africa', rsa: 'south africa', 'south africa': 'south africa', proteas: 'south africa',
  wi: 'west indies', 'west indies': 'west indies',
  ban: 'bangladesh', bang: 'bangladesh', bd: 'bangladesh', bangladesh: 'bangladesh',
  afg: 'afghanistan', afghanistan: 'afghanistan',
  zim: 'zimbabwe', zimbabwe: 'zimbabwe',
  ire: 'ireland', ireland: 'ireland',
  ned: 'netherlands', netherlands: 'netherlands',
  sco: 'scotland', scotland: 'scotland',
  nep: 'nepal', nepal: 'nepal', uae: 'united arab emirates', oman: 'oman', usa: 'united states',
  csk: 'chennai super kings', mi: 'mumbai indians', rcb: 'royal challengers', kkr: 'kolkata knight riders',
  srh: 'sunrisers hyderabad', rr: 'rajasthan royals', dc: 'delhi capitals', pbks: 'punjab kings',
  lsg: 'lucknow super giants', gt: 'gujarat titans',
};

const TOPIC_WORDS: [RegExp, string][] = [
  [/\b(tech|technology|gadgets?|ai news)\b/, 'Technology'],
  [/\b(business|market|markets|stock|stocks|sensex|nifty|economy)\b/, 'Business'],
  [/\b(sports?)\b/, 'Sports'],
  [/\b(world|international|global)\b/, 'World'],
  [/\b(india|national)\b/, 'India'],
  [/\b(entertainment|movies?|film|films|bollywood|celebrity)\b/, 'Entertainment'],
  [/\b(science|space)\b/, 'Science'],
  [/\b(health)\b/, 'Health'],
  [/\b(cricket)\b/, 'Cricket'],
];
const FILLER = new Set(
  ('what is are was were the a an of on in at for to and or who whos who\'s did does do is it its me tell show give ' +
    'please about current now how much many today todays today\'s latest news headlines headline live score scores scorecard ' +
    'match matches vs v versus update updates breaking whats what\'s happening happened recent result results game ' +
    'innings runs run wicket wickets over overs cricket won win wins winner beat lost playing this week right yesterday tonight')
    .split(' '),
);

export type NewsMatch =
  | { kind: 'scores'; scores: NewsScore[]; headlines: NewsHeadline[]; teams: string[]; snap: NewsSnapshot }
  | { kind: 'headlines'; headlines: NewsHeadline[]; topic?: string; about: string[]; snap: NewsSnapshot }
  | { kind: 'none'; about: string; snap: NewsSnapshot | null };

const norm = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}/*]+/gu, ' ').replace(/\s+/g, ' ').trim()} `;

const STRONG_NEWS = /\b(news|headlines?|breaking|current affairs)\b/;
const WEAK_NEWS = /\b(latest|today|today's|todays|tonight|yesterday|right now|this week)\b/;
const SCORE_ASK = /\b(score|scores|scorecard|live (score|scores|match|cricket|updates?))\b/;

/** "india vs pakistan 1971" or "world cup 2011" is history, not live news. */
const pastYear = (q: string) => (q.match(/\b(1[89]\d\d|20\d\d)\b/g) ?? []).some((y) => Number(y) < new Date().getFullYear());

/** A clear question about live or recent events (scores, news), which needs the snapshot. */
export function isNewsQuestion(query: string): boolean {
  const q = norm(query);
  if (pastYear(q)) return false;
  if (STRONG_NEWS.test(q) || SCORE_ASK.test(q)) return true;
  return teamsIn(q).length >= 2 && /\b(vs|v|versus|match|won|win|winner|result|beat)\b/.test(q);
}

/** "today", "latest": news only if the saved headlines really mention it. */
function weakNewsQuestion(query: string): boolean {
  const q = norm(query);
  return !pastYear(q) && WEAK_NEWS.test(q);
}

function teamsIn(q: string): string[] {
  const found: string[] = [];
  for (const [alias, team] of Object.entries(TEAMS)) {
    if (q.includes(` ${alias} `) && !found.includes(team)) found.push(team);
  }
  // "india women" covers "india"
  return found.filter((t) => !found.some((o) => o !== t && o.startsWith(t + ' ')));
}

/** Finds what the saved snapshot says about the question, or null if it is not a news question. */
export function matchNews(query: string, snap: NewsSnapshot | null = current): NewsMatch | null {
  const strong = isNewsQuestion(query);
  if (!strong && !weakNewsQuestion(query)) return null;
  const q = norm(query);
  const about = q.trim().split(' ').filter((w) => w.length > 1 && !FILLER.has(w) && !TEAMS[w]);
  if (!snap) return strong ? { kind: 'none', about: query, snap: null } : null;
  const teams = teamsIn(q);
  const has = (text: string, word: string) => norm(text).includes(` ${word} `) || norm(text).includes(` ${word}`);
  const scoreQ = strong && !STRONG_NEWS.test(q) && (SCORE_ASK.test(q) || teams.length >= 2);

  if (scoreQ) {
    const scores = snap.scores.filter((s) => {
      const t = `${s.title} ${s.status ?? ''}`;
      return teams.length ? teams.every((team) => has(t, team)) : about.every((w) => has(t, w));
    });
    const words = [...teams, ...about];
    const headlines = words.length
      ? snap.headlines.filter((h) => words.every((w) => has(h.title, w))).slice(0, 5)
      : snap.headlines.filter((h) => h.topic === 'Cricket').slice(0, 5);
    if (scores.length || headlines.length) {
      // Newest first: the score seen most recently.
      scores.sort((a, b) => b.seenAt.localeCompare(a.seenAt));
      return { kind: 'scores', scores: scores.slice(0, teams.length || about.length ? 4 : 8), headlines, teams, snap };
    }
    return { kind: 'none', about: teams.length ? teams.map(title).join(' vs ') : query, snap };
  }
  if (!strong && !about.length) return null;

  const topic = TOPIC_WORDS.find(([re]) => re.test(q))?.[1];
  const rest = about.filter((w) => !TOPIC_WORDS.some(([re]) => re.test(` ${w} `)));
  let headlines: NewsHeadline[];
  if (rest.length) {
    const scored = snap.headlines
      .map((h) => ({ h, n: rest.filter((w) => has(h.title, w)).length }))
      .filter((x) => x.n === rest.length || (rest.length >= 3 && x.n >= rest.length - 1))
      .sort((a, b) => b.n - a.n);
    headlines = scored.map((x) => x.h).slice(0, 8);
  } else {
    headlines = snap.headlines.filter((h) => h.topic === (topic ?? 'Top stories')).slice(0, 8);
    // No feed for that topic saved: headlines that mention it ("india news" → headlines about India).
    if (!headlines.length && teams.length) headlines = snap.headlines.filter((h) => teams.every((t) => has(h.title, t))).slice(0, 8);
  }
  if (!headlines.length) return strong ? { kind: 'none', about: rest.join(' ') || query, snap } : null;
  return { kind: 'headlines', headlines, topic: rest.length ? undefined : topic ?? 'Top stories', about: rest, snap };
}

export const title = (s: string) => s.replace(/\b\p{L}/gu, (c) => c.toUpperCase());

/** "today at 7:00 PM" / "16 Dec at 7:00 PM", plus how long ago. */
export function savedLabel(iso: string): { when: string; ago: string; stale: boolean } {
  const d = new Date(iso);
  const now = new Date();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const sameDay = d.toDateString() === now.toDateString();
  const yesterday = new Date(now.getTime() - 86400_000).toDateString() === d.toDateString();
  const when = sameDay ? `today at ${time}` : yesterday ? `yesterday at ${time}` : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} at ${time}`;
  const mins = Math.max(0, Math.round((now.getTime() - d.getTime()) / 60000));
  const ago = mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : mins < 48 * 60 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} days ago`;
  return { when, ago, stale: mins > 180 };
}

/** Plain text for the local AI: what the snapshot says, with its time. */
export function newsContext(m: NewsMatch): string | null {
  if (m.kind === 'none' || !m.snap) return null;
  const { when } = savedLabel(m.snap.fetchedAt);
  const lines: string[] = [`NEWS SNAPSHOT saved on this device ${when} (not live; things may have changed since):`];
  if (m.kind === 'scores') {
    for (const s of m.scores) lines.push(`- Score: ${s.title}${s.status ? ` (${s.status})` : ''} [last seen ${savedLabel(s.seenAt).when}]`);
  }
  for (const h of m.headlines) lines.push(`- Headline (${h.topic}, ${h.source}): ${h.title}`);
  return lines.join('\n');
}

/* ------------------------------------------------------------------ current office holders */

const OFFICE_Q = /\b(president|prime minister|pm|chief minister|cm|minister|governor|chief justice|cji|speaker|pope|secretary general|king|queen|monarch|chancellor|premier|head of state|head of government|vice president|ceo|captain|chairman|chairperson|leader of the opposition|attorney general|army chief|chief of)\b/;
const FACT_FILLER = new Set('who whos is are was the a an of current currently now present today name tell me what s in for our new latest please right this year'.split(' '));
const EXPAND: Record<string, string> = {
  pm: 'prime minister', cm: 'chief minister', cji: 'chief justice', vp: 'vice president', us: 'united states', usa: 'united states',
  america: 'united states', american: 'united states', uk: 'united kingdom', britain: 'united kingdom', british: 'united kingdom',
  tn: 'tamil nadu', un: 'united nations',
};

/** Saved facts that answer "who is the president of india", "cm of tamil nadu", "us president"… */
export function matchFacts(query: string, snap: NewsSnapshot | null = current): CurrentFact[] {
  const q = norm(query);
  if (!OFFICE_Q.test(q) || !snap?.facts?.length) return [];
  if (/\b(1[89]\d\d|20[01]\d)\b/.test(q) || /\b(first|former|previous|last|history|list of|all)\b/.test(q)) return [];
  const words = q.trim().split(' ').filter((w) => w && !FACT_FILLER.has(w) && !/^20\d\d$/.test(w)).map((w) => EXPAND[w] ?? w);
  if (!words.length) return [];
  const hits: { f: CurrentFact; extra: number }[] = [];
  for (const f of snap.facts) {
    const title = norm(f.title);
    const hay = `${title}${f.keywords.toLowerCase()} `;
    if (!words.every((w) => hay.includes(` ${w} `) || hay.includes(` ${w}`))) continue;
    const extra = title.trim().split(' ').filter((t) => t && t !== 'of' && t !== 'the' && !words.some((w) => w.includes(t))).length;
    hits.push({ f, extra });
  }
  if (!hits.length) return [];
  hits.sort((a, b) => a.extra - b.extra);
  return hits.filter((h) => h.extra <= hits[0].extra).slice(0, 3).map((h) => h.f);
}

export function factsContext(facts: CurrentFact[], snap: NewsSnapshot | null = current): string | null {
  if (!facts.length || !snap) return null;
  return `CURRENT FACTS saved on this device ${savedLabel(snap.fetchedAt).when} (from Wikidata and Wikipedia; use them, they are newer than your training):\n${facts.map((f) => `- ${f.text}`).join('\n')}`;
}
