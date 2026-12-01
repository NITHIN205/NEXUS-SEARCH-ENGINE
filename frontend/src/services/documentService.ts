import type { DocumentDetail, DocumentSummary, RebuildResponse, UploadResponse } from '../types/api';
import { API_BASE_URL, ApiError, errorFromStatusAndText, request, unreachableError } from './api';

export const SUPPORTED_EXTENSIONS = ['txt', 'pdf', 'docx'] as const;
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

/** Client-side pre-check; the backend validates again (extension and real content type). */
export function validateFile(file: File): string | null {
  const ext = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
  if (!(SUPPORTED_EXTENSIONS as readonly string[]).includes(ext)) {
    return `Unsupported format${ext ? ` .${ext}` : ''}. Use .txt, .pdf or .docx.`;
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
export function uploadDocument(file: File, onProgress: (fraction: number) => void): Promise<UploadResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append('files', file, file.name);
    xhr.open('POST', `${API_BASE_URL}/api/documents/upload`);
    xhr.setRequestHeader('Accept', 'application/json');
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
