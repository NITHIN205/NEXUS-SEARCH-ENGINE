import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import {
  CircleCheck,
  CircleX,
  Copy,
  Download,
  FileSearch,
  Pause,
  Play,
  RotateCcw,
  LoaderCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
  Upload,
  X,
} from 'lucide-react';
import type {
  AbsenceCertificateSummary,
  AbsenceCertificateView,
  AbsenceCheckResponse,
  AbsencePublicKey,
  AbsenceVariant,
  AbsenceVerdict,
  AbsenceVerification,
} from '../types/api';
import type { Route, RoutePath } from '../hooks/useHashRoute';
import { PageHeader } from '../components/ui/PageHeader';
import { HudFrame } from '../components/ui/HudFrame';
import { ErrorNotice } from '../components/ui/ErrorNotice';
import {
  certifyAbsence,
  downloadCertificate,
  getCertificate,
  getSigningKey,
  listCertificates,
  runDemo,
  suggestVariants,
  type AbsenceDemoStep,
  verifyCertificate,
} from '../services/absenceService';
import { isAbortError } from '../services/api';
import { copyText } from '../utils/clipboard';
import { formatDateTime, formatNumber } from '../utils/format';

interface Props {
  route: Route;
  navigate: (path: RoutePath, params?: Record<string, string>) => void;
}

type Tab = 'issue' | 'verify' | 'issued' | 'demo';

const SOURCE_LABEL: Record<string, string> = {
  phrase: 'your phrase',
  core: 'core word',
  synonym: 'synonym',
  spelling: 'spelling',
  ai: 'AI',
  user: 'added by you',
};

/**
 * Certificate of Absence: proves that a phrase, and every listed way of saying it, appears in none of the
 * documents. NEXUS reads every document in full, refuses to certify when something could not be read,
 * fingerprints each document and signs the result, so anyone can later check it was not altered.
 */
export function CertifyPage({ route, navigate }: Props) {
  const initialVerifyId = route.params.get('verify') ?? '';
  const [tab, setTab] = useState<Tab>(initialVerifyId ? 'verify' : 'issue');
  const [verifyId, setVerifyId] = useState(initialVerifyId);

  const openVerify = (id: string) => {
    setVerifyId(id);
    setTab('verify');
    navigate('/certify', { verify: id });
  };

  return (
    <div className="relative z-10 mx-auto w-full max-w-[1100px] px-4 pb-24 pt-10 md:px-8" data-testid="certify">
      <PageHeader
        eyebrow="Proof // certificate of absence"
        title="Prove it's not there"
        description="Search finds what is in your documents. This proves what is not: NEXUS reads every document in full, checks every way of saying your phrase, and issues a signed certificate that shows as invalid if any document is later changed, removed or added."
      />

      <div className="mt-8 flex flex-col gap-4 border border-cyan/30 bg-cyan/[0.05] p-5 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm leading-relaxed text-ink">
          <span className="text-cyan">In one line:</span> NEXUS gives you a sealed proof that something is <em>not</em> in your
          documents — and the proof breaks if anyone cheats.
        </p>
        <button className="btn btn-primary shrink-0" onClick={() => setTab('demo')} data-testid="demo-start">
          <Play className="h-3.5 w-3.5" aria-hidden /> Watch 30-second demo
        </button>
      </div>

      <div className="mt-8 flex flex-wrap items-center gap-2" role="tablist" aria-label="Certificate of absence">
        {(
          [
            ['issue', 'Issue certificate'],
            ['verify', 'Verify certificate'],
            ['issued', 'Issued'],
          ] as [Tab, string][]
        ).map(([t, label]) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`relative px-4 py-2 font-mono text-[11px] uppercase tracking-[0.18em] ${tab === t ? 'text-ink' : 'text-ink-3 hover:text-ink-2'}`}
            data-testid={`certify-tab-${t}`}
          >
            {tab === t && <motion.span layoutId="certify-tab" className="absolute inset-0 border border-cyan/50 bg-cyan/[0.06]" />}
            <span className="relative">{label}</span>
          </button>
        ))}
      </div>

      <div className="mt-6">
        {tab === 'issue' && <IssuePanel onVerify={openVerify} />}
        {tab === 'verify' && <VerifyPanel initialId={verifyId} />}
        {tab === 'issued' && <IssuedPanel onVerify={openVerify} />}
        {tab === 'demo' && <DemoPanel onClose={() => setTab('issue')} />}
      </div>
    </div>
  );
}

// ==================================================================== issue

function IssuePanel({ onVerify }: { onVerify: (id: string) => void }) {
  const [phrase, setPhrase] = useState('');
  const [variants, setVariants] = useState<AbsenceVariant[] | null>(null);
  const [newVariant, setNewVariant] = useState('');
  const [acceptBlank, setAcceptBlank] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<'variants' | 'ai' | 'certify' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<AbsenceCheckResponse | null>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const run = <T,>(kind: 'variants' | 'ai' | 'certify', work: (signal: AbortSignal) => Promise<T>, done: (value: T) => void) => {
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    setBusy(kind);
    setError(null);
    work(ctrl.signal)
      .then(done)
      .catch((err) => {
        if (!isAbortError(err)) setError(err);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setBusy(null);
      });
  };

  const findVariants = (withAi: boolean) => {
    if (!phrase.trim()) return;
    run(withAi ? 'ai' : 'variants', (s) => suggestVariants(phrase, withAi, s), (r) => {
      setResult(null);
      setNote(r.note);
      setVariants((current) => {
        if (!withAi || !current) return r.variants;
        // Keep the user's edits; add only new AI suggestions.
        const seen = new Set(current.map((v) => v.text.toLowerCase()));
        return [...current, ...r.variants.filter((v) => v.source === 'ai' && !seen.has(v.text.toLowerCase()))];
      });
    });
  };

  const addVariant = () => {
    const text = newVariant.trim().toLowerCase();
    if (!text) return;
    setVariants((v) => (v && !v.some((x) => x.text === text) ? [...v, { text, source: 'user' }] : v ?? [{ text, source: 'user' }]));
    setNewVariant('');
    setResult(null);
  };

  const removeVariant = (text: string) => {
    setVariants((v) => (v ? v.filter((x) => x.text !== text) : v));
    setResult(null);
  };

  const certify = () => {
    if (!variants || variants.length === 0) return;
    run('certify', (s) => certifyAbsence(phrase, variants, acceptBlank, s), (r) => setResult(r));
  };

  return (
    <div className="space-y-6">
      <HudFrame className="panel p-6 md:p-8">
        <p className="label">1 · What should not be in the documents?</p>
        <form
          className="mt-3 flex flex-col gap-3 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            findVariants(false);
          }}
        >
          <input
            className="field w-full !text-sm !tracking-normal"
            value={phrase}
            onChange={(e) => {
              setPhrase(e.target.value);
              setVariants(null);
              setResult(null);
            }}
            placeholder='e.g. penalty clause, termination, personal data'
            maxLength={120}
            aria-label="Phrase to prove absent"
            data-testid="absence-phrase"
          />
          <button type="submit" className="btn btn-primary shrink-0" disabled={!phrase.trim() || busy !== null} data-testid="absence-find-variants">
            {busy === 'variants' ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <FileSearch className="h-3.5 w-3.5" aria-hidden />}
            Find ways to say it
          </button>
        </form>
        <p className="mt-3 text-xs leading-relaxed text-ink-2">
          An empty search result is easy to get wrong: a document can say &ldquo;late fee&rdquo; when you searched for &ldquo;penalty&rdquo;.
          NEXUS lists the other ways of saying it first, so you can review exactly what will be checked.
        </p>
      </HudFrame>

      {variants && (
        <HudFrame className="panel p-6 md:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="label">
              2 · Variants that will be searched <span className="text-ink-2">({variants.length})</span>
            </p>
            <button className="btn" onClick={() => findVariants(true)} disabled={busy !== null} data-testid="absence-ai-variants">
              {busy === 'ai' ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Sparkles className="h-3.5 w-3.5" aria-hidden />}
              Add AI suggestions
            </button>
          </div>
          {note && <p className="mt-3 text-xs text-amber">{note}</p>}
          <ul className="mt-4 flex flex-wrap gap-2" data-testid="absence-variants">
            {variants.map((v) => (
              <li key={v.text} className="flex items-center gap-2 border border-line-strong bg-void/60 py-1 pl-3 pr-1 text-sm text-ink" data-testid="absence-variant">
                <span>{v.text}</span>
                <span className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-ink-3">{SOURCE_LABEL[v.source] ?? v.source}</span>
                <button
                  className="p-1 text-ink-3 hover:text-signal"
                  onClick={() => removeVariant(v.text)}
                  aria-label={`Remove ${v.text}`}
                  title="Remove this variant"
                >
                  <X className="h-3 w-3" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          <form
            className="mt-4 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              addVariant();
            }}
          >
            <input
              className="field w-full max-w-sm !text-sm !tracking-normal"
              value={newVariant}
              onChange={(e) => setNewVariant(e.target.value)}
              placeholder="Add your own variant"
              maxLength={120}
              aria-label="Add a variant"
              data-testid="absence-add-variant"
            />
            <button type="submit" className="btn" disabled={!newVariant.trim()}>
              <Plus className="h-3.5 w-3.5" aria-hidden /> Add
            </button>
          </form>
          <p className="mt-3 text-xs leading-relaxed text-ink-2">
            Plurals and tenses are covered automatically (penalty = penalties). A longer variant is left out when a shorter one
            already covers it: if &ldquo;fine&rdquo; is absent, &ldquo;fine clause&rdquo; is absent too.
          </p>

          <div className="mt-6 flex flex-col gap-4 border-t border-line/70 pt-6 md:flex-row md:items-center md:justify-between">
            <label className="flex max-w-xl items-start gap-3 text-xs leading-relaxed text-ink-2">
              <input
                type="checkbox"
                className="mt-0.5 accent-cyan"
                checked={acceptBlank}
                onChange={(e) => {
                  setAcceptBlank(e.target.checked);
                  setResult(null);
                }}
                data-testid="absence-accept-blank"
              />
              <span>
                Accept PDF pages with no text as blank. Off by default: a page without text may be a scan that could not be read.
                If you turn it on, the number of such pages is written on the certificate.
              </span>
            </label>
            <button className="btn btn-primary shrink-0" onClick={certify} disabled={busy !== null || variants.length === 0} data-testid="absence-certify">
              {busy === 'certify' ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <ShieldCheck className="h-3.5 w-3.5" aria-hidden />}
              {busy === 'certify' ? 'Reading every document…' : 'Read every document & certify'}
            </button>
          </div>
        </HudFrame>
      )}

      {error != null && <ErrorNotice error={error} compact />}
      {result && <CheckResult result={result} onVerify={onVerify} />}
    </div>
  );
}

function CheckResult({ result, onVerify }: { result: AbsenceCheckResponse; onVerify: (id: string) => void }) {
  if (result.status === 'ABSENT' && result.certificate) {
    return <CertificateCard certificate={result.certificate} onVerify={onVerify} />;
  }
  const found = result.status === 'FOUND';
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} data-testid="absence-result" data-status={result.status}>
      <div
        className={`panel p-6 md:p-8 ${found ? 'border-signal/40' : 'border-amber/40'}`}
        style={{ boxShadow: `inset 2px 0 0 0 ${found ? 'rgba(255,49,87,0.85)' : 'rgba(217,164,65,0.85)'}` }}
      >
        <div className="flex items-start gap-3">
          {found ? <CircleX className="mt-0.5 h-5 w-5 shrink-0 text-signal" aria-hidden /> : <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber" aria-hidden />}
          <div>
            <p className={`label ${found ? '!text-[#ff8aa0]' : '!text-amber'}`}>{found ? 'Found — no certificate' : 'Inconclusive — no certificate'}</p>
            <p className="mt-2 text-sm text-ink">{result.message}</p>
            <p className="mt-1 font-mono text-[11px] text-ink-3">
              {formatNumber(result.documentsChecked)} documents · {result.variants.length} variants
            </p>
          </div>
        </div>

        {result.matches.length > 0 && (
          <ul className="mt-6 divide-y divide-line/70 border-y border-line/70" data-testid="absence-matches">
            {result.matches.map((m, i) => (
              <li key={`${m.documentId}-${m.variant}-${i}`} className="py-4">
                <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="text-sm text-ink">{m.title}</span>
                  {m.page != null && <span className="font-mono text-[11px] text-ink-3">page {m.page}</span>}
                  <span className="font-mono text-[11px] text-signal">“{m.variant}”</span>
                </p>
                <p className="mt-1.5 text-sm leading-relaxed text-ink-2">
                  <Marked text={m.snippet} />
                </p>
              </li>
            ))}
          </ul>
        )}

        {result.problems.length > 0 && (
          <div className="mt-6">
            <p className="label">Not read completely</p>
            <ul className="mt-3 space-y-2" data-testid="absence-problems">
              {result.problems.map((p) => (
                <li key={`${p.documentId}-${p.reason}`} className="text-sm">
                  <span className="text-ink">{p.title}</span>
                  <span className="text-ink-2"> — {p.reason}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </motion.div>
  );
}

/** Renders a snippet with the matched words (between « and ») highlighted. */
function Marked({ text }: { text: string }) {
  const parts = text.split(/«|»/);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="bg-signal/20 px-0.5 text-ink">
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

function CertificateCard({ certificate, onVerify }: { certificate: AbsenceCertificateView; onVerify: (id: string) => void }) {
  const p = certificate.payload;
  const [copied, setCopied] = useState(false);
  const [showDocs, setShowDocs] = useState(false);
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} data-testid="absence-result" data-status="ABSENT">
      <HudFrame className="panel p-6 md:p-10" size={18}>
        <div className="flex items-start gap-4">
          <ShieldCheck className="mt-1 h-8 w-8 shrink-0 text-cyan" aria-hidden />
          <div className="min-w-0">
            <p className="label !text-cyan">Certificate of absence · signed</p>
            <h2 className="mt-2 font-display text-2xl font-light text-ink">&ldquo;{p.phrase}&rdquo; is not in these documents</h2>
            <p className="mt-4 max-w-3xl text-sm leading-relaxed text-ink" data-testid="certificate-statement">
              {p.statement}
            </p>
          </div>
        </div>

        <dl className="mt-8 grid grid-cols-1 gap-x-8 gap-y-4 border-t border-line/70 pt-6 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Certificate id" value={certificate.id} mono />
          <Field label="Issued" value={formatDateTime(p.issuedAt)} />
          <Field label="Documents read" value={formatNumber(p.documentCount)} />
          <Field label="Variants searched" value={String(p.variants.length)} />
          <Field label="Fingerprint of all documents" value={p.merkleRoot} mono />
          <Field label="Signed with" value={`Ed25519 · key ${certificate.keyId}`} mono />
        </dl>

        <div className="mt-8 flex flex-wrap gap-2.5">
          <button className="btn btn-primary" onClick={() => downloadCertificate(certificate.id, certificate.json)} data-testid="certificate-download">
            <Download className="h-3.5 w-3.5" aria-hidden /> Download certificate
          </button>
          <button
            className="btn"
            onClick={() =>
              void copyText(certificate.id).then((ok) => {
                setCopied(ok);
                setTimeout(() => setCopied(false), 1600);
              })
            }
          >
            <Copy className="h-3.5 w-3.5" aria-hidden /> {copied ? 'Copied' : 'Copy id'}
          </button>
          <button className="btn" onClick={() => onVerify(certificate.id)} data-testid="certificate-verify-now">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Verify now
          </button>
          <button className="btn" onClick={() => setShowDocs((s) => !s)} aria-expanded={showDocs}>
            <FileSearch className="h-3.5 w-3.5" aria-hidden /> {showDocs ? 'Hide' : 'Show'} documents
          </button>
        </div>

        <details className="mt-6 text-xs text-ink-2">
          <summary className="cursor-pointer font-mono uppercase tracking-[0.14em] text-ink-3 hover:text-ink-2">Variants searched</summary>
          <p className="mt-3 leading-relaxed">{p.variants.map((v) => v.text).join(' · ')}</p>
          <p className="mt-3 leading-relaxed text-ink-3">{p.matching}</p>
        </details>

        {showDocs && (
          <div className="mt-6 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-xs" data-testid="certificate-documents">
              <thead className="font-mono uppercase tracking-[0.14em] text-ink-3">
                <tr>
                  <th className="py-2 pr-4 font-normal">Document</th>
                  <th className="py-2 pr-4 font-normal">File fingerprint</th>
                  <th className="py-2 pr-4 font-normal">Text fingerprint</th>
                  <th className="py-2 font-normal">Pages</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {p.documents.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2 pr-4 text-ink">{d.title}</td>
                    <td className="py-2 pr-4 font-mono text-ink-2" title={d.fileSha256}>
                      {d.fileSha256.slice(0, 16)}…
                    </td>
                    <td className="py-2 pr-4 font-mono text-ink-2" title={d.textSha256}>
                      {d.textSha256.slice(0, 16)}…
                    </td>
                    <td className="py-2 font-mono text-ink-2">
                      {d.pages || '—'}
                      {d.blankPages > 0 ? ` (${d.blankPages} blank)` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </HudFrame>
    </motion.div>
  );
}

function Field({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="label !text-[10px]">{label}</dt>
      <dd className={`mt-1 break-all text-ink ${mono ? 'font-mono text-[11.5px]' : 'text-sm'}`}>{value}</dd>
    </div>
  );
}

// ==================================================================== verify

const VERDICT: Record<AbsenceVerdict, { title: string; tone: 'ok' | 'warn' | 'bad' }> = {
  VALID: { title: 'Valid', tone: 'ok' },
  OUTDATED: { title: 'Valid, but documents were added since', tone: 'warn' },
  OTHER_LIBRARY: { title: 'Issued for another library', tone: 'warn' },
  TAMPERED: { title: 'Documents changed — no longer valid', tone: 'bad' },
  INVALID: { title: 'Invalid — altered or forged', tone: 'bad' },
  UNKNOWN_SIGNER: { title: 'Not signed by this NEXUS', tone: 'bad' },
};

function VerifyPanel({ initialId }: { initialId: string }) {
  const [id, setId] = useState(initialId);
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<AbsenceVerification | null>(null);
  const [key, setKey] = useState<AbsencePublicKey | null>(null);
  const controller = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const verify = useCallback((input: { certificate?: string; id?: string }) => {
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    setBusy(true);
    setError(null);
    setResult(null);
    verifyCertificate(input, ctrl.signal)
      .then(setResult)
      .catch((err) => {
        if (!isAbortError(err)) setError(err);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setBusy(false);
      });
  }, []);

  useEffect(() => {
    setId(initialId);
    if (initialId) verify({ id: initialId });
  }, [initialId, verify]);

  useEffect(() => {
    const ctrl = new AbortController();
    getSigningKey(ctrl.signal)
      .then(setKey)
      .catch(() => undefined);
    return () => {
      ctrl.abort();
      controller.current?.abort();
    };
  }, []);

  const onFile = (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    void file.text().then((t) => {
      setText(t);
      setId('');
    });
  };

  const submit = () => {
    if (text.trim()) verify({ certificate: text });
    else if (id.trim()) {
      // Accept an id pasted with surrounding words ("f19553cd-… Click Verify.").
      const found = id.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
      const clean = found ? found[0] : id.trim();
      if (clean !== id) setId(clean);
      verify({ id: clean });
    }
  };

  return (
    <div className="space-y-6">
      <HudFrame className="panel p-6 md:p-8">
        <p className="label">Certificate to check</p>
        <div className="mt-3 grid gap-4 md:grid-cols-[1fr_auto_1fr] md:items-start">
          <div>
            <textarea
              className="field h-32 w-full resize-y !text-[11px] !tracking-normal"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setFileName(null);
                if (e.target.value) setId('');
              }}
              placeholder="Paste the certificate (.json) here"
              aria-label="Certificate text"
              data-testid="verify-text"
            />
            <div className="mt-2 flex items-center gap-3">
              <button className="btn" onClick={() => fileInput.current?.click()}>
                <Upload className="h-3.5 w-3.5" aria-hidden /> Open .json file
              </button>
              {fileName && <span className="truncate font-mono text-[11px] text-ink-2">{fileName}</span>}
              <input
                ref={fileInput}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => onFile(e.target.files?.[0])}
                data-testid="verify-file"
              />
            </div>
          </div>
          <p className="self-center text-center font-mono text-[11px] uppercase tracking-[0.18em] text-ink-3">or</p>
          <div>
            <input
              className="field w-full"
              value={id}
              onChange={(e) => {
                setId(e.target.value);
                if (e.target.value) {
                  setText('');
                  setFileName(null);
                }
              }}
              placeholder="Certificate id"
              aria-label="Certificate id"
              data-testid="verify-id"
            />
            <p className="mt-2 text-xs text-ink-3">Certificates issued in the library you are working in.</p>
          </div>
        </div>
        <button className="btn btn-primary mt-6" onClick={submit} disabled={busy || (!text.trim() && !id.trim())} data-testid="verify-submit">
          {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <ShieldCheck className="h-3.5 w-3.5" aria-hidden />}
          Verify
        </button>
      </HudFrame>

      {error != null && <ErrorNotice error={error} compact />}
      {result && <VerificationResult result={result} />}

      <details className="panel p-6 text-sm text-ink-2 md:p-8">
        <summary className="cursor-pointer font-mono text-[11px] uppercase tracking-[0.16em] text-ink-2 hover:text-ink">
          Check a certificate yourself, without NEXUS
        </summary>
        <div className="mt-4 space-y-3 leading-relaxed">
          <p>
            The certificate is a JSON file. Its <code className="font-mono text-ink">payload</code> is the exact text that was signed, and{' '}
            <code className="font-mono text-ink">publicKey</code> is the key that signed it. With OpenSSL 3 and jq:
          </p>
          <pre className="overflow-x-auto border border-line bg-void/70 p-4 font-mono text-[11px] text-ink">
            {`jq -r .publicKey certificate.json > key.pem
jq -j .payload   certificate.json > payload.txt
jq -r .signature certificate.json | base64 -d > signature.bin
openssl pkeyutl -verify -pubin -inkey key.pem -rawin -in payload.txt -sigfile signature.bin`}
          </pre>
          <p>
            &ldquo;Signature Verified Successfully&rdquo; means not one character of the payload was changed. Then check that the certificate&rsquo;s{' '}
            <code className="font-mono text-ink">keyId</code> is this NEXUS&rsquo;s key
            {key ? (
              <>
                : <span className="font-mono text-cyan">{key.keyId}</span>
              </>
            ) : (
              ''
            )}{' '}
            — anyone can make their own key, so a valid signature alone proves nothing. To confirm a document is one that was read, compare{' '}
            <code className="font-mono text-ink">sha256sum yourfile.pdf</code> with its <code className="font-mono text-ink">fileSha256</code>.
          </p>
        </div>
      </details>
    </div>
  );
}

function VerificationResult({ result }: { result: AbsenceVerification }) {
  const v = VERDICT[result.verdict] ?? { title: result.verdict, tone: 'bad' as const };
  const color = v.tone === 'ok' ? 'rgba(0,217,245,0.85)' : v.tone === 'warn' ? 'rgba(217,164,65,0.85)' : 'rgba(255,49,87,0.85)';
  const total = result.unchanged + result.changed + result.missing;
  const p = result.payload;
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} data-testid="verify-result" data-verdict={result.verdict}>
      <div className="panel p-6 md:p-8" style={{ boxShadow: `inset 2px 0 0 0 ${color}` }}>
        <div className="flex items-start gap-3">
          {v.tone === 'ok' ? (
            <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-cyan" aria-hidden />
          ) : v.tone === 'warn' ? (
            <TriangleAlert className="mt-0.5 h-6 w-6 shrink-0 text-amber" aria-hidden />
          ) : (
            <CircleX className="mt-0.5 h-6 w-6 shrink-0 text-signal" aria-hidden />
          )}
          <div>
            <p className={`label ${v.tone === 'ok' ? '!text-cyan' : v.tone === 'warn' ? '!text-amber' : '!text-[#ff8aa0]'}`}>{v.title}</p>
            <p className="mt-2 text-sm leading-relaxed text-ink">{result.message}</p>
            {p?.phrase && (
              <p className="mt-2 font-mono text-[11px] text-ink-3">
                &ldquo;{p.phrase}&rdquo; · {p.issuedAt ? formatDateTime(p.issuedAt) : ''} · {p.documentCount} documents · id {p.id}
              </p>
            )}
          </div>
        </div>

        <ul className="mt-6 space-y-2 border-t border-line/70 pt-5 text-sm">
          <Check ok={result.signatureValid && result.consistent}>Signature matches the certificate — nothing in it was changed</Check>
          {result.signatureValid && <Check ok={result.issuedHere}>Signed by this NEXUS (key {result.keyId})</Check>}
          {result.issuedHere && result.signatureValid && result.consistent && (
            <Check ok={result.sameLibrary}>Issued for the library you are working in</Check>
          )}
          {result.sameLibrary && result.issuedHere && (
            <>
              <Check ok={result.changed + result.missing === 0}>
                {formatNumber(result.unchanged)} of {formatNumber(total)} documents unchanged
                {result.changed > 0 ? ` · ${result.changed} changed` : ''}
                {result.missing > 0 ? ` · ${result.missing} removed` : ''}
              </Check>
              <Check ok={result.reproduced}>Searching the unchanged documents again still finds nothing</Check>
              <Check ok={result.added.length === 0} warn>
                {result.added.length === 0
                  ? 'No documents added to the library since'
                  : `${result.added.length} document${result.added.length === 1 ? '' : 's'} added since (not covered)`}
              </Check>
            </>
          )}
        </ul>

        {result.problems.length > 0 && (
          <div className="mt-6">
            <p className="label">Documents that differ</p>
            <ul className="mt-3 space-y-1.5 text-sm" data-testid="verify-problems">
              {result.problems.map((d) => (
                <li key={d.id}>
                  <span className="text-ink">{d.title}</span>{' '}
                  <span className="font-mono text-[11px] text-signal">
                    {d.state === 'CHANGED' ? 'changed' : d.state === 'MISSING' ? 'removed' : 'now matches a variant'}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {result.added.length > 0 && (
          <div className="mt-6">
            <p className="label">Added since the certificate</p>
            <ul className="mt-3 space-y-2 text-sm" data-testid="verify-added">
              {result.added.map((d) => (
                <li key={d.id}>
                  <span className="text-ink">{d.title}</span>{' '}
                  {d.mentions ? (
                    <span className="font-mono text-[11px] text-signal">mentions “{d.variant}”</span>
                  ) : (
                    <span className="font-mono text-[11px] text-ink-3">no variant found</span>
                  )}
                  {d.snippet && (
                    <p className="mt-1 text-xs text-ink-2">
                      <Marked text={d.snippet} />
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </motion.div>
  );
}

function Check({ ok, warn = false, children }: { ok: boolean; warn?: boolean; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2.5">
      {ok ? (
        <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-cyan" aria-hidden />
      ) : warn ? (
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber" aria-hidden />
      ) : (
        <CircleX className="mt-0.5 h-4 w-4 shrink-0 text-signal" aria-hidden />
      )}
      <span className={ok ? 'text-ink' : 'text-ink-2'}>{children}</span>
    </li>
  );
}

// ==================================================================== issued

function IssuedPanel({ onVerify }: { onVerify: (id: string) => void }) {
  const [items, setItems] = useState<AbsenceCertificateSummary[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const controller = useRef<AbortController | null>(null);

  const load = useCallback(() => {
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    setLoading(true);
    listCertificates(ctrl.signal)
      .then((r) => {
        setItems(r);
        setError(null);
      })
      .catch((err) => {
        if (!isAbortError(err)) setError(err);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
  }, []);

  useEffect(() => {
    load();
    return () => controller.current?.abort();
  }, [load]);

  const download = (id: string) => {
    getCertificate(id)
      .then((c) => downloadCertificate(c.id, c.json))
      .catch((err) => setError(err));
  };

  if (error != null && !items) return <ErrorNotice error={error} onRetry={load} />;
  if (!items) {
    return (
      <div className="panel flex items-center gap-3 p-6 font-mono text-xs text-ink-3">
        <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> Loading certificates…
      </div>
    );
  }
  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <span className="font-mono text-[11px] text-ink-3">{formatNumber(items.length)} certificates in this library</span>
        <button className="btn" onClick={load} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden /> Refresh
        </button>
      </div>
      {error != null && <ErrorNotice error={error} compact />}
      {items.length === 0 ? (
        <div className="panel px-6 py-14 text-center" data-testid="issued-empty">
          <p className="font-display text-lg font-light text-ink">No certificates yet</p>
          <p className="mt-2 text-sm text-ink-2">Issue one from the first tab; it will be listed here.</p>
        </div>
      ) : (
        <ol className="divide-y divide-line/70 border-y border-line/70" data-testid="issued-list">
          {items.map((c) => (
            <li key={c.id} className="grid grid-cols-1 items-center gap-x-6 gap-y-2 px-5 py-4 md:grid-cols-[1fr_9rem_11rem_auto]">
              <span className="min-w-0">
                <span className="block truncate text-sm text-ink">&ldquo;{c.phrase}&rdquo; is absent</span>
                <span className="block truncate font-mono text-[10.5px] text-ink-3">{c.id}</span>
              </span>
              <span className="font-mono text-[11px] text-ink-2">
                {formatNumber(c.documentCount)} docs · {c.variantCount} variants
              </span>
              <span className="font-mono text-[11px] text-ink-3">{formatDateTime(c.issuedAt)}</span>
              <span className="flex gap-2">
                <button className="btn" onClick={() => onVerify(c.id)}>
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Verify
                </button>
                <button className="btn" onClick={() => download(c.id)} aria-label={`Download certificate ${c.id}`}>
                  <Download className="h-3.5 w-3.5" aria-hidden />
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

// ==================================================================== demo

const STEP_MS = 4500;

const DEMO_VERDICT: Record<string, string> = {
  VALID: 'Proof is valid',
  OUTDATED: 'Caught: a new document is not covered',
  INVALID: 'Caught: the certificate was edited — rejected',
  TAMPERED: 'Caught: a document was deleted — proof broken',
};

/**
 * Plays the whole story by itself: proof issued → checked → three kinds of cheating, each caught. The
 * server runs every step for real on sample documents in memory; the user's library is never touched.
 */
function DemoPanel({ onClose }: { onClose: () => void }) {
  const [steps, setSteps] = useState<AbsenceDemoStep[] | null>(null);
  const [shown, setShown] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [runId, setRunId] = useState(0);
  const last = useRef<HTMLLIElement | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    setSteps(null);
    setShown(0);
    setError(null);
    setPlaying(true);
    runDemo(ctrl.signal)
      .then((r) => {
        setSteps(r.steps);
        setShown(1);
      })
      .catch((err) => {
        if (!isAbortError(err)) setError(err);
      });
    return () => ctrl.abort();
  }, [runId]);

  useEffect(() => {
    if (!steps || !playing || shown >= steps.length) return;
    const t = setTimeout(() => setShown((n) => n + 1), STEP_MS);
    return () => clearTimeout(t);
  }, [steps, playing, shown]);

  useEffect(() => {
    if (shown > 1) last.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [shown]);

  const done = steps != null && shown >= steps.length;

  return (
    <div data-testid="demo-panel">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-2">
          A live run on 3 sample documents. <span className="text-ink">Your own documents are not touched.</span>
        </p>
        <div className="flex gap-2">
          {steps && !done && (
            <button className="btn" onClick={() => setPlaying((p) => !p)}>
              {playing ? <Pause className="h-3.5 w-3.5" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
              {playing ? 'Pause' : 'Play'}
            </button>
          )}
          {steps && !done && (
            <button className="btn" onClick={() => setShown((n) => Math.min(steps.length, n + 1))} data-testid="demo-next">
              Next
            </button>
          )}
          <button className="btn" onClick={() => setRunId((n) => n + 1)}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Replay
          </button>
          <button className="btn" onClick={onClose}>
            <X className="h-3.5 w-3.5" aria-hidden /> Close
          </button>
        </div>
      </div>

      {error != null && <ErrorNotice error={error} onRetry={() => setRunId((n) => n + 1)} />}
      {!steps && error == null && (
        <div className="panel flex items-center gap-3 p-6 font-mono text-xs text-ink-3">
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> Preparing the demo…
        </div>
      )}

      {steps && (
        <>
          <div className="mb-5 flex gap-1.5" aria-label={`Step ${shown} of ${steps.length}`}>
            {steps.map((_, i) => (
              <span key={i} className={`h-1 flex-1 ${i < shown ? 'bg-cyan' : 'bg-line'}`} />
            ))}
          </div>
          <ol className="space-y-4" data-testid="demo-steps">
            {steps.slice(0, shown).map((s, i) => (
              <motion.li
                key={`${runId}-${i}`}
                ref={i === shown - 1 ? last : undefined}
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                className="panel p-5 md:p-6"
                style={{ boxShadow: `inset 3px 0 0 0 ${toneColor(s.tone)}` }}
                data-testid="demo-step"
                data-tone={s.tone}
              >
                <div className="flex items-start gap-3">
                  <ToneIcon tone={s.tone} />
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-ink-3">Step {i + 1}</p>
                    <h3 className="mt-1 font-display text-lg font-light text-ink">{s.title}</h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-ink-2">{s.caption}</p>
                    <DemoDetail step={s} />
                  </div>
                </div>
              </motion.li>
            ))}
          </ol>
          {done && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-6 panel p-6 text-center" data-testid="demo-done">
              <p className="font-display text-xl font-light text-ink">Search finds what is there. NEXUS proves what is not.</p>
              <p className="mt-2 text-sm text-ink-2">And every way of cheating — adding, editing or deleting — is caught.</p>
            </motion.div>
          )}
        </>
      )}
    </div>
  );
}

function toneColor(tone: string): string {
  if (tone === 'ok') return 'rgba(0,217,245,0.85)';
  if (tone === 'warn') return 'rgba(217,164,65,0.85)';
  if (tone === 'bad') return 'rgba(255,49,87,0.85)';
  return 'rgba(140,150,170,0.5)';
}

function ToneIcon({ tone }: { tone: string }) {
  if (tone === 'ok') return <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-cyan" aria-hidden />;
  if (tone === 'warn') return <TriangleAlert className="mt-0.5 h-6 w-6 shrink-0 text-amber" aria-hidden />;
  if (tone === 'bad') return <CircleX className="mt-0.5 h-6 w-6 shrink-0 text-signal" aria-hidden />;
  return <FileSearch className="mt-0.5 h-6 w-6 shrink-0 text-ink-3" aria-hidden />;
}

function DemoDetail({ step }: { step: AbsenceDemoStep }) {
  const d = step.data;
  if (step.kind === 'documents' && d.documents) {
    return (
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        {d.documents.map((doc) => (
          <div key={doc.title} className="border border-line bg-void/60 p-3">
            <p className="text-sm text-ink">{doc.title}</p>
            <p className="mt-1 text-xs leading-relaxed text-ink-3">{doc.text}</p>
          </div>
        ))}
      </div>
    );
  }
  if (step.kind === 'variants' && d.variants) {
    return (
      <ul className="mt-4 flex flex-wrap gap-2">
        {d.variants.map((v) => (
          <li key={v} className="border border-line-strong bg-void/60 px-2.5 py-1 text-xs text-ink">
            {v}
          </li>
        ))}
      </ul>
    );
  }
  if (step.kind === 'certificate' && d.statement) {
    return <p className="mt-4 border border-cyan/40 bg-cyan/[0.06] p-4 text-sm leading-relaxed text-ink">{d.statement}</p>;
  }
  if (step.kind === 'verify' && d.verdict) {
    const color = step.tone === 'ok' ? 'text-cyan' : step.tone === 'warn' ? 'text-amber' : 'text-signal';
    return (
      <div className="mt-4">
        <p className={`font-mono text-[12px] uppercase tracking-[0.14em] ${color}`} data-testid="demo-verdict">
          {DEMO_VERDICT[d.verdict] ?? d.verdict}
        </p>
        {d.removed && d.removed.length > 0 && <p className="mt-2 text-sm text-ink-2">Deleted: {d.removed.join(', ')}</p>}
        {d.added?.map((a) => (
          <p key={a.title} className="mt-2 text-sm text-ink-2">
            {a.title}
            {a.snippet && (
              <>
                {': '}
                <Marked text={a.snippet} />
              </>
            )}
          </p>
        ))}
      </div>
    );
  }
  if (step.kind === 'found' && d.snippet) {
    return (
      <p className="mt-4 text-sm leading-relaxed text-ink-2">
        <span className="text-ink">{d.title}: </span>
        <Marked text={d.snippet} />
      </p>
    );
  }
  return null;
}

