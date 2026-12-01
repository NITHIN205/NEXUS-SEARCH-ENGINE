/**
 * Query syntax awareness for the existing engine.
 *
 * The backend analyzes the query with the indexing pipeline: it tokenizes words, removes stop
 * words (which includes "and"/"or"/"not") and ranks documents that contain ANY query term. It has
 * no phrase positions, no boolean intersection and no negation. This module therefore only
 * advertises what the engine genuinely does, and explains the rest instead of pretending.
 */
export interface SyntaxNotice {
  kind: 'supported' | 'unsupported';
  text: string;
}

export interface QueryAnalysis {
  /** Any operator-like syntax was used. */
  hasOperators: boolean;
  /** True when at least one operator cannot be honoured by the engine. */
  hasUnsupported: boolean;
  notices: SyntaxNotice[];
}

const AND = /\bAND\b/;
const OR = /\bOR\b/;
const NOT = /\bNOT\b/;
const PHRASE = /"[^"]+"/;
const EXCLUSION = /(^|\s)-[\p{L}\p{N}]+/u;

export function analyzeQuery(raw: string): QueryAnalysis {
  const query = raw.trim();
  const notices: SyntaxNotice[] = [];
  let hasUnsupported = false;

  if (!query) {
    return { hasOperators: false, hasUnsupported: false, notices };
  }

  if (PHRASE.test(query)) {
    hasUnsupported = true;
    notices.push({
      kind: 'unsupported',
      text: 'Exact-phrase adjacency is not supported: the quoted words are ranked as separate terms.',
    });
  }
  if (EXCLUSION.test(query)) {
    hasUnsupported = true;
    notices.push({
      kind: 'unsupported',
      text: 'Term exclusion (-) is not supported: a leading minus is treated as a separator, so the word is still searched.',
    });
  }
  if (AND.test(query) || NOT.test(query)) {
    hasUnsupported = true;
    notices.push({
      kind: 'unsupported',
      text: 'Boolean AND/NOT is not supported: documents matching any term are returned, ranked by score.',
    });
  }
  if (OR.test(query)) {
    notices.push({
      kind: 'supported',
      text: 'OR is supported: every analyzed term is matched and results are ranked by the selected algorithm.',
    });
  }
  if (notices.length === 0 && query.split(/\s+/).length > 1) {
    notices.push({
      kind: 'supported',
      text: 'Multiple terms are combined with OR: documents containing any analyzed term are scored.',
    });
  }

  return { hasOperators: notices.length > 0, hasUnsupported, notices };
}

const OPERATOR = /^(and|or|not)$/i;

/** Human words from the raw query, used for title/content highlighting (operators removed). */
export function queryWords(raw: string): string[] {
  const seen = new Set<string>();
  const words: string[] = [];
  for (const match of raw.matchAll(/[\p{L}\p{N}]+/gu)) {
    const word = match[0];
    if (word.length < 2 || OPERATOR.test(word)) continue;
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    words.push(word);
  }
  return words;
}
