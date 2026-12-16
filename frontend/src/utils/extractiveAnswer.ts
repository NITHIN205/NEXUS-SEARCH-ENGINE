import { stem, terms, type SearchItem } from '../services/offlineLibrary';

/**
 * Answers a question without any AI model: picks the sentences from the stored articles and
 * documents that best match the question (like a search engine's answer box) and returns them
 * with their source. The text is quoted from the source, never generated.
 */
export interface ExtractiveAnswer {
  text: string;
  source: SearchItem;
  /** Other sources that also matched well. */
  more: SearchItem[];
}

const QUESTION_WORDS = /^(what|who|whom|whose|when|where|why|how|which|is|are|was|were|do|does|did|can|could|define|explain|tell me about|describe)\b/i;

function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 14 && s.length < 600);
}

/** The subject of the question: "who was Albert Einstein" → "albert einstein". */
function subjectOf(q: string): string {
  return q
    .toLowerCase()
    .replace(/[?.!]+$/, '')
    .replace(QUESTION_WORDS, '')
    .replace(/^\s*(is|are|was|were|the|a|an|does|do|did)\s+/g, '')
    .replace(/\b(born|invented|discovered|founded|located|mean|means|meaning|used for|made of|known for)\b.*$/, '')
    .trim();
}

/**
 * Requests that need an explanation or new text ("teach me java", "write a program", "how do I…")
 * are for the AI, not for a quoted sentence: the answer box stays out of the way.
 */
export function isTaskRequest(question: string): boolean {
  const s = question.trim().toLowerCase();
  return (
    /^(please\s+)?(teach|explain|write|create|make|build|generate|code|solve|summari[sz]e|translate|compare|list|suggest|plan|design|draft|give me|show me|help me|tell me how|guide me|walk me|learn)\b/.test(s) ||
    /^how (do|can|should|would) (i|we|you)\b/.test(s) ||
    /^how to\b/.test(s) ||
    /\b(step by step|with (an )?example|examples?|program|code|snippet|tutorial|essay|in detail)\b/.test(s)
  );
}

export function extractiveAnswer(question: string, items: SearchItem[]): ExtractiveAnswer | null {
  if (isTaskRequest(question)) return null;
  const q = [...new Set(terms(question))];
  if (q.length === 0 || items.length === 0) return null;
  const lower = question.toLowerCase();
  const wantsTime = /\b(when|what year|which year|born|died|date|founded|since)\b/.test(lower);
  const wantsNumber = /\b(how (many|much|tall|long|far|big|old|high|deep|fast)|population|distance|height|area)\b/.test(lower);
  const wantsPlace = /\bwhere\b/.test(lower);
  const subject = subjectOf(question);
  const subjectTerms = new Set(terms(subject));

  // How rare each query word is across the candidates (rarer words matter more).
  const df = new Map<string, number>();
  const sentSets = items.map((it) => sentences(it.text).slice(0, 80));
  const total = sentSets.reduce((n, s) => n + s.length, 0) || 1;
  for (const set of sentSets) for (const s of set) for (const w of new Set(terms(s))) if (q.includes(w)) df.set(w, (df.get(w) ?? 0) + 1);

  let best: { score: number; item: number; idx: number } | null = null;
  const itemBest = new Map<number, number>();
  items.forEach((item, i) => {
    const titleTerms = new Set(terms(item.title));
    const titleMatch = [...subjectTerms].filter((w) => titleTerms.has(w)).length;
    const exactTitle = subject.length > 1 && item.title.toLowerCase().replace(/\s*\(.*\)$/, '') === subject;
    sentSets[i].forEach((s, idx) => {
      const st = new Set(terms(s));
      let score = 0;
      for (const w of q) if (st.has(w)) score += Math.log(1 + total / (1 + (df.get(w) ?? 0)));
      if (score === 0) return;
      // The article about the subject itself, and its first sentence (the definition), answer best.
      score *= 1 + titleMatch * 0.6 + (exactTitle ? 1.5 : 0);
      // Words the question asks about beyond the article's own name ("created", "capital", "height")
      // decide which sentence answers it.
      const focus = q.filter((w) => !titleTerms.has(w));
      if (focus.length) {
        const hit = focus.filter((w) => st.has(w)).length;
        score *= hit ? 1 + (2 * hit) / focus.length : 0.45;
      }
      if (idx === 0) score *= exactTitle || titleMatch ? 1.8 : 1.15;
      else score *= 1 / (1 + idx * 0.04);
      if (wantsTime && /\b(1[0-9]{3}|20[0-9]{2}|BC|BCE|AD|century)\b/.test(s)) score *= 1.6;
      if (wantsNumber && /\d/.test(s)) score *= 1.5;
      if (wantsPlace && /\b(in|located|capital|city|country|region|near)\b/i.test(s)) score *= 1.2;
      if (item.kind !== 'wiki') score *= 1.15; // the user's own documents first when equally good
      if (!best || score > best.score) best = { score, item: i, idx };
      itemBest.set(i, Math.max(itemBest.get(i) ?? 0, score));
    });
  });
  if (!best) return null;
  const b: { score: number; item: number; idx: number } = best;
  // Need a real match: at least half of the meaningful words, or the subject's own article.
  const matched = q.filter((w) => new Set(terms(sentSets[b.item][b.idx])).has(w)).length;
  const subjectArticle = [...subjectTerms].some((w) => new Set(terms(items[b.item].title)).has(w));
  // Only answer when sure: the sentence comes from an article about the subject, or it contains every
  // meaningful word of the question ("java" in a sentence about the island is not an answer).
  const titleShares = terms(items[b.item].title).some((w) => q.includes(w));
  if (!titleShares && matched < q.length) return null;
  if (!subjectArticle && !titleShares && q.length === 1) return null;

  // The best sentence plus the next one when it continues the same thought.
  const list = sentSets[b.item];
  let text = list[b.idx];
  const next = list[b.idx + 1];
  if (next && text.length < 260 && (b.idx === 0 || /^(He|She|It|They|This|These|Its|His|Her|Their)\b/.test(next))) text += ` ${next}`;
  const more = [...itemBest.entries()]
    .filter(([i]) => i !== b.item)
    .sort((x, y) => y[1] - x[1])
    .slice(0, 3)
    .map(([i]) => items[i]);
  return { text, source: items[b.item], more };
}

/** Words of the question, for highlighting them in the answer. */
export function questionStems(question: string): string[] {
  return terms(question).map(stem);
}

/** Greetings and small talk get a friendly reply instead of a random sentence. */
export function smallTalk(question: string): string | null {
  const q = question.trim().toLowerCase().replace(/[!.?,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(hi+|hello+|hey+|helo|hlo|hola|namaste|vanakkam|namaskaram|yo|sup|good (morning|afternoon|evening|night))( there| nexus)?$/.test(q)) {
    return 'Hello! I am NEXUS. Ask me anything — for example "What is photosynthesis?", "Who was Albert Einstein?" or "capital of Japan" — and I will answer from the knowledge saved on this device, even without internet.';
  }
  if (/^(thanks|thank you|thank u|thx|ty|ok thanks|great thanks)( nexus)?$/.test(q)) return 'You are welcome! Ask me anything else.';
  if (/^how are you( doing)?$/.test(q)) return 'I am running fine on this device. What would you like to know?';
  if (/^(who are you|what are you|what is nexus|what can you do|help)$/.test(q)) {
    return 'I am NEXUS, a search engine that also works offline. I answer questions from Wikipedia articles and your own documents saved on this device, do maths, unit conversions and time zones, and when online I search the web with an AI answer.';
  }
  return null;
}
