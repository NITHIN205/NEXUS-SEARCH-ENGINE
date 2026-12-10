import { request } from './api';

export interface ProgramInfo {
  id: string;
  documentId: number;
  title: string;
  filename: string;
  page: number | null;
  className: string;
  code: string;
  lines: number;
}

export interface ProgramsResponse {
  programs: ProgramInfo[];
  documentsScanned: number;
  runnerAvailable: boolean;
}

export interface OutputLine {
  line: number;
  text: string;
  explanation: string | null;
}

export interface RunResponse {
  compiled: boolean;
  errors: { line: number | null; message: string }[];
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  truncated: boolean;
  durationMs: number;
  mainClass: string | null;
  repaired: boolean;
  code: string;
  changes: string[];
  explanation: { summary: string; lines: OutputLine[]; error: string | null } | null;
  model: string | null;
  note: string | null;
}

export const listPrograms = (signal?: AbortSignal) => request<ProgramsResponse>('/api/code/programs', { signal });

export const runProgram = (body: { code: string; stdin?: string; explain?: boolean }) =>
  request<RunResponse>('/api/code/run', { method: 'POST', body: JSON.stringify(body) });
