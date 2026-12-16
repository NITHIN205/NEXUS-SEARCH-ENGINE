import { motion } from 'framer-motion';
import { Landmark, Newspaper, Trophy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { matchFacts, matchHistory, matchNews, savedLabel, syncNews, termSpan, useNewsSaving, useNewsSnapshot } from '../../services/newsSnapshot';

/**
 * Offline answer for live and recent events (scores, news): the last snapshot saved on this device
 * while online, always labelled with the time it was saved, because it is not live.
 */
export function NewsSnapshotCard({ query }: { query: string }) {
  const snap = useNewsSnapshot();
  const saving = useNewsSaving();
  const [online, setOnline] = useState(() => navigator.onLine);
  const [failed, setFailed] = useState(false);
  const m = matchNews(query, snap);
  const isNews = m != null;
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  // Internet is there (only the NEXUS view is offline): fetch the latest copy right now.
  useEffect(() => {
    if (isNews && online) void syncNews(true).then((ok) => setFailed(!ok));
  }, [isNews, online]);
  const past = matchHistory(query, snap);
  if (past && snap) {
    return (
      <motion.section
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        className="glass relative mt-6 border-cyan/30 p-5 shadow-[0_0_60px_-32px_rgba(0,217,245,0.45)] md:p-6"
        aria-label="Office history"
        data-testid="history-card"
      >
        <p className="mb-3 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-cyan">
          <Landmark className="h-3.5 w-3.5" aria-hidden /> Answer · {past.office} · history saved on this device
        </p>
        {past.answer && <p className="mb-4 text-[17px] leading-relaxed text-ink md:text-[18px]">{past.answer}</p>}
        <details open={!past.answer} className="group">
          <summary className="cursor-pointer font-mono text-[10.5px] uppercase tracking-[0.16em] text-ink-3 hover:text-cyan">
            All holders of this office ({past.rows.length})
          </summary>
          <ol className="mt-3 max-h-80 space-y-1 overflow-y-auto pr-2 scrollbar-thin">
            {past.rows.map((t, i) => (
              <li key={`${t.person}-${t.start}`} className={`flex gap-3 text-[14px] ${past.highlight.includes(t) ? 'font-medium text-cyan' : 'text-ink-2'}`}>
                <span className="w-6 shrink-0 text-right font-mono text-[11px] text-ink-3">{i + 1}.</span>
                <span className="flex-1">{t.person}</span>
                <span className="font-mono text-[11px] text-ink-3">{termSpan(t)}</span>
              </li>
            ))}
          </ol>
        </details>
        <p className="mt-3 text-[11.5px] text-ink-3">From Wikidata, saved {savedLabel(snap.fetchedAt).when}. Acting holders are included in the list.</p>
      </motion.section>
    );
  }
  const facts = matchFacts(query, snap);
  if (facts.length && snap) {
    const { when, ago } = savedLabel(snap.fetchedAt);
    return (
      <motion.section
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        className="glass relative mt-6 border-cyan/30 p-5 shadow-[0_0_60px_-32px_rgba(0,217,245,0.45)] md:p-6"
        aria-label="Current facts"
        data-testid="facts-card"
      >
        <p className="mb-1 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-cyan">
          <Landmark className="h-3.5 w-3.5" aria-hidden /> Answer · current facts saved on this device
        </p>
        <p className="mb-4 text-[12.5px] text-ink-3">Checked {when} ({ago}) while online.</p>
        <ul className="space-y-3">
          {facts.map((f) => (
            <li key={f.text} className="border-l-2 border-cyan/50 pl-3">
              <p className="text-[17px] leading-relaxed text-ink md:text-[18px]">{f.text}</p>
              <p className="font-mono text-[10.5px] text-ink-3">{f.title} · {f.source}</p>
            </li>
          ))}
        </ul>
      </motion.section>
    );
  }
  if (!m) return null;
  const saveNow = () => {
    setFailed(false);
    void syncNews(true).then((ok) => setFailed(!ok));
  };

  if (m.kind === 'none') {
    return (
      <section className="glass relative mt-6 border-amber-400/30 p-5 md:p-6" aria-label="Latest saved news" data-testid="news-card">
        <p className="mb-3 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-amber-300">
          <Newspaper className="h-3.5 w-3.5" aria-hidden /> Live information · needs internet
        </p>
        <p className="text-[15.5px] leading-relaxed text-ink-2">
          {saving
            ? <span className="flex items-center gap-2"><LoaderCircle className="h-4 w-4 animate-spin text-amber-300" aria-hidden /> Saving the latest scores and news on this device…</span>
            : m.snap
            ? <>The news saved on this device (last saved {savedLabel(m.snap.fetchedAt).when}) has nothing about <span className="text-ink">{m.about}</span>. Live scores and today&apos;s news can only come from the internet.</>
            : <>No scores or news are saved on this device yet. Connect to the internet and keep NEXUS open for a moment: it saves the latest headlines and scores right away, then every 30 minutes, so you can see them here offline.</>}
        </p>
        {!saving && online && (
          <button type="button" onClick={saveNow} className="btn mt-4" data-testid="news-save-now">
            Save latest scores and news now
          </button>
        )}
        {!saving && failed && online && <p className="mt-2 text-[12.5px] text-[#ff8aa0]">Could not reach the NEXUS server to save the news. Try again in a moment.</p>}
      </section>
    );
  }

  const { when, ago, stale } = savedLabel(m.snap.fetchedAt);
  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      className="glass relative mt-6 border-amber-400/30 p-5 shadow-[0_0_60px_-32px_rgba(251,191,36,0.4)] md:p-6"
      aria-label="Latest saved news"
      data-testid="news-card"
    >
      <p className="mb-1 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-amber-300">
        {m.kind === 'scores' ? <Trophy className="h-3.5 w-3.5" aria-hidden /> : <Newspaper className="h-3.5 w-3.5" aria-hidden />}
        {m.kind === 'scores' ? 'Last saved scores' : m.topic ? `Last saved news · ${m.topic}` : 'Last saved news'} · not live
      </p>
      <p className={`mb-4 text-[12.5px] ${stale ? 'text-amber-300' : 'text-ink-3'}`}>
        Saved on this device {when} ({ago}).{stale ? ' This may be out of date.' : ''}
      </p>

      {m.kind === 'scores' && m.scores.length > 0 && (
        <ul className="space-y-2.5">
          {m.scores.map((s) => (
            <li key={s.link || s.title} className="border-l-2 border-amber-400/50 pl-3">
              <p className="text-[17px] font-medium leading-snug text-ink md:text-[18px]">{s.title}</p>
              {s.status && <p className="text-[13px] text-ink-2">{s.status}</p>}
              <p className="font-mono text-[10.5px] text-ink-3">Last seen {savedLabel(s.seenAt).when}</p>
            </li>
          ))}
        </ul>
      )}

      {m.headlines.length > 0 && (
        <ul className={`space-y-2 ${m.kind === 'scores' && m.scores.length ? 'mt-4 border-t border-line pt-3' : ''}`}>
          {m.headlines.map((h) => (
            <li key={h.link || h.title} className="text-[15px] leading-snug text-ink-2">
              {h.title}
              <span className="ml-1.5 text-[12px] text-ink-3">· {h.source || h.topic}</span>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-4 text-[11.5px] text-ink-3">
        Scores from ESPNcricinfo, headlines from Google News. NEXUS saves a fresh copy every 30 minutes while you are online.
      </p>
    </motion.section>
  );
}
