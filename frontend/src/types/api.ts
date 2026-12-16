// Types mirror the Spring Boot DTOs in backend/src/main/java/com/nexus/dto.

export type Algorithm = 'BM25' | 'TF-IDF' | 'SEMANTIC';

export interface SearchRequest {
  query: string;
  algorithm: Algorithm;
  limit: number;
}

export interface Highlight {
  start: number;
  end: number;
}

export interface SearchResult {
  rank: number;
  documentId: number;
  title: string;
  snippet: string;
  highlights: Highlight[];
  score: number;
  matchingTerms: string[];
  fileType: FileType;
  fileSize: number;
  uploadedAt: string;
  tokenCount: number;
  metadata: Record<string, string>;
  /** Human-readable explanation of why this document matched (Phase 1 feature). */
  explanation?: string;
  /** Query terms that contributed most to the ranking score. */
  contributingTerms?: string[];
}

export interface SearchResponse {
  query: string;
  algorithm: Algorithm;
  totalResults: number;
  returnedResults: number;
  executionTimeMs: number;
  rankingTimeMs: number;
  queryTerms: string[];
  indexedDocuments: number;
  results: SearchResult[];
  /** SEMANTIC mode: extra words the query was searched with, by meaning. */
  meaningTerms?: string[];
  /** 'ai' or 'related-words' (offline); null outside SEMANTIC mode. */
  meaningMethod?: string | null;
}

export type FileType = 'TXT' | 'PDF' | 'DOCX' | 'PNG' | 'JPG' | 'JPEG' | 'WEBP';
export type DocumentStatus = 'PENDING' | 'INDEXING' | 'INDEXED' | 'FAILED';

export interface DocumentSummary {
  id: number;
  title: string;
  originalFilename: string;
  fileType: FileType;
  contentType: string | null;
  fileSize: number;
  status: DocumentStatus;
  errorMessage: string | null;
  tokenCount: number;
  uniqueTerms: number;
  uploadedAt: string;
  indexedAt: string | null;
}

export interface DocumentDetail {
  document: DocumentSummary;
  checksum: string;
  inIndex: boolean;
  metadata: Record<string, string>;
  topTerms: { term: string; frequency: number }[];
  contentPreview: string;
  contentLength: number;
}

export interface UploadFileResult {
  fileName: string;
  success: boolean;
  document: DocumentSummary | null;
  error: string | null;
  /** Informational message, e.g. a duplicate that was skipped or OCR in progress. */
  note?: string | null;
  /** True when the same file content was already uploaded; nothing new was stored. */
  duplicate?: boolean;
}

export interface UploadResponse {
  uploaded: number;
  failed: number;
  results: UploadFileResult[];
}

export interface RebuildResponse {
  documentsIndexed: number;
  documentsFailed: number;
  vocabularySize: number;
  totalPostings: number;
  durationMs: number;
  completedAt: string;
}

export type IndexStatus = 'INITIALIZING' | 'READY' | 'REBUILDING' | 'ERROR';

export interface DashboardStats {
  totalDocuments: number;
  indexedDocuments: number;
  failedDocuments: number;
  pendingDocuments: number;
  vocabularySize: number;
  totalPostings: number;
  totalTokens: number;
  averageDocumentLength: number;
  storageBytes: number;
  totalSearches: number;
  averageExecutionTimeMs: number;
  indexStatus: IndexStatus;
  lastIndexedAt: string | null;
  lastRebuildAt: string | null;
  algorithmUsage: { algorithm: Algorithm; searches: number; averageExecutionTimeMs: number; averageResults: number }[];
  recentSearches: {
    id: number;
    query: string;
    algorithm: Algorithm;
    resultCount: number;
    executionTimeMs: number;
    searchedAt: string;
  }[];
  searchesPerDay: { date: string; count: number }[];
  topTerms: { term: string; documentFrequency: number; totalFrequency: number }[];
}

export interface HealthResponse {
  status: 'UP' | 'DEGRADED' | 'DOWN';
  database: 'UP' | 'DOWN';
  index: IndexStatus;
  indexedDocuments: number;
  vocabularySize: number;
  version: string;
  timestamp: string;
}

export interface ErrorBody {
  timestamp?: string;
  status?: number;
  error?: string;
  message?: string;
  path?: string;
  details?: string[];
}

export interface SearchHistoryEntry {
  id: number;
  query: string;
  algorithm: Algorithm;
  resultCount: number;
  executionTimeMs: number;
  searchedAt: string;
}

/* ---------- NEXUS AI answer engine ---------- */

export interface AnswerRequest {
  query: string;
  algorithm?: Algorithm;
  sources?: number;
  regenerate?: boolean;
  /** Earlier questions and answers of this conversation, oldest first (for follow-ups). */
  history?: { question: string; answer: string }[];
}

export interface AnswerSource {
  /** Number used by [n] citation markers in the answer. */
  index: number;
  documentId: number;
  title: string;
  fileType: string;
  score: number;
  passage: string;
  cited: boolean;
  /** Original file name. */
  filename?: string;
  /** Exact PDF page the passage comes from (null for TXT/DOCX). */
  page?: number | null;
  /** The most relevant sentence inside the passage: [start, end). */
  highlightStart?: number;
  highlightEnd?: number;
}

/** Evidence meter entry for one sentence of an answer. */
export interface AnswerClaim {
  text: string;
  cited: number[];
  supporting: number[];
  documents: number;
  pages: number;
  strength: 'STRONG' | 'MODERATE' | 'SINGLE' | 'WEAK' | 'UNSUPPORTED';
}

export interface AnswerResponse {
  query: string;
  answer: string;
  grounded: boolean;
  sources: AnswerSource[];
  model: string | null;
  algorithm: string;
  retrievalMs: number;
  generationMs: number;
  generatedAt: string;
  /** For a follow-up: the stand-alone query that was searched. */
  standaloneQuery?: string | null;
  claims?: AnswerClaim[];
  /** Question spanned many documents (compare / all / across). */
  multiDocument?: boolean;
  /** Built without any AI service. */
  privateMode?: boolean;
  documentsConsulted?: number;
  /** Class pulse: topics of this question the user's class often struggles with. */
  classStruggles?: string[];
}

/* ---------- Search suggestions ---------- */

export interface CompletionResponse {
  query: string;
  completions: string[];
}

export interface PredictResponse {
  query: string;
  predictions: string[];
  model: string | null;
}

export interface RelatedResponse {
  query: string;
  relatedQuestions: string[];
  alternativeTerms: string[];
  didYouMean: string | null;
  model: string | null;
}

export interface AnswerStatus {
  enabled: boolean;
  model: string | null;
  message: string;
}

/* ---------- PDF content (page-level) search ---------- */

export interface PdfPageHit {
  rank: number;
  documentId: number;
  filename: string;
  title: string;
  pageNumber: number;
  pageCount: number;
  /** Heading of the section containing the match, taken from the page; null when the page has none. */
  section: string | null;
  /** Matching paragraph, verbatim from the page text. */
  paragraph: string;
  paragraphOffset: number;
  matchedTerms: string[];
  matchType: 'ALL_TERMS' | 'SOME_TERMS' | 'RELATED_CONCEPT';
  score: number;
  /** 0..1 relative to the best page of this query. */
  relevance: number;
  ocr: boolean;
}

export interface PdfPageSearchResponse {
  query: string;
  semantic: boolean;
  relatedTerms: string[];
  totalPages: number;
  totalDocuments: number;
  offset: number;
  results: PdfPageHit[];
  executionMs: number;
  pagesIndexed: number;
  documentsWithPages: number;
  pdfsWithoutPages: number;
}

// ---------------------------------------------------------------- certificates of absence

export type AbsenceVariantSource = 'phrase' | 'core' | 'synonym' | 'spelling' | 'ai' | 'user' | string;

export interface AbsenceVariant {
  text: string;
  source: AbsenceVariantSource;
}

export interface AbsenceVariantsResponse {
  phrase: string;
  variants: AbsenceVariant[];
  aiUsed: boolean;
  note: string | null;
}

export interface AbsenceMatch {
  documentId: number;
  title: string;
  variant: string;
  /** Context with the matched words between « and ». */
  snippet: string;
  page: number | null;
}

export interface AbsenceProblem {
  documentId: number;
  title: string;
  reason: string;
}

export interface AbsenceCertifiedDocument {
  id: number;
  title: string;
  fileSha256: string;
  textSha256: string;
  characters: number;
  pages: number;
  blankPages: number;
}

/** The signed part of a certificate. */
export interface AbsencePayload {
  format: string;
  id: string;
  issuedAt: string;
  library: string;
  phrase: string;
  variants: AbsenceVariant[];
  matching: string;
  result: 'ABSENT';
  documentCount: number;
  blankPagesAccepted: number;
  merkleRoot: string;
  documents: AbsenceCertifiedDocument[];
  statement: string;
}

export interface AbsenceCertificateView {
  id: string;
  /** The exact certificate file: download, store and verify this text. */
  json: string;
  payload: AbsencePayload;
  keyId: string;
}

export type AbsenceStatus = 'ABSENT' | 'FOUND' | 'INCONCLUSIVE';

export interface AbsenceCheckResponse {
  status: AbsenceStatus;
  message: string;
  phrase: string;
  variants: AbsenceVariant[];
  matches: AbsenceMatch[];
  problems: AbsenceProblem[];
  documentsChecked: number;
  blankPagesAccepted: number;
  certificate: AbsenceCertificateView | null;
}

export interface AbsenceCertificateSummary {
  id: string;
  phrase: string;
  issuedAt: string;
  documentCount: number;
  variantCount: number;
  merkleRoot: string;
}

export type AbsenceVerdict = 'VALID' | 'OUTDATED' | 'TAMPERED' | 'INVALID' | 'UNKNOWN_SIGNER' | 'OTHER_LIBRARY';

export interface AbsenceVerification {
  verdict: AbsenceVerdict;
  message: string;
  signatureValid: boolean;
  consistent: boolean;
  issuedHere: boolean;
  sameLibrary: boolean;
  reproduced: boolean;
  keyId: string;
  unchanged: number;
  changed: number;
  missing: number;
  problems: { id: number; title: string; state: 'CHANGED' | 'MISSING' | 'NOT_REPRODUCED' }[];
  added: { id: number; title: string; mentions: boolean; variant: string | null; snippet: string | null }[];
  payload: Partial<AbsencePayload>;
}

export interface AbsencePublicKey {
  algorithm: string;
  keyId: string;
  publicKey: string;
}
