-- 0006_curriculum_revision_integrity.sql
-- Binds validation results to an exact, immutable-per-review curriculum revision.
-- Numbered, append-only; the runner wraps this file in a transaction.

ALTER TABLE curriculum_versions
  ADD COLUMN revision_id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN validated_revision_id uuid,
  ADD COLUMN stale_revision boolean NOT NULL DEFAULT false;
UPDATE curriculum_versions
  SET validated_revision_id = CASE WHEN status = 'approved' THEN revision_id ELSE NULL END,
      stale_revision = (status <> 'approved');

ALTER TABLE curriculum_issues ADD COLUMN revision_id uuid;
UPDATE curriculum_issues i
  SET revision_id = v.revision_id
  FROM curriculum_versions v
  WHERE v.id = i.curriculum_version_id;
ALTER TABLE curriculum_issues ALTER COLUMN revision_id SET NOT NULL;

CREATE INDEX curriculum_issues_revision_idx
  ON curriculum_issues (curriculum_version_id, revision_id);
