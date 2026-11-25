-- 0009_amendments_version_progression.sql
-- Ticket 05: Immutable official source versions, curriculum version progression,
-- instructor enrichment (instructor_amendments), append-only compatibility pinning
-- with one-way revocation (amendment_version_compatibilities), and persisted
-- re-review flags (curriculum_re_review_flags) for real Ticket 05 entities only.
-- Numbered, append-only (code-standards §7/§9). The runner wraps this in a transaction.

-- =============================================================================
-- 1. Source document version immutability & authoritative per-version metadata
-- =============================================================================

ALTER TABLE source_document_versions
  ADD COLUMN original_filename text,
  ADD COLUMN mime_type text,
  ADD COLUMN size_bytes integer,
  ADD COLUMN uploaded_by uuid REFERENCES users (id);

-- Step 1a: Honest backfill from exact audit_events version matches (never fabricates history).
UPDATE source_document_versions sdv
SET
  original_filename = COALESCE(sdv.original_filename, NULLIF(ae.metadata->>'originalFilename', '')),
  sha256 = COALESCE(sdv.sha256, NULLIF(ae.metadata->>'sha256', '')),
  uploaded_by = COALESCE(sdv.uploaded_by, ae.actor_id)
FROM audit_events ae
WHERE ae.action IN ('source_document_uploaded', 'source_document_replaced')
  AND ae.metadata->>'versionId' = sdv.id::text;

-- Step 1b: Backfill latest version per document from source_documents (exact match for current version).
WITH latest_versions AS (
  SELECT DISTINCT ON (document_id) id, document_id
  FROM source_document_versions
  ORDER BY document_id, version_number DESC
)
UPDATE source_document_versions sdv
SET
  original_filename = COALESCE(sdv.original_filename, sd.original_filename),
  mime_type = COALESCE(sdv.mime_type, sd.mime_type),
  size_bytes = COALESCE(sdv.size_bytes, sd.size_bytes),
  sha256 = COALESCE(sdv.sha256, sd.sha256),
  uploaded_by = COALESCE(sdv.uploaded_by, sd.uploaded_by)
FROM latest_versions lv
JOIN source_documents sd ON sd.id = lv.document_id
WHERE sdv.id = lv.id;

-- Step 1c: Enforce complete identity metadata on all new/updated rows without fabricating
-- values for any pre-migration superseded row that lacked historical size/mime.
ALTER TABLE source_document_versions
  ADD CONSTRAINT source_document_versions_identity_required
  CHECK (
    original_filename IS NOT NULL
    AND length(trim(original_filename)) > 0
    AND mime_type IS NOT NULL
    AND length(trim(mime_type)) > 0
    AND size_bytes IS NOT NULL
    AND size_bytes > 0
    AND sha256 IS NOT NULL
    AND length(sha256) = 64
    AND uploaded_by IS NOT NULL
  ) NOT VALID;

-- Logical pointer on source_documents to its current immutable version.
ALTER TABLE source_documents
  ADD COLUMN current_version_id uuid REFERENCES source_document_versions (id);

WITH latest_versions AS (
  SELECT DISTINCT ON (document_id) id, document_id
  FROM source_document_versions
  ORDER BY document_id, version_number DESC
)
UPDATE source_documents sd
SET current_version_id = lv.id
FROM latest_versions lv
WHERE sd.id = lv.document_id;

CREATE FUNCTION enforce_source_document_version_immutability() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'source_document_versions rows are immutable and cannot be deleted';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.document_id IS DISTINCT FROM OLD.document_id
     OR NEW.version_number IS DISTINCT FROM OLD.version_number
     OR NEW.storage_key IS DISTINCT FROM OLD.storage_key
     OR NEW.sha256 IS DISTINCT FROM OLD.sha256
     OR NEW.original_filename IS DISTINCT FROM OLD.original_filename
     OR NEW.mime_type IS DISTINCT FROM OLD.mime_type
     OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes
     OR NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'source_document_versions file identity and upload metadata are immutable';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER source_document_versions_immutability
  BEFORE UPDATE OR DELETE ON source_document_versions
  FOR EACH ROW EXECUTE FUNCTION enforce_source_document_version_immutability();

-- =============================================================================
-- 2. Official curriculum version progression, immutability & source manifest
-- =============================================================================

ALTER TABLE curriculum_versions
  ADD CONSTRAINT curriculum_versions_id_subject_unique UNIQUE (id, subject_id);

ALTER TABLE curriculum_versions
  ADD COLUMN supersedes_version_id uuid;

ALTER TABLE curriculum_versions
  ADD CONSTRAINT curriculum_versions_supersedes_same_subject_fk
    FOREIGN KEY (supersedes_version_id, subject_id)
    REFERENCES curriculum_versions (id, subject_id),
  ADD CONSTRAINT curriculum_versions_supersedes_not_self
    CHECK (supersedes_version_id IS NULL OR supersedes_version_id <> id);

-- Reconcile any pre-Ticket-05 subjects that already had multiple approved versions:
-- link supersedes_version_id along the approved chain and mark older approved versions superseded
-- while keeping all historical approved_by, approved_at, and proposal_json untouched.
WITH ranked_approved AS (
  SELECT
    id,
    subject_id,
    LAG(id) OVER (PARTITION BY subject_id ORDER BY version_number ASC, created_at ASC, id ASC) AS prev_approved_id,
    ROW_NUMBER() OVER (PARTITION BY subject_id ORDER BY version_number DESC, created_at DESC, id DESC) AS rev_rank
  FROM curriculum_versions
  WHERE status = 'approved'
)
UPDATE curriculum_versions cv
SET
  supersedes_version_id = COALESCE(cv.supersedes_version_id, ra.prev_approved_id),
  status = CASE WHEN ra.rev_rank > 1 THEN 'superseded' ELSE cv.status END
FROM ranked_approved ra
WHERE cv.id = ra.id
  AND (ra.prev_approved_id IS NOT NULL OR ra.rev_rank > 1);

-- At most one active approved official curriculum version per subject.
CREATE UNIQUE INDEX curriculum_versions_one_approved_per_subject_idx
  ON curriculum_versions (subject_id)
  WHERE status = 'approved';

CREATE FUNCTION enforce_curriculum_version_immutability() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('approved', 'superseded') THEN
      RAISE EXCEPTION 'approved or superseded curriculum_versions cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status = 'superseded' THEN
    RAISE EXCEPTION 'superseded curriculum_versions are permanently immutable';
  END IF;

  IF OLD.status = 'approved' THEN
    IF NEW.status <> 'superseded' THEN
      RAISE EXCEPTION 'approved curriculum_versions can only transition to superseded';
    END IF;

    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.subject_id IS DISTINCT FROM OLD.subject_id
       OR NEW.version_number IS DISTINCT FROM OLD.version_number
       OR NEW.source_set_hash IS DISTINCT FROM OLD.source_set_hash
       OR NEW.revision_id IS DISTINCT FROM OLD.revision_id
       OR NEW.validated_revision_id IS DISTINCT FROM OLD.validated_revision_id
       OR NEW.stale_revision IS DISTINCT FROM OLD.stale_revision
       OR NEW.proposal_json IS DISTINCT FROM OLD.proposal_json
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
       OR NEW.supersedes_version_id IS DISTINCT FROM OLD.supersedes_version_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'approved curriculum_versions baseline fields are immutable';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER curriculum_versions_immutability
  BEFORE UPDATE OR DELETE ON curriculum_versions
  FOR EACH ROW EXECUTE FUNCTION enforce_curriculum_version_immutability();

-- Exact manifest of source_document_versions backing each extracted curriculum version.
CREATE TABLE curriculum_version_sources (
  curriculum_version_id uuid NOT NULL REFERENCES curriculum_versions (id) ON DELETE CASCADE,
  source_document_version_id uuid NOT NULL REFERENCES source_document_versions (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (curriculum_version_id, source_document_version_id)
);

CREATE INDEX curriculum_version_sources_doc_version_idx
  ON curriculum_version_sources (source_document_version_id);

INSERT INTO curriculum_version_sources (curriculum_version_id, source_document_version_id)
SELECT DISTINCT curriculum_version_id, document_version_id
FROM curriculum_source_links
ON CONFLICT DO NOTHING;

-- =============================================================================
-- 3. Instructor Enrichment layer (instructor_amendments — spec4 §3.5, D-11/D-12)
-- =============================================================================

CREATE TABLE instructor_amendments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id uuid NOT NULL REFERENCES subjects (id) ON DELETE CASCADE,
  amendment_group_id uuid NOT NULL DEFAULT gen_random_uuid(),
  version_number integer NOT NULL CHECK (version_number > 0),
  pinned_curriculum_version_id uuid NOT NULL,
  origin text NOT NULL DEFAULT 'instructor_defined' CHECK (origin = 'instructor_defined'),
  kind text NOT NULL CHECK (kind IN (
    'addition',
    'sequencing_adaptation',
    'example',
    'contextual_constraint',
    'competency',
    'practical_activity',
    'resource'
  )),
  visibility text NOT NULL DEFAULT 'formateur' CHECK (visibility IN ('formateur', 'apprenant')),
  title text NOT NULL CHECK (length(trim(title)) > 0),
  content text NOT NULL CHECK (length(trim(content)) > 0),
  reason text NOT NULL CHECK (length(trim(reason)) > 0),
  affected_sessions jsonb NOT NULL
    CHECK (jsonb_typeof(affected_sessions) = 'array' AND jsonb_array_length(affected_sessions) > 0),
  lifecycle_status text NOT NULL DEFAULT 'draft'
    CHECK (lifecycle_status IN ('draft', 'in_review', 'approved', 'rejected')),
  author_id uuid NOT NULL REFERENCES users (id),
  reviewed_by uuid REFERENCES users (id),
  reviewed_at timestamptz,
  review_note text,
  superseded_by_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (amendment_group_id, version_number),
  UNIQUE (id, amendment_group_id),
  UNIQUE (id, subject_id),
  CONSTRAINT instructor_amendments_pinned_same_subject_fk
    FOREIGN KEY (pinned_curriculum_version_id, subject_id)
    REFERENCES curriculum_versions (id, subject_id),
  CONSTRAINT instructor_amendments_superseded_same_group_fk
    FOREIGN KEY (superseded_by_id, amendment_group_id)
    REFERENCES instructor_amendments (id, amendment_group_id),
  CONSTRAINT instructor_amendments_review_metadata_check CHECK (
    (lifecycle_status IN ('approved', 'rejected') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
    OR (lifecycle_status IN ('draft', 'in_review') AND reviewed_by IS NULL AND reviewed_at IS NULL)
  ),
  CONSTRAINT instructor_amendments_rejection_note_required CHECK (
    lifecycle_status <> 'rejected'
    OR (review_note IS NOT NULL AND length(trim(review_note)) > 0)
  ),
  CONSTRAINT instructor_amendments_superseded_only_when_approved CHECK (
    superseded_by_id IS NULL OR (lifecycle_status = 'approved' AND superseded_by_id <> id)
  )
);

CREATE INDEX instructor_amendments_subject_idx
  ON instructor_amendments (subject_id, amendment_group_id, version_number DESC);
CREATE INDEX instructor_amendments_pinned_version_idx
  ON instructor_amendments (pinned_curriculum_version_id);

-- At most one current approved version per logical amendment group.
CREATE UNIQUE INDEX instructor_amendments_one_current_approved_per_group_idx
  ON instructor_amendments (amendment_group_id)
  WHERE lifecycle_status = 'approved' AND superseded_by_id IS NULL;

-- At most one open draft/in_review version per logical amendment group.
CREATE UNIQUE INDEX instructor_amendments_one_open_per_group_idx
  ON instructor_amendments (amendment_group_id)
  WHERE lifecycle_status IN ('draft', 'in_review');

CREATE FUNCTION enforce_instructor_amendment_rules() RETURNS trigger AS $$
DECLARE
  v_pinned_status text;
  v_super_version integer;
  v_super_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'instructor_amendments history is append-only and cannot be deleted';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.lifecycle_status <> 'draft' OR NEW.superseded_by_id IS NOT NULL THEN
      RAISE EXCEPTION 'new instructor_amendments versions must start as un-superseded draft';
    END IF;

    SELECT status INTO v_pinned_status
    FROM curriculum_versions
    WHERE id = NEW.pinned_curriculum_version_id;

    IF v_pinned_status IS NULL OR v_pinned_status NOT IN ('draft', 'approved') THEN
      RAISE EXCEPTION 'amendment must be pinned to a non-superseded official curriculum version';
    END IF;

    RETURN NEW;
  END IF;

  -- UPDATE: immutable identity, pinning, and origin columns (never silently repin).
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.subject_id IS DISTINCT FROM OLD.subject_id
     OR NEW.amendment_group_id IS DISTINCT FROM OLD.amendment_group_id
     OR NEW.version_number IS DISTINCT FROM OLD.version_number
     OR NEW.pinned_curriculum_version_id IS DISTINCT FROM OLD.pinned_curriculum_version_id
     OR NEW.origin IS DISTINCT FROM OLD.origin
     OR NEW.author_id IS DISTINCT FROM OLD.author_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'instructor_amendments identity, origin, and pinned curriculum version are immutable';
  END IF;

  IF OLD.lifecycle_status = 'draft' THEN
    IF NEW.lifecycle_status NOT IN ('draft', 'in_review') THEN
      RAISE EXCEPTION 'draft amendments can only stay draft or transition to in_review';
    END IF;
    IF NEW.superseded_by_id IS NOT NULL THEN
      RAISE EXCEPTION 'draft amendments cannot be marked superseded';
    END IF;
    RETURN NEW;
  END IF;

  -- Content fields freeze permanently once an amendment enters in_review.
  IF NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.visibility IS DISTINCT FROM OLD.visibility
     OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.content IS DISTINCT FROM OLD.content
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.affected_sessions IS DISTINCT FROM OLD.affected_sessions THEN
    RAISE EXCEPTION 'instructor_amendments content is immutable once in_review';
  END IF;

  IF OLD.lifecycle_status = 'in_review' THEN
    IF NEW.lifecycle_status NOT IN ('approved', 'rejected') THEN
      RAISE EXCEPTION 'in_review amendments can only transition to approved or rejected';
    END IF;
    IF NEW.superseded_by_id IS NOT NULL THEN
      RAISE EXCEPTION 'in_review amendments cannot be marked superseded';
    END IF;
    IF NEW.lifecycle_status = 'approved' THEN
      SELECT status INTO v_pinned_status
      FROM curriculum_versions
      WHERE id = NEW.pinned_curriculum_version_id;

      IF v_pinned_status IS DISTINCT FROM 'approved' THEN
        RAISE EXCEPTION 'amendment cannot transition to approved unless its pinned official curriculum version is currently approved';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.lifecycle_status = 'approved' THEN
    IF NEW.lifecycle_status <> 'approved'
       OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
       OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
       OR NEW.review_note IS DISTINCT FROM OLD.review_note THEN
      RAISE EXCEPTION 'approved amendments are immutable except for one-time superseded_by_id linking';
    END IF;

    IF OLD.superseded_by_id IS NOT NULL OR NEW.superseded_by_id IS NULL THEN
      RAISE EXCEPTION 'approved amendment superseded_by_id can only be set once';
    END IF;

    SELECT version_number, lifecycle_status
    INTO v_super_version, v_super_status
    FROM instructor_amendments
    WHERE id = NEW.superseded_by_id;

    IF v_super_version IS NULL
       OR v_super_version <= OLD.version_number
       OR v_super_status NOT IN ('in_review', 'approved') THEN
      RAISE EXCEPTION 'superseded_by_id must reference a newer approved version in the same group';
    END IF;

    RETURN NEW;
  END IF;

  -- rejected
  RAISE EXCEPTION 'rejected amendments are permanently immutable';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER instructor_amendments_rules
  BEFORE INSERT OR UPDATE OR DELETE ON instructor_amendments
  FOR EACH ROW EXECUTE FUNCTION enforce_instructor_amendment_rules();

-- Deferred commit-time verification: superseded_by_id must point to an approved version.
CREATE FUNCTION verify_amendment_superseding_target() RETURNS trigger AS $$
DECLARE
  v_target_status text;
BEGIN
  IF NEW.superseded_by_id IS NOT NULL THEN
    SELECT lifecycle_status INTO v_target_status
    FROM instructor_amendments
    WHERE id = NEW.superseded_by_id;

    IF v_target_status IS DISTINCT FROM 'approved' THEN
      RAISE EXCEPTION 'superseded_by_id must reference an approved amendment version at commit';
    END IF;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER instructor_amendments_superseding_target_approved
  AFTER UPDATE OF superseded_by_id ON instructor_amendments
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION verify_amendment_superseding_target();

-- =============================================================================
-- 4. Compatibility pinning & one-way revocation (spec4 §3.5, D-13)
-- =============================================================================

CREATE TABLE amendment_version_compatibilities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  amendment_id uuid NOT NULL,
  curriculum_version_id uuid NOT NULL,
  subject_id uuid NOT NULL REFERENCES subjects (id) ON DELETE CASCADE,
  confirmed_by uuid NOT NULL REFERENCES users (id),
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  note text,
  revoked_by uuid REFERENCES users (id),
  revoked_at timestamptz,
  revocation_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT amendment_compat_amendment_same_subject_fk
    FOREIGN KEY (amendment_id, subject_id)
    REFERENCES instructor_amendments (id, subject_id),
  CONSTRAINT amendment_compat_version_same_subject_fk
    FOREIGN KEY (curriculum_version_id, subject_id)
    REFERENCES curriculum_versions (id, subject_id),
  CONSTRAINT amendment_compat_revocation_fields_check CHECK (
    (revoked_at IS NULL AND revoked_by IS NULL AND revocation_reason IS NULL)
    OR (
      revoked_at IS NOT NULL
      AND revoked_by IS NOT NULL
      AND revocation_reason IS NOT NULL
      AND length(trim(revocation_reason)) > 0
    )
  )
);

-- At most one active confirmation per (amendment_id, curriculum_version_id).
-- Reconfirmation after revocation inserts a new row, preserving prior revoked rows permanently.
CREATE UNIQUE INDEX amendment_compat_one_active_idx
  ON amendment_version_compatibilities (amendment_id, curriculum_version_id)
  WHERE revoked_at IS NULL;

CREATE INDEX amendment_compat_lookup_idx
  ON amendment_version_compatibilities (subject_id, curriculum_version_id, amendment_id);

CREATE FUNCTION enforce_amendment_compatibility_rules() RETURNS trigger AS $$
DECLARE
  v_amendment_status text;
  v_superseded_by uuid;
  v_pinned_version_id uuid;
  v_pinned_version_number integer;
  v_target_status text;
  v_target_version_number integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'amendment_version_compatibilities is append-only and cannot be deleted';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'new compatibility confirmation cannot be inserted already revoked';
    END IF;

    SELECT lifecycle_status, superseded_by_id, pinned_curriculum_version_id
    INTO v_amendment_status, v_superseded_by, v_pinned_version_id
    FROM instructor_amendments
    WHERE id = NEW.amendment_id;

    IF v_amendment_status IS DISTINCT FROM 'approved' OR v_superseded_by IS NOT NULL THEN
      RAISE EXCEPTION 'only the current approved amendment version can receive a compatibility confirmation';
    END IF;

    SELECT version_number INTO v_pinned_version_number
    FROM curriculum_versions
    WHERE id = v_pinned_version_id;

    SELECT status, version_number INTO v_target_status, v_target_version_number
    FROM curriculum_versions
    WHERE id = NEW.curriculum_version_id;

    IF v_target_status IS DISTINCT FROM 'approved' THEN
      RAISE EXCEPTION 'target curriculum version for compatibility confirmation must be approved';
    END IF;

    IF v_target_version_number IS NULL OR v_pinned_version_number IS NULL
       OR v_target_version_number <= v_pinned_version_number THEN
      RAISE EXCEPTION 'target curriculum version must be strictly later than the amendment pinned version';
    END IF;

    RETURN NEW;
  END IF;

  -- UPDATE: one-time revocation only; revoked confirmations are permanently immutable.
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'revoked compatibility confirmations are permanently immutable and cannot be reactivated';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.amendment_id IS DISTINCT FROM OLD.amendment_id
     OR NEW.curriculum_version_id IS DISTINCT FROM OLD.curriculum_version_id
     OR NEW.subject_id IS DISTINCT FROM OLD.subject_id
     OR NEW.confirmed_by IS DISTINCT FROM OLD.confirmed_by
     OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
     OR NEW.note IS DISTINCT FROM OLD.note
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'original compatibility confirmation metadata is immutable';
  END IF;

  IF NEW.revoked_at IS NULL OR NEW.revoked_by IS NULL
     OR NEW.revocation_reason IS NULL OR length(trim(NEW.revocation_reason)) = 0 THEN
    RAISE EXCEPTION 'compatibility update must perform a valid revocation with actor, timestamp, and reason';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER amendment_version_compatibilities_rules
  BEFORE INSERT OR UPDATE OR DELETE ON amendment_version_compatibilities
  FOR EACH ROW EXECUTE FUNCTION enforce_amendment_compatibility_rules();

-- =============================================================================
-- 5. Persisted re-review ledger (real Ticket 05 entities only)
-- =============================================================================

CREATE TABLE curriculum_re_review_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id uuid NOT NULL REFERENCES subjects (id) ON DELETE CASCADE,
  from_version_id uuid NOT NULL,
  to_version_id uuid NOT NULL,
  scope_policy text NOT NULL DEFAULT 'future_sessions_only'
    CHECK (scope_policy = 'future_sessions_only'),
  target_type text NOT NULL CHECK (target_type IN ('module', 'sequence', 'seance', 'amendment')),
  target_id uuid,
  target_key text NOT NULL CHECK (length(trim(target_key)) > 0),
  change_summary text NOT NULL CHECK (length(trim(change_summary)) > 0),
  diff_details jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending_re_review'
    CHECK (status IN ('pending_re_review', 'resolved')),
  resolution_trigger text
    CHECK (resolution_trigger IN (
      'structural_acknowledged',
      'compatibility_confirmed',
      'superseded_by_amendment'
    )),
  resolution_ref_id uuid,
  resolved_by uuid REFERENCES users (id),
  resolved_at timestamptz,
  resolution_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT re_review_flags_from_same_subject_fk
    FOREIGN KEY (from_version_id, subject_id)
    REFERENCES curriculum_versions (id, subject_id),
  CONSTRAINT re_review_flags_to_same_subject_fk
    FOREIGN KEY (to_version_id, subject_id)
    REFERENCES curriculum_versions (id, subject_id),
  CONSTRAINT re_review_flags_amendment_same_subject_fk
    FOREIGN KEY (target_id, subject_id)
    REFERENCES instructor_amendments (id, subject_id),
  CONSTRAINT re_review_flags_distinct_versions CHECK (from_version_id <> to_version_id),
  CONSTRAINT re_review_flags_target_id_shape CHECK (
    (target_type = 'amendment' AND target_id IS NOT NULL)
    OR (target_type IN ('module', 'sequence', 'seance') AND target_id IS NULL)
  ),
  CONSTRAINT re_review_flags_resolution_metadata_check CHECK (
    (
      status = 'pending_re_review'
      AND resolution_trigger IS NULL
      AND resolution_ref_id IS NULL
      AND resolved_by IS NULL
      AND resolved_at IS NULL
      AND resolution_note IS NULL
    )
    OR (
      status = 'resolved'
      AND resolution_trigger IS NOT NULL
      AND resolved_by IS NOT NULL
      AND resolved_at IS NOT NULL
    )
  ),
  -- Strictly decouples structural re-review resolution from amendment compatibility resolution.
  CONSTRAINT re_review_flags_resolution_separation_check CHECK (
    status = 'pending_re_review'
    OR (
      target_type = 'amendment'
      AND resolution_trigger IN ('compatibility_confirmed', 'superseded_by_amendment')
      AND resolution_ref_id IS NOT NULL
    )
    OR (
      target_type IN ('module', 'sequence', 'seance')
      AND resolution_trigger = 'structural_acknowledged'
      AND resolution_note IS NOT NULL
      AND length(trim(resolution_note)) > 0
    )
  )
);

CREATE INDEX curriculum_re_review_flags_subject_idx
  ON curriculum_re_review_flags (subject_id, to_version_id, status);

CREATE UNIQUE INDEX curriculum_re_review_flags_one_open_per_target_idx
  ON curriculum_re_review_flags (from_version_id, to_version_id, target_type, target_key)
  WHERE status = 'pending_re_review';

CREATE FUNCTION enforce_re_review_flag_rules() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'curriculum_re_review_flags is append-only and cannot be deleted';
  END IF;

  IF OLD.status = 'resolved' THEN
    RAISE EXCEPTION 'resolved curriculum_re_review_flags are permanently immutable';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.subject_id IS DISTINCT FROM OLD.subject_id
     OR NEW.from_version_id IS DISTINCT FROM OLD.from_version_id
     OR NEW.to_version_id IS DISTINCT FROM OLD.to_version_id
     OR NEW.scope_policy IS DISTINCT FROM OLD.scope_policy
     OR NEW.target_type IS DISTINCT FROM OLD.target_type
     OR NEW.target_id IS DISTINCT FROM OLD.target_id
     OR NEW.target_key IS DISTINCT FROM OLD.target_key
     OR NEW.change_summary IS DISTINCT FROM OLD.change_summary
     OR NEW.diff_details IS DISTINCT FROM OLD.diff_details
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'curriculum_re_review_flags identity and diff metadata are immutable';
  END IF;

  IF NEW.status <> 'resolved' THEN
    RAISE EXCEPTION 'pending curriculum_re_review_flags can only transition to resolved';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER curriculum_re_review_flags_rules
  BEFORE UPDATE OR DELETE ON curriculum_re_review_flags
  FOR EACH ROW EXECUTE FUNCTION enforce_re_review_flag_rules();
