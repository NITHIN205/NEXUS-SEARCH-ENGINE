import type { AnswerRequest, AnswerResponse, AnswerStatus } from '../types/api';
import { request } from './api';

export function askNexus(body: AnswerRequest, signal?: AbortSignal): Promise<AnswerResponse> {
  return request<AnswerResponse>('/api/answer', {
    method: 'POST',
    body: JSON.stringify(body),
    signal,
  });
}

export function getAnswerStatus(signal?: AbortSignal): Promise<AnswerStatus> {
  return request<AnswerStatus>('/api/answer/status', { signal });
}
