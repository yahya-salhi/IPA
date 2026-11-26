-- 0012_grounded_retrieval_index.sql
-- Ticket 07: Grounded retrieval index over approved official documents and
-- approved compatible Formateur enrichment, with pgvector storage, strict
-- provenance metadata, atomic generational indexing + fencing triggers,
-- dedicated least-privilege learner view ownership, and additive citation
-- provenance on ai_run_sources.
-- Numbered, append-only (code-standards §7/§9). Executed inside a transaction.

-- =============================================================================
-- 1. pgvector extension (pgvector/pgvector:0.8.0-pg17)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS vector;

-- =============================================================================
-- 2. Dedicated least-privilege PostgreSQL roles (Spec4 §8.7, Decision A)
-- =============================================================================
-- ipa_learner_view_owner: NOLOGIN NOSUPERUSER NOBYPASSRLS dedicated owner of
--   learner_eligible_source_chunks with SELECT strictly on its 4 base tables.
-- ipa_learner_reader: NOLOGIN NOSUPERUSER NOBYPASSRLS internal repository role
--   used exclusively via `SET LOCAL ROLE ipa_learner_reader` inside
--   LearnerRetrievalRepository; holds SELECT ONLY on learner_eligible_source_chunks.

DO $$
DECLARE
  v_login_role record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ipa_learner_view_owner') THEN
    CREATE ROLE ipa_learner_view_owner
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ipa_learner_reader') THEN
    CREATE ROLE ipa_learner_reader
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;

  -- Explicitly preserve CONNECT and TEMP for every existing non-system LOGIN role
  -- before revoking TEMP from PUBLIC so migrations/app/worker/tooling remain unaffected.
  FOR v_login_role IN
    SELECT rolname
    FROM pg_roles
    WHERE rolcanlogin = true
      AND rolname NOT LIKE 'pg_%'
  LOOP
    EXECUTE format(
      'GRANT CONNECT, TEMP ON DATABASE %I TO %I',
      current_database(),
      v_login_role.rolname
    );
  END LOOP;

  -- Preserve CONNECT for PUBLIC while removing TEMP and CREATE from PUBLIC and learner roles.
  EXECUTE format(
    'REVOKE TEMP, CREATE ON DATABASE %I FROM PUBLIC, ipa_learner_view_owner, ipa_learner_reader',
    current_database()
  );
  EXECUTE format(
    'GRANT CONNECT ON DATABASE %I TO ipa_learner_reader',
    current_database()
  );

  -- Schema public: no CREATE for PUBLIC or learner roles; USAGE only for learner roles.
  REVOKE CREATE ON SCHEMA public FROM PUBLIC, ipa_learner_view_owner, ipa_learner_reader;
  GRANT USAGE ON SCHEMA public TO ipa_learner_view_owner, ipa_learner_reader;

  -- Allow the migration/application role to switch into ipa_learner_reader via SET LOCAL ROLE.
  IF current_user <> 'ipa_learner_reader' THEN
    EXECUTE format('GRANT ipa_learner_reader TO %I', current_user);
  END IF;

  -- Controlled migration-owner default-privilege policy: future tables/sequences created
  -- by the migration owner never grant implicit privileges to learner roles.
  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES FOR ROLE %I REVOKE ALL ON TABLES FROM ipa_learner_view_owner, ipa_learner_reader',
    current_user
  );
  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES FOR ROLE %I REVOKE ALL ON SEQUENCES FROM ipa_learner_view_owner, ipa_learner_reader',
    current_user
  );
END
$$;

-- =============================================================================
-- 3. Authoritative generational manifest ledger (one manifest per subject)
-- =============================================================================

CREATE TABLE source_index_manifests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id uuid NOT NULL UNIQUE REFERENCES subjects (id) ON DELETE CASCADE,
  active_generation integer NOT NULL DEFAULT 0 CHECK (active_generation >= 0),
  next_generation integer NOT NULL DEFAULT 1 CHECK (next_generation > active_generation),
  leased_generation integer
    CHECK (leased_generation IS NULL OR leased_generation > active_generation),
  active_fencing_token bigint NOT NULL DEFAULT 0 CHECK (active_fencing_token >= 0),
  indexing_lease_token uuid,
  indexing_lease_owner text,
  indexing_lease_expires_at timestamptz,
  indexing_job_id uuid REFERENCES background_jobs (id) ON DELETE SET NULL,
  activated_lease_token uuid,
  activated_lease_expires_at timestamptz,
  embedding_provider text,
  embedding_model text,
  embedding_model_digest text,
  embedding_dimensions integer CHECK (embedding_dimensions IS NULL OR embedding_dimensions > 0),
  is_mock boolean NOT NULL DEFAULT false,
  chunk_count integer NOT NULL DEFAULT 0 CHECK (chunk_count >= 0),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'indexing', 'indexed', 'failed', 'reembed_required')),
  last_error text,
  indexed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT source_index_manifests_lease_tuple_chk CHECK (
    (
      indexing_lease_token IS NULL
      AND indexing_lease_owner IS NULL
      AND indexing_lease_expires_at IS NULL
      AND leased_generation IS NULL
    )
    OR
    (
      indexing_lease_token IS NOT NULL
      AND indexing_lease_owner IS NOT NULL
      AND indexing_lease_expires_at IS NOT NULL
      AND leased_generation IS NOT NULL
    )
  )
);

CREATE INDEX source_index_manifests_active_lease_idx
  ON source_index_manifests (indexing_lease_expires_at)
  WHERE indexing_lease_token IS NOT NULL;

-- =============================================================================
-- 4. Grounded source chunks (strictly official_document + instructor_amendment)
-- =============================================================================
-- Physical isolation boundary (Decision A): answer keys, TP corrections, and
-- private grading rubrics are NEVER stored in source_chunks.
-- Exact 30 columns: 1 mutable during activation (is_active), 1 generated
-- (search_tsv), and 28 explicitly guarded immutable columns in triggers below.

CREATE TABLE source_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  manifest_id uuid NOT NULL REFERENCES source_index_manifests (id) ON DELETE CASCADE,
  index_generation integer NOT NULL CHECK (index_generation >= 1),
  staging_fencing_token bigint NOT NULL CHECK (staging_fencing_token >= 1),
  is_active boolean NOT NULL DEFAULT false,
  subject_id uuid NOT NULL REFERENCES subjects (id) ON DELETE CASCADE,
  origin text NOT NULL CHECK (origin IN ('official', 'instructor_defined')),
  source_kind text NOT NULL CHECK (source_kind IN ('official_document', 'instructor_amendment')),
  document_version_id uuid REFERENCES source_document_versions (id),
  document_category text
    CHECK (document_category IS NULL OR document_category IN ('pdm', 'guide_pedagogique', 'guide_evaluation')),
  amendment_id uuid REFERENCES instructor_amendments (id),
  amendment_kind text,
  pinned_curriculum_version_id uuid REFERENCES curriculum_versions (id),
  visibility text NOT NULL CHECK (visibility IN ('formateur', 'apprenant')),
  chunk_index integer NOT NULL CHECK (chunk_index >= 0),
  element_kind text NOT NULL CHECK (element_kind IN ('text', 'table', 'heading', 'amendment')),
  page_number integer CHECK (page_number IS NULL OR page_number >= 1),
  section text,
  location text NOT NULL CHECK (length(trim(location)) > 0),
  content text NOT NULL CHECK (length(trim(content)) > 0),
  content_sha256 text NOT NULL CHECK (length(content_sha256) = 64),
  search_tsv tsvector GENERATED ALWAYS AS (to_tsvector('french', content)) STORED,
  embedding vector NOT NULL,
  embedding_provider text NOT NULL CHECK (length(trim(embedding_provider)) > 0),
  embedding_model text NOT NULL CHECK (length(trim(embedding_model)) > 0),
  embedding_model_digest text,
  embedding_dimensions integer NOT NULL CHECK (embedding_dimensions > 0),
  is_mock boolean NOT NULL DEFAULT false,
  metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT source_chunks_provenance_integrity_chk CHECK (
    (
      origin = 'official'
      AND source_kind = 'official_document'
      AND document_version_id IS NOT NULL
      AND document_category IS NOT NULL
      AND amendment_id IS NULL
      AND amendment_kind IS NULL
      AND pinned_curriculum_version_id IS NULL
      AND visibility = 'formateur'
    )
    OR
    (
      origin = 'instructor_defined'
      AND source_kind = 'instructor_amendment'
      AND document_version_id IS NULL
      AND document_category IS NULL
      AND amendment_id IS NOT NULL
      AND amendment_kind IS NOT NULL
      AND pinned_curriculum_version_id IS NOT NULL
    )
  ),
  CONSTRAINT source_chunks_embedding_dims_match_chk CHECK (
    vector_dims(embedding) = embedding_dimensions
  )
);

CREATE INDEX source_chunks_manifest_gen_fence_idx
  ON source_chunks (manifest_id, index_generation, staging_fencing_token);

CREATE INDEX source_chunks_active_subject_idx
  ON source_chunks (subject_id, origin, visibility)
  WHERE is_active = true;

CREATE INDEX source_chunks_active_doc_version_idx
  ON source_chunks (document_version_id)
  WHERE is_active = true AND document_version_id IS NOT NULL;

CREATE INDEX source_chunks_active_amendment_idx
  ON source_chunks (amendment_id)
  WHERE is_active = true AND amendment_id IS NOT NULL;

CREATE INDEX source_chunks_search_tsv_gin_idx
  ON source_chunks USING gin (search_tsv)
  WHERE is_active = true;

-- =============================================================================
-- 5. Fencing & Atomic Activation Triggers (PostgreSQL 17, clock_timestamp())
-- =============================================================================
-- Note on GUC trust boundary:
--   Setting ipa.indexing_op / ipa.indexing_lease_token / ipa.indexing_fencing_token
--   once per transaction via setIndexingTxContext is an application-enforced
--   repository invariant (not a PostgreSQL privilege boundary against a superuser).
--   The deferred commit trigger enforces fail-closed transaction-state consistency
--   if any GUC is mutated mid-transaction or if the lease expires before COMMIT.

CREATE FUNCTION enforce_manifest_activation_fence() RETURNS trigger AS $$
DECLARE
  v_op text := coalesce(nullif(current_setting('ipa.indexing_op', true), ''), '');
  v_lease_txt text := nullif(current_setting('ipa.indexing_lease_token', true), '');
  v_fence_txt text := nullif(current_setting('ipa.indexing_fencing_token', true), '');
  v_active_exact bigint;
  v_active_invalid bigint;
  v_inactive_target bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.active_generation <> 0
       OR NEW.activated_lease_token IS NOT NULL
       OR NEW.activated_lease_expires_at IS NOT NULL THEN
      RAISE EXCEPTION 'MANIFEST_INSERT_INVALID_ACTIVATION_STATE';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.subject_id IS DISTINCT FROM OLD.subject_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'MANIFEST_IDENTITY_IMMUTABLE';
  END IF;

  IF NEW.active_generation < OLD.active_generation THEN
    RAISE EXCEPTION 'MANIFEST_GENERATION_REGRESSION';
  END IF;

  IF NEW.active_fencing_token < OLD.active_fencing_token THEN
    RAISE EXCEPTION 'MANIFEST_FENCING_TOKEN_REGRESSION';
  END IF;

  IF NEW.next_generation < OLD.next_generation THEN
    RAISE EXCEPTION 'MANIFEST_NEXT_GENERATION_REGRESSION';
  END IF;

  IF NEW.active_generation > OLD.active_generation THEN
    IF v_op <> 'activation'
       OR v_lease_txt IS NULL
       OR v_fence_txt IS NULL
       OR OLD.indexing_lease_token IS NULL
       OR OLD.indexing_lease_token IS DISTINCT FROM v_lease_txt::uuid
       OR OLD.active_fencing_token IS DISTINCT FROM v_fence_txt::bigint
       OR OLD.indexing_lease_expires_at IS NULL
       OR OLD.indexing_lease_expires_at <= clock_timestamp()
       OR OLD.leased_generation IS NULL
       OR NEW.active_generation IS DISTINCT FROM OLD.leased_generation
       OR NEW.active_fencing_token IS DISTINCT FROM OLD.active_fencing_token THEN
      RAISE EXCEPTION 'STALE_INDEXING_LEASE: manifest activation unauthorized or expired';
    END IF;

    IF NEW.status <> 'indexed'
       OR NEW.leased_generation IS NOT NULL
       OR NEW.indexing_lease_token IS NOT NULL
       OR NEW.indexing_lease_owner IS NOT NULL
       OR NEW.indexing_lease_expires_at IS NOT NULL
       OR NEW.indexing_job_id IS NOT NULL
       OR NEW.chunk_count <= 0
       OR NEW.embedding_provider IS NULL
       OR NEW.embedding_model IS NULL
       OR NEW.embedding_dimensions IS NULL THEN
      RAISE EXCEPTION 'MANIFEST_ACTIVATION_STATE_INCONSISTENT';
    END IF;

    SELECT
      count(*) FILTER (
        WHERE is_active = true
          AND index_generation = NEW.active_generation
          AND staging_fencing_token = OLD.active_fencing_token
      ),
      count(*) FILTER (
        WHERE is_active = true
          AND (
            index_generation <> NEW.active_generation
            OR staging_fencing_token <> OLD.active_fencing_token
          )
      ),
      count(*) FILTER (
        WHERE is_active = false
          AND index_generation = NEW.active_generation
      )
    INTO v_active_exact, v_active_invalid, v_inactive_target
    FROM source_chunks
    WHERE manifest_id = NEW.id;

    IF v_active_exact <= 0
       OR v_active_exact <> NEW.chunk_count
       OR v_active_invalid <> 0
       OR v_inactive_target <> 0 THEN
      RAISE EXCEPTION
        'MANIFEST_ACTIVATION_CHUNK_MISMATCH: active_exact=%, chunk_count=%, active_invalid=%, inactive_target=%',
        v_active_exact, NEW.chunk_count, v_active_invalid, v_inactive_target;
    END IF;

    -- DB-owned activation proof captured from OLD lease row (never client/GUC supplied).
    NEW.activated_lease_token := OLD.indexing_lease_token;
    NEW.activated_lease_expires_at := OLD.indexing_lease_expires_at;
    RETURN NEW;
  END IF;

  IF NEW.activated_lease_token IS DISTINCT FROM OLD.activated_lease_token
     OR NEW.activated_lease_expires_at IS DISTINCT FROM OLD.activated_lease_expires_at THEN
    RAISE EXCEPTION 'ACTIVATED_LEASE_PROOF_IMMUTABLE';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER source_index_manifests_activation_fence
  BEFORE INSERT OR UPDATE ON source_index_manifests
  FOR EACH ROW EXECUTE FUNCTION enforce_manifest_activation_fence();

CREATE FUNCTION enforce_source_chunk_mutation_fence() RETURNS trigger AS $$
DECLARE
  v_op text := coalesce(nullif(current_setting('ipa.indexing_op', true), ''), 'staging');
  v_lease_txt text := nullif(current_setting('ipa.indexing_lease_token', true), '');
  v_fence_txt text := nullif(current_setting('ipa.indexing_fencing_token', true), '');
  v_clean_gen_txt text := nullif(current_setting('ipa.cleanup_generation', true), '');
  v_clean_fence_txt text := nullif(current_setting('ipa.cleanup_fencing_token', true), '');
  v_lease uuid;
  v_fence bigint;
  m record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_active = true THEN
      RAISE EXCEPTION 'STAGING_MUST_BE_INACTIVE';
    END IF;
    IF v_op <> 'staging' OR v_lease_txt IS NULL OR v_fence_txt IS NULL THEN
      RAISE EXCEPTION 'STALE_INDEXING_LEASE: missing staging context on INSERT';
    END IF;
    v_lease := v_lease_txt::uuid;
    v_fence := v_fence_txt::bigint;
    SELECT * INTO m FROM source_index_manifests WHERE id = NEW.manifest_id FOR KEY SHARE;
    IF NOT FOUND
       OR m.indexing_lease_token IS DISTINCT FROM v_lease
       OR m.active_fencing_token IS DISTINCT FROM v_fence
       OR NEW.staging_fencing_token IS DISTINCT FROM v_fence
       OR m.leased_generation IS DISTINCT FROM NEW.index_generation
       OR m.indexing_lease_expires_at IS NULL
       OR m.indexing_lease_expires_at <= clock_timestamp() THEN
      RAISE EXCEPTION 'STALE_INDEXING_LEASE: INSERT rejected';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- 15 always-immutable identity/provenance columns
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.manifest_id IS DISTINCT FROM OLD.manifest_id
       OR NEW.index_generation IS DISTINCT FROM OLD.index_generation
       OR NEW.staging_fencing_token IS DISTINCT FROM OLD.staging_fencing_token
       OR NEW.subject_id IS DISTINCT FROM OLD.subject_id
       OR NEW.origin IS DISTINCT FROM OLD.origin
       OR NEW.source_kind IS DISTINCT FROM OLD.source_kind
       OR NEW.document_version_id IS DISTINCT FROM OLD.document_version_id
       OR NEW.document_category IS DISTINCT FROM OLD.document_category
       OR NEW.amendment_id IS DISTINCT FROM OLD.amendment_id
       OR NEW.amendment_kind IS DISTINCT FROM OLD.amendment_kind
       OR NEW.pinned_curriculum_version_id IS DISTINCT FROM OLD.pinned_curriculum_version_id
       OR NEW.visibility IS DISTINCT FROM OLD.visibility
       OR NEW.chunk_index IS DISTINCT FROM OLD.chunk_index
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'CHUNK_IDENTITY_IMMUTABLE';
    END IF;

    IF v_lease_txt IS NULL OR v_fence_txt IS NULL THEN
      RAISE EXCEPTION 'STALE_INDEXING_LEASE: missing context on UPDATE';
    END IF;
    v_lease := v_lease_txt::uuid;
    v_fence := v_fence_txt::bigint;
    SELECT * INTO m FROM source_index_manifests WHERE id = OLD.manifest_id FOR KEY SHARE;
    IF NOT FOUND
       OR m.indexing_lease_token IS DISTINCT FROM v_lease
       OR m.active_fencing_token IS DISTINCT FROM v_fence
       OR m.indexing_lease_expires_at IS NULL
       OR m.indexing_lease_expires_at <= clock_timestamp() THEN
      RAISE EXCEPTION 'STALE_INDEXING_LEASE: UPDATE rejected';
    END IF;

    IF OLD.is_active = true OR NEW.is_active = true THEN
      IF v_op <> 'activation' THEN
        RAISE EXCEPTION 'ACTIVE_CHUNK_IMMUTABLE: staging operations cannot mutate active chunks';
      END IF;
      -- 13 activation-immutable content/embedding/metadata columns (only is_active may flip)
      IF NEW.element_kind IS DISTINCT FROM OLD.element_kind
         OR NEW.page_number IS DISTINCT FROM OLD.page_number
         OR NEW.section IS DISTINCT FROM OLD.section
         OR NEW.location IS DISTINCT FROM OLD.location
         OR NEW.content IS DISTINCT FROM OLD.content
         OR NEW.content_sha256 IS DISTINCT FROM OLD.content_sha256
         OR NEW.embedding IS DISTINCT FROM OLD.embedding
         OR NEW.embedding_provider IS DISTINCT FROM OLD.embedding_provider
         OR NEW.embedding_model IS DISTINCT FROM OLD.embedding_model
         OR NEW.embedding_model_digest IS DISTINCT FROM OLD.embedding_model_digest
         OR NEW.embedding_dimensions IS DISTINCT FROM OLD.embedding_dimensions
         OR NEW.is_mock IS DISTINCT FROM OLD.is_mock
         OR NEW.metadata_json IS DISTINCT FROM OLD.metadata_json THEN
        RAISE EXCEPTION 'ACTIVATION_IMMUTABLE_COLUMNS: only is_active may change during activation';
      END IF;

      IF OLD.is_active = true AND NEW.is_active = false THEN
        RETURN NEW;
      END IF;
      IF OLD.is_active = false AND NEW.is_active = true THEN
        IF OLD.index_generation IS DISTINCT FROM m.leased_generation
           OR OLD.staging_fencing_token IS DISTINCT FROM v_fence
           OR OLD.index_generation <= m.active_generation THEN
          RAISE EXCEPTION 'STALE_INDEXING_LEASE: invalid activation target generation';
        END IF;
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'ACTIVE_CHUNK_IMMUTABLE: invalid active update rejected';
    END IF;

    IF v_op <> 'staging'
       OR OLD.index_generation IS DISTINCT FROM m.leased_generation
       OR OLD.staging_fencing_token IS DISTINCT FROM v_fence THEN
      RAISE EXCEPTION 'STALE_INDEXING_LEASE: staging UPDATE rejected';
    END IF;
    RETURN NEW;
  END IF;

  -- TG_OP = 'DELETE'
  SELECT * INTO m FROM source_index_manifests WHERE id = OLD.manifest_id FOR KEY SHARE;
  -- Parent manifest already deleted (ON DELETE CASCADE from subject/manifest removal): allow.
  IF NOT FOUND THEN
    RETURN OLD;
  END IF;

  IF OLD.is_active = true THEN
    RAISE EXCEPTION 'ACTIVE_CHUNK_DELETE_FORBIDDEN';
  END IF;

  IF v_op = 'reaper_cleanup' THEN
    IF v_clean_gen_txt IS NULL OR v_clean_fence_txt IS NULL
       OR OLD.index_generation IS DISTINCT FROM v_clean_gen_txt::int
       OR OLD.staging_fencing_token IS DISTINCT FROM v_clean_fence_txt::bigint
       OR OLD.index_generation = m.active_generation
       OR OLD.index_generation = m.leased_generation
       OR m.active_fencing_token <= OLD.staging_fencing_token THEN
      RAISE EXCEPTION 'INVALID_REAPER_CLEANUP_TARGET';
    END IF;
    RETURN OLD;
  END IF;

  IF v_op = 'activation' THEN
    IF v_lease_txt IS NULL OR v_fence_txt IS NULL
       OR m.activated_lease_token IS DISTINCT FROM v_lease_txt::uuid
       OR m.active_fencing_token IS DISTINCT FROM v_fence_txt::bigint
       OR m.activated_lease_expires_at IS NULL
       OR m.activated_lease_expires_at <= clock_timestamp()
       OR OLD.index_generation >= m.active_generation THEN
      RAISE EXCEPTION 'INVALID_ACTIVATION_PURGE_TARGET';
    END IF;
    RETURN OLD;
  END IF;

  IF v_op <> 'staging' OR v_lease_txt IS NULL OR v_fence_txt IS NULL THEN
    RAISE EXCEPTION 'STALE_INDEXING_LEASE: missing staging context on DELETE';
  END IF;
  v_lease := v_lease_txt::uuid;
  v_fence := v_fence_txt::bigint;
  IF m.indexing_lease_token IS DISTINCT FROM v_lease
     OR m.active_fencing_token IS DISTINCT FROM v_fence
     OR OLD.staging_fencing_token IS DISTINCT FROM v_fence
     OR OLD.index_generation IS DISTINCT FROM m.leased_generation
     OR m.indexing_lease_expires_at IS NULL
     OR m.indexing_lease_expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'STALE_INDEXING_LEASE: DELETE rejected';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER source_chunks_mutation_fence
  BEFORE INSERT OR UPDATE OR DELETE ON source_chunks
  FOR EACH ROW EXECUTE FUNCTION enforce_source_chunk_mutation_fence();

CREATE FUNCTION verify_source_chunk_lease_at_commit() RETURNS trigger AS $$
DECLARE
  v_op text := coalesce(nullif(current_setting('ipa.indexing_op', true), ''), 'staging');
  v_lease_txt text := nullif(current_setting('ipa.indexing_lease_token', true), '');
  v_fence_txt text := nullif(current_setting('ipa.indexing_fencing_token', true), '');
  v_manifest_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.manifest_id ELSE NEW.manifest_id END;
  v_gen integer := CASE WHEN TG_OP = 'DELETE' THEN OLD.index_generation ELSE NEW.index_generation END;
  v_chunk_fence bigint := CASE WHEN TG_OP = 'DELETE' THEN OLD.staging_fencing_token ELSE NEW.staging_fencing_token END;
  m record;
BEGIN
  SELECT * INTO m FROM source_index_manifests WHERE id = v_manifest_id;
  -- Parent manifest cascaded away in this transaction: allow commit.
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_op = 'reaper_cleanup' THEN
    IF TG_OP <> 'DELETE'
       OR v_gen = m.active_generation
       OR v_gen = m.leased_generation
       OR m.active_fencing_token <= v_chunk_fence THEN
      RAISE EXCEPTION 'INVALID_REAPER_CLEANUP_AT_COMMIT';
    END IF;
    RETURN NULL;
  END IF;

  IF v_op = 'activation' THEN
    IF v_lease_txt IS NULL OR v_fence_txt IS NULL
       OR m.activated_lease_token IS DISTINCT FROM v_lease_txt::uuid
       OR m.active_fencing_token IS DISTINCT FROM v_fence_txt::bigint
       OR m.activated_lease_expires_at IS NULL
       OR m.activated_lease_expires_at <= clock_timestamp() THEN
      RAISE EXCEPTION 'STALE_INDEXING_LEASE_AT_COMMIT: activation lease expired or manifest not activated';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.is_active = true THEN
      IF NEW.index_generation IS DISTINCT FROM m.active_generation
         OR NEW.staging_fencing_token IS DISTINCT FROM m.active_fencing_token THEN
        RAISE EXCEPTION 'ACTIVATION_GENERATION_MISMATCH_AT_COMMIT';
      END IF;
    ELSIF TG_OP = 'UPDATE' AND NEW.is_active = false THEN
      IF OLD.index_generation >= m.active_generation THEN
        RAISE EXCEPTION 'DEACTIVATION_GENERATION_MISMATCH_AT_COMMIT';
      END IF;
    ELSIF TG_OP = 'DELETE' THEN
      IF OLD.index_generation >= m.active_generation THEN
        RAISE EXCEPTION 'ACTIVATION_PURGE_GENERATION_MISMATCH_AT_COMMIT';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_OP_DURING_ACTIVATION_AT_COMMIT';
    END IF;
    RETURN NULL;
  END IF;

  IF v_lease_txt IS NULL OR v_fence_txt IS NULL
     OR m.indexing_lease_token IS DISTINCT FROM v_lease_txt::uuid
     OR m.active_fencing_token IS DISTINCT FROM v_fence_txt::bigint
     OR m.leased_generation IS DISTINCT FROM v_gen
     OR v_chunk_fence IS DISTINCT FROM v_fence_txt::bigint
     OR m.indexing_lease_expires_at IS NULL
     OR m.indexing_lease_expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'STALE_INDEXING_LEASE_AT_COMMIT: staging lease expired before commit';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER source_chunks_commit_fence
  AFTER INSERT OR UPDATE OR DELETE ON source_chunks
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION verify_source_chunk_lease_at_commit();

-- =============================================================================
-- 6. Privilege-restricted learner retrieval view + dedicated owner transfer
-- =============================================================================
-- Exposes ONLY active, approved, non-superseded, version-compatible,
-- learner-visible ('apprenant') instructor_defined enrichment chunks.
-- Raw official curriculum documents (which default to Formateur-only visibility
-- per Spec4 §3.1) NEVER enter this view in Ticket 07.
-- affected_sessions is read live from instructor_amendments (never metadata_json).

CREATE VIEW learner_eligible_source_chunks
WITH (security_barrier = true, security_invoker = false) AS
SELECT
  sc.id AS chunk_id,
  sc.manifest_id,
  sc.subject_id,
  cv.id AS curriculum_version_id,
  sc.origin,
  sc.source_kind,
  ia.visibility,
  sc.amendment_id,
  sc.amendment_kind,
  sc.pinned_curriculum_version_id,
  ia.affected_sessions,
  sc.chunk_index,
  sc.element_kind,
  sc.location,
  sc.content,
  sc.content_sha256,
  sc.search_tsv,
  sc.embedding,
  sc.embedding_provider,
  sc.embedding_model,
  sc.embedding_model_digest,
  sc.embedding_dimensions,
  sc.is_mock
FROM source_chunks sc
INNER JOIN instructor_amendments ia
  ON ia.id = sc.amendment_id
  AND ia.subject_id = sc.subject_id
INNER JOIN curriculum_versions cv
  ON cv.subject_id = sc.subject_id
  AND cv.status = 'approved'
WHERE sc.is_active = true
  AND sc.origin = 'instructor_defined'
  AND sc.source_kind = 'instructor_amendment'
  AND sc.visibility = 'apprenant'
  AND ia.visibility = 'apprenant'
  AND ia.lifecycle_status = 'approved'
  AND ia.superseded_by_id IS NULL
  AND (
    ia.pinned_curriculum_version_id = cv.id
    OR EXISTS (
      SELECT 1
      FROM amendment_version_compatibilities avc
      WHERE avc.amendment_id = ia.id
        AND avc.curriculum_version_id = cv.id
        AND avc.subject_id = sc.subject_id
        AND avc.revoked_at IS NULL
    )
  );

-- Grant SELECT strictly on the 4 required base tables to the dedicated view owner.
REVOKE ALL ON source_chunks, instructor_amendments, curriculum_versions, amendment_version_compatibilities
  FROM ipa_learner_view_owner, ipa_learner_reader;

GRANT SELECT ON source_chunks, instructor_amendments, curriculum_versions, amendment_version_compatibilities
  TO ipa_learner_view_owner;

-- Temporarily grant CREATE on public strictly for view ownership transfer, then revoke immediately.
GRANT CREATE ON SCHEMA public TO ipa_learner_view_owner;
ALTER VIEW learner_eligible_source_chunks OWNER TO ipa_learner_view_owner;
REVOKE CREATE ON SCHEMA public FROM ipa_learner_view_owner;

-- Lock down view privileges: only ipa_learner_reader receives SELECT.
REVOKE ALL ON learner_eligible_source_chunks FROM PUBLIC;
GRANT SELECT ON learner_eligible_source_chunks TO ipa_learner_reader;

-- =============================================================================
-- 7. Additive provenance extension on ai_run_sources (preserves historical rows)
-- =============================================================================
-- Historical Ticket 06 rows keep location = NULL and chunk_content_sha256 = NULL
-- (never fabricated). Backfill only deterministic origin + document_category from
-- source_document_versions -> source_documents.

ALTER TABLE ai_run_sources
  ALTER COLUMN document_version_id DROP NOT NULL,
  ADD COLUMN origin text CHECK (origin IS NULL OR origin IN ('official', 'instructor_defined')),
  ADD COLUMN document_category text
    CHECK (document_category IS NULL OR document_category IN ('pdm', 'guide_pedagogique', 'guide_evaluation')),
  ADD COLUMN amendment_id uuid REFERENCES instructor_amendments (id),
  ADD COLUMN location text,
  ADD COLUMN chunk_content_sha256 text
    CHECK (chunk_content_sha256 IS NULL OR length(chunk_content_sha256) = 64);

UPDATE ai_run_sources ars
SET
  origin = 'official',
  document_category = sd.category
FROM source_document_versions sdv
INNER JOIN source_documents sd ON sd.id = sdv.document_id
WHERE ars.document_version_id = sdv.id
  AND ars.origin IS NULL;

ALTER TABLE ai_run_sources
  DROP CONSTRAINT ai_run_sources_verification_scope_check;

ALTER TABLE ai_run_sources
  ADD CONSTRAINT ai_run_sources_verification_scope_check
    CHECK (verification_scope IN ('identity_and_scope_only', 'retrieved_chunk_membership')),
  ADD CONSTRAINT ai_run_sources_source_ref_xor_chk
    CHECK (
      (document_version_id IS NOT NULL AND amendment_id IS NULL)
      OR (document_version_id IS NULL AND amendment_id IS NOT NULL)
    ),
  ADD CONSTRAINT ai_run_sources_chunk_provenance_chk
    CHECK (
      chunk_id IS NULL
      OR (
        location IS NOT NULL
        AND length(trim(location)) > 0
        AND chunk_content_sha256 IS NOT NULL
      )
    );

CREATE UNIQUE INDEX ai_run_sources_amendment_dedupe_uidx
  ON ai_run_sources (run_id, retry_epoch, amendment_id, chunk_key, location_key, claim_hash)
  WHERE amendment_id IS NOT NULL;
