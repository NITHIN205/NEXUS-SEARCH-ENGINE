import { useState, type FormEvent } from 'react';
import { ArrowDown, Lightbulb, LoaderCircle } from 'lucide-react';
import type { DocumentSummary } from '../../types/api';
import { discover, type DiscoveryLink, type DiscoveryResponse } from '../../services/insightsService';
import { ErrorNotice } from '../ui/ErrorNotice';
import { Busy, DocPicker, Panel, SourceLink } from './InsightBits';

const PLAUSIBILITY: Record<string, string> = {
  high: 'border-cyan/60 text-cyan',
  medium: 'border-amber/60 text-amber',
  low: 'border-line-strong text-ink-2',
};

function LinkCard({ link, label }: { link: DiscoveryLink; label: string }) {
  return (
    <div className="border-l-2 border-cyan/40 pl-3">
      <p className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-ink-3">{label}</p>
      <p className="mt-1 text-sm text-ink">
        <span className="font-semibold">{link.from}</span> <span className="text-cyan">{link.relation}</span> <span className="font-semibold">{link.to}</span>
      </p>
      <blockquote className="mt-1.5 text-[13px] italic leading-relaxed text-ink-2">“{link.quote}”</blockquote>
      <div className="mt-2"><SourceLink source={link.source} /></div>
    </div>
  );
}

/** Discovery engine: new hypotheses from facts in different documents (A → B, B → C ⇒ A may relate to C). */
export function DiscoveryTool({ docs }: { docs: DocumentSummary[] }) {
  const [topic, setTopic] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<DiscoveryResponse | null>(null);

  const run = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await discover({ topic: topic.trim() || undefined, documentIds: selected.length ? selected : undefined }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <form onSubmit={run} className="grid gap-4 border border-line/70 p-4 md:grid-cols-[1fr_auto] md:items-end">
        <label className="block">
          <span className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">Area to explore (optional)</span>
          <input className="field mt-2 w-full" value={topic} onChange={(e) => setTopic(e.target.value)}
            placeholder="e.g. performance, memory, security — or leave empty to scan everything" maxLength={200} data-testid="discover-topic" />
        </label>
        <button className="btn btn-primary" disabled={busy} data-testid="discover-run">
          {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Lightbulb className="h-3.5 w-3.5" aria-hidden />} Discover
        </button>
        <div className="md:col-span-2">
          <DocPicker docs={docs} selected={selected} onChange={setSelected} label="Connect these documents (none selected = all)" />
        </div>
      </form>
      <p className="mt-3 text-[13px] leading-relaxed text-ink-3">
        How it works: NEXUS reads your documents, extracts every “X affects Y” statement with its exact quote, then chains a link from one
        document to a link from a different document. Results are hypotheses to test, never facts.
      </p>
      {busy && <Busy text="Reading documents, extracting links, chaining them across documents…" />}
      {!!error && <div className="mt-6"><ErrorNotice error={error} /></div>}

      {result && (
        <Panel testId="discover-result">
          <p className="label !text-cyan">
            {result.hypotheses.length} new idea{result.hypotheses.length === 1 ? '' : 's'} · {result.links.length} verified links · {result.documentsRead} documents read
          </p>
          {result.hypotheses.length === 0 ? (
            <p className="mt-3 text-sm text-ink-2" data-testid="discover-none">
              No cross-document chains this time — the documents don't share a linking concept{result.topic ? ` around “${result.topic}”` : ''}.
              Try a broader area, or pick documents on related subjects.
            </p>
          ) : (
            <ol className="mt-5 space-y-5">
              {result.hypotheses.map((h, i) => (
                <li key={i} className="border border-line/70 p-4" data-testid="hypothesis">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`border px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.12em] ${PLAUSIBILITY[h.plausibility] ?? PLAUSIBILITY.medium}`}>
                      {h.plausibility} plausibility
                    </span>
                    <span className="border border-line-strong px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.12em] text-ink-2">
                      {h.novelty === 'NEW' ? 'Not stated in any document' : 'Mentioned together, link never stated'}
                    </span>
                  </div>
                  <p className="mt-3 text-[16px] leading-relaxed text-ink"><Lightbulb className="mr-1.5 inline h-4 w-4 text-cyan" aria-hidden />{h.statement}</p>
                  <div className="mt-4 grid gap-3 md:grid-cols-[1fr_auto_1fr] md:items-center">
                    <LinkCard link={h.first} label={`Document 1 · ${h.first.source.title}`} />
                    <span className="flex flex-col items-center font-mono text-[10px] uppercase tracking-[0.12em] text-ink-3">
                      <ArrowDown className="h-4 w-4 md:-rotate-90" aria-hidden />via “{h.bridge}”
                    </span>
                    <LinkCard link={h.second} label={`Document 2 · ${h.second.source.title}`} />
                  </div>
                  {h.reasoning && <p className="mt-3 text-sm text-ink-2"><span className="text-ink">Why: </span>{h.reasoning}</p>}
                  {h.howToTest && <p className="mt-1.5 text-sm text-ink-2"><span className="text-ink">How to test: </span>{h.howToTest}</p>}
                </li>
              ))}
            </ol>
          )}
          {result.links.length > 0 && (
            <details className="mt-5">
              <summary className="cursor-pointer font-mono text-[10px] uppercase tracking-[0.16em] text-ink-2">All {result.links.length} verified links</summary>
              <ul className="mt-3 space-y-2">
                {result.links.map((l, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
                    <span><span className="text-ink">{l.from}</span> {l.relation} <span className="text-ink">{l.to}</span></span>
                    <SourceLink source={l.source} />
                  </li>
                ))}
              </ul>
            </details>
          )}
          <p className="type-micro mt-4">Every quote is checked word for word against its page · hypotheses are ideas to test, not facts · {result.model}</p>
        </Panel>
      )}
    </div>
  );
}
