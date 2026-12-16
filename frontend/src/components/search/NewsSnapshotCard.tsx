import { motion } from 'framer-motion';
import { Newspaper, Trophy } from 'lucide-react';
import { matchNews, savedLabel, useNewsSnapshot } from '../../services/newsSnapshot';

/**
 * Offline answer for live and recent events (scores, news): the last snapshot saved on this device
 * while online, always labelled with the time it was saved, because it is not live.
 */
export function NewsSnapshotCard({ query }: { query: string }) {
  const snap = useNewsSnapshot();
  const m = matchNews(query, snap);
  if (!m) return null;

  if (m.kind === 'none') {
    return (
      <section className="glass relative mt-6 border-amber-400/30 p-5 md:p-6" aria-label="Latest saved news" data-testid="news-card">
        <p className="mb-3 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-amber-300">
          <Newspaper className="h-3.5 w-3.5" aria-hidden /> Live information · needs internet
        </p>
        <p className="text-[15.5px] leading-relaxed text-ink-2">
          {m.snap
            ? <>The news saved on this device (last saved {savedLabel(m.snap.fetchedAt).when}) has nothing about <span className="text-ink">{m.about}</span>. Live scores and today&apos;s news can only come from the internet.</>
            : <>Live scores and news need the internet. When you are online, NEXUS saves the latest headlines and scores on this device every 30 minutes, so next time you can see the last saved copy here offline.</>}
        </p>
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
