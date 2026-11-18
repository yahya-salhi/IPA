-- 0004_curriculum_proposal_snapshot.sql
-- Keeps the exact reviewed proposal beside the normalized rows so corrections
-- can be applied without losing the extracted originals (ticket 04).
-- Numbered, append-only; the runner wraps this file in a transaction.

ALTER TABLE curriculum_versions
  ADD COLUMN proposal_json jsonb NOT NULL DEFAULT '{}'::jsonb;
