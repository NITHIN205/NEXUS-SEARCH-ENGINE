/**
 * Spots searches that ask for a picture ("generate an image of a red fox", "draw a castle at night",
 * "create a logo for a coffee shop") and returns just the description to draw, or null for normal searches.
 */
const NOUNS = '(?:image|picture|pic|photo|photograph|drawing|illustration|painting|artwork|art|sketch|logo|icon|wallpaper|poster|portrait|render|cartoon|sticker|banner|thumbnail)';
const MAKE = '(?:generate|create|make|draw|paint|design|render|produce|imagine)';

const PATTERNS: RegExp[] = [
  // "generate an image of X", "create a realistic photo of X", "make me a logo for X": keep the whole description
  new RegExp(`^(?:please\\s+|can you\\s+|could you\\s+)?${MAKE}\\s+(?:me\\s+|us\\s+)?((?:an?\\s+|the\\s+|some\\s+)?(?:[\\w-]+\\s+){0,3}?${NOUNS}s?\\s+(?:of|for|showing|with|about|depicting|that shows)\\s+.+)$`, 'i'),
  // "generate image: X"
  new RegExp(`^${MAKE}\\s+(?:an?\\s+)?${NOUNS}\\s*:\\s*(.+)$`, 'i'),
  // "draw a cat", "paint a sunset", "sketch me a house", "imagine a city on Mars"
  /^(?:please\s+|can you\s+|could you\s+)?(?:draw|paint|sketch|imagine)\s+(?:me\s+)?(?!dragons\b)(.+)$/i,
  // "create a cyberpunk wallpaper", "design a minimal logo"
  new RegExp(`^${MAKE}\\s+(?:me\\s+)?((?:an?\\s+)?.+\\s${NOUNS})$`, 'i'),
];

export function imagePrompt(query: string): string | null {
  const q = query.trim().replace(/[?.!]+$/, '');
  if (q.length < 4) return null;
  for (const re of PATTERNS) {
    const m = q.match(re);
    if (m && m[1] && m[1].trim().length >= 2) return m[1].trim();
  }
  return null;
}
