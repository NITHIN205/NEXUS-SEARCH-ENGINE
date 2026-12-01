import { RotateCcw, ServerCrash, TriangleAlert } from 'lucide-react';
import { ApiError } from '../../services/api';

interface Props {
  error: unknown;
  title?: string;
  onRetry?: () => void;
  compact?: boolean;
}

/** Explains a failure in plain terms, distinguishing "backend unreachable" from API errors. */
export function ErrorNotice({ error, title, onRetry, compact = false }: Props) {
  const api = error instanceof ApiError ? error : null;
  const unreachable = api?.isNetworkError ?? false;
  const message = api?.message ?? (error instanceof Error ? error.message : 'Something went wrong.');
  const Icon = unreachable ? ServerCrash : TriangleAlert;
  const heading = title ?? (unreachable ? 'Backend unreachable' : api && api.status >= 500 ? 'Server error' : 'Request rejected');

  return (
    <div
      role="alert"
      className={`panel relative border-signal/35 ${compact ? 'p-4' : 'p-6 md:p-8'}`}
      style={{ boxShadow: 'inset 2px 0 0 0 rgba(255,59,92,0.8)' }}
    >
      <div className="flex items-start gap-4">
        <Icon className="mt-0.5 h-5 w-5 shrink-0 text-signal" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="label !text-[#ff8aa0]">
            {heading}
            {api && api.status > 0 ? ` · HTTP ${api.status}` : ''}
          </p>
          <p className="mt-2 text-sm leading-relaxed text-ink">{message}</p>
          {api && api.details.length > 1 && (
            <ul className="mt-2 list-inside list-disc text-xs text-ink-2">
              {api.details.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          )}
          {unreachable && (
            <p className="mt-2 font-mono text-xs text-ink-3">
              Start it with <span className="text-ink-2">mvn spring-boot:run</span> in <span className="text-ink-2">backend/</span>, or{' '}
              <span className="text-ink-2">docker compose up</span>.
            </p>
          )}
        </div>
        {onRetry && (
          <button className="btn shrink-0" onClick={onRetry}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Retry
          </button>
        )}
      </div>
    </div>
  );
}
