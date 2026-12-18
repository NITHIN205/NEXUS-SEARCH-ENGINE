/**
 * Spots searches that ask for a presentation ("make a ppt on climate change", "create a 10 slide presentation about
 * AI", "generate slides on photosynthesis", "solar system ppt") and returns the request, or null for normal searches.
 */
const MAKE = '(?:generate|create|make|prepare|produce|design|build|write|give me|draft)';
const DECK = '(?:ppts?|pptx|power ?points?|presentations?|slides?|slide ?decks?|decks?)';

export function pptRequest(query: string): string | null {
  const q = query.trim().replace(/[?.!]+$/, '');
  if (q.length < 6 || !new RegExp(`\\b${DECK}\\b`, 'i').test(q)) return null;
  // Questions about presentations ("how to make a good ppt", "what is powerpoint") stay normal searches.
  if (/^(how|what|why|where|which|who|when|can|is|does|do|tips)\b/i.test(q)) return null;
  if (/\b(download|template|templates|software|app|online|free|viewer|to pdf|tips|shortcut|shortcuts|animation)\b/i.test(q)
      && !new RegExp(`^${MAKE}\\b`, 'i').test(q)) return null;

  const lead = `^(?:please\\s+|can you\\s+|could you\\s+)?${MAKE}\\s+(?:me\\s+|us\\s+)?(?:an?\\s+|the\\s+|some\\s+)?`;
  // "make a ppt on X", "create a 10 slide presentation about X", "generate slides for X"
  let m = q.match(new RegExp(`${lead}((?:[\\w-]+\\s+){0,3}?)${DECK}\\s*(?::|about|on|of|for|regarding|covering|explaining|that explains)\\s+(.+)$`, 'i'));
  if (m) {
    const extra = m[1].trim(); // "10 slide", "short", "detailed"
    return (extra ? `${extra} presentation on ` : '') + m[2].trim();
  }
  // "make a presentation" + " … as a ppt": "make notes on DBMS as a ppt"
  m = q.match(new RegExp(`${lead}(.+?)\\s+(?:as|in|into)\\s+(?:an?\\s+)?${DECK}$`, 'i'));
  if (m) return m[1].trim();
  // "make solar system ppt", "create a machine learning presentation"
  m = q.match(new RegExp(`${lead}(.+?)\\s+${DECK}$`, 'i'));
  if (m) return m[1].trim();
  // "solar system ppt", "ai presentation" (not "google slides")
  m = q.match(new RegExp(`^(.+?)\\s+(?:ppts?|pptx|presentation)$`, 'i'));
  if (m && m[1].split(/\s+/).length <= 8 && !/^(google|microsoft|ms|my|your|the|a|an)$/i.test(m[1].trim())) return m[1].trim();
  return null;
}
