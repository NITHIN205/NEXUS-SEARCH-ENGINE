import { useEffect, useState, type FormEvent } from 'react';
import { LoaderCircle, LogOut, RefreshCw, ShieldCheck, Trash2, Users } from 'lucide-react';
import { ErrorNotice } from '../ui/ErrorNotice';
import { Panel } from './InsightBits';
import {
  classInsights,
  clearSignals,
  joinClass,
  leaveClass,
  maybeReport,
  setSharing,
  usePulse,
  type ClassInsights,
} from '../../services/classPulse';

function toSearch(topic: string) {
  window.location.hash = `#/search?q=${encodeURIComponent(topic)}&limit=10&algo=BM25`;
}

/** Class pulse: what the whole class finds hard, learned from anonymous, noise-protected signals. */
export function ClassPulseTool() {
  const pulse = usePulse();
  const [code, setCode] = useState(pulse.classCode ?? '');
  const [share, setShare] = useState(true);
  const [data, setData] = useState<ClassInsights | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = async () => {
    if (!pulse.classCode) return;
    setBusy(true);
    setError(null);
    try {
      setData(await classInsights(pulse.classCode));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pulse.classCode]);

  const join = (e: FormEvent) => {
    e.preventDefault();
    if (code.trim().length < 3) return;
    joinClass(code.trim(), share);
    setNote(null);
  };

  const shareNow = async () => {
    setError(null);
    try {
      const sent = await maybeReport(true);
      setNote(sent ? 'Shared — your report went in with privacy noise and no identity.' : 'Nothing to share yet: no struggle signals on this device.');
      void load();
    } catch (e) {
      setError(e);
    }
  };

  const mine = Object.entries(pulse.signals).sort((a, b) => b[1] - a[1]).slice(0, 12);
  const maxShare = Math.max(0.01, ...(data?.topics.map((t) => t.estimatedShare) ?? [0]));

  return (
    <div className="space-y-6">
      {!pulse.classCode ? (
        <form onSubmit={join} className="border border-line/70 p-4" data-testid="pulse-join">
          <p className="text-sm text-ink-2">
            Join with the class code your group agrees on (for example <span className="text-ink">BMSCE-CSE-3A</span>). Everyone using the same code adds to — and
            benefits from — one shared struggle map.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input className="field min-w-[220px] flex-1" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Class code" maxLength={40} data-testid="pulse-code" />
            <button className="btn btn-primary" disabled={code.trim().length < 3} data-testid="pulse-join-btn"><Users className="h-3.5 w-3.5" aria-hidden /> Join class</button>
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm text-ink-2">
            <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
            Share my anonymous, noise-protected struggle signals (you can turn this off any time)
          </label>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-3 border border-cyan/40 bg-cyan/[0.04] p-4" data-testid="pulse-joined">
          <Users className="h-4 w-4 text-cyan" aria-hidden />
          <p className="flex-1 text-sm text-ink">Class <span className="font-semibold">{pulse.classCode}</span> · sharing {pulse.sharing ? 'on' : 'off'}</p>
          <label className="flex items-center gap-2 text-xs text-ink-2">
            <input type="checkbox" checked={pulse.sharing} onChange={(e) => setSharing(e.target.checked)} data-testid="pulse-sharing" /> Share signals
          </label>
          <button className="btn" onClick={() => void shareNow()} disabled={!pulse.sharing} data-testid="pulse-share-now"><RefreshCw className="h-3.5 w-3.5" aria-hidden /> Share now</button>
          <button className="btn" onClick={() => { leaveClass(); setData(null); }}><LogOut className="h-3.5 w-3.5" aria-hidden /> Leave</button>
        </div>
      )}
      {note && <p className="text-sm text-cyan" data-testid="pulse-note">{note}</p>}
      {!!error && <ErrorNotice error={error} compact />}

      {pulse.classCode && (
        <Panel testId="pulse-map">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="label !text-cyan">What {pulse.classCode} finds hard</p>
            {busy && <LoaderCircle className="h-3.5 w-3.5 animate-spin text-cyan" aria-hidden />}
          </div>
          {!data || data.topics.length === 0 ? (
            <p className="mt-3 text-sm text-ink-2" data-testid="pulse-empty">
              Not enough reports yet. A topic appears once at least {data?.minReports ?? 3} anonymous reports mention it, so no single student can be singled out.
              {data ? ` Reports so far: ${data.reports}.` : ''}
            </p>
          ) : (
            <ul className="mt-4 space-y-2.5">
              {data.topics.map((t) => (
                <li key={t.topic} className="grid grid-cols-[minmax(90px,160px)_1fr_auto] items-center gap-3" data-testid="pulse-topic">
                  <button className="truncate text-left text-sm text-ink hover:text-cyan" onClick={() => toSearch(t.topic)} title={`Search “${t.topic}”`}>{t.topic}</button>
                  <span className="relative h-2 bg-line" aria-hidden>
                    <span className="absolute inset-y-0 left-0 bg-cyan" style={{ width: `${(t.estimatedShare / maxShare) * 100}%` }} />
                  </span>
                  <span className="w-28 text-right font-mono text-[10.5px] text-ink-2">≈{Math.round(t.estimatedShare * 100)}% of reports</span>
                </li>
              ))}
            </ul>
          )}
          <p className="type-micro mt-4">
            {data ? `${data.reports} anonymous reports · ` : ''}each topic word is replaced by a random word {Math.round((1 - (data?.keepProbability ?? 0.75)) * 100)}% of the time before leaving a device; the estimate removes that noise.
            When you ask NEXUS AI about one of these topics, the answer adds a “Common confusion” note.
          </p>
        </Panel>
      )}

      <div className="border border-line/70 p-4" data-testid="pulse-local">
        <p className="flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.16em] text-ink">
          <ShieldCheck className="h-4 w-4 text-cyan" aria-hidden /> Your signals — stored only in this browser
        </p>
        {mine.length === 0 ? (
          <p className="mt-2 text-sm text-ink-3">None yet. Wrong quiz answers, unanswered questions, searches with no results and repeated questions are counted here.</p>
        ) : (
          <p className="mt-3 flex flex-wrap gap-1.5">
            {mine.map(([w, n]) => <span key={w} className="border border-line/70 px-2 py-0.5 text-xs text-ink-2">{w} · {n}</span>)}
          </p>
        )}
        {mine.length > 0 && <button className="btn mt-3" onClick={clearSignals}><Trash2 className="h-3.5 w-3.5" aria-hidden /> Clear my signals</button>}
        <p className="mt-3 text-[12.5px] leading-relaxed text-ink-3">
          What never leaves your device: your questions, searches, quiz answers, notes, and these counts. What is shared, at most once a day when sharing is on:
          up to 5 single topic words, each possibly swapped for a random word, with no name, account or device ID.
        </p>
      </div>
    </div>
  );
}
