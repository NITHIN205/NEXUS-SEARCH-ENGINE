/** The user's own home-page shortcuts, kept in this browser only. */
export interface Shortcut {
  name: string;
  url: string;
}

const KEY = 'nexus.shortcuts.v1';
export const MAX_SHORTCUTS = 12;

const DEFAULTS: Shortcut[] = [
  { name: 'YouTube', url: 'https://www.youtube.com' },
  { name: 'Gmail', url: 'https://mail.google.com' },
  { name: 'Wikipedia', url: 'https://en.wikipedia.org' },
  { name: 'GitHub', url: 'https://github.com' },
];

export function loadShortcuts(): Shortcut[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw == null) return DEFAULTS;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULTS;
    return parsed
      .filter((s): s is Shortcut => !!s && typeof s.name === 'string' && typeof s.url === 'string' && /^https?:\/\//i.test(s.url))
      .slice(0, MAX_SHORTCUTS);
  } catch {
    return DEFAULTS;
  }
}

export function saveShortcuts(list: Shortcut[]): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX_SHORTCUTS)));
  } catch {
    // Storage can be unavailable (private windows); shortcuts then last for this visit only.
  }
}

/** Turns what the user typed ("youtube.com", "https://x.org/a") into a safe http(s) URL, or null. */
export function normalizeUrl(input: string): string | null {
  const t = input.trim();
  if (!t || /\s/.test(t)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname.includes('.') && u.hostname !== 'localhost') return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}
