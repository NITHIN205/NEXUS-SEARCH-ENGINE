import type { DocumentDetail, DocumentSummary, RebuildResponse, UploadResponse } from '../types/api';
import { API_BASE_URL, ApiError, errorFromStatusAndText, request, unreachableError } from './api';
import { vaultHeaders, vaultState } from './vault';

export const SUPPORTED_EXTENSIONS = ['txt', 'pdf', 'docx', 'png', 'jpg', 'jpeg', 'webp'] as const;
export const MAX_UPLOAD_BYTES = Number(import.meta.env.VITE_MAX_UPLOAD_MB ?? '25') * 1024 * 1024;

export function listDocuments(signal?: AbortSignal): Promise<DocumentSummary[]> {
  return request<DocumentSummary[]>('/api/documents', { signal });
}

export function getDocument(id: number, signal?: AbortSignal): Promise<DocumentDetail> {
  return request<DocumentDetail>(`/api/documents/${id}`, { signal });
}

export function deleteDocument(id: number): Promise<void> {
  return request<void>(`/api/documents/${id}`, { method: 'DELETE' });
}

export function rebuildIndex(): Promise<RebuildResponse> {
  return request<RebuildResponse>('/api/documents/rebuild-index', { method: 'POST' });
}

export function downloadUrl(id: number): string {
  return `${API_BASE_URL}/api/documents/${id}/download`;
}

/**
 * Opens a document (optionally at a PDF page) in a new tab. Private workspace documents need a
 * short-lived ticket because a new tab cannot send the session header.
 */
export async function openDocument(id: number, page?: number | null, kind: 'view' | 'download' = 'view'): Promise<void> {
  const hash = page ? `#page=${page}` : '';
  if (vaultState().workspaceId == null) {
    window.open(`${API_BASE_URL}/api/documents/${id}/${kind}${hash}`, '_blank', 'noopener');
    return;
  }
  const tab = window.open('about:blank', '_blank'); // open now so the browser does not block the pop-up
  try {
    const { ticket } = await request<{ ticket: string }>('/api/vault/tickets', {
      method: 'POST',
      body: JSON.stringify({ documentId: id }),
    });
    const url = `${API_BASE_URL}/api/documents/${id}/${kind}?ticket=${encodeURIComponent(ticket)}${hash}`;
    if (tab) tab.location.href = url;
    else window.open(url, '_blank');
  } catch (err) {
    tab?.close();
    throw err;
  }
}

/** Client-side pre-check; the backend validates again (extension and real content type). */
export function validateFile(file: File): string | null {
  const ext = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
  if (!(SUPPORTED_EXTENSIONS as readonly string[]).includes(ext)) {
    return `Unsupported format${ext ? ` .${ext}` : ''}. Use .txt, .pdf, .docx or an image (.png, .jpg, .webp).`;
  }
  if (file.size === 0) return 'The file is empty.';
  if (file.size > MAX_UPLOAD_BYTES) {
    return `File exceeds the ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB limit.`;
  }
  return null;
}

/**
 * Uploads one file with real progress events (fetch has no upload progress, so XHR is used).
 * `onProgress` receives 0..1 for bytes sent; the server then extracts and indexes the text.
 */
/** SHA-256 of the file's bytes (hex), the same fingerprint the server uses to spot duplicates. */
export async function fileChecksum(file: File): Promise<string | null> {
  try {
    if (!globalThis.crypto?.subtle) return null;
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

/** Asks the server whether this exact file is already indexed, before uploading it. */
export async function findExisting(file: File): Promise<DocumentSummary | null> {
  const checksum = await fileChecksum(file);
  if (!checksum) return null;
  try {
    const res = await request<{ exists: boolean; document?: DocumentSummary }>(
      `/api/documents/exists?checksum=${checksum}`,
    );
    return res.exists && res.document ? res.document : null;
  } catch {
    return null; // older server or network issue: the upload itself still detects duplicates
  }
}

export function uploadDocument(file: File, onProgress: (fraction: number) => void): Promise<UploadResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append('files', file, file.name);
    xhr.open('POST', `${API_BASE_URL}/api/documents/upload`);
    xhr.setRequestHeader('Accept', 'application/json');
    Object.entries(vaultHeaders()).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as UploadResponse);
        } catch {
          reject(new ApiError(xhr.status, 'BAD_RESPONSE', 'The server returned an unreadable response.'));
        }
      } else {
        reject(errorFromStatusAndText(xhr.status, xhr.responseText));
      }
    };
    xhr.onerror = () => reject(unreachableError());
    xhr.send(form);
  });
}
