/**
 * Spots searches that ask for a PDF ("generate a pdf about photosynthesis", "make a pdf of 10 questions and answers
 * on java", "create notes on DBMS in pdf", "photosynthesis notes pdf") and returns the request to write, or null.
 * The word "pdf" must be there, so ordinary searches about PDFs ("how to merge pdf files") are left alone.
 */
const MAKE = '(?:generate|create|make|prepare|produce|write|give me|build|draft|export)';

export function pdfRequest(query: string): string | null {
  const q = query.trim().replace(/[?.!]+$/, '');
  if (!/\bpdfs?\b/i.test(q) || q.length < 8) return null;
  // How-to questions about PDF files themselves are normal searches.
  if (/^(how|what|why|where|which|can|is|does|do)\b/i.test(q)) return null;
  if (/\b(merge|split|compress|convert|edit|unlock|password|sign|rotate|reader|viewer|editor|to word|to jpg|to excel)\b/i.test(q)
      && !new RegExp(`^${MAKE}\\b`, 'i').test(q)) return null;

  // "generate a pdf about X", "make me a pdf of X", "create pdf on X", "generate pdf: X"
  let m = q.match(new RegExp(`^(?:please\\s+|can you\\s+|could you\\s+)?${MAKE}\\s+(?:me\\s+|us\\s+)?(?:an?\\s+|the\\s+)?(?:[\\w-]+\\s+){0,2}?pdfs?\\s*(?:file|document|doc)?\\s*(?::|about|on|of|for|regarding|covering|with|that has|containing)\\s+(.+)$`, 'i'));
  if (m) return m[1].trim();
  // "generate 10 questions and answers on java as a pdf", "write notes on DBMS in pdf"
  m = q.match(new RegExp(`^(?:please\\s+)?${MAKE}\\s+(?:me\\s+)?(.+?)\\s+(?:as|in|into|to)\\s+(?:an?\\s+)?pdfs?(?:\\s+(?:file|format|document))?$`, 'i'));
  if (m) return m[1].trim();
  // "generate photosynthesis notes pdf", "make java interview questions pdf"
  m = q.match(new RegExp(`^${MAKE}\\s+(?:me\\s+)?(?:an?\\s+)?(.+?)\\s+pdfs?$`, 'i'));
  if (m) return m[1].trim();
  // "photosynthesis notes pdf", "java questions and answers pdf"
  m = q.match(/^(.+?\b(?:notes|questions|answers|q&a|qna|quiz|worksheet|report|summary|study guide|essay|assignment|mcqs?|question paper|syllabus|cheat ?sheet))\s+(?:in\s+|as\s+)?pdfs?$/i);
  if (m) return m[1].trim();
  return null;
}
