import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Code2, LoaderCircle, Play, ShieldCheck, Wrench } from 'lucide-react';
import { isAbortError } from '../../services/api';
import { listPrograms, runProgram, type ProgramInfo, type ProgramsResponse, type RunResponse } from '../../services/codeService';
import { ErrorNotice } from '../ui/ErrorNotice';
import { Busy, Panel, SourceLink } from './InsightBits';

/** Finds the Java programs inside the user's documents, runs them in a sandbox and explains the output line by line. */
export function CodeRunnerTool() {
  const [data, setData] = useState<ProgramsResponse | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [filter, setFilter] = useState('');
  const [picked, setPicked] = useState<ProgramInfo | null>(null);
  const [code, setCode] = useState('');
  const [stdin, setStdin] = useState('');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<RunResponse | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [openLine, setOpenLine] = useState<number | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    listPrograms(ctrl.signal)
      .then(setData)
      .catch((e) => !isAbortError(e) && setLoadError(e));
    return () => ctrl.abort();
  }, []);

  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const all = data?.programs ?? [];
    return f ? all.filter((p) => `${p.className} ${p.title} ${p.code}`.toLowerCase().includes(f)) : all;
  }, [data, filter]);

  const pick = (p: ProgramInfo) => {
    setPicked(p);
    setCode(p.code);
    setStdin(/Scanner|System\.in|BufferedReader/.test(p.code) ? '5\n' : '');
    setResult(null);
    setError(null);
  };

  const run = async () => {
    setRunning(true);
    setError(null);
    setResult(null);
    setOpenLine(null);
    try {
      const r = await runProgram({ code, stdin, explain: true });
      setResult(r);
      if (r.repaired) setCode(r.code);
    } catch (e) {
      setError(e);
    } finally {
      setRunning(false);
    }
  };

  const needsInput = /Scanner|System\.in|BufferedReader/.test(code);

  return (
    <div data-testid="code-runner">
      <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-emerald-300/90">
        <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Sandboxed: no files, no network, no secrets · 40 MB memory · 6-second limit
      </p>

      {loadError != null ? (
        <div className="mt-4"><ErrorNotice error={loadError} /></div>
      ) : !data ? (
        <Busy text="Scanning your documents for Java programs…" />
      ) : (
        <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
          <div>
            <p className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">
              {data.programs.length} program{data.programs.length === 1 ? '' : 's'} found in {data.documentsScanned} documents
            </p>
            {data.programs.length > 4 && (
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter, e.g. thread"
                className="mt-2 w-full border border-line/70 bg-transparent px-3 py-2 text-xs text-ink placeholder:text-ink-3 focus:border-cyan/60 focus:outline-none"
              />
            )}
            <ul className="mt-2 max-h-[420px] space-y-1.5 overflow-y-auto scrollbar-thin pr-1" data-testid="program-list">
              {shown.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => pick(p)}
                    className={`w-full border px-3 py-2 text-left transition-colors ${picked?.id === p.id ? 'border-cyan/60 bg-cyan/[0.06]' : 'border-line/60 hover:border-line-strong'}`}
                    data-testid="program-item"
                  >
                    <span className="flex items-center gap-2 font-mono text-xs text-ink">
                      <Code2 className="h-3.5 w-3.5 shrink-0 text-cyan/80" aria-hidden /> {p.className}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] text-ink-3">
                      {p.title}
                      {p.page != null ? ` · p. ${p.page}` : ''} · {p.lines} lines
                    </span>
                  </button>
                </li>
              ))}
              {data.programs.length === 0 && (
                <li className="border border-line/60 px-3 py-4 text-xs text-ink-2">
                  No Java programs with a <code className="text-cyan">main</code> method were found in your documents. You can still paste one on the right.
                </li>
              )}
            </ul>
          </div>

          <div>
            {picked && (
              <div className="mb-2">
                <SourceLink source={{ n: 0, documentId: picked.documentId, title: picked.title, filename: picked.filename, page: picked.page, passage: '' }} prefix="From " />
              </div>
            )}
            <textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              spellCheck={false}
              placeholder={'Pick a program on the left, or paste Java code here:\n\npublic class Hello {\n  public static void main(String[] args) {\n    System.out.println("Hi");\n  }\n}'}
              className="h-72 w-full resize-y border border-line/70 bg-black/30 p-3 font-mono text-[12px] leading-relaxed text-ink placeholder:text-ink-3 focus:border-cyan/60 focus:outline-none"
              data-testid="code-editor"
            />
            {needsInput && (
              <div className="mt-2">
                <p className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">Input for the program (one value per line)</p>
                <textarea
                  value={stdin}
                  onChange={(e) => setStdin(e.target.value)}
                  className="mt-1 h-16 w-full border border-line/70 bg-black/30 p-2 font-mono text-[12px] text-ink focus:border-cyan/60 focus:outline-none"
                  data-testid="code-stdin"
                />
              </div>
            )}
            <button type="button" onClick={() => void run()} disabled={running || !code.trim() || !data.runnerAvailable} className="result-action mt-3 !w-auto !px-5" data-testid="code-run">
              {running ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
              {running ? 'Running and explaining…' : 'Run and explain'}
            </button>
            {!data.runnerAvailable && <p className="mt-2 text-xs text-amber">The code runner is still being set up on the server.</p>}
          </div>
        </div>
      )}

      {error != null && <div className="mt-6"><ErrorNotice error={error} /></div>}

      {result && (
        <Panel testId="code-result">
          {result.repaired && (
            <div className="mb-4 border border-amber/40 bg-amber/[0.05] px-3 py-2 text-xs text-ink-2" data-testid="code-repaired">
              <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-amber">
                <Wrench className="h-3.5 w-3.5" aria-hidden /> Fixed copy-from-PDF damage before running
              </p>
              <ul className="mt-1.5 list-disc pl-5">
                {result.changes.map((c, i) => <li key={i}>{c}</li>)}
              </ul>
            </div>
          )}

          {!result.compiled ? (
            <div data-testid="code-errors">
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-red-300">Did not compile</p>
              <ul className="mt-2 space-y-1 font-mono text-[12px] text-ink-2">
                {result.errors.map((e, i) => (
                  <li key={i}>{e.line != null ? `Line ${e.line}: ` : ''}{e.message}</li>
                ))}
              </ul>
            </div>
          ) : (
            <>
              <p className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">
                {result.mainClass} · {result.timedOut ? 'stopped at the 6-second limit' : `exit code ${result.exitCode}`} · {result.durationMs} ms
                {result.truncated ? ' · output cut off' : ''}
              </p>
              {result.explanation?.summary && <p className="type-snippet mt-3 text-ink">{result.explanation.summary}</p>}

              <p className="mt-5 font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">Output — tap a line to see why it printed</p>
              <ol className="mt-2 border border-line/60 bg-black/30 font-mono text-[12px]" data-testid="code-output">
                {(result.explanation?.lines ?? plainLines(result.stdout)).map((l) => (
                  <li key={l.line} className="border-b border-line/30 last:border-b-0">
                    <button
                      type="button"
                      onClick={() => setOpenLine(openLine === l.line ? null : l.line)}
                      className="flex w-full gap-3 px-3 py-1.5 text-left hover:bg-cyan/[0.05]"
                      disabled={!l.explanation}
                    >
                      <span className="w-6 shrink-0 text-right text-ink-3">{l.line}</span>
                      <span className="whitespace-pre-wrap break-all text-ink">{l.text || ' '}</span>
                    </button>
                    {l.explanation && (openLine === l.line || (result.explanation?.lines.length ?? 0) <= 12) && (
                      <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="px-3 pb-2 pl-12 font-sans text-[12.5px] leading-relaxed text-cyan/90" data-testid="code-line-explanation">
                        {l.explanation}
                      </motion.p>
                    )}
                  </li>
                ))}
                {result.stdout === '' && <li className="px-3 py-2 text-ink-3">(no output)</li>}
              </ol>

              {result.stderr && (
                <pre className="mt-3 max-h-48 overflow-auto whitespace-pre-wrap border border-red-400/30 bg-red-500/[0.04] p-3 font-mono text-[11.5px] text-red-200" data-testid="code-stderr">
                  {result.stderr}
                </pre>
              )}
              {result.explanation?.error && <p className="type-snippet mt-3 text-ink-2">{result.explanation.error}</p>}
            </>
          )}
          {result.note && <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.12em] text-amber">{result.note}</p>}
        </Panel>
      )}
    </div>
  );
}

function plainLines(stdout: string) {
  const lines = stdout.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines.map((text, i) => ({ line: i + 1, text, explanation: null as string | null }));
}
