import { motion } from 'framer-motion';
import { History, Square, Volume2 } from 'lucide-react';
import { speakableText, useReadAloud } from '../../hooks/useReadAloud';
import { Markdown } from '../chat/Markdown';
import { findAnswer } from '../../services/answerCache';
import { savedLabel } from '../../services/newsSnapshot';

/** Offline: the answer the cloud AI gave to this question while online, with the time it was saved. */
export function SavedAnswerCard({ query }: { query: string }) {
  const saved = findAnswer(query);
  const voice = useReadAloud();
  if (!saved) return null;
  // Same text as when it was read online, so the saved natural-voice recording plays offline.
  const readOut = () => (voice.speaking ? voice.stop() : void voice.say(speakableText(saved.answer.replace(/```[\s\S]*?```/g, ' '))));
  const { when, ago } = savedLabel(saved.savedAt);
  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      className="glass relative mt-6 border-cyan/30 p-5 shadow-[0_0_60px_-32px_rgba(0,217,245,0.45)] md:p-6"
      aria-label="Saved answer"
      data-testid="saved-answer"
    >
      <div className="mb-1 flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-cyan">
          <History className="h-3.5 w-3.5" aria-hidden /> Answer saved on this device
        </p>
        {voice.supported && (
          <button
            type="button"
            onClick={readOut}
            className={`flex items-center gap-1 border px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.12em] ${voice.speaking ? 'border-cyan/60 bg-cyan/10 text-cyan' : 'border-line/50 text-ink-3 hover:text-ink'}`}
            title={voice.voiceName ? `Read aloud (${voice.voiceName})` : 'Read aloud'}
            data-testid="saved-answer-voice"
          >
            {voice.speaking ? <Square className="h-3 w-3" aria-hidden /> : <Volume2 className="h-3 w-3" aria-hidden />}
            {voice.speaking ? 'Stop' : 'Read aloud'}
          </button>
        )}
      </div>
      <p className="mb-4 text-[12.5px] text-ink-3">
        NEXUS AI answered “{saved.question}” {when} ({ago}) while online.
      </p>
      <div className="text-[15.5px] leading-relaxed text-ink-2">
        <Markdown text={saved.answer.replace(/\s?\[(?:[DW]\d{1,2})\]/g, '')} />
      </div>
      {saved.sources.length > 0 && (
        <p className="mt-4 text-[12px] text-ink-3">
          Sources: {saved.sources.map((s) => s.site || s.title).filter((v, i, a) => v && a.indexOf(v) === i).slice(0, 5).join(' · ')}
        </p>
      )}
    </motion.section>
  );
}
