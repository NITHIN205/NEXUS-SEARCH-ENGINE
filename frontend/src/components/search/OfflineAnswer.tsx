import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { BookOpen, FileText, LoaderCircle } from 'lucide-react';
import { loadSearchItems, searchOffline, stem, terms, type SearchItem } from '../../services/offlineLibrary';
import { searchWiki, wikiItems } from '../../services/wikiPack';
import { extractiveAnswer, isTaskRequest, smallTalk, type ExtractiveAnswer } from '../../utils/extractiveAnswer';
import { detectInstant } from '../../utils/instant';
import { matchFacts, matchHistory, matchNews } from '../../services/newsSnapshot';
import { findAnswer } from '../../services/answerCache';
import { bestSentence, semanticEnabled, semanticSearch } from '../../services/semantic';

function Highlighted({ text, query }: { text: string; query: string }) {
  const want = new Set(terms(query)); // meaningful words only (no "was", "the", "is")
  const parts = text.split(/([\p{L}\p{N}]+)/u);
  return (
    <>
      {parts.map((p, i) =>
        want.has(stem(p.toLowerCase())) ? (
          <strong key={i} className="font-semibold text-ink">
            {p}
          </strong>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

/**
 * The offline answer box: no AI model needed. As soon as a question is searched, the best
 * sentences are taken from the Wikipedia knowledge and documents stored on this device.
 */
export function OfflineAnswer({ query }: { query: string }) {
  const [answer, setAnswer] = useState<ExtractiveAnswer | null | undefined>(undefined);

  useEffect(() => {
    let live = true;
    setAnswer(undefined);
    (async () => {
      const [wiki, local] = await Promise.all([
        searchWiki(query, 6)
          .then(wikiItems)
          .catch(() => [] as SearchItem[]),
        loadSearchItems().catch(() => [] as SearchItem[]),
      ]);
      const localTop = searchOffline(local, query, 6).map((h) => h.doc);
      const byWords = extractiveAnswer(query, [...localTop, ...wiki]);
      if (byWords || !semanticEnabled() || isTaskRequest(query)) return byWords;
      // No answer by matching words: look for the sentence closest in meaning
      // ("how do plants make food" → the Photosynthesis article).
      const hits = await semanticSearch(query, 6);
      const best = await bestSentence(query, hits);
      if (!best || best.score < 0.45) return null;
      const more = hits.map((h) => h.item).filter((it, i, all) => it.key !== best.item.key && all.findIndex((x) => x.key === it.key) === i);
      return { text: best.text, source: best.item, more: more.slice(0, 3) };
    })().then(
      (a) => live && setAnswer(a),
      () => live && setAnswer(null),
    );
    return () => {
      live = false;
    };
  }, [query]);

  // Maths, conversions and times have their own card; "teach me / explain / write…" is for the AI.
  // Scores and news have their own card (the saved news snapshot).
  if (detectInstant(query) || isTaskRequest(query) || matchNews(query)?.kind === 'scores' || matchNews(query)?.kind === 'headlines' || matchFacts(query).length > 0 || matchHistory(query)?.answer || findAnswer(query)) return null;
  const chat = smallTalk(query);
  if (chat) {
    return (
      <section className="glass relative mt-6 border-cyan/30 p-5 md:p-6" aria-label="Answer" data-testid="offline-answer">
        <p className="mb-3 font-mono text-[10px] uppercase tracking-[0.2em] text-cyan">NEXUS · works without internet</p>
        <p className="text-[17px] leading-relaxed text-ink md:text-[18px]">{chat}</p>
      </section>
    );
  }
  if (answer === undefined) {
    return (
      <p className="mt-6 flex items-center gap-2 font-mono text-[11px] text-ink-3" data-testid="offline-answer-loading">
        <LoaderCircle className="h-3.5 w-3.5 animate-spin text-cyan" aria-hidden /> Finding the answer on this device…
      </p>
    );
  }
  if (!answer) return null;
  const wiki = answer.source.kind === 'wiki';
  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      className="glass relative mt-6 border-cyan/30 p-5 shadow-[0_0_60px_-32px_rgba(0,217,245,0.45)] md:p-6"
      aria-label="Answer"
      data-testid="offline-answer"
    >
      <p className="mb-3 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-cyan">
        {wiki ? <BookOpen className="h-3.5 w-3.5" aria-hidden /> : <FileText className="h-3.5 w-3.5" aria-hidden />} Answer · works without internet
      </p>
      <p className="text-[17px] leading-relaxed text-ink-2 md:text-[18px]">
        <Highlighted text={answer.text} query={query} />
      </p>
      <p className="mt-3 text-[12.5px] text-ink-3">
        From <span className="text-ink-2">{answer.source.title}</span>
        {wiki ? ' · Wikipedia (saved on this device, CC BY-SA 4.0)' : ` · ${answer.source.where}`}
      </p>
      {answer.more.length > 0 && (
        <p className="mt-1 text-[12px] text-ink-3">Also related: {answer.more.map((m) => m.title).join(' · ')}</p>
      )}
    </motion.section>
  );
}
