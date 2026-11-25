-- 0011_ai_run_infrastructure.sql
-- Ticket 06: AI run infrastructure, transactional outbox, fenced leases,
-- epoch-scoped idempotency & checkpoints, verified citation store, runtime AI
-- kill switch, and deterministic PDF page_count provenance on source versions.
-- Numbered, append-only (code-standards §7/§9). The runner wraps this in a transaction.

-- =============================================================================
-- 1. Trusted deterministic PDF page_count on source_document_versions
-- =============================================================================
-- Computed exclusively by the deterministic /parse service (never frontend/AI).
-- Nullable for legacy/unavailable metadata and always NULL for non-PDF sources.
-- Existing trigger enforce_source_document_version_immutability() continues to
-- block every file-identity/upload-provenance column mutation and DELETE.

ALTER TABLE source_document_versions
  ADD COLUMN page_count integer;

ALTER TABLE source_document_versions
  ADD CONSTRAINT source_document_versions_page_count_positive
    CHECK (page_count IS NULL OR page_count > 0),
  ADD CONSTRAINT source_document_versions_page_count_pdf_only
    CHECK (page_count IS NULL OR mime_type = 'application/pdf');

-- =============================================================================
-- 2. Singleton PostgreSQL runtime AI Kill Switch
-- =============================================================================

CREATE TABLE ai_runtime_settings (
  id integer PRIMARY KEY CHECK (id = 1),
  ai_enabled boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES users (id),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO ai_runtime_settings (id, ai_enabled)
VALUES (1, true)
ON CONFLICT (id) DO NOTHING;

-- =============================================================================
-- 3. Authoritative AI runs ledger (Spec4 §8.4, §9.3, §18 D-16)
-- =============================================================================

CREATE TABLE ai_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow text NOT NULL CHECK (length(trim(workflow)) > 0),
  subject_id uuid NOT NULL REFERENCES subjects (id) ON DELETE CASCADE,
  curriculum_version_id uuid REFERENCES curriculum_versions (id),
  requested_by uuid NOT NULL REFERENCES users (id),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'succeeded', 'needs_review', 'failed')),
  retry_epoch integer NOT NULL DEFAULT 1 CHECK (retry_epoch >= 1),
  attempt_number integer NOT NULL DEFAULT 0 CHECK (attempt_number >= 0),
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts >= 1 AND max_attempts <= 10),
  idempotency_key text CHECK (idempotency_key IS NULL OR length(trim(idempotency_key)) > 0),
  authorized_context_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  input_refs_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  provider text,
  model text,
  runtime_version text,
  is_mock boolean NOT NULL DEFAULT false,
  prompt_version text,
  schema_version text,
  warnings_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  rejected_citations_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  error_code text,
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX ai_runs_submission_idempotency_uidx
  ON ai_runs (requested_by, workflow, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX ai_runs_workflow_status_created_idx
  ON ai_runs (workflow, status, created_at DESC);

CREATE INDEX ai_runs_subject_created_idx
  ON ai_runs (subject_id, created_at DESC);

CREATE INDEX ai_runs_requested_by_created_idx
  ON ai_runs (requested_by, created_at DESC);

CREATE FUNCTION enforce_ai_run_lifecycle() RETURNS trigger AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.workflow IS DISTINCT FROM OLD.workflow
     OR NEW.subject_id IS DISTINCT FROM OLD.subject_id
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
$$ LANGUAGE plpgsql;

CREATE TRIGGER ai_runs_lifecycle_guard
  BEFORE UPDATE ON ai_runs
  FOR EACH ROW EXECUTE FUNCTION enforce_ai_run_lifecycle();

-- =============================================================================
-- 4. Durable Node-owned checkpoints (epoch-scoped, immutable once committed)
-- =============================================================================

CREATE TABLE ai_run_checkpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES ai_runs (id) ON DELETE CASCADE,
  retry_epoch integer NOT NULL CHECK (retry_epoch >= 1),
  attempt_number integer NOT NULL CHECK (attempt_number >= 1),
  checkpoint_key text NOT NULL CHECK (length(trim(checkpoint_key)) > 0),
  checkpoint_order integer NOT NULL CHECK (checkpoint_order >= 1),
  frame_schema_version text NOT NULL CHECK (length(trim(frame_schema_version)) > 0),
  state_json jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_run_checkpoints_epoch_key_uidx UNIQUE (run_id, retry_epoch, checkpoint_key)
);

CREATE INDEX ai_run_checkpoints_resume_idx
  ON ai_run_checkpoints (run_id, retry_epoch, checkpoint_order DESC);

CREATE FUNCTION prevent_ai_run_checkpoint_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ai_run_checkpoints rows are immutable once committed';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER ai_run_checkpoints_no_update
  BEFORE UPDATE ON ai_run_checkpoints
  FOR EACH ROW EXECUTE FUNCTION prevent_ai_run_checkpoint_mutation();

-- =============================================================================
-- 5. Append-only epoch-aware run events
-- =============================================================================

CREATE TABLE ai_run_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES ai_runs (id) ON DELETE CASCADE,
  retry_epoch integer NOT NULL CHECK (retry_epoch >= 1),
  attempt_number integer NOT NULL DEFAULT 0 CHECK (attempt_number >= 0),
  seq integer NOT NULL DEFAULT 0 CHECK (seq >= 0),
  event_dedupe_key text NOT NULL CHECK (length(trim(event_dedupe_key)) > 0),
  event text NOT NULL CHECK (length(trim(event)) > 0),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_run_events_epoch_dedupe_uidx UNIQUE (run_id, retry_epoch, event_dedupe_key)
);

CREATE INDEX ai_run_events_run_epoch_idx
  ON ai_run_events (run_id, retry_epoch, occurred_at ASC, seq ASC);

CREATE FUNCTION prevent_ai_run_event_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ai_run_events is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER ai_run_events_no_update
  BEFORE UPDATE ON ai_run_events
  FOR EACH ROW EXECUTE FUNCTION prevent_ai_run_event_mutation();

-- =============================================================================
-- 6. Verified source citations ONLY (never unverified or fabricated citations)
-- =============================================================================

CREATE TABLE ai_run_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES ai_runs (id) ON DELETE CASCADE,
  retry_epoch integer NOT NULL CHECK (retry_epoch >= 1),
  document_version_id uuid NOT NULL REFERENCES source_document_versions (id),
  chunk_id uuid,
  chunk_key text NOT NULL DEFAULT '',
  page_number integer CHECK (page_number IS NULL OR page_number >= 1),
  section text,
  location_key text NOT NULL DEFAULT '',
  claim text NOT NULL CHECK (length(trim(claim)) > 0),
  claim_hash text NOT NULL CHECK (length(claim_hash) = 64),
  verification_scope text NOT NULL DEFAULT 'identity_and_scope_only'
    CHECK (verification_scope = 'identity_and_scope_only'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_run_sources_dedupe_uidx
    UNIQUE (run_id, retry_epoch, document_version_id, chunk_key, location_key, claim_hash)
);

CREATE INDEX ai_run_sources_run_epoch_idx
  ON ai_run_sources (run_id, retry_epoch);

CREATE INDEX ai_run_sources_doc_version_idx
  ON ai_run_sources (document_version_id);

-- =============================================================================
-- 7. Epoch-scoped idempotent outputs (no duplicate artefacts on retry)
-- =============================================================================

CREATE TABLE ai_run_outputs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES ai_runs (id) ON DELETE CASCADE,
  retry_epoch integer NOT NULL CHECK (retry_epoch >= 1),
  output_key text NOT NULL CHECK (length(trim(output_key)) > 0),
  output_type text NOT NULL CHECK (length(trim(output_type)) > 0),
  schema_version text NOT NULL CHECK (length(trim(schema_version)) > 0),
  payload_json jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_run_outputs_epoch_key_uidx UNIQUE (run_id, retry_epoch, output_key)
);

CREATE INDEX ai_run_outputs_run_epoch_idx
  ON ai_run_outputs (run_id, retry_epoch);

-- =============================================================================
-- 8. Authoritative background_jobs ledger with fenced lease ownership
-- =============================================================================

CREATE TABLE background_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES ai_runs (id) ON DELETE CASCADE,
  retry_epoch integer NOT NULL CHECK (retry_epoch >= 1),
  job_type text NOT NULL CHECK (length(trim(job_type)) > 0),
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts >= 1 AND max_attempts <= 10),
  dispatch_seq integer NOT NULL DEFAULT 1 CHECK (dispatch_seq >= 1),
  lease_token uuid,
  lease_owner text,
  lease_expires_at timestamptz,
  last_error text,
  scheduled_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT background_jobs_run_epoch_uidx UNIQUE (run_id, retry_epoch)
);

CREATE INDEX background_jobs_reaper_idx
  ON background_jobs (status, lease_expires_at)
  WHERE status = 'running';

-- =============================================================================
-- 9. Transactional outbox guaranteeing PostgreSQL <-> BullMQ consistency
-- =============================================================================

CREATE TABLE job_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  background_job_id uuid NOT NULL REFERENCES background_jobs (id) ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES ai_runs (id) ON DELETE CASCADE,
  retry_epoch integer NOT NULL CHECK (retry_epoch >= 1),
  dispatch_seq integer NOT NULL CHECK (dispatch_seq >= 1),
  queue_name text NOT NULL DEFAULT 'ai-runs',
  job_name text NOT NULL CHECK (length(trim(job_name)) > 0),
  bullmq_job_id text NOT NULL UNIQUE,
  payload_json jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'published')),
  publish_attempts integer NOT NULL DEFAULT 0 CHECK (publish_attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX job_outbox_one_pending_per_job_uidx
  ON job_outbox (background_job_id)
  WHERE status = 'pending';

CREATE INDEX job_outbox_pending_dispatch_idx
  ON job_outbox (status, next_attempt_at)
  WHERE status = 'pending';
