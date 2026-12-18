import { terms } from './offlineDb';
import { topicOf } from './encyclopedia';

/**
 * Knowledge panel data for a search: the Wikipedia article the query names (summary and picture) and
 * key facts about it from Wikidata (born, capital, population, founded…). Fetched straight from the
 * browser using Wikimedia's public APIs; nothing goes through the NEXUS server.
 */

export interface KnowledgeFact {
  label: string;
  value: string;
  href?: string;
}

export interface Knowledge {
  title: string;
  description: string | null;
  extract: string;
  url: string;
  image: { src: string; width: number; height: number } | null;
  wikidata: string | null;
  facts: KnowledgeFact[];
}

const WIKI_API = 'https://en.wikipedia.org/w/api.php';
const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';

async function getJson<T>(base: string, params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const r = await fetch(`${base}?${new URLSearchParams({ format: 'json', formatversion: '2', origin: '*', ...params })}`, { signal });
  if (!r.ok) throw new Error(`${r.status}`);
  return (await r.json()) as T;
}

interface WikiPage {
  title: string;
  index?: number;
  extract?: string;
  description?: string;
  thumbnail?: { source: string; width: number; height: number };
  pageprops?: { wikibase_item?: string; disambiguation?: string };
  missing?: boolean;
}

/** Title words without a trailing "(planet)" or "(film)". */
const titleTerms = (title: string) => terms(title.replace(/\s*\([^)]*\)\s*$/, ''));

/** The query is about this article: it names every word of the title and the title covers half the query. */
export function namesArticle(query: string, title: string): boolean {
  const q = new Set(terms(topicOf(query) || query));
  const t = titleTerms(title);
  if (!t.length || !q.size) return false;
  const named = t.filter((w) => q.has(w)).length;
  return named === t.length && named / q.size >= 0.5;
}

/* ------------------------------------------------------------------ Wikidata */

interface Snak {
  snaktype: string;
  datavalue?: { type: string; value: unknown };
}
interface Claim {
  rank: 'preferred' | 'normal' | 'deprecated';
  mainsnak: Snak;
  qualifiers?: Record<string, Snak[]>;
}

/** Facts shown in the panel, in this order; [property, label, how many values]. */
const PROPS: [string, string, number][] = [
  ['P569', 'Born', 1],
  ['P19', 'Birthplace', 1],
  ['P570', 'Died', 1],
  ['P20', 'Place of death', 1],
  ['P27', 'Citizenship', 1],
  ['P106', 'Occupation', 3],
  ['P39', 'Position', 2],
  ['P102', 'Party', 1],
  ['P69', 'Educated at', 2],
  ['P26', 'Spouse', 2],
  ['P36', 'Capital', 1],
  ['P35', 'Head of state', 1],
  ['P6', 'Head of government', 1],
  ['P1082', 'Population', 1],
  ['P2046', 'Area', 1],
  ['P38', 'Currency', 1],
  ['P37', 'Official language', 3],
  ['P17', 'Country', 1],
  ['P131', 'Located in', 1],
  ['P571', 'Founded', 1],
  ['P112', 'Founded by', 2],
  ['P169', 'CEO', 1],
  ['P159', 'Headquarters', 1],
  ['P452', 'Industry', 2],
  ['P50', 'Author', 2],
  ['P57', 'Director', 2],
  ['P175', 'Performer', 2],
  ['P577', 'Released', 1],
  ['P136', 'Genre', 2],
  ['P61', 'Discovered or invented by', 2],
  ['P2048', 'Height', 1],
  ['P2044', 'Elevation', 1],
  ['P2067', 'Mass', 1],
  ['P856', 'Website', 1],
];
const MAX_FACTS = 8;

const UNITS: Record<string, string> = {
  Q712226: 'km²', Q11573: 'm', Q828224: 'km', Q174728: 'cm', Q11570: 'kg', Q25250: 'V', Q35852: 'ha', Q3013059: 'ka',
};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

interface TimeValue {
  time: string;
  precision: number;
}

function parseTime(v: TimeValue): { y: number; m: number; d: number } | null {
  const m = /^([+-])(\d+)-(\d\d)-(\d\d)/.exec(v.time);
  if (!m) return null;
  return { y: (m[1] === '-' ? -1 : 1) * Number(m[2]), m: Number(m[3]), d: Number(m[4]) };
}

export function formatTime(v: TimeValue): string {
  const t = parseTime(v);
  if (!t) return '';
  const year = t.y < 0 ? `${-t.y} BCE` : String(t.y);
  if (v.precision >= 11 && t.m && t.d) return `${t.d} ${MONTHS[t.m - 1]} ${year}`;
  if (v.precision === 10 && t.m) return `${MONTHS[t.m - 1]} ${year}`;
  if (v.precision === 8) return `${Math.floor(t.y / 10) * 10}s`;
  if (v.precision === 7) return `${Math.ceil(Math.abs(t.y) / 100)}th century${t.y < 0 ? ' BCE' : ''}`;
  return year;
}

function ageBetween(from: TimeValue, to?: TimeValue): number | null {
  const a = parseTime(from);
  if (!a || from.precision < 11) return null;
  const now = new Date();
  const b = to ? parseTime(to) : { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
  if (!b) return null;
  let age = b.y - a.y;
  if (b.m < a.m || (b.m === a.m && b.d < a.d)) age--;
  return age >= 0 && age < 130 ? age : null;
}

const fmtNumber = (n: number) => n.toLocaleString('en', { maximumFractionDigits: n < 100 ? 2 : 0 });

/** The claims that describe the present: preferred ones, else those that have not ended. */
function current(claims: Claim[], pid: string): Claim[] {
  const live = claims.filter((c) => c.rank !== 'deprecated' && c.mainsnak.snaktype === 'value');
  if (pid === 'P1082') {
    // Population: the most recent count.
    const when = (c: Claim) => (c.qualifiers?.P585?.[0]?.datavalue?.value as TimeValue | undefined)?.time ?? '';
    return [...live].sort((a, b) => (a.rank === 'preferred' ? -1 : 0) - (b.rank === 'preferred' ? -1 : 0) || when(b).localeCompare(when(a))).slice(0, 1);
  }
  const preferred = live.filter((c) => c.rank === 'preferred');
  if (preferred.length) return preferred;
  const ongoing = live.filter((c) => !c.qualifiers?.P582);
  return ongoing.length ? ongoing : live;
}

interface Pending {
  label: string;
  parts: ({ entity: string } | { text: string; href?: string })[];
}

async function wikidataFacts(qid: string, signal?: AbortSignal): Promise<KnowledgeFact[]> {
  const j = await getJson<{ entities?: Record<string, { claims?: Record<string, Claim[]> }> }>(
    WIKIDATA_API,
    { action: 'wbgetentities', ids: qid, props: 'claims' },
    signal,
  );
  const claims = j.entities?.[qid]?.claims ?? {};
  const pending: Pending[] = [];
  const born = current(claims.P569 ?? [], 'P569')[0]?.mainsnak.datavalue?.value as TimeValue | undefined;
  const died = current(claims.P570 ?? [], 'P570')[0]?.mainsnak.datavalue?.value as TimeValue | undefined;
  for (const [pid, label, max] of PROPS) {
    if (pending.length >= MAX_FACTS) break;
    const list = current(claims[pid] ?? [], pid).slice(0, max);
    const parts: Pending['parts'] = [];
    for (const c of list) {
      const dv = c.mainsnak.datavalue;
      if (!dv) continue;
      if (dv.type === 'wikibase-entityid') parts.push({ entity: (dv.value as { id: string }).id });
      else if (dv.type === 'time') {
        let text = formatTime(dv.value as TimeValue);
        if (pid === 'P569' && !died && born) {
          const age = ageBetween(born);
          if (age != null) text += ` (age ${age})`;
        }
        if (pid === 'P570' && born) {
          const age = ageBetween(born, dv.value as TimeValue);
          if (age != null) text += ` (aged ${age})`;
        }
        if (text) parts.push({ text });
      } else if (dv.type === 'quantity') {
        const q = dv.value as { amount: string; unit: string };
        const unit = UNITS[q.unit.split('/').pop() ?? ''];
        const n = Number(q.amount);
        if (Number.isFinite(n)) parts.push({ text: `${fmtNumber(n)}${unit ? ` ${unit}` : ''}` });
      } else if (dv.type === 'string') {
        const s = dv.value as string;
        parts.push(pid === 'P856' ? { text: s.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''), href: s } : { text: s });
      } else if (dv.type === 'monolingualtext') {
        parts.push({ text: (dv.value as { text: string }).text });
      }
    }
    if (parts.length) pending.push({ label, parts });
  }
  // Names of the linked items (places, people, offices…), in one request.
  const ids = [...new Set(pending.flatMap((p) => p.parts.flatMap((x) => ('entity' in x ? [x.entity] : []))))].slice(0, 50);
  const labels: Record<string, string> = {};
  if (ids.length) {
    const l = await getJson<{ entities?: Record<string, { labels?: { en?: { value: string } } }> }>(
      WIKIDATA_API,
      { action: 'wbgetentities', ids: ids.join('|'), props: 'labels', languages: 'en' },
      signal,
    );
    for (const id of ids) {
      const v = l.entities?.[id]?.labels?.en?.value;
      if (v) labels[id] = v;
    }
  }
  const facts: KnowledgeFact[] = [];
  for (const p of pending) {
    const texts = p.parts.map((x) => ('entity' in x ? labels[x.entity] : x.text)).filter((t): t is string => Boolean(t));
    if (!texts.length) continue;
    const href = p.parts.find((x): x is { text: string; href: string } => 'href' in x && Boolean(x.href))?.href;
    const value = texts.join(', ');
    // Wikidata names things in lower case ("mathematician"); start the line with a capital.
    facts.push({ label: p.label, value: href ? value : value.charAt(0).toUpperCase() + value.slice(1), href });
  }
  // "Born: 10 December 1815, London" reads better than two rows.
  const merge = (a: string, b: string) => {
    const i = facts.findIndex((f) => f.label === a);
    const j2 = facts.findIndex((f) => f.label === b);
    if (i >= 0 && j2 >= 0) {
      facts[i] = { ...facts[i], value: `${facts[i].value}, ${facts[j2].value}` };
      facts.splice(j2, 1);
    }
  };
  merge('Born', 'Birthplace');
  merge('Died', 'Place of death');
  return facts;
}

/* ------------------------------------------------------------------ panel */

const cache = new Map<string, Promise<Knowledge | null>>();

/** The knowledge panel for a search, or null when the query does not name a Wikipedia article. */
export function knowledgeFor(query: string): Promise<Knowledge | null> {
  const key = query.trim().toLowerCase();
  let p = cache.get(key);
  if (!p) {
    p = load(query).catch(() => null);
    cache.set(key, p);
    if (cache.size > 100) cache.delete(cache.keys().next().value as string);
  }
  return p;
}

async function load(query: string): Promise<Knowledge | null> {
  const topic = topicOf(query) || query.trim();
  if (!topic || topic.length > 80 || /^[\d\s+\-*/().=^%]+$/.test(topic)) return null;
  const j = await getJson<{ query?: { pages?: WikiPage[] } }>(WIKI_API, {
    action: 'query',
    generator: 'search',
    gsrsearch: topic,
    gsrlimit: '3',
    gsrnamespace: '0',
    prop: 'extracts|pageimages|pageprops|description',
    exintro: '1',
    explaintext: '1',
    exsentences: '3',
    piprop: 'thumbnail',
    pithumbsize: '320',
    ppprop: 'wikibase_item|disambiguation',
    redirects: '1',
  });
  const pages = (j.query?.pages ?? []).filter((p) => !p.missing).sort((a, b) => (a.index ?? 99) - (b.index ?? 99));
  const page = pages.find((p) => p.pageprops?.disambiguation === undefined && namesArticle(query, p.title));
  if (!page || !page.extract || page.extract.length < 40) return null;
  const qid = page.pageprops?.wikibase_item ?? null;
  const facts = qid ? await wikidataFacts(qid).catch(() => []) : [];
  return {
    title: page.title,
    description: page.description ?? null,
    extract: page.extract.replace(/\s*\([^()]*\bpronounced\b[^()]*\)/g, '').trim(),
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`,
    image: page.thumbnail ? { src: page.thumbnail.source, width: page.thumbnail.width, height: page.thumbnail.height } : null,
    wikidata: qid,
    facts,
  };
}
