// Removes documents that are byte-identical to the test fixtures in verification/fixtures
// (e.g. "Raft consensus") from a running NEXUS backend. Only exact SHA-256 matches are touched;
// every other upload is left alone. Deletion goes through the API, so the database rows, the
// index_entries postings, the in-memory index and the stored file are all removed together.
//
//   node scripts/remove-test-fixtures.mjs            # dry run: lists what would be deleted
//   node scripts/remove-test-fixtures.mjs --apply    # deletes them
//   NEXUS_API=http://host:8080 node scripts/remove-test-fixtures.mjs
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

const API = (process.env.NEXUS_API ?? 'http://localhost:8080').replace(/\/+$/, '');
const apply = process.argv.includes('--apply');
const dir = new URL('../verification/fixtures/', import.meta.url);

const fixtures = new Map();
for (const name of readdirSync(dir)) {
  if (!/\.(txt|pdf|docx)$/.test(name)) continue;
  fixtures.set(createHash('sha256').update(readFileSync(new URL(name, dir))).digest('hex'), name);
}

const get = async (path) => {
  const res = await fetch(`${API}${path}`);
  if (!res.ok) throw new Error(`GET ${path} -> HTTP ${res.status}`);
  return res.json();
};

const documents = await get('/api/documents');
console.log(`${documents.length} document(s) stored at ${API}`);
let matched = 0;
for (const doc of documents) {
  const detail = await get(`/api/documents/${doc.id}`);
  const fixture = fixtures.get(detail.checksum);
  if (!fixture) {
    console.log(`  keep    #${doc.id} ${doc.originalFilename} (user upload)`);
    continue;
  }
  matched++;
  if (!apply) {
    console.log(`  WOULD DELETE #${doc.id} ${doc.originalFilename} (identical to fixture ${fixture})`);
    continue;
  }
  const res = await fetch(`${API}/api/documents/${doc.id}`, { method: 'DELETE' });
  console.log(`  ${res.status === 204 ? 'deleted' : `FAILED (HTTP ${res.status})`} #${doc.id} ${doc.originalFilename}`);
}
console.log(matched === 0 ? 'No fixture documents found.' : apply ? 'Done.' : 'Dry run only. Re-run with --apply to delete.');
