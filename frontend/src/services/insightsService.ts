import { request } from './api';

export interface SourceRef {
  n: number;
  documentId: number;
  title: string;
  filename: string;
  page: number | null;
  passage: string;
}

export interface QuizQuestion {
  question: string;
  options: string[];
  answer: number;
  explanation: string;
  quote: string;
  source: SourceRef;
  kind: 'MULTIPLE_CHOICE' | 'FILL_IN';
}

export interface QuizResponse {
  questions: QuizQuestion[];
  sources: SourceRef[];
  privateMode: boolean;
  model: string;
}

export interface Point {
  text: string;
  sources: number[];
}

export interface Difference {
  aspect: string;
  a: string;
  b: string;
  sources: number[];
}

export interface CompareResponse {
  topic: string | null;
  titleA: string;
  titleB: string;
  summary: string;
  both: Point[];
  onlyA: Point[];
  onlyB: Point[];
  differences: Difference[];
  sources: SourceRef[];
  privateMode: boolean;
  model: string;
}

export interface Contradiction {
  about: string;
  a: { quote: string; source: SourceRef };
  b: { quote: string; source: SourceRef };
  explanation: string;
  severity: 'high' | 'medium' | 'low';
}

export interface ContradictionResponse {
  topic: string;
  contradictions: Contradiction[];
  agreements: Point[];
  documentsChecked: number;
  sources: SourceRef[];
  model: string;
}

export const makeQuiz = (body: { documentIds?: number[]; topic?: string; count?: number }) =>
  request<QuizResponse>('/api/insights/quiz', { method: 'POST', body: JSON.stringify(body) });

export const compareDocuments = (body: { documentA: number; documentB: number; topic?: string }) =>
  request<CompareResponse>('/api/insights/compare', { method: 'POST', body: JSON.stringify(body) });

export const findContradictions = (body: { topic: string; documentIds?: number[] }) =>
  request<ContradictionResponse>('/api/insights/contradictions', { method: 'POST', body: JSON.stringify(body) });

export interface DiscoveryLink {
  from: string;
  relation: string;
  to: string;
  quote: string;
  source: SourceRef;
}

export interface Hypothesis {
  statement: string;
  reasoning: string;
  plausibility: 'high' | 'medium' | 'low';
  howToTest: string;
  novelty: 'NEW' | 'MENTIONED_TOGETHER';
  bridge: string;
  first: DiscoveryLink;
  second: DiscoveryLink;
}

export interface DiscoveryResponse {
  topic: string | null;
  hypotheses: Hypothesis[];
  links: DiscoveryLink[];
  documentsRead: number;
  sources: SourceRef[];
  model: string;
}

export const discover = (body: { topic?: string; documentIds?: number[] }) =>
  request<DiscoveryResponse>('/api/insights/discover', { method: 'POST', body: JSON.stringify(body) });

/* ------------------------------------------------------------------ research agent */

export interface ResearchStep {
  kind: 'start' | 'plan' | 'search' | 'reflect' | 'write' | 'done' | 'error';
  text: string;
  at: string;
}

export interface ResearchJob {
  id: string;
  goal: string;
  status: 'RUNNING' | 'DONE' | 'FAILED';
  steps: ResearchStep[];
  title: string | null;
  report: string | null;
  sources: SourceRef[];
  cited: number[];
  error: string | null;
  model: string | null;
}

export const startResearch = (goal: string) =>
  request<ResearchJob>('/api/insights/research', { method: 'POST', body: JSON.stringify({ goal }) });

export const getResearch = (id: string, signal?: AbortSignal) =>
  request<ResearchJob>(`/api/insights/research/${encodeURIComponent(id)}`, { signal });

/* ------------------------------------------------------------------ idea evolution timeline */

export interface TimelineSource {
  n: number;
  url: string;
  title: string;
  site: string;
  published: string | null;
  snippetOnly: boolean;
}

export interface TimelineEvent {
  id: string;
  year: number;
  title: string;
  what: string;
  shift: string;
  stance: number;
  era: number;
  source: TimelineSource;
  quote: string;
}

export interface TimelineEra {
  label: string;
  from: number;
  to: number;
  summary: string;
}

export interface TimelineJob {
  id: string;
  topic: string;
  status: 'RUNNING' | 'DONE' | 'FAILED';
  steps: { kind: string; text: string; at: string }[];
  kind: string | null;
  eras: TimelineEra[];
  events: TimelineEvent[];
  arc: string | null;
  turningPoints: number[];
  removed: number;
  model: string | null;
  error: string | null;
}

export const startTimeline = (topic: string) =>
  request<TimelineJob>('/api/timeline', { method: 'POST', body: JSON.stringify({ topic }) });

export const getTimeline = (id: string, signal?: AbortSignal) =>
  request<TimelineJob>(`/api/timeline/${encodeURIComponent(id)}`, { signal });
