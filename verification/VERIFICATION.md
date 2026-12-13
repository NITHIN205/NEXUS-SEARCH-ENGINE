# Verification report

This project was built in a sandbox **without access to Maven Central or the npm registry**. Spring
Boot, Apache Tika, Testcontainers, Vite, Framer Motion, Lucide and Recharts could therefore not be
downloaded, and `mvn verify` / `npm run build` could not be executed here. Everything that *could* be
run with the installed tools was run; the rest is listed honestly below.

## What was verified, and how

| Area | Method | Result |
|---|---|---|
| Search engine core (tokenizer, normalization, stop words, Porter stemmer, inverted index, BM25, TF-IDF, top-k, snippets, DB-confirmed results, file-type rules) | The project's real JUnit test sources compiled with `javac` and run with a minimal JUnit-API stand-in (`junit-shim/`) | **32 / 32 tests pass** |
| BM25 / TF-IDF maths | Tests compare engine scores against hand-computed formula values (1e-12 tolerance) | Pass |
| All 75 backend Java files | Syntax parse with the JDK compiler API (`ParseCheck.java`); symbol resolution against Spring/Tika jars was not possible | 0 syntax errors |
| Flyway migration `V1__create_schema.sql` | Applied to a real **PostgreSQL 16** server; exercised the native SQL used by the app (statistics UPSERT, per-day aggregation, index load query), check / unique constraints and `ON DELETE CASCADE` | All statements succeed; constraints and cascades behave as intended |
| Frontend TypeScript | `tsc` (strict) against minimal local type stubs for React and the missing libraries | Only errors are 6 implicit-`any` event parameters caused by the stubs' untyped JSX (they are typed by the real `@types/react`) |
| Rendered UI in a browser | The **real React source** bundled with esbuild + the Tailwind v4 compiler; Framer Motion, Lucide and Recharts replaced by small shims (`shims/`); served at `http://localhost:5173` against `standin/StandInServer.java` — a JDK HTTP server that exposes the same REST contract using the **real engine classes** (in-memory storage, PDFBox/zip text extraction instead of Tika). Driven with Playwright + headless Chromium (`e2e.mjs`, `e2e-offline.mjs`) | **27 / 27 online checks + 5 / 5 offline checks pass**, no console errors |

Browser checks covered: app renders; particle canvas draws and animates, sits behind the UI with
`pointer-events: none`; health indicator; empty-query validation; multi-file upload with progress
(6 indexed, `.png` rejected); document table; details drawer showing extracted PDF text; BM25 search
via Enter with descending scores, highlights and server timings; TF-IDF re-ranking; limit selector;
no-match empty state; back to landing; delete → document no longer searchable; index rebuild;
dashboard tiles and recent searches; mobile layout without horizontal overflow; and with the backend
stopped: "Offline" indicator, backend-unreachable errors on Search / Documents / Dashboard, no blank
screen.

Screenshots are in `screenshots/`. They show system fallback fonts (Google Fonts were unreachable)
and placeholder boxes where Recharts charts render in the real build; Framer Motion transitions are
not animated by the shim.

## Not verified here (run these on your machine)

```bash
cd backend  && mvn verify          # compiles against Spring/Tika; runs unit + Testcontainers integration tests
cd frontend && npm install && npm run typecheck && npm run build && npm run dev
docker compose up --build
```

* Compilation of the Spring layer (controllers, services, repositories, entities, exception handler).
* `NexusIntegrationTest` (real Spring context + PostgreSQL via Testcontainers: TXT/PDF/DOCX upload
  through Tika, BM25/TF-IDF search, delete, rebuild, analytics, validation errors).
* Hibernate schema validation (`ddl-auto: validate`) against the migration.
* `vite build`, and the real Framer Motion / Recharts / Lucide rendering.
* Docker images.

Dependency versions in `pom.xml` and `package.json` are established releases (Spring Boot 3.5.0,
springdoc 2.8.8, Tika 3.1.0; React 19.1, Vite 6.3, Tailwind 4.1, Framer Motion 12, Recharts 2.15,
TypeScript 5.8) but could not be resolved from a registry in this sandbox.

## Search-results investigation (Raft consensus et al.)

* The "Raft consensus", "Distributed systems primer" and "Kubernetes scheduling" documents are test
  fixtures written for this harness (`fixtures/`). `e2e.mjs` uploads them through the Documents page;
  screenshot `04-results-bm25.png` shows that run. They match "distributed systems" because their
  text contains it ("keeps the distributed system consistent", "large distributed systems").
* No application code seeds documents. The only data inserted by Flyway is the two per-algorithm
  counter rows in `search_statistics`.
* `e2e-unique-phrase.mjs` runs against an empty backend and checks: 0 documents → "distributed
  systems" returns nothing (empty-index message, `totalResults` 0) → upload a document containing
  "zephyrine quokka lattice" → BM25 and TF-IDF both return only it → still nothing for
  "distributed systems" → delete → no results with either algorithm, index back to 0 terms.
  **12 / 12 pass.**

## Cinematic redesign (latest)

| Suite | Result |
|---|---|
| `e2e-redesign.mjs` — wordmark; 3D core draws, animates and reacts to the pointer; telemetry panel; 6-stage ingestion pipeline completes for every accepted file and a rejected file fails at "Upload"; results equal the API response (order, count, scores, no duplicates); featured top match; relevance spectrum; preview loads indexed content; Top-K 1 and 5; suggestions from history and document titles; History page with filter and re-run; all six dashboard panels with SVG charts; no console errors | **all pass** |
| `e2e-reduced-motion.mjs` — core and particle field draw one static frame and stop | **pass** |
| `e2e.mjs` (original regression) | **27 / 27** |
| `e2e-unique-phrase.mjs` | **12 / 12** |
| `e2e-offline.mjs` (now including History) | **6 / 6** |
| Engine unit tests | **32 / 32** |
| Frontend `tsc --strict` (local type stubs) | 0 errors in app code |

Not run here (registry still blocked): `npm install && npm run build` with the real Framer Motion /
Lucide, and the Spring build, which now includes the new `GET /api/search/history` endpoint and its
integration-test assertions. Screenshots in `screenshots/20-24` show the redesign with icon shims
and fallback fonts; Framer Motion animations are not played by the shim.

## Certificate of Absence (Certify tab)

| Check | Method | Result |
|---|---|---|
| Variants, exhaustive matching, coverage check, Merkle root, Ed25519 signing, verification verdicts (VALID / OUTDATED / TAMPERED / INVALID / UNKNOWN_SIGNER / OTHER_LIBRARY), canonical JSON | `AbsenceCertificatesTest` (12 tests) compiled with `javac`, run with `junit-shim/` | **12 / 12 pass** (with the 30 existing engine tests: **42 / 42**) |
| Spring layer (`AbsenceService`, `AbsenceController`, `AbsenceKeyStore`) | Compiled against minimal stand-ins of the Spring / JDBC signatures it uses | 0 errors |
| Migration `V7__absence_certificates.sql` and every SQL statement the service runs | Applied V1–V7 to a real **PostgreSQL 16**; ran the document, page, key (`ON CONFLICT`) and certificate queries on sample rows | All succeed |
| Browser flow (`e2e-absence.mjs`) against `standin/StandInAbsence.java` (same JSON contract, real `com.nexus.absence` classes) | Variants listed / added / removed → certify → ABSENT certificate with fingerprints → download → verify VALID → document added: OUTDATED and flagged → edited certificate: INVALID → document removed: TAMPERED → phrase present: FOUND with highlighted snippet → issued list → mobile without overflow → no console errors | **22 / 22 pass** |
| Independent verification | The downloaded certificate checked with the OpenSSL commands shown in the app | "Signature Verified Successfully"; an edited payload gives "Signature Verification Failure" |
| Existing browser suites | `e2e.mjs` / `e2e-unique-phrase.mjs` run against the original code and the new code | Identical results: the same checks fail on both, because the stand-in server predates the AI answer column (not caused by this change) |

Added to `NexusIntegrationTest` (runs with `mvn verify`): variants, FOUND with snippet, ABSENT →
verify by id, forged certificate → INVALID, edited document → TAMPERED, validation errors, 404, public key.
Screenshots: `screenshots/31-absence-certificate.png`, `33-absence-verify-outdated.png`, `35-absence-found.png`.


Demo button (`e2e-absence-demo.mjs`): starts, advances on its own, 8 steps with outcomes
info/info/ok/ok/warn/bad/bad/bad, plain-language verdicts, "Late fees" highlighted, library unchanged
before vs after, no mobile overflow, no console errors — **8 / 8 pass**. `AbsenceCertificatesTest` now
13 / 13 (adds the demo's verdict sequence).

## Web results list and home shortcuts (`e2e-web-shortcuts.mjs`)

Stand-in `standin/StandInWeb.java` returns clearly fake results (this sandbox has no internet) with the
same JSON shape as `WebResultsController`. Checks: default shortcuts; bad address rejected; "vtu.ac.in"
added as "Vtu" with an https link; removal; shortcuts kept after reload; All tab shows 5 web results;
"All web results" opens the Web tab (10 results); "More results" loads page 2 (20); links go to the sites;
All tab layout unchanged; no mobile overflow; no console errors — **13 / 13 pass**. Certify suites still
22 / 22 and 8 / 8. The real Bing/DuckDuckGo fetching reuses the parsers the AI web research already uses.

## Past searches are not shown (`e2e-no-history.mjs`)

After two searches: the empty search box shows none of them, typing "se" does not suggest "secret salary
question", the dashboard has no list of searches, and `#/history` shows the search page — **5 / 5 pass**.
