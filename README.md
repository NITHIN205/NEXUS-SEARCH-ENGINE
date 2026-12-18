# NEXUS — Mini Search Engine

NEXUS ingests TXT, PDF and DOCX documents, extracts their text with Apache Tika, builds a real
**inverted index** (persisted in PostgreSQL, served from memory) and ranks results with **BM25** or
**TF-IDF**. The React interface is a cinematic "quantum intelligence" console: a real-time 3D
intelligence core, custom wordmark, live telemetry, an animated ingestion pipeline and an analytics
dashboard. Pages: Search / Results, Documents, Dashboard, History.

```
frontend/   React 19 + TypeScript + Vite + Tailwind CSS v4 + Framer Motion + Lucide (3D core and charts are custom canvas/SVG)
backend/    Java 21 + Spring Boot 3.5 (Web, Data JPA, Validation) + Flyway + Apache Tika + springdoc
scripts/    inspect-index.sql (DB/index inspection) · remove-test-fixtures.mjs
verification/  Offline test harness + its test fixtures (see VERIFICATION.md)
```

## Run it

### Option A — everything in Docker

```bash
docker compose up --build
```

| Service    | URL |
|------------|-----|
| Frontend   | http://localhost:5173 |
| Backend    | http://localhost:8080 |
| Swagger UI | http://localhost:8080/swagger-ui.html |
| OpenAPI    | http://localhost:8080/v3/api-docs |

### Option B — local development

Requirements: Java 21, Maven 3.9+, Node 20+ (22 recommended), PostgreSQL 16 (or just its container).

```bash
# 1. Database
docker compose up -d postgres            # or create db/user "nexus"/"nexus" in a local PostgreSQL

# 2. Backend (Flyway creates the schema on first start)
cd backend
mvn spring-boot:run                      # http://localhost:8080

# 3. Frontend (new terminal)
cd frontend
cp .env.example .env                     # VITE_API_BASE_URL=http://localhost:8080
npm install
npm run dev                              # http://localhost:5173
```

Then open **http://localhost:5173**, go to **Documents** and upload your own files. A fresh
installation has **no documents**: nothing is seeded, and search only ever returns documents you
uploaded that are `INDEXED` in PostgreSQL.

## Where did a document come from?

`verification/fixtures/` holds the test files the browser tests upload (*Raft consensus*,
*Distributed systems primer*, *Kubernetes scheduling*, …). The application never loads them on its
own. If they show up in your results, they were uploaded at some point, for example by hand or by
running `verification/e2e.mjs` against your backend, and they persist in the `pgdata` Docker volume.

```bash
# What is stored, where it came from (fixture vs user upload), and consistency checks
docker compose exec -T postgres psql -U nexus -d nexus < scripts/inspect-index.sql

# Remove only documents byte-identical to the fixtures (dry run first), through the API
node scripts/remove-test-fixtures.mjs
node scripts/remove-test-fixtures.mjs --apply
```

To start from an empty database instead: `docker compose down -v` (deletes **all** documents).

### Build & test

```bash
cd backend  && mvn verify                # unit tests + Testcontainers integration tests (needs Docker)
cd frontend && npm run typecheck && npm run build
```

## Sign-in buttons (Google, Microsoft, GitHub)

The Vault sign-in screen has **Continue with Google / Microsoft / GitHub** next to email + password.
Each button starts working once its keys are set on the backend (Render → nexus-backend → Environment).
Until then, clicking it shows "isn't switched on yet".

For every provider, register this **redirect URI** (replace with your backend's address):
`https://<your-backend>.onrender.com/api/vault/oauth/<google|microsoft|github>/callback`
and set `NEXUS_PUBLIC_URL=https://<your-backend>.onrender.com`.

| Provider | Where to make the keys | Env vars |
|---|---|---|
| Google | console.cloud.google.com → APIs & Services → Credentials → OAuth client ID (Web application) | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| Microsoft | entra.microsoft.com → App registrations → New (accounts in any directory **and personal accounts**), platform *Web*; then Certificates & secrets → New client secret | `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` |
| GitHub | github.com/settings/developers → New OAuth App (callback URL above) | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` |

How it works: the backend runs the OAuth authorization-code flow itself, gets the user's identity straight from the
provider, links it to a NEXUS account (table `vault_identities`, migration V10) and sends the browser back to
`#/vault?login=<one-time code>`, which the page swaps for a normal session. It only returns to origins listed in
`NEXUS_CORS_ORIGINS`. An outside account joins an existing email/password account only when the provider has verified
that email (Google, GitHub, personal Microsoft accounts); accounts created this way have no password.

## Android app (Google Play)

`android/` is a Trusted Web Activity made with Bubblewrap: the app opens https://nexus-search-six.vercel.app full
screen, with no browser bar, and works offline exactly like the site (service worker). Package name
`io.github.nithin205.nexus` (permanent once uploaded to Play). Site changes reach the app with no new Play upload.

- **Build:** `.github/workflows/android.yml` builds `NEXUS-android.aab` (for Play Console) and `NEXUS-android.apk`
  (to try on a phone) and puts them on the `android` release. It needs repository secrets `NEXUS_KEYSTORE_BASE64` and
  `NEXUS_KEYSTORE_PASSWORD` (the upload key; never commit it).
- **Trust file:** `frontend/public/.well-known/assetlinks.json` lists the SHA-256 fingerprints allowed to open the site
  full screen. After the first Play upload, add the **App signing key** SHA-256 from Play Console → Test and release →
  App integrity, or Play installs will show a browser bar.
- **Update the app itself** (name, colours, icon): edit `android/twa-manifest.json` and `android/app/build.gradle`.

## Image generation in Search

Search for a picture, e.g. *generate an image of a red fox in snow*, *draw a castle at night*, *create a cyberpunk
wallpaper*, *make me a logo for a coffee shop*, and the AI answer's place shows a generated image with **New version**,
**Download** and **Full size**. Plain searches ("photo of eiffel tower", "how to draw a cat")
are left alone (`frontend/src/lib/imageIntent.ts`). Private mode never sends prompts out, so it shows no images.

The backend (`GET /api/images/generate`) calls Cloudflare Workers AI (FLUX.1 schnell, square 1024×1024), free for
10,000 neurons a day (about 170 images). Set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` on Render
(dash.cloudflare.com → AI → Workers AI → Use REST API); they never reach the browser. Optional: `NEXUS_IMAGE_STEPS`
(1–8, default 4), `NEXUS_IMAGES_PER_HOUR` (per visitor, default 30).

## PDF generation in Search

Search for a PDF, e.g. *generate a pdf about photosynthesis*, *make a pdf of 10 questions and answers on java*,
*create notes on DBMS in pdf*, *java interview questions pdf*, and the AI writes the document
(`POST /api/pdf/write`, using the existing Groq/Gemini setup) and the page turns it into an A4 PDF
(`frontend/src/lib/markdownPdf.ts`, jsPDF, loaded only when needed) with **Download PDF**, **Open** and **Write again**.
Searches about PDF files themselves ("how to merge pdf files", "pdf to word") stay normal searches
(`frontend/src/lib/pdfIntent.ts`). Private mode never sends requests to the AI, so it makes no PDFs.

## Presentation (PPT) generation in Search

Search for a deck, e.g. *make a ppt on climate change*, *create a 10 slide presentation about AI*,
*generate slides on photosynthesis*, *solar system ppt*. The AI plans the deck as JSON (`POST /api/ppt/write`:
section, bullets, two columns, big numbers, timeline, quote, cards and closing slides, with speaker notes and picture
ideas). The page designs every slide (`frontend/src/lib/deck.ts`, 6 themes: Midnight, Aurora, Ocean, Sunset, Forest,
Classic), adds up to 3 AI pictures from the image generator, shows a slide-by-slide preview with a theme switcher and
builds a real 16:9 PowerPoint file (`frontend/src/lib/deckPptx.ts`, pptxgenjs, loaded only when needed) that opens in
PowerPoint, Keynote and Google Slides. Questions about presentations ("how to make a good ppt", "free ppt templates",
"google slides") stay normal searches (`frontend/src/lib/pptIntent.ts`).

## Configuration

Backend settings are environment variables with defaults (see `.env.example` and
`backend/src/main/resources/application.yml`):

| Variable | Default | Purpose |
|---|---|---|
| `DB_URL` / `DB_USERNAME` / `DB_PASSWORD` | `jdbc:postgresql://localhost:5432/nexus`, `nexus`, `nexus` | PostgreSQL connection |
| `NEXUS_STORAGE_DIR` | `./data/uploads` | Where original files are stored |
| `NEXUS_MAX_FILE_SIZE` | `25MB` | Per-file upload limit (413 above it) |
| `NEXUS_BM25_K1` / `NEXUS_BM25_B` | `1.5` / `0.75` | BM25 parameters |
| `NEXUS_CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Allowed browser origins |

Frontend: `VITE_API_BASE_URL` (default `http://localhost:8080`) and `VITE_MAX_UPLOAD_MB` (default 25).

## How the engine works

**Ingestion** (`DocumentService`, `TextExtractionService`): the extension must be `.txt`, `.pdf` or
`.docx`, *and* Tika's content detection must agree (a renamed PNG is rejected with 415). The original
is stored on disk, metadata in `documents`, extracted text in `document_contents`, Tika metadata
(author, pages, dates, encoding…) in `document_metadata`.

**Analysis** (`TextProcessor`) — identical for documents and queries:
1. tokenize on runs of Unicode letters/digits (punctuation separates tokens);
2. normalize: NFKD, strip diacritics, lowercase;
3. drop stop words and single letters;
4. Porter stemming (`PorterStemmer`, a full implementation of the 1980 algorithm);
5. count term frequencies and word positions.

**Inverted index** (`InvertedIndex`, `IndexPersistence`): `term → {documentId → (tf, positions)}`
plus document lengths. Every posting is persisted in `index_entries` (unique `(term, document_id)`,
FK with `ON DELETE CASCADE`); the in-memory index is rebuilt from that table at startup. Content,
metadata and postings for a document are written in one transaction, and the in-memory index is only
updated after the commit.

**Ranking** (`SearchEngine`) is term-at-a-time over posting lists with a bounded top-k heap:

* **BM25**: `Σ IDF(t) · tf·(k1+1) / (tf + k1·(1 − b + b·|d|/avgdl))`, `IDF = ln(1 + (N − df + 0.5)/(df + 0.5))`, k1 = 1.5, b = 0.75.
* **TF-IDF**: `Σ (tf/|d|) · IDF(t)`, `IDF = ln((N + 1)/(df + 1)) + 1`.

**Consistency** (`ConsistentSearcher`): before a result is returned, its document must exist in
PostgreSQL with status `INDEXED`. Anything the database does not confirm (e.g. a row deleted with
manual SQL) is evicted from the in-memory index and the query is re-evaluated, so neither results nor
`totalResults` ever include it. With an empty index, search returns an empty result immediately.

**Snippets** (`SnippetGenerator`) come from the real document text: a sliding window picks the
passage covering the most distinct query stems, and exact highlight offsets are returned to the UI.

**Delete** removes the row (cascading to content, metadata and postings), the in-memory postings and
the stored file. **Rebuild** re-extracts every stored original, rewrites all postings and swaps the
new index in atomically; single-document writes and rebuilds are serialized by a read/write lock.

## API

| Method | Path | Description |
|---|---|---|
| `POST` | `/api/search` | `{ "query": "distributed systems", "algorithm": "BM25" \| "TF-IDF", "limit": 1–50 }` |
| `GET` | `/api/search/history?limit=50` | Executed searches, newest first (1–200) |
| `GET` | `/api/documents` | List documents |
| `GET` | `/api/documents/{id}` | Details: metadata, top terms, text preview |
| `GET` | `/api/documents/{id}/download` | Original file |
| `POST` | `/api/documents/upload` | Multipart field `files` (one or many) |
| `DELETE` | `/api/documents/{id}` | Delete document and its postings |
| `POST` | `/api/documents/rebuild-index` | Rebuild the index from stored originals |
| `GET` | `/api/dashboard/stats` | Corpus, index and search analytics |
| `GET` | `/api/health` | Database round-trip + index state (503 when the DB is down) |
| `GET` | `/api/web/search?q=…&page=1` | Ordinary web results list (title, link, site, description): Bing + DuckDuckGo merged, India region, 10-minute cache; off in private mode |
| `POST` | `/api/absence/variants` | `{ "phrase": "penalty clause", "ai": false }` → ways a document could say it |
| `POST` | `/api/absence/certify` | `{ "phrase", "variants": [{text, source}], "acceptBlankPages" }` → `ABSENT` + signed certificate, `FOUND` + matches, or `INCONCLUSIVE` + unread documents |
| `POST` | `/api/absence/verify` | `{ "certificate": "<certificate JSON text>" }` or `{ "id": "…" }` → verdict |
| `GET` | `/api/absence/certificates[/{id}]` | Certificates issued in the current library |
| `GET` | `/api/absence/public-key` | The Ed25519 key that signs certificates |

Search response (abridged):

```json
{
  "query": "distributed systems",
  "algorithm": "BM25",
  "totalResults": 3,
  "returnedResults": 3,
  "executionTimeMs": 4.112,
  "rankingTimeMs": 0.083,
  "queryTerms": ["distribut", "system"],
  "indexedDocuments": 6,
  "results": [
    {
      "rank": 1, "documentId": 2, "title": "Distributed systems primer",
      "snippet": "Distributed Systems Primer A distributed system is …",
      "highlights": [{ "start": 0, "end": 11 }],
      "score": 2.442, "matchingTerms": ["distributed", "systems"],
      "fileType": "TXT", "fileSize": 410, "uploadedAt": "…", "tokenCount": 36, "metadata": { "lines": "3" }
    }
  ]
}
```

Errors always use one shape: `{ timestamp, status, error, message, path, details[] }` —
400 validation, 404 unknown document, 413 file too large, 415 unsupported format, 422 extraction
failed, 409 index busy, 503 database/index unavailable.

## Database schema (Flyway `V1__create_schema.sql`)

`documents`, `document_contents`, `document_metadata`, `index_entries`, `search_history`,
`search_statistics` — with check constraints on file type / status, unique `(term, document_id)`,
cascading foreign keys and indexes on `index_entries.document_id`, `documents.status`,
`documents.uploaded_at` and `search_history.searched_at`.

## Interface

* **3D intelligence core** (`components/core/IntelligenceCore.tsx`): a geodesic lattice, three
  orbital rings with satellites, a scanning plane and retrieval pulses, rendered with perspective
  projection and additive light on a 2D canvas (no WebGL/Three.js dependency; Safari-safe). It tilts
  toward the pointer and changes behaviour with the search state (idle → searching → results / error).
  Pauses off-screen and in hidden tabs; draws a single static frame under `prefers-reduced-motion`.
* **Search**: suggestions come only from real data (backend search history and indexed document
  titles); Top-K 1–50; a retrieval sequence while the request runs; result cards with a featured top
  match, server scores, a relevance spectrum, a server-time breakdown and expandable previews of the
  indexed content.
* **Documents**: ingestion portal and a live pipeline (Upload → Text extraction → Normalization →
  Tokenization → Inverted index → Searchable) driven by real states: byte progress, the single server
  indexing request, and the server's outcome (token / term counts, or the stage that failed).
* **Dashboard**: tiles, search activity, BM25 vs TF-IDF comparison, ingestion activity, index &
  database health, top terms and recent searches — all from `/api/dashboard/stats`, `/api/documents`
  and `/api/health`, drawn with hand-built SVG charts.

## Limitations

* The live index is held in memory (rebuilt from PostgreSQL on start), which suits corpora up to a few
  hundred thousand postings per GB of heap; it is single-node.
* No phrase or boolean operators yet; positions are stored so phrase/proximity scoring can be added.
* Scanned (image-only) PDFs have no extractable text and are marked `FAILED` (no OCR).
* Stemming and stop words are English-only.


## Past searches are not shown

The search box suggests only word completions, AI predictions and document titles — never what anyone
typed before. The dashboard no longer lists recent searches, and the history page is not reachable
(`#/history` shows the search page). Searches are still counted for the dashboard's statistics.

## Web results and home shortcuts

* **Web tab**: every search has **All** (AI answer, documents, web) and **Web** tabs. Web is a plain list of
  websites — icon, site, address, title, description — with **More results** for the next pages
  (`WebResultsList`, `GET /api/web/search`). The All tab also shows the top 5 web results.
* **Shortcuts**: the home page shows website tiles under the search box (YouTube, Gmail, Wikipedia,
  GitHub). Each person can remove tiles; that choice is kept in their browser (`localStorage`). When no
  tiles are left the area disappears. There is no "Add shortcut" button.

## Certificate of Absence (Certify tab)

Every search engine is built to find things. NEXUS can also **prove that something is not there** —
for a lawyer, auditor or RTI applicant who has to say "none of these 500 documents mentions a penalty
clause". An empty search result is not proof: a document can say "late fee" when you searched for
"penalty". The Certify tab:

1. **Lists every way of saying the phrase** — the phrase, its core word ("penalty clause" → "penalty"),
   synonyms from a built-in legal / HR / education thesaurus ("fine", "late fee", "liquidated damages"…),
   British/American and joined spellings, optional AI suggestions, and anything the user adds. Plurals and
   tenses need no variants (word endings are normalized), and a longer variant that contains a shorter one
   is dropped because it cannot change the result.
2. **Reads every word of every document** — not a ranked top-k search. Matching ignores case, accents and
   punctuation and re-joins words split by a hyphen at a line break. PDF page text (including OCR) is read
   page by page so a match reports its page.
3. **Refuses to certify a partial read** (coverage check). A certificate is issued only when every document
   was read completely: documents still processing, with OCR pending, failed extraction, no text at all, or
   PDF pages without text make the result `INCONCLUSIVE` with the reason per document. Pages without text
   can be accepted as blank on request; their number is written on the certificate.
4. **Fingerprints and signs** — each document gets two SHA-256 fingerprints (the original file and the
   exact text searched), combined into one Merkle root. The phrase, variants, matching rules, fingerprints,
   root and time are signed with the server's **Ed25519** key (created on first use, stored in
   `absence_signing_keys`). The certificate is a JSON file that carries the signed payload as text.
5. **Verifies** — paste or upload the file, or give its id. Verdicts: `VALID`; `OUTDATED` (still true for
   the documents it covers, but documents were added since — each is checked for the variants); `TAMPERED`
   (a covered document was edited or removed); `INVALID` (the certificate itself was altered);
   `UNKNOWN_SIGNER` (valid signature from a key this server does not hold); `OTHER_LIBRARY`.
   Anyone can also check the signature without NEXUS:

   ```bash
   jq -r .publicKey certificate.json > key.pem
   jq -j .payload   certificate.json > payload.txt
   jq -r .signature certificate.json | base64 -d > signature.bin
   openssl pkeyutl -verify -pubin -inkey key.pem -rawin -in payload.txt -sigfile signature.bin
   ```

**Watch 30-second demo** (button on the Certify page, `GET /api/absence/demo`): plays the whole story
by itself — proof issued, checked, then a document added, the certificate edited and a document deleted,
each caught — using real checks and signatures on three sample documents held in memory. The user's
library and the database are never touched (`AbsenceDemo`).

Code: `backend/src/main/java/com/nexus/absence/` (the logic in `AbsenceCertificates`, `AbsenceMatcher`,
`AbsenceVariants` is plain Java with no Spring dependency), migration `V7__absence_certificates.sql`,
page `frontend/src/pages/CertifyPage.tsx`. Certificates respect private workspaces: each library has its
own list, and verification compares against the documents of the library it was issued for. If the
database is reset, a new signing key is created and older certificates verify as `UNKNOWN_SIGNER`.

## NEXUS AI — Answer Engine

Every search also shows a **NEXUS AI** panel above the results: one answer synthesised from the
top-ranked documents, with `[n]` citations beside each claim, expandable source passages,
**Regenerate** and **Copy**.

How it works (`POST /api/answer`): the question is ranked with the existing BM25 / TF-IDF index,
the best passages of the top documents are selected with the same Porter-stemmed analysis, and
Google Gemini writes an answer that may only use those numbered passages. Unknown citation numbers
are removed server-side. `GET /api/answer/status` reports whether the engine is configured.

Enable it by setting `GROQ_API_KEY` (free, no card: https://console.groq.com/keys — used first when set) or `GEMINI_API_KEY` on the backend (free key at https://aistudio.google.com).
Optional: `NEXUS_AI_MODEL` (default `gemini-2.5-flash`; if unavailable, an available Gemini Flash
model is chosen automatically). Without a key, search works exactly as before and the panel shows a
short notice.
