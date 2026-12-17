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

export interface OfficeTerm {
  person: string;
  ordinal: string;
  start: string;
  end: string;
}

export interface OfficeHistory {
  office: string;
  terms: OfficeTerm[];
}

/** Raise when the server's facts get better, so devices refresh at once instead of after 30 minutes. */
const FACTS_VERSION = 4;

export interface NewsSnapshot {
  factsVersion?: number;
  history?: OfficeHistory[];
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
  if (!force && current && current.factsVersion === FACTS_VERSION && Date.now() - Date.parse(current.fetchedAt) < EVERY_MS) return Promise.resolve(false);
  running = (async () => {
    setSaving(true);
    try {
      const res = await request<{ fetchedAt: string; scores: Omit<NewsScore, 'seenAt'>[]; headlines: NewsHeadline[]; facts?: CurrentFact[]; history?: OfficeHistory[] }>('/api/news/snapshot');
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
        headlines: (res.headlines ?? []).slice(0, 500),
        // Keep the previous facts if this time they could not be fetched.
        facts: res.facts?.length ? res.facts : current?.facts ?? [],
        history: res.history?.length ? res.history : current?.history ?? [],
        factsVersion: res.facts?.length ? FACTS_VERSION : current?.factsVersion,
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
/** City feeds saved with the snapshot (topic name → every name people type for it). Matches LiveNews.CITIES. */
const CITIES: [string, string[]][] = [
  ['Bengaluru', ['bengaluru', 'bangalore', 'blr']],
  ['Chennai', ['chennai', 'madras']],
  ['Hyderabad', ['hyderabad']],
  ['Mumbai', ['mumbai', 'bombay']],
  ['Delhi', ['delhi', 'new delhi']],
  ['Kolkata', ['kolkata', 'calcutta']],
  ['Pune', ['pune']],
];
const cityIn = (q: string) => CITIES.find(([, names]) => names.some((n) => q.includes(` ${n} `)));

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
  const city = cityIn(q);
  const cityWords = new Set(city ? city[1].flatMap((n) => n.split(' ')) : []);
  const rest = about.filter((w) => !TOPIC_WORDS.some(([re]) => re.test(` ${w} `)) && !cityWords.has(w));
  let headlines: NewsHeadline[];
  if (city) {
    // "bangalore news": that city's saved feed, plus any other headline that names the city.
    const inCity = snap.headlines.filter((h) => h.topic === city[0] || city[1].some((n) => has(h.title, n)));
    headlines = (rest.length ? inCity.filter((h) => rest.every((w) => has(h.title, w))) : inCity).slice(0, 8);
    if (!headlines.length) return strong ? { kind: 'none', about: [city[0], ...rest].join(' '), snap } : null;
    return { kind: 'headlines', headlines, topic: rest.length ? undefined : city[0], about: rest, snap };
  }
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

const OFFICE_Q = /\b(president|prime minister|pm|chief minister|cm|minister|governor|chief justice|cji|speaker|pope|secretary general|king|queen|monarch|chancellor|premier|head of state|head of government|vice president|ceo|captain|chairman|chairperson|leader of the opposition|attorney general|army chief|chief of)s?\b/;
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

/* ------------------------------------------------------------------ past office holders */

const ORDINALS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16,
};
const HIST_WORDS = /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|\d{1,2}(st|nd|rd|th)|previous|former|last|before|predecessor|list|all|history|in (1[89]|20)\d\d)\b/;
const HIST_FILLER = new Set([...FACT_FILLER, 'was', 'were', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth',
  'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'previous', 'former', 'last', 'before', 'predecessor',
  'list', 'all', 'history', 'served', 'held', 'office', 'when', 'year', 'and', 'did', 'become', 'became']);

export interface HistoryAnswer {
  office: string;
  /** The answer in one sentence, when the question has one. */
  answer: string | null;
  /** Rows to show (the matching terms, or the whole list). */
  rows: OfficeTerm[];
  highlight: OfficeTerm[];
}

const year = (d: string) => d.slice(0, 4);
const span = (t: OfficeTerm) => `${year(t.start)}–${t.end ? year(t.end) : 'present'}`;
const suffix = (n: number) => (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');

/** "who was the first president of india", "2nd pm of india", "previous cm of tamil nadu", "pm of india in 1990". */
export function matchHistory(query: string, snap: NewsSnapshot | null = current): HistoryAnswer | null {
  const q = norm(query);
  if (!snap?.history?.length || !OFFICE_Q.test(q) || !HIST_WORDS.test(q)) return null;
  const words = q.trim().split(' ').filter((w) => w && !HIST_FILLER.has(w) && !/^\d/.test(w) && w !== 'in').map((w) => EXPAND[w] ?? w.replace(/s$/, ''));
  if (!words.length) return null;
  let best: OfficeHistory | null = null;
  let bestExtra = 99;
  for (const h of snap.history) {
    const title = norm(h.office);
    if (!words.every((w) => title.includes(` ${w} `) || title.includes(` ${w}`))) continue;
    const extra = title.trim().split(' ').filter((t) => t !== 'of' && t !== 'the' && !words.some((w) => w.includes(t))).length;
    if (extra < bestExtra) {
      best = h;
      bestExtra = extra;
    }
  }
  if (!best) return null;
  const terms = best.terms;
  const office = best.office;
  const yr = q.match(/\b(1[89]\d\d|20\d\d)\b/)?.[1];
  if (yr) {
    const y = Number(yr);
    const inYear = terms.filter((t) => Number(year(t.start)) <= y && (t.end ? Number(year(t.end)) : 9999) >= y);
    if (!inYear.length) return { office, answer: `The saved list of ${office} holders has no one for ${yr}.`, rows: terms, highlight: [] };
    const names = [...new Set(inYear.map((t) => t.person))];
    return { office, answer: `In ${yr}, the ${office} was ${names.join(', then ')}.`, rows: inYear, highlight: inYear };
  }
  const nth = q.match(/\b(\d{1,2})(st|nd|rd|th)\b/)?.[1] ?? Object.keys(ORDINALS).find((w) => q.includes(` ${w} `));
  if (nth) {
    const n = Number(nth) || ORDINALS[nth as string];
    if (n === 1) {
      const first = terms[0];
      return { office, answer: `The first ${office} was ${first.person} (${span(first)}).`, rows: terms, highlight: [first] };
    }
    const official = terms.filter((t) => Number(t.ordinal) === n);
    if (official.length) {
      return { office, answer: `The ${n}${suffix(n)} ${office} ${official[0].end ? 'was' : 'is'} ${official[0].person} (${official.map(span).join(', ')}).`, rows: terms, highlight: official };
    }
    const counted = countHolders(terms, n);
    if (counted) {
      const stints = terms.filter((t) => t.person === counted);
      return { office, answer: `The ${n}${suffix(n)} ${office} ${stints.some((t) => !t.end) ? 'is' : 'was'} ${counted} (${stints.map(span).join(', ')}).`, rows: terms, highlight: stints };
    }
    return { office, answer: `Here is everyone who has held the office of ${office}, in order (acting holders included, so count carefully for the ${n}${suffix(n)}).`, rows: terms, highlight: [] };
  }
  if (/\b(previous|former|last|before|predecessor)\b/.test(q)) {
    const now = terms[terms.length - 1];
    const prev = [...terms].reverse().find((t) => t.person !== now.person && t.end);
    if (prev) return { office, answer: `The previous ${office} was ${prev.person} (${span(prev)}), before ${now.person}.`, rows: terms, highlight: [prev] };
  }
  return { office, answer: null, rows: terms, highlight: [] };
}

/**
 * The n-th holder, counting each person once in order and skipping short acting terms (under 200 days, no
 * official number). Only trusted when it agrees with every official number Wikidata gives up to n.
 */
function countHolders(terms: OfficeTerm[], n: number): string | null {
  const days = (t: OfficeTerm) => ((t.end ? Date.parse(t.end) : Date.now()) - Date.parse(t.start)) / 86400000;
  const people: string[] = [];
  for (const t of terms) {
    if (people.includes(t.person)) continue;
    const mine = terms.filter((x) => x.person === t.person);
    const total = mine.reduce((a, x) => a + days(x), 0);
    if (total < 200 && !mine.some((x) => x.ordinal)) continue;
    people.push(t.person);
  }
  for (let i = 0; i < Math.min(n, people.length); i++) {
    const official = terms.find((t) => t.person === people[i] && t.ordinal)?.ordinal;
    if (official && Number(official) !== i + 1) return null;
  }
  return people[n - 1] ?? null;
}

export function historyContext(h: HistoryAnswer): string {
  return `OFFICE HISTORY saved on this device (Wikidata):\n${h.answer ? `Answer: ${h.answer}\n` : ''}${h.rows
    .slice(-40)
    .map((t) => `- ${t.person} (${span(t)})${t.ordinal ? ` [no. ${t.ordinal}]` : ''}`)
    .join('\n')}`;
}

export { span as termSpan };
