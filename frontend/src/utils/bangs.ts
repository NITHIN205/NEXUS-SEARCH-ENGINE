/**
 * Smart bangs: "!yt lofi music" sends the search straight to YouTube, "!w Taj Mahal" to Wikipedia.
 * The bang may come first or last ("lofi music !yt"). A bang alone opens the site's home page.
 */
export interface Bang {
  code: string;
  name: string;
  /** Search URL; {q} is replaced with the encoded query. */
  url: string;
  /** Opened when the bang is typed without a query. */
  home: string;
}

export const BANGS: Bang[] = [
  { code: 'yt', name: 'YouTube', url: 'https://www.youtube.com/results?search_query={q}', home: 'https://www.youtube.com' },
  { code: 'g', name: 'Google', url: 'https://www.google.com/search?q={q}', home: 'https://www.google.com' },
  { code: 'w', name: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Special:Search?search={q}', home: 'https://en.wikipedia.org' },
  { code: 'gh', name: 'GitHub', url: 'https://github.com/search?q={q}', home: 'https://github.com' },
  { code: 'gm', name: 'Gmail', url: 'https://mail.google.com/mail/u/0/#search/{q}', home: 'https://mail.google.com' },
  { code: 'img', name: 'Google Images', url: 'https://www.google.com/search?tbm=isch&q={q}', home: 'https://images.google.com' },
  { code: 'maps', name: 'Google Maps', url: 'https://www.google.com/maps/search/{q}', home: 'https://maps.google.com' },
  { code: 'news', name: 'Google News', url: 'https://news.google.com/search?q={q}', home: 'https://news.google.com' },
  { code: 'tr', name: 'Google Translate', url: 'https://translate.google.com/?sl=auto&tl=en&text={q}', home: 'https://translate.google.com' },
  { code: 'so', name: 'Stack Overflow', url: 'https://stackoverflow.com/search?q={q}', home: 'https://stackoverflow.com' },
  { code: 'r', name: 'Reddit', url: 'https://www.reddit.com/search/?q={q}', home: 'https://www.reddit.com' },
  { code: 'x', name: 'X (Twitter)', url: 'https://x.com/search?q={q}', home: 'https://x.com' },
  { code: 'li', name: 'LinkedIn', url: 'https://www.linkedin.com/search/results/all/?keywords={q}', home: 'https://www.linkedin.com' },
  { code: 'a', name: 'Amazon', url: 'https://www.amazon.in/s?k={q}', home: 'https://www.amazon.in' },
  { code: 'fk', name: 'Flipkart', url: 'https://www.flipkart.com/search?q={q}', home: 'https://www.flipkart.com' },
  { code: 'npm', name: 'npm', url: 'https://www.npmjs.com/search?q={q}', home: 'https://www.npmjs.com' },
  { code: 'mdn', name: 'MDN Web Docs', url: 'https://developer.mozilla.org/en-US/search?q={q}', home: 'https://developer.mozilla.org' },
  { code: 'py', name: 'Python docs', url: 'https://docs.python.org/3/search.html?q={q}', home: 'https://docs.python.org/3/' },
  { code: 'imdb', name: 'IMDb', url: 'https://www.imdb.com/find/?q={q}', home: 'https://www.imdb.com' },
  { code: 'sp', name: 'Spotify', url: 'https://open.spotify.com/search/{q}', home: 'https://open.spotify.com' },
  { code: 'ddg', name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q={q}', home: 'https://duckduckgo.com' },
  { code: 'scholar', name: 'Google Scholar', url: 'https://scholar.google.com/scholar?q={q}', home: 'https://scholar.google.com' },
];

const BY_CODE = new Map(BANGS.map((b) => [b.code, b]));

/** The bang and the rest of the query, if the text uses a known bang at its start or end. */
export function parseBang(text: string): { bang: Bang; query: string } | null {
  const t = text.trim();
  const first = /^!([a-z]+)(?:\s+([\s\S]*))?$/i.exec(t);
  if (first) {
    const bang = BY_CODE.get(first[1].toLowerCase());
    if (bang) return { bang, query: (first[2] ?? '').trim() };
  }
  const last = /^([\s\S]*?)\s+!([a-z]+)$/i.exec(t);
  if (last) {
    const bang = BY_CODE.get(last[2].toLowerCase());
    if (bang) return { bang, query: last[1].trim() };
  }
  return null;
}

/** Where the bang sends the user. */
export function bangUrl(bang: Bang, query: string): string {
  return query ? bang.url.replace('{q}', encodeURIComponent(query)) : bang.home;
}

/** Leaves NEXUS for the bang's site (same tab, like a normal search). Returns true if the text was a bang. */
export function followBang(text: string): boolean {
  const hit = parseBang(text);
  if (!hit) return false;
  window.location.assign(bangUrl(hit.bang, hit.query));
  return true;
}

/** True while the user is still typing a bang (so auto-search must wait for Enter). */
export function looksLikeBang(text: string): boolean {
  const t = text.trim();
  return t.startsWith('!') || /\s![a-z]*$/i.test(t);
}

/** Bangs whose code starts with what the user typed after "!" (for the hint list). */
export function matchingBangs(text: string): Bang[] {
  const m = /^!([a-z]*)$/i.exec(text.trim());
  if (!m) return [];
  const prefix = m[1].toLowerCase();
  return BANGS.filter((b) => b.code.startsWith(prefix)).slice(0, 8);
}
