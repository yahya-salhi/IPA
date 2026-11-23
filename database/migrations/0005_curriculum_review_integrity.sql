-- 0005_curriculum_review_integrity.sql
-- Keeps review state auditable and source hashes complete across replacements.
-- Numbered, append-only; the runner wraps this file in a transaction.

ALTER TABLE source_document_versions ADD COLUMN sha256 text;
UPDATE source_document_versions v
  SET sha256 = d.sha256
  FROM source_documents d
  WHERE d.id = v.document_id
    AND (SELECT count(*) FROM source_document_versions s WHERE s.document_id = v.document_id) = 1;

ALTER TABLE curriculum_source_links
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE curriculum_corrections
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE curriculum_issues
  ADD COLUMN superseded_at timestamptz;
