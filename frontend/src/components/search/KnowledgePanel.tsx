import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { BookOpen, ExternalLink } from 'lucide-react';
import { knowledgeFor, type Knowledge } from '../../services/knowledge';

/**
 * Google-style knowledge panel: when a search names a Wikipedia article (a person, place, thing or idea),
 * its summary, picture and key facts from Wikidata appear above the web results, with links to both.
 */
export function KnowledgePanel({ query }: { query: string }) {
  const [k, setK] = useState<Knowledge | null>(null);

  useEffect(() => {
    let live = true;
    setK(null);
    if (navigator.onLine) void knowledgeFor(query).then((r) => live && setK(r));
    return () => {
      live = false;
    };
  }, [query]);

  if (!k) return null;
  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass relative mb-6 border-cyan/25 p-4 md:p-5"
      data-testid="knowledge-panel"
      aria-label={`About ${k.title}`}
    >
      <div className="flex gap-4">
        <div className="min-w-0 flex-1">
          <a href={k.url} target="_blank" rel="noreferrer" className="font-display text-xl font-light text-ink hover:text-cyan">
            {k.title}
          </a>
          {k.description && <p className="mt-0.5 text-[12.5px] text-ink-3">{k.description.charAt(0).toUpperCase() + k.description.slice(1)}</p>}
        </div>
        {k.image && (
          <img
            src={k.image.src}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className="h-24 w-24 shrink-0 border border-line/60 object-cover"
            width={96}
            height={96}
          />
        )}
      </div>
      <p className="mt-3 text-[13.5px] leading-relaxed text-ink-2">{k.extract}</p>
      {k.facts.length > 0 && (
        <dl className="mt-3 divide-y divide-line/50 border-t border-line/50" data-testid="knowledge-facts">
          {k.facts.map((f) => (
            <div key={f.label} className="grid grid-cols-[minmax(0,9.5rem)_minmax(0,1fr)] gap-3 py-1.5 text-[12.5px]">
              <dt className="text-ink-3">{f.label}</dt>
              <dd className="min-w-0 break-words text-ink">
                {f.href ? (
                  <a href={f.href} target="_blank" rel="noreferrer" className="text-cyan hover:underline">
                    {f.value}
                  </a>
                ) : (
                  f.value
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[9.5px] uppercase tracking-[0.14em] text-ink-3">
        <span className="flex items-center gap-1.5 text-cyan">
          <BookOpen className="h-3 w-3" aria-hidden /> Live from Wikipedia
        </span>
        <a href={k.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-ink">
          Wikipedia <ExternalLink className="h-2.5 w-2.5" aria-hidden />
        </a>
        {k.wikidata && (
          <a href={`https://www.wikidata.org/wiki/${k.wikidata}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-ink">
            Wikidata facts <ExternalLink className="h-2.5 w-2.5" aria-hidden />
          </a>
        )}
        <span>Text CC BY-SA 4.0</span>
      </p>
    </motion.section>
  );
}
