-- 0010_ticket_05_invariant_hardening.sql
-- Hardens two database invariants surfaced by the Step 1 invariant audit:
--   1. source_documents.current_version_id must belong to the same source document.
--   2. All versions sharing an instructor_amendments.amendment_group_id must belong to the same subject.
-- Numbered, append-only (code-standards §7/§9). The runner wraps this in a transaction.

-- 1. Enforce same-document ownership on source_documents.current_version_id
ALTER TABLE source_document_versions
  ADD CONSTRAINT source_document_versions_id_document_unique UNIQUE (id, document_id);

ALTER TABLE source_documents
  DROP CONSTRAINT IF EXISTS source_documents_current_version_id_fkey,
  ADD CONSTRAINT source_documents_current_version_same_doc_fk
    FOREIGN KEY (current_version_id, id)
    REFERENCES source_document_versions (id, document_id);

-- 2. Enforce same-subject consistency across an amendment_group_id on INSERT
CREATE OR REPLACE FUNCTION enforce_instructor_amendment_rules() RETURNS trigger AS $$
DECLARE
  v_pinned_status text;
  v_group_subject_id uuid;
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

    SELECT subject_id INTO v_group_subject_id
    FROM instructor_amendments
    WHERE amendment_group_id = NEW.amendment_group_id
    LIMIT 1;

    IF v_group_subject_id IS NOT NULL AND v_group_subject_id <> NEW.subject_id THEN
      RAISE EXCEPTION 'all versions in an amendment_group_id must belong to the same subject';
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
