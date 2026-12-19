import { isOwnerQuestion } from './ownerIntent';
import { imagePrompt } from './imageIntent';
import { pdfRequest } from './pdfIntent';
import { pptRequest } from './pptIntent';

/**
 * Decides whether a search is asking for information, so the All tab shows web results only then.
 * Questions about NEXUS's owner, greetings and small talk, thanks, plain arithmetic, and requests to
 * generate an image, PDF or slides get no web results. Everything else (topics, questions, names, news …)
 * still shows them. The Web tab always lists web results when the user opens it.
 */
const SMALL_TALK =
  /^(hi+|hey+|hello+|hii+|yo|sup|hola|namaste|good\s+(morning|afternoon|evening|night)|thanks?( you)?( so much)?|thank u|thx|ty|ok(ay)?|cool|nice|great|bye|goodbye|see you|how are you( doing)?|how r u|what'?s up|who are you|what are you|what is your name|what'?s your name)[\s!.?]*$/i;
const ARITHMETIC = /^[\d\s+\-*/×÷^%().,=]+$/;

export function wantsWebResults(query: string): boolean {
  const q = query.trim();
  if (!q) return false;
  if (isOwnerQuestion(q)) return false;
  if (imagePrompt(q) || pdfRequest(q) || pptRequest(q)) return false;
  if (SMALL_TALK.test(q)) return false;
  if (ARITHMETIC.test(q) && /\d/.test(q)) return false;
  return true;
}
