-- 0013_pedagogical_plan_and_role_isolation.sql
-- Ticket 08: Pedagogical plan & approval (ADR-01..ADR-10) + Readiness Audit C2
-- PostgreSQL 17 three-role deny-by-default isolation, C2 Conflicts 1-3, and
-- ADR-09 Decision 3 AI provenance immutability hardening.
-- Numbered, append-only (code-standards §7/§9). Executed inside a transaction.

-- =============================================================================
-- 1. Ticket 04 additive integrity (zero denormalization; draft rebuilds untouched)
-- =============================================================================

ALTER TABLE public.seances
  ADD CONSTRAINT seances_id_sequence_unique UNIQUE (id, sequence_id);

CREATE FUNCTION public.enforce_approved_modules_immutability() RETURNS trigger AS $$
DECLARE
  v_status text;
  v_cv_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.curriculum_version_id ELSE NEW.curriculum_version_id END;
BEGIN
  SELECT status INTO v_status FROM public.curriculum_versions WHERE id = v_cv_id;
  IF v_status IN ('approved', 'superseded') THEN
    RAISE EXCEPTION 'modules belonging to an approved or superseded curriculum_version are immutable';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.curriculum_version_id IS DISTINCT FROM OLD.curriculum_version_id THEN
    SELECT status INTO v_status FROM public.curriculum_versions WHERE id = OLD.curriculum_version_id;
    IF v_status IN ('approved', 'superseded') THEN
      RAISE EXCEPTION 'modules belonging to an approved or superseded curriculum_version are immutable';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp;

CREATE TRIGGER modules_approved_immutability
  BEFORE UPDATE OR DELETE ON public.modules
  FOR EACH ROW EXECUTE FUNCTION public.enforce_approved_modules_immutability();

CREATE FUNCTION public.enforce_approved_sequences_immutability() RETURNS trigger AS $$
DECLARE
  v_status text;
  v_module_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.module_id ELSE NEW.module_id END;
BEGIN
  SELECT cv.status INTO v_status
  FROM public.modules m
  INNER JOIN public.curriculum_versions cv ON cv.id = m.curriculum_version_id
  WHERE m.id = v_module_id;
  IF v_status IN ('approved', 'superseded') THEN
    RAISE EXCEPTION 'sequences belonging to an approved or superseded curriculum_version are immutable';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.module_id IS DISTINCT FROM OLD.module_id THEN
    SELECT cv.status INTO v_status
    FROM public.modules m
    INNER JOIN public.curriculum_versions cv ON cv.id = m.curriculum_version_id
    WHERE m.id = OLD.module_id;
    IF v_status IN ('approved', 'superseded') THEN
      RAISE EXCEPTION 'sequences belonging to an approved or superseded curriculum_version are immutable';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp;

CREATE TRIGGER sequences_approved_immutability
  BEFORE UPDATE OR DELETE ON public.sequences
  FOR EACH ROW EXECUTE FUNCTION public.enforce_approved_sequences_immutability();

CREATE FUNCTION public.enforce_approved_seances_immutability() RETURNS trigger AS $$
DECLARE
  v_status text;
  v_sequence_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.sequence_id ELSE NEW.sequence_id END;
BEGIN
  SELECT cv.status INTO v_status
  FROM public.sequences s
  INNER JOIN public.modules m ON m.id = s.module_id
  INNER JOIN public.curriculum_versions cv ON cv.id = m.curriculum_version_id
  WHERE s.id = v_sequence_id;
  IF v_status IN ('approved', 'superseded') THEN
    RAISE EXCEPTION 'seances belonging to an approved or superseded curriculum_version are immutable';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.sequence_id IS DISTINCT FROM OLD.sequence_id THEN
    SELECT cv.status INTO v_status
    FROM public.sequences s
    INNER JOIN public.modules m ON m.id = s.module_id
    INNER JOIN public.curriculum_versions cv ON cv.id = m.curriculum_version_id
    WHERE s.id = OLD.sequence_id;
    IF v_status IN ('approved', 'superseded') THEN
      RAISE EXCEPTION 'seances belonging to an approved or superseded curriculum_version are immutable';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp;

CREATE TRIGGER seances_approved_immutability
  BEFORE UPDATE OR DELETE ON public.seances
  FOR EACH ROW EXECUTE FUNCTION public.enforce_approved_seances_immutability();

-- =============================================================================
-- 2. C2 Roles (NOLOGIN declarative — zero passwords in SQL) & ipa_internal schema
-- =============================================================================

DO $$
DECLARE
  v_owner text := current_user;
  v_is_super boolean := false;
  v_role_name text;
  v_role record;
  v_required_roles text[] := ARRAY[
    'ipa_api',
    'ipa_worker',
    'ipa_lock_helper_owner',
    'ipa_learner_view_owner',
    'ipa_learner_reader'
  ];
  v_internal_nologin_roles text[] := ARRAY[
    'ipa_lock_helper_owner',
    'ipa_learner_view_owner',
    'ipa_learner_reader'
  ];
  v_req_helper text;
  v_has_exact_membership boolean;
  v_has_bad_membership boolean;
BEGIN
  SELECT r.rolsuper INTO v_is_super
  FROM pg_catalog.pg_roles r
  WHERE r.rolname = v_owner;

  IF coalesce(v_is_super, false) THEN
    -- Superuser / trusted bootstrap path (Arrangement B): idempotent role creation & hardening
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'ipa_api') THEN
      CREATE ROLE ipa_api
        NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
    ELSE
      ALTER ROLE ipa_api
        NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'ipa_worker') THEN
      CREATE ROLE ipa_worker
        NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
    ELSE
      ALTER ROLE ipa_worker
        NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'ipa_lock_helper_owner') THEN
      CREATE ROLE ipa_lock_helper_owner
        NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
    ELSE
      ALTER ROLE ipa_lock_helper_owner
        NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'ipa_learner_view_owner') THEN
      CREATE ROLE ipa_learner_view_owner
        NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
    ELSE
      ALTER ROLE ipa_learner_view_owner
        NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'ipa_learner_reader') THEN
      CREATE ROLE ipa_learner_reader
        NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
    ELSE
      ALTER ROLE ipa_learner_reader
        NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
    END IF;
  ELSE
    -- Non-superuser path (Arrangement A): zero role or membership DDL; fail-closed verification
    FOREACH v_role_name IN ARRAY v_required_roles LOOP
      SELECT
        r.rolname,
        r.rolsuper,
        r.rolcreatedb,
        r.rolcreaterole,
        r.rolinherit,
        r.rolreplication,
        r.rolbypassrls,
        r.rolcanlogin
      INTO v_role
      FROM pg_catalog.pg_roles r
      WHERE r.rolname = v_role_name;

      IF NOT FOUND THEN
        RAISE EXCEPTION
          'MIGRATION_0013_ARRANGEMENT_A_PREREQUISITE_FAILED: required role "%" is missing. Trusted bootstrap must provision roles and memberships before Migration 0013 can run as non-superuser "%".',
          v_role_name, v_owner;
      END IF;

      IF v_role.rolsuper
         OR v_role.rolcreatedb
         OR v_role.rolcreaterole
         OR v_role.rolinherit
         OR v_role.rolreplication
         OR v_role.rolbypassrls THEN
        RAISE EXCEPTION
          'MIGRATION_0013_ARRANGEMENT_A_PREREQUISITE_FAILED: role "%" has invalid security attributes (rolsuper=%, rolcreatedb=%, rolcreaterole=%, rolinherit=%, rolreplication=%, rolbypassrls=%). Trusted bootstrap must configure non-privileged attributes before Migration 0013 can run as non-superuser "%".',
          v_role_name, v_role.rolsuper, v_role.rolcreatedb, v_role.rolcreaterole, v_role.rolinherit, v_role.rolreplication, v_role.rolbypassrls, v_owner;
      END IF;

      IF v_role_name = ANY(v_internal_nologin_roles) AND v_role.rolcanlogin THEN
        RAISE EXCEPTION
          'MIGRATION_0013_ARRANGEMENT_A_PREREQUISITE_FAILED: internal role "%" must have NOLOGIN (rolcanlogin=true). Trusted bootstrap must correct role attributes before Migration 0013 can run as non-superuser "%".',
          v_role_name, v_owner;
      END IF;
    END LOOP;

    IF EXISTS (
      SELECT 1
      FROM pg_catalog.pg_auth_members am
      INNER JOIN pg_catalog.pg_roles r ON r.oid = am.roleid
      INNER JOIN pg_catalog.pg_roles m ON m.oid = am.member
      WHERE r.rolname = 'ipa_learner_reader'
        AND m.rolname = v_owner
    ) THEN
      RAISE EXCEPTION
        'MIGRATION_0013_ARRANGEMENT_A_PREREQUISITE_FAILED: migration owner "%" must not be a member of "ipa_learner_reader". Trusted bootstrap must revoke stale membership before Migration 0013 can proceed.',
        v_owner;
    END IF;

    FOREACH v_req_helper IN ARRAY ARRAY['ipa_lock_helper_owner', 'ipa_learner_view_owner'] LOOP
      SELECT
        EXISTS (
          SELECT 1
          FROM pg_catalog.pg_auth_members am
          INNER JOIN pg_catalog.pg_roles r ON r.oid = am.roleid
          INNER JOIN pg_catalog.pg_roles m ON m.oid = am.member
          WHERE r.rolname = v_req_helper
            AND m.rolname = v_owner
            AND am.inherit_option = false
            AND am.set_option = true
            AND am.admin_option = false
        ),
        EXISTS (
          SELECT 1
          FROM pg_catalog.pg_auth_members am
          INNER JOIN pg_catalog.pg_roles r ON r.oid = am.roleid
          INNER JOIN pg_catalog.pg_roles m ON m.oid = am.member
          WHERE r.rolname = v_req_helper
            AND m.rolname = v_owner
            AND (am.inherit_option <> false OR am.set_option <> true OR am.admin_option <> false)
        )
      INTO v_has_exact_membership, v_has_bad_membership;

      IF NOT v_has_exact_membership OR v_has_bad_membership THEN
        RAISE EXCEPTION
          'MIGRATION_0013_ARRANGEMENT_A_PREREQUISITE_FAILED: migration owner "%" requires membership in "%" with exact options (INHERIT FALSE, SET TRUE, ADMIN FALSE; exact=%, invalid_extra=%). Trusted bootstrap must provision helper-owner memberships before Migration 0013 can proceed.',
          v_owner, v_req_helper, v_has_exact_membership, v_has_bad_membership;
      END IF;
    END LOOP;
  END IF;
END
$$;

CREATE SCHEMA IF NOT EXISTS ipa_internal;

-- =============================================================================
-- 3. session_templates (ADR-01, ADR-07 D4, ADR-10 D1)
-- =============================================================================

CREATE TABLE public.session_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id uuid NOT NULL REFERENCES public.subjects (id) ON DELETE RESTRICT,
  curriculum_version_id uuid NOT NULL,
  sequence_id uuid NOT NULL REFERENCES public.sequences (id) ON DELETE RESTRICT,
  source_seance_id uuid,
  code text NOT NULL CHECK (
    length(code) BETWEEN 1 AND 40
    AND code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$'
  ),
  title text NOT NULL CHECK (length(trim(title)) > 0),
  description text,
  planned_minutes integer NOT NULL CHECK (planned_minutes BETWEEN 1 AND 600),
  delivery_type text NOT NULL CHECK (delivery_type IN ('theoretical', 'practical', 'mixed')),
  created_by uuid NOT NULL REFERENCES public.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT session_templates_id_subject_unique UNIQUE (id, subject_id),
  CONSTRAINT session_templates_id_subject_cv_unique UNIQUE (id, subject_id, curriculum_version_id),
  CONSTRAINT session_templates_cv_same_subject_fk
    FOREIGN KEY (curriculum_version_id, subject_id)
    REFERENCES public.curriculum_versions (id, subject_id) ON DELETE RESTRICT,
  CONSTRAINT session_templates_source_seance_same_sequence_fk
    FOREIGN KEY (source_seance_id, sequence_id)
    REFERENCES public.seances (id, sequence_id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX session_templates_version_code_uidx
  ON public.session_templates (curriculum_version_id, upper(code));

CREATE INDEX session_templates_subject_cv_idx
  ON public.session_templates (subject_id, curriculum_version_id);

CREATE INDEX session_templates_sequence_idx
  ON public.session_templates (sequence_id);

-- =============================================================================
-- 4. ai_runs additive session_template_id & updated lifecycle trigger (ADR-07 D4)
-- =============================================================================

ALTER TABLE public.ai_runs
  ADD COLUMN session_template_id uuid;

ALTER TABLE public.ai_runs
  ADD CONSTRAINT ai_runs_id_session_template_unique
    UNIQUE (id, session_template_id),
  ADD CONSTRAINT ai_runs_session_template_hierarchy_fk
    FOREIGN KEY (session_template_id, subject_id, curriculum_version_id)
    REFERENCES public.session_templates (id, subject_id, curriculum_version_id)
    ON DELETE RESTRICT,
  ADD CONSTRAINT ai_runs_workflow_session_template_coupling_chk
    CHECK (
      (
        workflow = 'pedagogical_plan_generation'
        AND session_template_id IS NOT NULL
        AND curriculum_version_id IS NOT NULL
      )
      OR (
        workflow IN ('source_grounding_check', 'source_index_rebuild')
        AND session_template_id IS NULL
      )
    );

CREATE UNIQUE INDEX ai_runs_one_active_plan_run_per_template_uidx
  ON public.ai_runs (session_template_id)
  WHERE workflow = 'pedagogical_plan_generation'
    AND status IN ('queued', 'running')
    AND session_template_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.enforce_ai_run_lifecycle() RETURNS trigger AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.workflow IS DISTINCT FROM OLD.workflow
     OR NEW.subject_id IS DISTINCT FROM OLD.subject_id
     OR NEW.curriculum_version_id IS DISTINCT FROM OLD.curriculum_version_id
     OR NEW.session_template_id IS DISTINCT FROM OLD.session_template_id
     OR NEW.requested_by IS DISTINCT FROM OLD.requested_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'ai_runs identity columns are immutable';
  END IF;

  IF OLD.status IN ('succeeded', 'needs_review') THEN
    RAISE EXCEPTION 'ai_runs terminal state (%) is immutable', OLD.status;
  END IF;

  IF OLD.status = 'failed' THEN
    IF NOT (NEW.status = 'queued' AND NEW.retry_epoch = OLD.retry_epoch + 1) THEN
      RAISE EXCEPTION 'failed ai_runs may only transition to queued with retry_epoch incremented by 1';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.retry_epoch <> OLD.retry_epoch THEN
    RAISE EXCEPTION 'retry_epoch may only increment when manually retrying a failed run';
  END IF;

  IF OLD.status = 'queued' AND NEW.status NOT IN ('queued', 'running', 'failed') THEN
    RAISE EXCEPTION 'invalid ai_runs transition from queued to %', NEW.status;
  END IF;

  IF OLD.status = 'running' AND NEW.status NOT IN ('running', 'queued', 'succeeded', 'needs_review', 'failed') THEN
    RAISE EXCEPTION 'invalid ai_runs transition from running to %', NEW.status;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp;

-- =============================================================================
-- 5. C2 Conflict 1 — ipa_internal SECURITY DEFINER Lock Helpers
-- =============================================================================

CREATE FUNCTION ipa_internal.assert_curriculum_version_approved_for_share(
  p_curriculum_version_id uuid
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_status text;
BEGIN
  IF pg_catalog.pg_trigger_depth() < 1 THEN
    RAISE EXCEPTION 'TRIGGER_CONTEXT_REQUIRED: assert_curriculum_version_approved_for_share may only run inside a trigger'
      USING ERRCODE = 'IP501';
  END IF;

  IF p_curriculum_version_id IS NULL THEN
    RAISE EXCEPTION 'CURRICULUM_NOT_APPROVED: curriculum_version_id is NULL'
      USING ERRCODE = 'IP505';
  END IF;

  SELECT cv.status
  INTO v_status
  FROM public.curriculum_versions cv
  WHERE cv.id = p_curriculum_version_id
  FOR SHARE;

  IF NOT FOUND OR v_status <> 'approved' THEN
    RAISE EXCEPTION 'CURRICULUM_NOT_APPROVED: curriculum_version % is not approved (status=%)',
      p_curriculum_version_id, coalesce(v_status, 'missing')
      USING ERRCODE = 'IP505';
  END IF;
END;
$$;

CREATE FUNCTION ipa_internal.lock_and_verify_plan_stage5_context(
  p_job_id uuid,
  p_run_id uuid,
  p_retry_epoch integer,
  p_lease_token uuid,
  p_cited_amendment_ids uuid[]
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_job record;
  v_run record;
  v_cp1 jsonb;
  v_subject_id uuid;
  v_cv_id uuid;
  v_template_id uuid;
  v_requested_by uuid;
  v_subject_owner uuid;
  v_cv_status text;
  v_template record;
  v_scoped_ids uuid[];
  v_all_amendment_ids uuid[];
  v_cited_id uuid;
  v_amendment_id uuid;
  v_amendment record;
  v_compat_id uuid;
  v_compat record;
  v_compat_ids uuid[];
  v_include_enrichment boolean;
  v_has_active_compat boolean;
BEGIN
  -- Pre-domain-lock validation (IP501)
  IF p_job_id IS NULL
     OR p_run_id IS NULL
     OR p_retry_epoch IS NULL
     OR p_retry_epoch < 1
     OR p_lease_token IS NULL THEN
    RAISE EXCEPTION 'STAGE5_INVALID_PARAMS: job/run/epoch/lease parameters are required'
      USING ERRCODE = 'IP501';
  END IF;

  -- Verify active fenced job lease (IP502 = Category A lease_lost; zero domain locks held)
  SELECT j.id, j.run_id, j.retry_epoch, j.job_type, j.status, j.lease_token, j.lease_expires_at
  INTO v_job
  FROM public.background_jobs j
  WHERE j.id = p_job_id;

  IF NOT FOUND
     OR v_job.status <> 'running'
     OR v_job.lease_token IS DISTINCT FROM p_lease_token
     OR v_job.lease_expires_at IS NULL
     OR v_job.lease_expires_at <= pg_catalog.clock_timestamp() THEN
    RAISE EXCEPTION 'STAGE5_LEASE_LOST: active worker lease not held for job %', p_job_id
      USING ERRCODE = 'IP502';
  END IF;

  -- Verify job-to-run and epoch linkage (IP503)
  IF v_job.run_id IS DISTINCT FROM p_run_id
     OR v_job.retry_epoch IS DISTINCT FROM p_retry_epoch THEN
    RAISE EXCEPTION 'STAGE5_RUN_EPOCH_MISMATCH: job % does not match run % epoch %',
      p_job_id, p_run_id, p_retry_epoch
      USING ERRCODE = 'IP503';
  END IF;

  SELECT
    r.id,
    r.workflow,
    r.subject_id,
    r.curriculum_version_id,
    r.session_template_id,
    r.requested_by,
    r.status,
    r.retry_epoch,
    r.input_refs_json
  INTO v_run
  FROM public.ai_runs r
  WHERE r.id = p_run_id;

  IF NOT FOUND
     OR v_run.workflow <> 'pedagogical_plan_generation'
     OR v_run.status <> 'running'
     OR v_run.retry_epoch IS DISTINCT FROM p_retry_epoch THEN
    RAISE EXCEPTION 'STAGE5_RUN_STATE_MISMATCH: run % is not running in epoch %',
      p_run_id, p_retry_epoch
      USING ERRCODE = 'IP503';
  END IF;

  -- Verify run metadata integrity (IP507)
  IF v_run.subject_id IS NULL
     OR v_run.curriculum_version_id IS NULL
     OR v_run.session_template_id IS NULL
     OR v_run.requested_by IS NULL THEN
    RAISE EXCEPTION 'STAGE5_RUN_INTEGRITY_FAILED: run % missing required domain bindings', p_run_id
      USING ERRCODE = 'IP507';
  END IF;

  -- Load immutable Checkpoint #1 (IP504)
  SELECT c.state_json
  INTO v_cp1
  FROM public.ai_run_checkpoints c
  WHERE c.run_id = p_run_id
    AND c.retry_epoch = p_retry_epoch
    AND c.checkpoint_key = 'context_snapshot_assembled';

  IF NOT FOUND OR v_cp1 IS NULL OR pg_catalog.jsonb_typeof(v_cp1) <> 'object' THEN
    RAISE EXCEPTION 'STAGE5_SNAPSHOT_MISSING: context_snapshot_assembled checkpoint missing for run % epoch %',
      p_run_id, p_retry_epoch
      USING ERRCODE = 'IP504';
  END IF;

  -- Cross-check CP #1 domain bindings against fenced ai_runs (IP507)
  IF (v_cp1 ->> 'subjectId') IS DISTINCT FROM v_run.subject_id::text
     OR (v_cp1 ->> 'curriculumVersionId') IS DISTINCT FROM v_run.curriculum_version_id::text
     OR (v_cp1 ->> 'sessionTemplateId') IS DISTINCT FROM v_run.session_template_id::text THEN
    RAISE EXCEPTION 'STAGE5_SNAPSHOT_BINDING_MISMATCH: Checkpoint #1 bindings do not match ai_runs %', p_run_id
      USING ERRCODE = 'IP507';
  END IF;

  v_subject_id := v_run.subject_id;
  v_cv_id := v_run.curriculum_version_id;
  v_template_id := v_run.session_template_id;
  v_requested_by := v_run.requested_by;
  v_include_enrichment := coalesce((v_cp1 ->> 'includeEnrichment')::boolean, false);

  -- Derive complete amendment & compatibility sets strictly from Checkpoint #1 (IP504)
  SELECT coalesce(array_agg(DISTINCT elem::uuid ORDER BY elem::uuid), ARRAY[]::uuid[])
  INTO v_scoped_ids
  FROM pg_catalog.jsonb_array_elements_text(
    coalesce(v_cp1 #> '{enrichmentAuthorization,scopedAmendmentIds}', '[]'::jsonb)
  ) AS t(elem);

  -- Every cited amendment must belong to Checkpoint #1 scopedAmendmentIds (and enrichment must be enabled)
  IF p_cited_amendment_ids IS NOT NULL AND pg_catalog.array_length(p_cited_amendment_ids, 1) IS NOT NULL THEN
    IF NOT v_include_enrichment THEN
      RAISE EXCEPTION 'STAGE5_ENRICHMENT_EXCLUDED: cited amendments present while includeEnrichment=false'
        USING ERRCODE = 'IP504';
    END IF;
    FOREACH v_cited_id IN ARRAY p_cited_amendment_ids LOOP
      IF v_cited_id IS NULL OR NOT (v_cited_id = ANY(v_scoped_ids)) THEN
        RAISE EXCEPTION 'STAGE5_UNCOPED_AMENDMENT: cited amendment % absent from Checkpoint #1 scopedAmendmentIds',
          v_cited_id
          USING ERRCODE = 'IP504';
      END IF;
    END LOOP;
  END IF;

  -- Build sorted deduplicated union of scopedAmendmentIds and retrievedChunks amendmentIds
  SELECT coalesce(array_agg(DISTINCT aid ORDER BY aid), ARRAY[]::uuid[])
  INTO v_all_amendment_ids
  FROM (
    SELECT unnest(v_scoped_ids) AS aid
    UNION
    SELECT (chunk ->> 'amendmentId')::uuid AS aid
    FROM pg_catalog.jsonb_array_elements(coalesce(v_cp1 -> 'retrievedChunks', '[]'::jsonb)) AS chunk
    WHERE (chunk ->> 'amendmentId') IS NOT NULL
  ) AS all_ids;

  -- Every retrieved enrichment chunk's amendmentId must be in scopedAmendmentIds
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.jsonb_array_elements(coalesce(v_cp1 -> 'retrievedChunks', '[]'::jsonb)) AS chunk
    WHERE (chunk ->> 'amendmentId') IS NOT NULL
      AND NOT (((chunk ->> 'amendmentId')::uuid) = ANY(v_scoped_ids))
  ) THEN
    RAISE EXCEPTION 'STAGE5_SNAPSHOT_ENRICHMENT_MISMATCH: retrieved chunk amendmentId missing from scopedAmendmentIds'
      USING ERRCODE = 'IP504';
  END IF;

  SELECT coalesce(array_agg(DISTINCT (binding ->> 'compatibilityId')::uuid ORDER BY (binding ->> 'compatibilityId')::uuid), ARRAY[]::uuid[])
  INTO v_compat_ids
  FROM pg_catalog.jsonb_array_elements(
    coalesce(v_cp1 #> '{enrichmentAuthorization,compatibilityBindings}', '[]'::jsonb)
  ) AS binding
  WHERE (binding ->> 'compatibilityId') IS NOT NULL;

  -- =========================================================================
  -- Global ADR-05 §5 Ascending Domain Lock Order:
  --   subjects (FOR SHARE)
  --   -> curriculum_versions (FOR SHARE)
  --   -> instructor_amendments (FOR SHARE, ORDER BY id ASC)
  --   -> amendment_version_compatibilities (FOR SHARE, ORDER BY id ASC)
  --   -> session_templates (FOR UPDATE)
  -- =========================================================================

  -- 1. subjects (FOR SHARE)
  SELECT s.created_by
  INTO v_subject_owner
  FROM public.subjects s
  WHERE s.id = v_subject_id
  FOR SHARE;

  IF NOT FOUND OR v_subject_owner IS DISTINCT FROM v_requested_by THEN
    RAISE EXCEPTION 'STALE_AUTHORIZATION_CONTEXT: subject % ownership mismatch for actor %',
      v_subject_id, v_requested_by
      USING ERRCODE = 'IP506';
  END IF;

  -- 2. curriculum_versions (FOR SHARE)
  SELECT cv.status
  INTO v_cv_status
  FROM public.curriculum_versions cv
  WHERE cv.id = v_cv_id
    AND cv.subject_id = v_subject_id
  FOR SHARE;

  IF NOT FOUND OR v_cv_status <> 'approved' THEN
    RAISE EXCEPTION 'CURRICULUM_NOT_APPROVED: curriculum_version % is no longer approved (status=%)',
      v_cv_id, coalesce(v_cv_status, 'missing')
      USING ERRCODE = 'IP505';
  END IF;

  -- 3. instructor_amendments (FOR SHARE, ORDER BY id ASC)
  IF pg_catalog.array_length(v_all_amendment_ids, 1) IS NOT NULL THEN
    FOREACH v_amendment_id IN ARRAY v_all_amendment_ids LOOP
      SELECT ia.id, ia.subject_id, ia.pinned_curriculum_version_id, ia.lifecycle_status, ia.superseded_by_id
      INTO v_amendment
      FROM public.instructor_amendments ia
      WHERE ia.id = v_amendment_id
      FOR SHARE;

      IF NOT FOUND
         OR v_amendment.subject_id IS DISTINCT FROM v_subject_id
         OR v_amendment.lifecycle_status <> 'approved'
         OR v_amendment.superseded_by_id IS NOT NULL THEN
        RAISE EXCEPTION 'STALE_AUTHORIZATION_CONTEXT: amendment % is no longer active approved',
          v_amendment_id
          USING ERRCODE = 'IP506';
      END IF;
    END LOOP;
  END IF;

  -- 4. amendment_version_compatibilities (FOR SHARE, ORDER BY id ASC)
  IF pg_catalog.array_length(v_compat_ids, 1) IS NOT NULL THEN
    FOREACH v_compat_id IN ARRAY v_compat_ids LOOP
      SELECT avc.id, avc.subject_id, avc.amendment_id, avc.curriculum_version_id, avc.revoked_at
      INTO v_compat
      FROM public.amendment_version_compatibilities avc
      WHERE avc.id = v_compat_id
      FOR SHARE;

      IF NOT FOUND
         OR v_compat.subject_id IS DISTINCT FROM v_subject_id
         OR v_compat.curriculum_version_id IS DISTINCT FROM v_cv_id
         OR v_compat.revoked_at IS NOT NULL THEN
        RAISE EXCEPTION 'STALE_AUTHORIZATION_CONTEXT: compatibility binding % is revoked or invalid',
          v_compat_id
          USING ERRCODE = 'IP506';
      END IF;
    END LOOP;
  END IF;

  -- Verify every non-pinned amendment has an active locked compatibility binding for v_cv_id
  IF pg_catalog.array_length(v_all_amendment_ids, 1) IS NOT NULL THEN
    FOREACH v_amendment_id IN ARRAY v_all_amendment_ids LOOP
      SELECT ia.pinned_curriculum_version_id
      INTO v_amendment
      FROM public.instructor_amendments ia
      WHERE ia.id = v_amendment_id;

      IF v_amendment.pinned_curriculum_version_id IS DISTINCT FROM v_cv_id THEN
        SELECT EXISTS (
          SELECT 1
          FROM public.amendment_version_compatibilities avc
          WHERE avc.amendment_id = v_amendment_id
            AND avc.curriculum_version_id = v_cv_id
            AND avc.subject_id = v_subject_id
            AND avc.revoked_at IS NULL
            AND avc.id = ANY(v_compat_ids)
        ) INTO v_has_active_compat;

        IF NOT v_has_active_compat THEN
          RAISE EXCEPTION 'STALE_AUTHORIZATION_CONTEXT: non-pinned amendment % lacks active compatibility for version %',
            v_amendment_id, v_cv_id
            USING ERRCODE = 'IP506';
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- 5. session_templates (FOR UPDATE)
  SELECT st.id, st.subject_id, st.curriculum_version_id
  INTO v_template
  FROM public.session_templates st
  WHERE st.id = v_template_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_template.subject_id IS DISTINCT FROM v_subject_id
     OR v_template.curriculum_version_id IS DISTINCT FROM v_cv_id THEN
    RAISE EXCEPTION 'CURRICULUM_NOT_APPROVED: session_template % hierarchy mismatch', v_template_id
      USING ERRCODE = 'IP505';
  END IF;
END;
$$;

-- =============================================================================
-- 6. session_templates integrity trigger (SECURITY INVOKER, delegates FOR SHARE)
-- =============================================================================

CREATE FUNCTION public.enforce_session_template_integrity() RETURNS trigger AS $$
DECLARE
  v_seq_cv_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'session_templates cannot be deleted; archive or retire versions instead';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.subject_id IS DISTINCT FROM OLD.subject_id
       OR NEW.curriculum_version_id IS DISTINCT FROM OLD.curriculum_version_id
       OR NEW.sequence_id IS DISTINCT FROM OLD.sequence_id
       OR NEW.source_seance_id IS DISTINCT FROM OLD.source_seance_id
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'session_templates pinning and identity columns are immutable';
    END IF;
  END IF;

  PERFORM ipa_internal.assert_curriculum_version_approved_for_share(NEW.curriculum_version_id);

  IF TG_OP = 'INSERT' THEN
    SELECT m.curriculum_version_id
    INTO v_seq_cv_id
    FROM public.sequences s
    INNER JOIN public.modules m ON m.id = s.module_id
    WHERE s.id = NEW.sequence_id;

    IF NOT FOUND OR v_seq_cv_id IS DISTINCT FROM NEW.curriculum_version_id THEN
      RAISE EXCEPTION 'session_templates sequence_id does not belong to pinned curriculum_version_id';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp;

CREATE TRIGGER session_templates_integrity
  BEFORE INSERT OR UPDATE OR DELETE ON public.session_templates
  FOR EACH ROW EXECUTE FUNCTION public.enforce_session_template_integrity();

-- =============================================================================
-- 7. session_template_versions (ADR-02, ADR-07 D3/D4, ADR-08)
-- =============================================================================

CREATE TABLE public.session_template_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_template_id uuid NOT NULL REFERENCES public.session_templates (id) ON DELETE RESTRICT,
  version_number integer NOT NULL CHECK (version_number > 0),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'in_review', 'approved', 'rejected', 'archived')),
  creation_mode text NOT NULL CHECK (creation_mode IN ('ai_assisted', 'manual')),
  parent_version_id uuid,
  superseded_by_id uuid,
  ai_run_id uuid,
  ai_run_retry_epoch integer CHECK (ai_run_retry_epoch IS NULL OR ai_run_retry_epoch >= 1),
  revision_id uuid NOT NULL DEFAULT gen_random_uuid(),
  validated_revision_id uuid,
  content_json jsonb NOT NULL,
  validation_report_json jsonb NOT NULL,
  has_formateur_edits boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL REFERENCES public.users (id),
  approved_by uuid REFERENCES public.users (id),
  approved_at timestamptz,
  approval_note text CHECK (approval_note IS NULL OR length(trim(approval_note)) <= 2000),
  acknowledged_warnings_json jsonb,
  rejected_by uuid REFERENCES public.users (id),
  rejected_at timestamptz,
  rejection_reason text CHECK (
    rejection_reason IS NULL OR length(trim(rejection_reason)) BETWEEN 1 AND 2000
  ),
  archived_by uuid REFERENCES public.users (id),
  archived_at timestamptz,
  archive_note text CHECK (archive_note IS NULL OR length(trim(archive_note)) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT session_template_versions_template_version_uidx
    UNIQUE (session_template_id, version_number),
  CONSTRAINT session_template_versions_id_template_unique
    UNIQUE (id, session_template_id),
  CONSTRAINT session_template_versions_parent_same_template_fk
    FOREIGN KEY (parent_version_id, session_template_id)
    REFERENCES public.session_template_versions (id, session_template_id)
    ON DELETE RESTRICT NOT DEFERRABLE,
  CONSTRAINT session_template_versions_parent_not_self_chk
    CHECK (parent_version_id IS NULL OR parent_version_id <> id),
  CONSTRAINT session_template_versions_superseded_same_template_fk
    FOREIGN KEY (superseded_by_id, session_template_id)
    REFERENCES public.session_template_versions (id, session_template_id)
    ON DELETE RESTRICT,
  CONSTRAINT session_template_versions_superseded_not_self_chk
    CHECK (superseded_by_id IS NULL OR superseded_by_id <> id),
  CONSTRAINT session_template_versions_ai_run_same_template_fk
    FOREIGN KEY (ai_run_id, session_template_id)
    REFERENCES public.ai_runs (id, session_template_id)
    ON DELETE RESTRICT,
  CONSTRAINT session_template_versions_creation_mode_xor_chk
    CHECK (
      (creation_mode = 'manual' AND ai_run_id IS NULL AND ai_run_retry_epoch IS NULL)
      OR (creation_mode = 'ai_assisted' AND ai_run_id IS NOT NULL AND ai_run_retry_epoch IS NOT NULL)
    ),
  CONSTRAINT session_template_versions_terminal_metadata_chk
    CHECK (
      (
        status IN ('draft', 'in_review')
        AND approved_by IS NULL AND approved_at IS NULL AND approval_note IS NULL AND acknowledged_warnings_json IS NULL
        AND rejected_by IS NULL AND rejected_at IS NULL AND rejection_reason IS NULL
        AND archived_by IS NULL AND archived_at IS NULL AND archive_note IS NULL
        AND superseded_by_id IS NULL
      )
      OR (
        status = 'approved'
        AND approved_by IS NOT NULL AND approved_at IS NOT NULL AND acknowledged_warnings_json IS NOT NULL
        AND rejected_by IS NULL AND rejected_at IS NULL AND rejection_reason IS NULL
        AND archived_by IS NULL AND archived_at IS NULL AND archive_note IS NULL
      )
      OR (
        status = 'rejected'
        AND rejected_by IS NOT NULL AND rejected_at IS NOT NULL AND rejection_reason IS NOT NULL
        AND approved_by IS NULL AND approved_at IS NULL AND approval_note IS NULL AND acknowledged_warnings_json IS NULL
        AND archived_by IS NULL AND archived_at IS NULL AND archive_note IS NULL
        AND superseded_by_id IS NULL
      )
      OR (
        status = 'archived'
        AND archived_by IS NOT NULL AND archived_at IS NOT NULL
        AND approved_by IS NULL AND approved_at IS NULL AND approval_note IS NULL AND acknowledged_warnings_json IS NULL
        AND rejected_by IS NULL AND rejected_at IS NULL AND rejection_reason IS NULL
        AND superseded_by_id IS NULL
      )
    )
);

CREATE UNIQUE INDEX session_template_versions_one_current_approved_uidx
  ON public.session_template_versions (session_template_id)
  WHERE status = 'approved' AND superseded_by_id IS NULL;

CREATE UNIQUE INDEX session_template_versions_ai_run_epoch_uidx
  ON public.session_template_versions (ai_run_id, ai_run_retry_epoch)
  WHERE ai_run_id IS NOT NULL;

CREATE INDEX session_template_versions_template_status_idx
  ON public.session_template_versions (session_template_id, status, version_number DESC);

CREATE FUNCTION public.enforce_session_template_version_lifecycle() RETURNS trigger AS $$
DECLARE
  v_cv_id uuid;
  v_op text := coalesce(nullif(pg_catalog.current_setting('ipa.plan_version_op', true), ''), '');
  v_blocking_text text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'session_template_versions rows cannot be deleted';
  END IF;

  SELECT st.curriculum_version_id
  INTO v_cv_id
  FROM public.session_templates st
  WHERE st.id = NEW.session_template_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'session_template_versions references nonexistent session_template %', NEW.session_template_id;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.superseded_by_id IS NOT NULL THEN
      RAISE EXCEPTION 'new session_template_versions must start in draft status without superseded_by_id';
    END IF;

    IF NEW.validated_revision_id IS DISTINCT FROM NEW.revision_id THEN
      RAISE EXCEPTION 'new session_template_versions must bind validated_revision_id to revision_id';
    END IF;

    IF pg_catalog.jsonb_typeof(NEW.content_json) <> 'object'
       OR pg_catalog.jsonb_typeof(NEW.validation_report_json) <> 'object'
       OR (NEW.validation_report_json ->> 'reportSchemaVersion') IS DISTINCT FROM '1.0'
       OR (NEW.validation_report_json ->> 'revisionId') IS DISTINCT FROM NEW.revision_id::text THEN
      RAISE EXCEPTION 'new session_template_versions must carry a valid revision-bound v1.0 validation report';
    END IF;

    -- Dag acyclicity proof: parent must already exist in the same template before row insert.
    IF NEW.parent_version_id IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.session_template_versions p
        WHERE p.id = NEW.parent_version_id
          AND p.session_template_id = NEW.session_template_id
      ) THEN
        RAISE EXCEPTION 'parent_version_id % must already exist on session_template % before insert',
          NEW.parent_version_id, NEW.session_template_id;
      END IF;
    END IF;

    PERFORM ipa_internal.assert_curriculum_version_approved_for_share(v_cv_id);
    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE': freeze immutable identity & provenance columns
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.session_template_id IS DISTINCT FROM OLD.session_template_id
     OR NEW.version_number IS DISTINCT FROM OLD.version_number
     OR NEW.creation_mode IS DISTINCT FROM OLD.creation_mode
     OR NEW.parent_version_id IS DISTINCT FROM OLD.parent_version_id
     OR NEW.ai_run_id IS DISTINCT FROM OLD.ai_run_id
     OR NEW.ai_run_retry_epoch IS DISTINCT FROM OLD.ai_run_retry_epoch
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'session_template_versions identity and provenance columns are immutable';
  END IF;

  -- Terminal rejected/archived states are permanently immutable
  IF OLD.status IN ('rejected', 'archived') THEN
    RAISE EXCEPTION 'session_template_versions terminal state (%) is permanently immutable', OLD.status;
  END IF;

  -- Approved versions: allow strictly one-time superseded_by_id linking
  IF OLD.status = 'approved' THEN
    IF NEW.status <> 'approved'
       OR OLD.superseded_by_id IS NOT NULL
       OR NEW.superseded_by_id IS NULL
       OR NEW.superseded_by_id = OLD.id
       OR NEW.revision_id IS DISTINCT FROM OLD.revision_id
       OR NEW.validated_revision_id IS DISTINCT FROM OLD.validated_revision_id
       OR NEW.content_json IS DISTINCT FROM OLD.content_json
       OR NEW.validation_report_json IS DISTINCT FROM OLD.validation_report_json
       OR NEW.has_formateur_edits IS DISTINCT FROM OLD.has_formateur_edits
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
       OR NEW.approval_note IS DISTINCT FROM OLD.approval_note
       OR NEW.acknowledged_warnings_json IS DISTINCT FROM OLD.acknowledged_warnings_json THEN
      RAISE EXCEPTION 'approved session_template_versions may only record a one-time superseded_by_id link';
    END IF;
    RETURN NEW;
  END IF;

  -- Retirement to rejected/archived (allowed even after curriculum supersession; zero content mutation)
  IF NEW.status IN ('rejected', 'archived') THEN
    IF NEW.revision_id IS DISTINCT FROM OLD.revision_id
       OR NEW.validated_revision_id IS DISTINCT FROM OLD.validated_revision_id
       OR NEW.content_json IS DISTINCT FROM OLD.content_json
       OR NEW.validation_report_json IS DISTINCT FROM OLD.validation_report_json
       OR NEW.has_formateur_edits IS DISTINCT FROM OLD.has_formateur_edits THEN
      RAISE EXCEPTION 'retiring a plan version as % cannot modify content or validation fields', NEW.status;
    END IF;
    RETURN NEW;
  END IF;

  -- All remaining transitions require the pinned curriculum_version to be currently approved
  PERFORM ipa_internal.assert_curriculum_version_approved_for_share(v_cv_id);

  -- in_review transitions
  IF OLD.status = 'in_review' THEN
    IF NEW.status = 'in_review' THEN
      IF v_op <> 'revalidate' THEN
        RAISE EXCEPTION 'in_review content is frozen; updates require revalidate operation';
      END IF;
      IF NEW.content_json IS DISTINCT FROM OLD.content_json
         OR NEW.has_formateur_edits IS DISTINCT FROM OLD.has_formateur_edits
         OR NEW.revision_id IS NOT DISTINCT FROM OLD.revision_id
         OR NEW.validated_revision_id IS DISTINCT FROM NEW.revision_id
         OR pg_catalog.jsonb_typeof(NEW.validation_report_json) <> 'object'
         OR (NEW.validation_report_json ->> 'reportSchemaVersion') IS DISTINCT FROM '1.0'
         OR (NEW.validation_report_json ->> 'revisionId') IS DISTINCT FROM NEW.revision_id::text THEN
        RAISE EXCEPTION 'invalid in_review revalidate update';
      END IF;
      RETURN NEW;
    ELSIF NEW.status = 'approved' THEN
      -- handled by shared approval guard below
      NULL;
    ELSE
      RAISE EXCEPTION 'invalid session_template_versions transition from in_review to %', NEW.status;
    END IF;
  END IF;

  -- draft transitions
  IF OLD.status = 'draft' THEN
    IF NEW.status = 'draft' THEN
      IF NEW.revision_id IS NOT DISTINCT FROM OLD.revision_id
         OR NEW.validated_revision_id IS DISTINCT FROM NEW.revision_id
         OR pg_catalog.jsonb_typeof(NEW.content_json) <> 'object'
         OR pg_catalog.jsonb_typeof(NEW.validation_report_json) <> 'object'
         OR (NEW.validation_report_json ->> 'reportSchemaVersion') IS DISTINCT FROM '1.0'
         OR (NEW.validation_report_json ->> 'revisionId') IS DISTINCT FROM NEW.revision_id::text THEN
        RAISE EXCEPTION 'draft updates must rotate revision_id and bind a valid v1.0 validation report';
      END IF;
      IF v_op = 'revalidate'
         AND (NEW.content_json IS DISTINCT FROM OLD.content_json
              OR NEW.has_formateur_edits IS DISTINCT FROM OLD.has_formateur_edits) THEN
        RAISE EXCEPTION 'revalidate cannot mutate draft content_json or has_formateur_edits';
      END IF;
      RETURN NEW;
    ELSIF NEW.status = 'in_review' THEN
      IF NEW.content_json IS DISTINCT FROM OLD.content_json
         OR NEW.has_formateur_edits IS DISTINCT FROM OLD.has_formateur_edits
         OR NEW.revision_id IS DISTINCT FROM OLD.revision_id
         OR NEW.validated_revision_id IS DISTINCT FROM NEW.revision_id
         OR pg_catalog.jsonb_typeof(NEW.validation_report_json) <> 'object'
         OR (NEW.validation_report_json ->> 'reportSchemaVersion') IS DISTINCT FROM '1.0'
         OR (NEW.validation_report_json ->> 'revisionId') IS DISTINCT FROM NEW.revision_id::text
         OR (NEW.validation_report_json ->> 'canApprove') IS DISTINCT FROM 'true' THEN
        RAISE EXCEPTION 'draft -> in_review requires frozen content and a passing revision-bound validation report';
      END IF;
      v_blocking_text := NEW.validation_report_json ->> 'blockingCount';
      IF v_blocking_text IS NULL OR v_blocking_text !~ '^[0-9]+$' OR v_blocking_text::integer <> 0 THEN
        RAISE EXCEPTION 'draft -> in_review requires blockingCount = 0';
      END IF;
      RETURN NEW;
    ELSIF NEW.status = 'approved' THEN
      -- handled by shared approval guard below
      NULL;
    ELSE
      RAISE EXCEPTION 'invalid session_template_versions transition from draft to %', NEW.status;
    END IF;
  END IF;

  -- Shared approval guard (draft -> approved or in_review -> approved)
  IF NEW.status = 'approved' THEN
    IF NEW.content_json IS DISTINCT FROM OLD.content_json
       OR NEW.has_formateur_edits IS DISTINCT FROM OLD.has_formateur_edits
       OR NEW.revision_id IS DISTINCT FROM OLD.revision_id
       OR NEW.validated_revision_id IS DISTINCT FROM NEW.revision_id
       OR NEW.superseded_by_id IS NOT NULL THEN
      RAISE EXCEPTION 'plan approval requires frozen content, matching revision/validation binding, and NULL superseded_by_id';
    END IF;

    IF pg_catalog.jsonb_typeof(NEW.validation_report_json) <> 'object'
       OR (NEW.validation_report_json ->> 'reportSchemaVersion') IS DISTINCT FROM '1.0'
       OR (NEW.validation_report_json ->> 'revisionId') IS DISTINCT FROM NEW.revision_id::text
       OR (NEW.validation_report_json ->> 'canApprove') IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'plan approval requires a valid passing v1.0 validation report for the current revision';
    END IF;

    v_blocking_text := NEW.validation_report_json ->> 'blockingCount';
    IF v_blocking_text IS NULL OR v_blocking_text !~ '^[0-9]+$' OR v_blocking_text::integer <> 0 THEN
      RAISE EXCEPTION 'plan approval requires blockingCount = 0';
    END IF;

    IF pg_catalog.jsonb_typeof(NEW.acknowledged_warnings_json) <> 'object'
       OR (NEW.acknowledged_warnings_json ->> 'revisionId') IS DISTINCT FROM NEW.revision_id::text
       OR (NEW.acknowledged_warnings_json ->> 'acknowledgedBy') IS DISTINCT FROM NEW.approved_by::text
       OR pg_catalog.jsonb_typeof(NEW.acknowledged_warnings_json -> 'acknowledgedWarningCodes') <> 'array'
       OR pg_catalog.jsonb_typeof(NEW.acknowledged_warnings_json -> 'acknowledgedFindings') <> 'array' THEN
      RAISE EXCEPTION 'plan approval requires a valid revision-bound acknowledged_warnings_json envelope';
    END IF;

    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'unhandled session_template_versions transition (% -> %)', OLD.status, NEW.status;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp;

CREATE TRIGGER session_template_versions_lifecycle
  BEFORE INSERT OR UPDATE OR DELETE ON public.session_template_versions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_session_template_version_lifecycle();

CREATE FUNCTION public.verify_session_template_version_superseding() RETURNS trigger AS $$
DECLARE
  v_target record;
BEGIN
  IF NEW.superseded_by_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT id, session_template_id, status, superseded_by_id
  INTO v_target
  FROM public.session_template_versions
  WHERE id = NEW.superseded_by_id;

  IF NOT FOUND
     OR v_target.session_template_id IS DISTINCT FROM NEW.session_template_id
     OR v_target.status <> 'approved'
     OR v_target.superseded_by_id IS NOT NULL THEN
    RAISE EXCEPTION 'superseded_by_id must reference the active approved version of the same session_template';
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp;

CREATE CONSTRAINT TRIGGER session_template_versions_superseding_check
  AFTER UPDATE OF superseded_by_id ON public.session_template_versions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.verify_session_template_version_superseding();

-- =============================================================================
-- 8. Ticket 05 curriculum_re_review_flags additive session_template support
--    (preserves re_review_flags_amendment_same_subject_fk 100% untouched)
-- =============================================================================

ALTER TABLE public.curriculum_re_review_flags
  ADD COLUMN session_template_id uuid;

ALTER TABLE public.curriculum_re_review_flags
  ADD CONSTRAINT re_review_flags_session_template_same_subject_fk
    FOREIGN KEY (session_template_id, subject_id)
    REFERENCES public.session_templates (id, subject_id) ON DELETE RESTRICT;

ALTER TABLE public.curriculum_re_review_flags
  DROP CONSTRAINT curriculum_re_review_flags_target_type_check,
  DROP CONSTRAINT curriculum_re_review_flags_resolution_trigger_check,
  DROP CONSTRAINT re_review_flags_target_id_shape,
  DROP CONSTRAINT re_review_flags_resolution_separation_check;

ALTER TABLE public.curriculum_re_review_flags
  ADD CONSTRAINT curriculum_re_review_flags_target_type_check
    CHECK (target_type IN ('module', 'sequence', 'seance', 'amendment', 'session_template')),
  ADD CONSTRAINT curriculum_re_review_flags_resolution_trigger_check
    CHECK (resolution_trigger IN (
      'structural_acknowledged',
      'compatibility_confirmed',
      'superseded_by_amendment',
      'template_re_review_acknowledged'
    )),
  ADD CONSTRAINT re_review_flags_target_id_shape
    CHECK (
      (target_type = 'amendment' AND target_id IS NOT NULL AND session_template_id IS NULL)
      OR (target_type IN ('module', 'sequence', 'seance') AND target_id IS NULL AND session_template_id IS NULL)
      OR (target_type = 'session_template' AND target_id IS NULL AND session_template_id IS NOT NULL)
    ),
  ADD CONSTRAINT re_review_flags_resolution_separation_check
    CHECK (
      status = 'pending_re_review'
      OR (
        target_type = 'amendment'
        AND resolution_trigger IN ('compatibility_confirmed', 'superseded_by_amendment')
        AND resolution_ref_id IS NOT NULL
      )
      OR (
        target_type IN ('module', 'sequence', 'seance')
        AND resolution_trigger = 'structural_acknowledged'
        AND resolution_ref_id IS NULL
        AND resolution_note IS NOT NULL
        AND length(trim(resolution_note)) > 0
      )
      OR (
        target_type = 'session_template'
        AND resolution_trigger = 'template_re_review_acknowledged'
        AND resolution_ref_id IS NULL
        AND resolution_note IS NOT NULL
        AND length(trim(resolution_note)) > 0
      )
    );

CREATE INDEX curriculum_re_review_flags_session_template_idx
  ON public.curriculum_re_review_flags (session_template_id)
  WHERE session_template_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.enforce_re_review_flag_rules() RETURNS trigger AS $$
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
     OR NEW.session_template_id IS DISTINCT FROM OLD.session_template_id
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
$$ LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp;

-- =============================================================================
-- 9. ADR-09 Decision 3 + C2 Conflict 1 AI Provenance Immutability & Completeness
-- =============================================================================

CREATE FUNCTION public.prevent_ai_run_outputs_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ai_run_outputs is append-only and permanently immutable';
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp;

CREATE TRIGGER ai_run_outputs_immutable
  BEFORE UPDATE OR DELETE ON public.ai_run_outputs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_ai_run_outputs_mutation();

CREATE FUNCTION public.prevent_ai_run_sources_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ai_run_sources is append-only and permanently immutable';
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp;

CREATE TRIGGER ai_run_sources_immutable
  BEFORE UPDATE OR DELETE ON public.ai_run_sources
  FOR EACH ROW EXECUTE FUNCTION public.prevent_ai_run_sources_mutation();

CREATE FUNCTION public.enforce_plan_run_source_snapshot_membership() RETURNS trigger AS $$
DECLARE
  v_workflow text;
  v_cp1 jsonb;
  v_matched boolean;
BEGIN
  SELECT r.workflow INTO v_workflow
  FROM public.ai_runs r
  WHERE r.id = NEW.run_id;

  IF v_workflow IS DISTINCT FROM 'pedagogical_plan_generation' THEN
    RETURN NEW;
  END IF;

  IF NEW.chunk_id IS NULL
     OR NEW.verification_scope IS DISTINCT FROM 'retrieved_chunk_membership'
     OR NEW.origin IS NULL THEN
    RAISE EXCEPTION 'PLAN_PROVENANCE_INVALID: pedagogical_plan_generation ai_run_sources must be retrieved_chunk_membership with chunk_id and origin'
      USING ERRCODE = 'IP504';
  END IF;

  SELECT c.state_json INTO v_cp1
  FROM public.ai_run_checkpoints c
  WHERE c.run_id = NEW.run_id
    AND c.retry_epoch = NEW.retry_epoch
    AND c.checkpoint_key = 'context_snapshot_assembled';

  IF NOT FOUND OR v_cp1 IS NULL THEN
    RAISE EXCEPTION 'PLAN_PROVENANCE_SNAPSHOT_MISSING: Checkpoint #1 missing for run % epoch %',
      NEW.run_id, NEW.retry_epoch
      USING ERRCODE = 'IP504';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.jsonb_array_elements(coalesce(v_cp1 -> 'retrievedChunks', '[]'::jsonb)) AS ch
    WHERE (ch ->> 'chunkId') = NEW.chunk_id::text
      AND (ch ->> 'origin') = NEW.origin
      AND (ch ->> 'contentSha256') IS NOT DISTINCT FROM NEW.chunk_content_sha256
      AND (ch ->> 'location') IS NOT DISTINCT FROM NEW.location
      AND (ch ->> 'documentCategory') IS NOT DISTINCT FROM NEW.document_category
      AND (
        (
          NEW.origin = 'official'
          AND NEW.document_version_id IS NOT NULL
          AND NEW.amendment_id IS NULL
          AND (ch ->> 'documentVersionId') = NEW.document_version_id::text
        )
        OR (
          NEW.origin = 'instructor_defined'
          AND NEW.document_version_id IS NULL
          AND NEW.amendment_id IS NOT NULL
          AND (ch ->> 'amendmentId') = NEW.amendment_id::text
          AND EXISTS (
            SELECT 1
            FROM pg_catalog.jsonb_array_elements_text(
              coalesce(v_cp1 #> '{enrichmentAuthorization,scopedAmendmentIds}', '[]'::jsonb)
            ) AS sa(id_text)
            WHERE sa.id_text = NEW.amendment_id::text
          )
        )
      )
  ) INTO v_matched;

  IF NOT v_matched THEN
    RAISE EXCEPTION 'PLAN_PROVENANCE_SNAPSHOT_MISMATCH: chunk % does not match Checkpoint #1 snapshot for run % epoch %',
      NEW.chunk_id, NEW.run_id, NEW.retry_epoch
      USING ERRCODE = 'IP504';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp;

CREATE TRIGGER plan_run_source_snapshot_membership
  BEFORE INSERT ON public.ai_run_sources
  FOR EACH ROW EXECUTE FUNCTION public.enforce_plan_run_source_snapshot_membership();

CREATE FUNCTION public.verify_plan_stage5_provenance_completeness() RETURNS trigger AS $$
DECLARE
  v_workflow text;
  v_raw_output jsonb;
  v_baseline_output jsonb;
  v_cp_model jsonb;
  v_cp_refs jsonb;
  v_raw_refs jsonb;
  v_verified_chunks jsonb;
  v_verified_baselines jsonb;
  v_sources_count integer;
  v_unmatched_count integer;
BEGIN
  IF NEW.output_key <> 'citation_provenance_map' THEN
    RETURN NULL;
  END IF;

  SELECT r.workflow INTO v_workflow
  FROM public.ai_runs r
  WHERE r.id = NEW.run_id;

  IF v_workflow IS DISTINCT FROM 'pedagogical_plan_generation' THEN
    RETURN NULL;
  END IF;

  -- Require all 3 ADR-09 Decision 2 epoch outputs
  SELECT o.payload_json INTO v_raw_output
  FROM public.ai_run_outputs o
  WHERE o.run_id = NEW.run_id AND o.retry_epoch = NEW.retry_epoch AND o.output_key = 'raw_plan_output';

  SELECT o.payload_json INTO v_baseline_output
  FROM public.ai_run_outputs o
  WHERE o.run_id = NEW.run_id AND o.retry_epoch = NEW.retry_epoch AND o.output_key = 'canonical_plan_baseline';

  IF v_raw_output IS NULL OR v_baseline_output IS NULL THEN
    RAISE EXCEPTION 'PLAN_PROVENANCE_INCOMPLETE: missing raw_plan_output or canonical_plan_baseline for run % epoch %',
      NEW.run_id, NEW.retry_epoch
      USING ERRCODE = 'IP504';
  END IF;

  -- Require Checkpoint model_output_validated (frozen path: state_json -> 'planOutput' -> 'source_references')
  SELECT c.state_json INTO v_cp_model
  FROM public.ai_run_checkpoints c
  WHERE c.run_id = NEW.run_id
    AND c.retry_epoch = NEW.retry_epoch
    AND c.checkpoint_key = 'model_output_validated';

  IF v_cp_model IS NULL OR pg_catalog.jsonb_typeof(v_cp_model -> 'planOutput') <> 'object' THEN
    RAISE EXCEPTION 'PLAN_PROVENANCE_CHECKPOINT_MISSING: model_output_validated missing for run % epoch %',
      NEW.run_id, NEW.retry_epoch
      USING ERRCODE = 'IP504';
  END IF;

  v_cp_refs := coalesce(v_cp_model #> '{planOutput,source_references}', '[]'::jsonb);
  v_raw_refs := coalesce(v_raw_output -> 'source_references', '[]'::jsonb);

  IF pg_catalog.jsonb_typeof(v_cp_refs) <> 'array'
     OR pg_catalog.jsonb_typeof(v_raw_refs) <> 'array'
     OR v_cp_refs IS DISTINCT FROM v_raw_refs THEN
    RAISE EXCEPTION 'PLAN_PROVENANCE_REFS_MISMATCH: model_output_validated and raw_plan_output source_references diverge'
      USING ERRCODE = 'IP504';
  END IF;

  v_verified_chunks := coalesce(NEW.payload_json -> 'verifiedChunkCitations', '[]'::jsonb);
  v_verified_baselines := coalesce(NEW.payload_json -> 'verifiedBaselineCitations', '[]'::jsonb);

  IF pg_catalog.jsonb_typeof(v_verified_chunks) <> 'array'
     OR pg_catalog.jsonb_typeof(v_verified_baselines) <> 'array' THEN
    RAISE EXCEPTION 'PLAN_PROVENANCE_MAP_MALFORMED: verifiedChunkCitations and verifiedBaselineCitations must be arrays'
      USING ERRCODE = 'IP504';
  END IF;

  -- Every retrieved_chunk ref in model_output_validated must appear in verifiedChunkCitations
  SELECT count(*) INTO v_unmatched_count
  FROM pg_catalog.jsonb_array_elements(v_cp_refs) AS ref_item
  WHERE (ref_item ->> 'ref_kind') = 'retrieved_chunk'
    AND NOT EXISTS (
      SELECT 1
      FROM pg_catalog.jsonb_array_elements(v_verified_chunks) AS vc
      WHERE (vc ->> 'citationId') = (ref_item ->> 'citation_id')
        AND (vc ->> 'chunkId') = (ref_item ->> 'chunk_id')
    );

  IF v_unmatched_count > 0 THEN
    RAISE EXCEPTION 'PLAN_PROVENANCE_MISSING_CHUNK_CITATION: % retrieved_chunk citation(s) missing from citation_provenance_map',
      v_unmatched_count
      USING ERRCODE = 'IP504';
  END IF;

  -- Every structured_baseline ref in model_output_validated must appear in verifiedBaselineCitations
  SELECT count(*) INTO v_unmatched_count
  FROM pg_catalog.jsonb_array_elements(v_cp_refs) AS ref_item
  WHERE (ref_item ->> 'ref_kind') = 'structured_baseline'
    AND NOT EXISTS (
      SELECT 1
      FROM pg_catalog.jsonb_array_elements(v_verified_baselines) AS vb
      WHERE (vb ->> 'citationId') = (ref_item ->> 'citation_id')
        AND (vb ->> 'baselineRef') = (ref_item ->> 'baseline_ref')
    );

  IF v_unmatched_count > 0 THEN
    RAISE EXCEPTION 'PLAN_PROVENANCE_MISSING_BASELINE_CITATION: % structured_baseline citation(s) missing from citation_provenance_map',
      v_unmatched_count
      USING ERRCODE = 'IP504';
  END IF;

  -- Every verifiedChunkCitations entry must map to a persisted, field-matching ai_run_sources row
  SELECT count(*) INTO v_unmatched_count
  FROM pg_catalog.jsonb_array_elements(v_verified_chunks) AS vc
  WHERE (vc ->> 'aiRunSourceId') IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM public.ai_run_sources ars
       WHERE ars.id::text = (vc ->> 'aiRunSourceId')
         AND ars.run_id = NEW.run_id
         AND ars.retry_epoch = NEW.retry_epoch
         AND ars.chunk_id::text = (vc ->> 'chunkId')
         AND ars.origin = (vc ->> 'origin')
         AND ars.document_category IS NOT DISTINCT FROM (vc ->> 'documentCategory')
         AND ars.document_version_id::text IS NOT DISTINCT FROM (vc ->> 'documentVersionId')
         AND ars.amendment_id::text IS NOT DISTINCT FROM (vc ->> 'amendmentId')
     );

  IF v_unmatched_count > 0 THEN
    RAISE EXCEPTION 'PLAN_PROVENANCE_DANGLING_SOURCE_REF: % verifiedChunkCitations entries do not match persisted ai_run_sources',
      v_unmatched_count
      USING ERRCODE = 'IP504';
  END IF;

  -- Every persisted ai_run_sources row for (run_id, retry_epoch) must be referenced (zero orphan rows)
  SELECT count(*) INTO v_sources_count
  FROM public.ai_run_sources ars
  WHERE ars.run_id = NEW.run_id
    AND ars.retry_epoch = NEW.retry_epoch;

  IF pg_catalog.jsonb_array_length(v_verified_chunks) = 0 AND v_sources_count > 0 THEN
    RAISE EXCEPTION 'PLAN_PROVENANCE_ORPHAN_SOURCES: % orphan ai_run_sources rows with empty verifiedChunkCitations',
      v_sources_count
      USING ERRCODE = 'IP504';
  END IF;

  SELECT count(*) INTO v_unmatched_count
  FROM public.ai_run_sources ars
  WHERE ars.run_id = NEW.run_id
    AND ars.retry_epoch = NEW.retry_epoch
    AND NOT EXISTS (
      SELECT 1
      FROM pg_catalog.jsonb_array_elements(v_verified_chunks) AS vc
      WHERE (vc ->> 'aiRunSourceId') = ars.id::text
    );

  IF v_unmatched_count > 0 THEN
    RAISE EXCEPTION 'PLAN_PROVENANCE_ORPHAN_SOURCES: % persisted ai_run_sources rows unreferenced by citation_provenance_map',
      v_unmatched_count
      USING ERRCODE = 'IP504';
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp;

CREATE CONSTRAINT TRIGGER plan_stage5_provenance_completeness
  AFTER INSERT ON public.ai_run_outputs
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.verify_plan_stage5_provenance_completeness();

-- =============================================================================
-- 10. C2 Conflict 2 (Option A1) — source_index_manifests DB Safeguards
--     (leaves 0012's source_index_manifests_activation_fence untouched)
-- =============================================================================

DO $$
DECLARE
  v_bad_rows bigint;
BEGIN
  SELECT count(*) INTO v_bad_rows
  FROM public.source_index_manifests
  WHERE status = 'indexed' AND active_generation <= 0;

  IF v_bad_rows > 0 THEN
    RAISE EXCEPTION 'MIGRATION_0013_ABORTED: % existing source_index_manifests rows violate status=''indexed'' => active_generation > 0',
      v_bad_rows;
  END IF;
END
$$;

ALTER TABLE public.source_index_manifests
  ADD CONSTRAINT source_index_manifests_indexed_requires_gen_chk
    CHECK (status <> 'indexed' OR active_generation > 0);

CREATE FUNCTION public.enforce_source_index_manifest_api_update() RETURNS trigger AS $$
BEGIN
  IF current_user = 'ipa_api' THEN
    IF NOT (
      OLD.status = 'indexed'
      AND NEW.status = 'reembed_required'
      AND OLD.active_generation > 0
    ) THEN
      RAISE EXCEPTION 'MANIFEST_API_UPDATE_FORBIDDEN: ipa_api may only transition indexed (active_generation > 0) -> reembed_required'
        USING ERRCODE = 'IP510';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp;

CREATE TRIGGER source_index_manifests_api_update_guard
  BEFORE UPDATE ON public.source_index_manifests
  FOR EACH ROW EXECUTE FUNCTION public.enforce_source_index_manifest_api_update();

-- =============================================================================
-- 11. C2 Conflict 1, 2, 3 — Complete 33-Table Deny-by-Default Privilege Matrix,
--     G1 Schema Policy, NULL-Safe Routine Hardening, pg_default_acl & Phase 1/2A/2B
-- =============================================================================

DO $$
DECLARE
  v_owner text := current_user;
  v_is_super boolean := false;
  v_db text := pg_catalog.current_database();
  v_tbl text;
  v_fn record;
  v_seq record;
  v_def_ns record;
  v_req_helper text;
  v_has_exact_membership boolean;
  v_has_bad_membership boolean;
  v_all_tables text[] := ARRAY[
    'users', 'roles', 'user_roles', 'subjects', 'audit_events',
    'source_documents', 'source_document_versions', 'curriculum_versions',
    'curriculum_version_sources', 'modules', 'sequences', 'seances',
    'competencies', 'evaluation_criteria', 'curriculum_source_links',
    'curriculum_issues', 'curriculum_corrections', 'instructor_amendments',
    'amendment_version_compatibilities', 'curriculum_re_review_flags',
    'ai_runtime_settings', 'ai_runs', 'ai_run_checkpoints', 'ai_run_events',
    'ai_run_sources', 'ai_run_outputs', 'background_jobs', 'job_outbox',
    'source_index_manifests', 'source_chunks', 'session_templates',
    'session_template_versions', 'schema_migrations'
  ];
BEGIN
  SELECT r.rolsuper INTO v_is_super
  FROM pg_catalog.pg_roles r
  WHERE r.rolname = v_owner;

  -- 11.1 Closed pg_auth_members allowlist (clean up 0012:69 ipa_learner_reader membership on owner)
  IF coalesce(v_is_super, false) THEN
    IF v_owner <> 'ipa_learner_reader' AND EXISTS (
      SELECT 1
      FROM pg_catalog.pg_auth_members am
      INNER JOIN pg_catalog.pg_roles r ON r.oid = am.roleid
      INNER JOIN pg_catalog.pg_roles m ON m.oid = am.member
      WHERE r.rolname = 'ipa_learner_reader' AND m.rolname = v_owner
    ) THEN
      EXECUTE pg_catalog.format('REVOKE ipa_learner_reader FROM %I', v_owner);
    END IF;
    FOREACH v_req_helper IN ARRAY ARRAY['ipa_lock_helper_owner', 'ipa_learner_view_owner'] LOOP
      IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_auth_members am
        INNER JOIN pg_catalog.pg_roles r ON r.oid = am.roleid
        INNER JOIN pg_catalog.pg_roles m ON m.oid = am.member
        WHERE r.rolname = v_req_helper AND m.rolname = v_owner
      ) THEN
        EXECUTE pg_catalog.format('REVOKE %I FROM %I', v_req_helper, v_owner);
      END IF;
      EXECUTE pg_catalog.format(
        'GRANT %I TO %I WITH INHERIT FALSE, SET TRUE, ADMIN FALSE',
        v_req_helper, v_owner
      );
    END LOOP;
  ELSE
    -- Non-superuser Arrangement A: zero membership DDL; re-verify closed membership prerequisites
    IF EXISTS (
      SELECT 1
      FROM pg_catalog.pg_auth_members am
      INNER JOIN pg_catalog.pg_roles r ON r.oid = am.roleid
      INNER JOIN pg_catalog.pg_roles m ON m.oid = am.member
      WHERE r.rolname = 'ipa_learner_reader'
        AND m.rolname = v_owner
    ) THEN
      RAISE EXCEPTION
        'MIGRATION_0013_ARRANGEMENT_A_PREREQUISITE_FAILED: migration owner "%" must not be a member of "ipa_learner_reader". Trusted bootstrap must revoke stale membership before Migration 0013 can proceed.',
        v_owner;
    END IF;

    FOREACH v_req_helper IN ARRAY ARRAY['ipa_lock_helper_owner', 'ipa_learner_view_owner'] LOOP
      SELECT
        EXISTS (
          SELECT 1
          FROM pg_catalog.pg_auth_members am
          INNER JOIN pg_catalog.pg_roles r ON r.oid = am.roleid
          INNER JOIN pg_catalog.pg_roles m ON m.oid = am.member
          WHERE r.rolname = v_req_helper
            AND m.rolname = v_owner
            AND am.inherit_option = false
            AND am.set_option = true
            AND am.admin_option = false
        ),
        EXISTS (
          SELECT 1
          FROM pg_catalog.pg_auth_members am
          INNER JOIN pg_catalog.pg_roles r ON r.oid = am.roleid
          INNER JOIN pg_catalog.pg_roles m ON m.oid = am.member
          WHERE r.rolname = v_req_helper
            AND m.rolname = v_owner
            AND (am.inherit_option <> false OR am.set_option <> true OR am.admin_option <> false)
        )
      INTO v_has_exact_membership, v_has_bad_membership;

      IF NOT v_has_exact_membership OR v_has_bad_membership THEN
        RAISE EXCEPTION
          'MIGRATION_0013_ARRANGEMENT_A_PREREQUISITE_FAILED: migration owner "%" requires membership in "%" with exact options (INHERIT FALSE, SET TRUE, ADMIN FALSE; exact=%, invalid_extra=%). Trusted bootstrap must provision helper-owner memberships before Migration 0013 can proceed.',
          v_owner, v_req_helper, v_has_exact_membership, v_has_bad_membership;
      END IF;
    END LOOP;
  END IF;

  -- 11.2 Database privileges (Micro-Decision 1.4: revoke PUBLIC CONNECT/TEMP/CREATE; explicit CONNECT only)
  EXECUTE pg_catalog.format(
    'REVOKE ALL ON DATABASE %I FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader',
    v_db
  );
  EXECUTE pg_catalog.format(
    'GRANT CONNECT ON DATABASE %I TO %I, ipa_api, ipa_worker, ipa_learner_reader',
    v_db, v_owner
  );

  -- 11.3 Schema privileges (Approved G1 Policy)
  -- public: PUBLIC USAGE preserved, PUBLIC CREATE revoked; non-owner CREATE revoked
  REVOKE ALL ON SCHEMA public FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader;
  GRANT USAGE ON SCHEMA public TO PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader;

  -- ipa_internal: PUBLIC USAGE & CREATE revoked; USAGE strictly to helper_owner, api, worker
  REVOKE ALL ON SCHEMA ipa_internal FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader;
  GRANT USAGE ON SCHEMA ipa_internal TO ipa_lock_helper_owner, ipa_api, ipa_worker;

  -- Transfer ownership of the 2 ipa_internal helper functions to ipa_lock_helper_owner
  -- (transient CREATE on ipa_internal granted & immediately revoked in the same tx)
  GRANT CREATE ON SCHEMA ipa_internal TO ipa_lock_helper_owner;
  ALTER FUNCTION ipa_internal.assert_curriculum_version_approved_for_share(uuid) OWNER TO ipa_lock_helper_owner;
  ALTER FUNCTION ipa_internal.lock_and_verify_plan_stage5_context(uuid, uuid, integer, uuid, uuid[]) OWNER TO ipa_lock_helper_owner;
  REVOKE CREATE ON SCHEMA ipa_internal FROM ipa_lock_helper_owner;

  -- 11.4 Explicit per-table REVOKE ALL across all 33 tables (deny-by-default baseline)
  FOREACH v_tbl IN ARRAY v_all_tables LOOP
    IF to_regclass(pg_catalog.format('public.%I', v_tbl)) IS NOT NULL THEN
      EXECUTE pg_catalog.format(
        'REVOKE ALL ON TABLE public.%I FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader',
        v_tbl
      );
    END IF;
  END LOOP;

  -- 11.5 Re-grant ipa_learner_view_owner exact 4-table SELECT (Ticket 07)
  GRANT SELECT ON public.source_chunks, public.instructor_amendments, public.curriculum_versions, public.amendment_version_compatibilities
    TO ipa_learner_view_owner;

  -- 11.6 Grant ipa_lock_helper_owner exact minimum column-scoped privileges (C2 Conflict 1)
  GRANT SELECT (id, run_id, retry_epoch, job_type, status, lease_token, lease_expires_at)
    ON public.background_jobs TO ipa_lock_helper_owner;
  GRANT SELECT (id, workflow, subject_id, curriculum_version_id, session_template_id, requested_by, status, retry_epoch, input_refs_json)
    ON public.ai_runs TO ipa_lock_helper_owner;
  GRANT SELECT (run_id, retry_epoch, checkpoint_key, state_json)
    ON public.ai_run_checkpoints TO ipa_lock_helper_owner;

  GRANT SELECT (id, created_by), UPDATE (id)
    ON public.subjects TO ipa_lock_helper_owner;
  GRANT SELECT (id, subject_id, status), UPDATE (id)
    ON public.curriculum_versions TO ipa_lock_helper_owner;
  GRANT SELECT (id, subject_id, pinned_curriculum_version_id, lifecycle_status, superseded_by_id), UPDATE (id)
    ON public.instructor_amendments TO ipa_lock_helper_owner;
  GRANT SELECT (id, subject_id, amendment_id, curriculum_version_id, revoked_at), UPDATE (id)
    ON public.amendment_version_compatibilities TO ipa_lock_helper_owner;
  GRANT SELECT (id, subject_id, curriculum_version_id), UPDATE (id)
    ON public.session_templates TO ipa_lock_helper_owner;

  -- 11.7 Complete 33-Table Grant Matrix for ipa_api (ADR-10 §8.1)
  -- SELECT only (7 tables)
  GRANT SELECT ON public.users TO ipa_api;
  GRANT SELECT ON public.roles TO ipa_api;
  GRANT SELECT ON public.user_roles TO ipa_api;
  GRANT SELECT ON public.ai_run_checkpoints TO ipa_api;
  GRANT SELECT ON public.ai_run_sources TO ipa_api;
  GRANT SELECT ON public.ai_run_outputs TO ipa_api;
  GRANT SELECT ON public.source_chunks TO ipa_api;

  -- SELECT, INSERT (7 tables; sequences & seances zero DELETE — PG17 Gate #1)
  GRANT SELECT, INSERT ON public.audit_events TO ipa_api;
  GRANT SELECT, INSERT ON public.ai_run_events TO ipa_api;
  GRANT SELECT, INSERT ON public.curriculum_version_sources TO ipa_api;
  GRANT SELECT, INSERT ON public.curriculum_corrections TO ipa_api;
  GRANT SELECT, INSERT ON public.background_jobs TO ipa_api;
  GRANT SELECT, INSERT ON public.sequences TO ipa_api;
  GRANT SELECT, INSERT ON public.seances TO ipa_api;

  -- SELECT, INSERT, UPDATE (11 tables)
  GRANT SELECT, INSERT, UPDATE ON public.source_documents TO ipa_api;
  GRANT SELECT, INSERT, UPDATE ON public.curriculum_versions TO ipa_api;
  GRANT SELECT, INSERT, UPDATE ON public.curriculum_issues TO ipa_api;
  GRANT SELECT, INSERT, UPDATE ON public.instructor_amendments TO ipa_api;
  GRANT SELECT, INSERT, UPDATE ON public.amendment_version_compatibilities TO ipa_api;
  GRANT SELECT, INSERT, UPDATE ON public.curriculum_re_review_flags TO ipa_api;
  GRANT SELECT, INSERT, UPDATE ON public.ai_runtime_settings TO ipa_api;
  GRANT SELECT, INSERT, UPDATE ON public.ai_runs TO ipa_api;
  GRANT SELECT, INSERT, UPDATE ON public.job_outbox TO ipa_api;
  GRANT SELECT, INSERT, UPDATE ON public.session_templates TO ipa_api;
  GRANT SELECT, INSERT, UPDATE ON public.session_template_versions TO ipa_api;

  -- SELECT, INSERT, DELETE (4 tables)
  GRANT SELECT, INSERT, DELETE ON public.modules TO ipa_api;
  GRANT SELECT, INSERT, DELETE ON public.competencies TO ipa_api;
  GRANT SELECT, INSERT, DELETE ON public.evaluation_criteria TO ipa_api;
  GRANT SELECT, INSERT, DELETE ON public.curriculum_source_links TO ipa_api;

  -- SELECT, INSERT, UPDATE, DELETE (1 table)
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.subjects TO ipa_api;

  -- Column-scoped exceptions (2 tables: Micro-Decision 1.3 & C2 Conflict 2 Option A1)
  GRANT SELECT, INSERT, UPDATE (parser_version, page_count, extraction_status, extracted_at, updated_at)
    ON public.source_document_versions TO ipa_api;
  GRANT SELECT, INSERT (subject_id), UPDATE (status, last_error, updated_at)
    ON public.source_index_manifests TO ipa_api;
  -- Table #33 schema_migrations: DENIED

  -- 11.8 Complete 33-Table Grant Matrix for ipa_worker (ADR-10 §8.2)
  -- DENIED (7 tables): users, roles, user_roles, curriculum_issues, curriculum_corrections, curriculum_re_review_flags, schema_migrations
  -- INSERT only (2 tables: Micro-Decision 1.1; zero SELECT — PG17 Gate #2)
  GRANT INSERT ON public.audit_events TO ipa_worker;
  GRANT INSERT ON public.ai_run_events TO ipa_worker;

  -- SELECT only (15 tables; 5 C2 Conflict 1 locked tables strictly SELECT-only)
  GRANT SELECT ON public.subjects TO ipa_worker;
  GRANT SELECT ON public.source_documents TO ipa_worker;
  GRANT SELECT ON public.source_document_versions TO ipa_worker;
  GRANT SELECT ON public.curriculum_versions TO ipa_worker;
  GRANT SELECT ON public.curriculum_version_sources TO ipa_worker;
  GRANT SELECT ON public.modules TO ipa_worker;
  GRANT SELECT ON public.sequences TO ipa_worker;
  GRANT SELECT ON public.seances TO ipa_worker;
  GRANT SELECT ON public.competencies TO ipa_worker;
  GRANT SELECT ON public.evaluation_criteria TO ipa_worker;
  GRANT SELECT ON public.curriculum_source_links TO ipa_worker;
  GRANT SELECT ON public.instructor_amendments TO ipa_worker;
  GRANT SELECT ON public.amendment_version_compatibilities TO ipa_worker;
  GRANT SELECT ON public.ai_runtime_settings TO ipa_worker;
  GRANT SELECT ON public.session_templates TO ipa_worker;

  -- SELECT, UPDATE (2 tables)
  GRANT SELECT, UPDATE ON public.ai_runs TO ipa_worker;
  GRANT SELECT, UPDATE ON public.background_jobs TO ipa_worker;

  -- SELECT, INSERT (4 tables)
  GRANT SELECT, INSERT ON public.ai_run_checkpoints TO ipa_worker;
  GRANT SELECT, INSERT ON public.ai_run_sources TO ipa_worker;
  GRANT SELECT, INSERT ON public.ai_run_outputs TO ipa_worker;
  GRANT SELECT, INSERT ON public.session_template_versions TO ipa_worker;

  -- SELECT, INSERT, UPDATE (1 table)
  GRANT SELECT, INSERT, UPDATE ON public.job_outbox TO ipa_worker;

  -- Column-scoped INSERT (subject_id) + table SELECT, UPDATE (1 table: Micro-Decision 1.2)
  GRANT SELECT, INSERT (subject_id), UPDATE ON public.source_index_manifests TO ipa_worker;

  -- SELECT, INSERT, UPDATE, DELETE (1 table, guarded by 0012 triggers)
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.source_chunks TO ipa_worker;

  -- 11.9 Non-extension sequences in public / ipa_internal: revoke all from PUBLIC and non-owner roles
  FOR v_seq IN
    SELECT n.nspname, c.relname
    FROM pg_catalog.pg_class c
    INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind = 'S'
      AND n.nspname IN ('public', 'ipa_internal')
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_depend d
        WHERE d.objid = c.oid AND d.deptype = 'e'
      )
  LOOP
    EXECUTE pg_catalog.format(
      'REVOKE ALL ON SEQUENCE %I.%I FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader',
      v_seq.nspname, v_seq.relname
    );
  END LOOP;

  -- 11.10 Phase 1: Revoke PUBLIC & non-owner EXECUTE on all owner-owned non-extension routines in public & ipa_internal
  FOR v_fn IN
    SELECT n.nspname, p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_catalog.pg_proc p
    INNER JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'ipa_internal')
      AND p.proowner = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = v_owner)
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_depend d
        WHERE d.objid = p.oid AND d.deptype = 'e'
      )
  LOOP
    EXECUTE pg_catalog.format(
      'REVOKE ALL ON ROUTINE %I.%I(%s) FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader',
      v_fn.nspname, v_fn.proname, v_fn.args
    );
  END LOOP;

  -- 11.11 PG17 pg_default_acl: both global (defaclnamespace = 0) and per-schema cleanup for migration owner
  EXECUTE pg_catalog.format(
    'ALTER DEFAULT PRIVILEGES FOR ROLE %I REVOKE ALL ON FUNCTIONS FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader',
    v_owner
  );
  EXECUTE pg_catalog.format(
    'ALTER DEFAULT PRIVILEGES FOR ROLE %I REVOKE ALL ON TABLES FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader',
    v_owner
  );
  EXECUTE pg_catalog.format(
    'ALTER DEFAULT PRIVILEGES FOR ROLE %I REVOKE ALL ON SEQUENCES FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader',
    v_owner
  );

  FOR v_def_ns IN
    SELECT DISTINCT nspname
    FROM (
      SELECT 'public'::text AS nspname
      UNION SELECT 'ipa_internal'::text
      UNION
      SELECT n.nspname::text
      FROM pg_catalog.pg_default_acl da
      INNER JOIN pg_catalog.pg_namespace n ON n.oid = da.defaclnamespace
      WHERE da.defaclnamespace <> 0
    ) s
  LOOP
    EXECUTE pg_catalog.format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA %I REVOKE ALL ON FUNCTIONS FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader',
      v_owner, v_def_ns.nspname
    );
    EXECUTE pg_catalog.format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA %I REVOKE ALL ON TABLES FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader',
      v_owner, v_def_ns.nspname
    );
    EXECUTE pg_catalog.format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA %I REVOKE ALL ON SEQUENCES FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader',
      v_owner, v_def_ns.nspname
    );
  END LOOP;

  -- 11.12 Phase 2A: Reconcile ipa_internal helper functions as ipa_lock_helper_owner, then explicit SET LOCAL ROLE back
  EXECUTE 'SET LOCAL ROLE ipa_lock_helper_owner';
  IF current_user <> 'ipa_lock_helper_owner' THEN
    RAISE EXCEPTION 'PHASE_2A_ROLE_SWITCH_FAILED';
  END IF;

  REVOKE ALL ON FUNCTION ipa_internal.assert_curriculum_version_approved_for_share(uuid)
    FROM PUBLIC, ipa_api, ipa_worker, ipa_learner_view_owner, ipa_learner_reader;
  GRANT EXECUTE ON FUNCTION ipa_internal.assert_curriculum_version_approved_for_share(uuid)
    TO ipa_api, ipa_worker;

  REVOKE ALL ON FUNCTION ipa_internal.lock_and_verify_plan_stage5_context(uuid, uuid, integer, uuid, uuid[])
    FROM PUBLIC, ipa_api, ipa_worker, ipa_learner_view_owner, ipa_learner_reader;
  GRANT EXECUTE ON FUNCTION ipa_internal.lock_and_verify_plan_stage5_context(uuid, uuid, integer, uuid, uuid[])
    TO ipa_worker;

  EXECUTE pg_catalog.format('SET LOCAL ROLE %I', v_owner);
  IF current_user <> v_owner THEN
    RAISE EXCEPTION 'PHASE_2A_ROLE_RETURN_FAILED';
  END IF;

  -- 11.13 Phase 2B: Reconcile public.learner_eligible_source_chunks as ipa_learner_view_owner, then explicit SET LOCAL ROLE back
  EXECUTE 'SET LOCAL ROLE ipa_learner_view_owner';
  IF current_user <> 'ipa_learner_view_owner' THEN
    RAISE EXCEPTION 'PHASE_2B_ROLE_SWITCH_FAILED';
  END IF;

  REVOKE ALL ON TABLE public.learner_eligible_source_chunks
    FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_reader;
  GRANT SELECT ON TABLE public.learner_eligible_source_chunks
    TO ipa_learner_reader;

  EXECUTE pg_catalog.format('SET LOCAL ROLE %I', v_owner);
  IF current_user <> v_owner THEN
    RAISE EXCEPTION 'PHASE_2B_ROLE_RETURN_FAILED';
  END IF;
END
$$;
