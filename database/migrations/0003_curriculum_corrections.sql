-- 0003_curriculum_corrections.sql
-- Formateur corrections stay separate from the extracted proposal (spec4 §3.3).
-- Numbered, append-only; the runner wraps this file in a transaction.

CREATE TABLE curriculum_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  curriculum_version_id uuid NOT NULL REFERENCES curriculum_versions (id) ON DELETE CASCADE,
  field_path text NOT NULL,
  value jsonb NOT NULL,
  decided_by uuid NOT NULL REFERENCES users (id),
  decided_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX curriculum_corrections_version_idx
  ON curriculum_corrections (curriculum_version_id, field_path);
