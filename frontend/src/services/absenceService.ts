import type {
  AbsenceCertificateSummary,
  AbsenceCertificateView,
  AbsenceCheckResponse,
  AbsencePublicKey,
  AbsenceVariant,
  AbsenceVariantsResponse,
  AbsenceVerification,
} from '../types/api';
import { request } from './api';

/** Suggested ways a document could say the phrase (built-in thesaurus; optionally AI). */
export function suggestVariants(phrase: string, ai = false, signal?: AbortSignal): Promise<AbsenceVariantsResponse> {
  return request<AbsenceVariantsResponse>('/api/absence/variants', {
    method: 'POST',
    body: JSON.stringify({ phrase, ai }),
    signal,
  });
}

/** Reads every document; returns a signed certificate only when nothing matches and every document was read in full. */
export function certifyAbsence(
  phrase: string,
  variants: AbsenceVariant[],
  acceptBlankPages: boolean,
  signal?: AbortSignal,
): Promise<AbsenceCheckResponse> {
  return request<AbsenceCheckResponse>('/api/absence/certify', {
    method: 'POST',
    body: JSON.stringify({ phrase, variants, acceptBlankPages }),
    signal,
  });
}

/** Verifies a certificate file's text, or a certificate issued in this library by its id. */
export function verifyCertificate(input: { certificate?: string; id?: string }, signal?: AbortSignal): Promise<AbsenceVerification> {
  return request<AbsenceVerification>('/api/absence/verify', {
    method: 'POST',
    body: JSON.stringify(input),
    signal,
  });
}

export function listCertificates(signal?: AbortSignal): Promise<AbsenceCertificateSummary[]> {
  return request<AbsenceCertificateSummary[]>('/api/absence/certificates?limit=100', { signal });
}

export function getCertificate(id: string, signal?: AbortSignal): Promise<AbsenceCertificateView> {
  return request<AbsenceCertificateView>(`/api/absence/certificates/${encodeURIComponent(id)}`, { signal });
}

export interface AbsenceDemoStep {
  kind: 'documents' | 'variants' | 'certificate' | 'verify' | 'found';
  tone: 'info' | 'ok' | 'warn' | 'bad';
  title: string;
  caption: string;
  data: {
    documents?: { title: string; text: string }[];
    variants?: string[];
    statement?: string;
    verdict?: string;
    removed?: string[];
    added?: { title: string; variant: string | null; snippet: string | null }[];
    title?: string;
    variant?: string;
    snippet?: string;
  };
}

/** The self-running demo: real checks on sample documents, done in memory (the library is never touched). */
export function runDemo(signal?: AbortSignal): Promise<{ phrase: string; steps: AbsenceDemoStep[] }> {
  return request<{ phrase: string; steps: AbsenceDemoStep[] }>('/api/absence/demo', { signal });
}

export function getSigningKey(signal?: AbortSignal): Promise<AbsencePublicKey> {
  return request<AbsencePublicKey>('/api/absence/public-key', { signal });
}

/** Saves the exact certificate text as a .json file. */
export function downloadCertificate(id: string, json: string): void {
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `nexus-certificate-of-absence-${id.slice(0, 8)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
