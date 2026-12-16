import { CircleCheck, CircleX, LoaderCircle, MinusCircle, WifiOff } from 'lucide-react';
import { runOfflineSetup, useOfflineSetup, type Step } from '../../services/offlineSetup';
import { useWiki } from '../../services/wikiPack';
import { useSemantic } from '../../services/semantic';
import { modelName, useLocalAi } from '../../services/localAi';
import { useOffline } from '../../services/offlineLibrary';

/** Live detail for the step that is running (articles, pieces indexed, model download). */
function useDetail(step: Step): string | null {
  const wiki = useWiki();
  const sem = useSemantic();
  const ai = useLocalAi();
  if (step.status !== 'running') return step.note ?? null;
  if (step.id === 'knowledge' && wiki.total) return `${wiki.progress.toLocaleString()} / ${wiki.total.toLocaleString()} articles`;
  if (step.id === 'meaning') return sem.status === 'loading' ? 'Loading the meaning model…' : sem.total ? `${sem.done.toLocaleString()} / ${sem.total.toLocaleString()} pieces understood` : null;
  if (step.id === 'ai') return `${modelName(ai.model)} · ${Math.round(ai.progress * 100)}%`;
  return null;
}

function StepRow({ step }: { step: Step }) {
  const detail = useDetail(step);
  const Icon =
    step.status === 'done' ? CircleCheck : step.status === 'failed' ? CircleX : step.status === 'skipped' ? MinusCircle : step.status === 'running' ? LoaderCircle : null;
  return (
    <li className="flex items-start gap-2.5 py-1.5 text-[13px]">
      <span className="mt-0.5 h-4 w-4 shrink-0">
        {Icon ? (
          <Icon
            className={`h-4 w-4 ${step.status === 'running' ? 'animate-spin text-cyan' : step.status === 'done' ? 'text-cyan' : step.status === 'failed' ? 'text-signal' : 'text-ink-3'}`}
            aria-hidden
          />
        ) : (
          <span className="block h-4 w-4 rounded-full border border-line" />
        )}
      </span>
      <span className="min-w-0">
        <span className={step.status === 'waiting' ? 'text-ink-3' : 'text-ink'}>{step.label}</span>
        {detail && <span className="block truncate font-mono text-[10.5px] text-ink-3">{detail}</span>}
      </span>
    </li>
  );
}

/**
 * One button that prepares everything for offline use: documents, Wikipedia knowledge, meaning
 * search, the local AI model and the app files. Shows each step's progress.
 */
export function OfflineSetup({ compact = false }: { compact?: boolean }) {
  const s = useOfflineSetup();
  const offline = useOffline();
  if (s.done && !s.running) {
    return (
      <div className={`flex items-center justify-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.16em] text-cyan ${compact ? '' : 'mt-6'}`} data-testid="offline-ready">
        <CircleCheck className="h-3.5 w-3.5" aria-hidden /> Offline ready on this device
        <button type="button" onClick={() => void runOfflineSetup()} disabled={offline} className="ml-1 text-ink-3 underline-offset-2 hover:text-cyan hover:underline disabled:opacity-40">
          update
        </button>
      </div>
    );
  }
  return (
    <div className={`${compact ? '' : 'mx-auto mt-6 max-w-[520px]'}`} data-testid="offline-setup">
      {!s.running && (
        <button
          type="button"
          onClick={() => void runOfflineSetup()}
          disabled={offline}
          className="mx-auto flex items-center gap-2 border border-cyan/45 bg-cyan/[0.07] px-5 py-2.5 font-mono text-[11px] uppercase tracking-[0.18em] text-cyan transition-colors hover:bg-cyan/[0.14] disabled:opacity-40"
          data-testid="offline-setup-start"
        >
          <WifiOff className="h-4 w-4" aria-hidden /> Make NEXUS work offline
        </button>
      )}
      {!s.running && !compact && (
        <p className="mt-2 text-center text-[11.5px] text-ink-3">
          One click: saves Wikipedia knowledge, meaning search and an AI model on this device (about 1–1.5 GB). Keep the page open until it finishes.
        </p>
      )}
      {(s.running || s.steps.some((x) => x.status !== 'waiting')) && (
        <ul className="glass mt-3 border-cyan/25 px-4 py-3" data-testid="offline-setup-steps">
          {s.steps.map((st) => (
            <StepRow key={st.id} step={st} />
          ))}
          {s.running && <li className="pt-1 text-[11.5px] text-ink-3">Keep this page open. You can keep using NEXUS meanwhile.</li>}
        </ul>
      )}
    </div>
  );
}
