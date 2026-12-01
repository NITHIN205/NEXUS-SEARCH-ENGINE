import { ApiError } from '../../services/api';

export const STAGES = ['Document', 'Text extraction', 'Normalization', 'Tokenization', 'Inverted index', 'Searchable'] as const;

export type UploadState = 'queued' | 'uploading' | 'processing' | 'done' | 'error';

/**
 * Per-stage state for one upload, derived only from what the client can actually observe:
 * byte progress while uploading, then one server request that extracts, normalizes, tokenizes and
 * indexes in a single transaction (so stages 1-4 are shown as one running phase, never faked one
 * by one), then the server's final answer.
 */
export function stageStates(state: UploadState, failedStage: number | null): ('idle' | 'active' | 'done' | 'failed')[] {
  return STAGES.map((_, i) => {
    if (state === 'error') {
      const f = failedStage ?? 0;
      return i < f ? 'done' : i === f ? 'failed' : 'idle';
    }
    if (state === 'done') return 'done';
    if (state === 'uploading') return i === 0 ? 'active' : 'idle';
    if (state === 'processing') return i === 0 ? 'done' : i <= 4 ? 'active' : 'idle';
    return 'idle';
  });
}

/** Maps a backend error to the pipeline stage it happened in. */
export function failedStageFor(err: unknown): number {
  if (!(err instanceof ApiError)) return 0;
  switch (err.code) {
    case 'UNSUPPORTED_DOCUMENT_TYPE':
    case 'FILE_TOO_LARGE':
    case 'INVALID_REQUEST':
    case 'INVALID_UPLOAD':
    case 'BACKEND_UNREACHABLE':
      return 0;
    case 'DOCUMENT_PROCESSING_FAILED':
      return /no searchable text/i.test(err.message) ? 3 : 1;
    default:
      return 4;
  }
}
