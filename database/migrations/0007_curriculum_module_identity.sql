-- 0007_curriculum_module_identity.sql
-- Adds explicit official module number columns and makes planned_hours nullable
-- on modules and sequences so missing official durations are never coerced to zero.

ALTER TABLE modules
  ADD COLUMN module_number text,
  ADD COLUMN normalized_module_number text,
  ALTER COLUMN planned_hours DROP NOT NULL;

ALTER TABLE sequences
  ALTER COLUMN planned_hours DROP NOT NULL;

CREATE INDEX modules_version_norm_number_idx
  ON modules (curriculum_version_id, normalized_module_number);
