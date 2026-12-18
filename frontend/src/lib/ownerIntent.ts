/**
 * Spots questions about who owns or made NEXUS ("who is the owner of nexus", "nexus founder", "who created this
 * search engine") so Search can answer them first with the owner's card. Other things called Nexus (Nexus Mods,
 * Google Nexus phones, NEXUS cards …) are left to normal search.
 */
const ROLE = /\b(owner|owns|owned|founder|founded|co-?founder|creator|created|create|made|make|maker|built|build|builder|developer|developed|develop|designed|designer|author|wrote|programmed|behind|runs|ceo)\b/i;
const OTHER_NEXUS = /\b(mods?|nexusmods|google|phone|tablet|[4-9]|5x|6p|card|trusted traveler|letter|program|bank|pharma|marvel|player|blitz|team|insurance|realty|health|energy|game|games|wars|universe)\b/i;

export function isOwnerQuestion(query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q.length > 120 || !ROLE.test(q)) return false;
  const aboutNexus = /\bnexus\b/.test(q) && !OTHER_NEXUS.test(q.replace(/\bnexus\s+search\b/g, ''));
  const aboutThisSite = /\b(this|your|the)\s+(search engine|search|site|website|web site|app|application|platform)\b/.test(q);
  return aboutNexus || aboutThisSite;
}
