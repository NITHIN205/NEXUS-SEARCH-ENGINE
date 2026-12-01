-- NEXUS: inspect what is stored and indexed, and check database/index consistency.
-- Usage:  psql "postgresql://nexus:nexus@localhost:5432/nexus" -f scripts/inspect-index.sql
--   (Docker: docker compose exec -T postgres psql -U nexus -d nexus < scripts/inspect-index.sql)

\echo '== Documents (fixture = one of the test files from verification/fixtures, matched by SHA-256) =='
SELECT d.id,
       d.title,
       d.original_filename,
       d.status,
       d.token_count,
       (SELECT count(*) FROM index_entries e WHERE e.document_id = d.id) AS postings,
       d.uploaded_at,
       CASE WHEN d.checksum IN (
                'cc82efb886e05bc34562554d997872bba399a7cee57663d7e16a3f5798fd2316', -- distributed-systems-primer.txt
                'bcc36dd2bb51b9e952c2aee7d8e094179465777853bfb58a3f06855693535469', -- inverted-index.txt
                '85bb88ebd9d030492fbcecaaa3bd5d61ed1f4f20b2172cd751fc40cf3534f11e', -- pasta-recipe.txt
                '9148fd7fc6efc2dc040b99cca6fbf4d61fc032dd863d306af826eab2b250ead2', -- raft-consensus.txt
                '32286b7c0059cdf69ed272132ce20bc50979278d172ffeefe35b59c45b4e943e', -- bm25-explained.pdf
                'b6f047ceb43e57ac61ee578c4912b745dd215277e189b997438495e323838372'  -- kubernetes-scheduling.docx
            ) THEN 'fixture' ELSE 'user upload' END AS origin
FROM documents d
ORDER BY d.id;

\echo '== Totals =='
SELECT (SELECT count(*) FROM documents)                          AS documents,
       (SELECT count(*) FROM documents WHERE status = 'INDEXED') AS indexed,
       (SELECT count(*) FROM documents WHERE status = 'FAILED')  AS failed,
       (SELECT count(*) FROM index_entries)                      AS postings,
       (SELECT count(DISTINCT term) FROM index_entries)          AS vocabulary;

\echo '== Consistency checks (every row below is a problem; all should be empty) =='
\echo '-- postings that belong to a document that is not INDEXED'
SELECT e.document_id, d.status, count(*) AS postings
FROM index_entries e JOIN documents d ON d.id = e.document_id
WHERE d.status <> 'INDEXED'
GROUP BY e.document_id, d.status;

\echo '-- INDEXED documents without postings or without stored text'
SELECT d.id, d.title
FROM documents d
WHERE d.status = 'INDEXED'
  AND (NOT EXISTS (SELECT 1 FROM index_entries e WHERE e.document_id = d.id)
       OR NOT EXISTS (SELECT 1 FROM document_contents c WHERE c.document_id = d.id));

\echo '-- documents whose token_count disagrees with their postings'
SELECT d.id, d.title, d.token_count, sum(e.term_frequency) AS tokens_in_postings
FROM documents d JOIN index_entries e ON e.document_id = d.id
GROUP BY d.id, d.title, d.token_count
HAVING d.token_count <> sum(e.term_frequency);
