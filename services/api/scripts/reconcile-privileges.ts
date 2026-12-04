#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import postgres from "postgres";
import { resolveMigrationDatabaseUrl } from "../src/db/client.js";
import { loadMigrationEnv } from "../src/env.js";

/**
 * Exact 33-table inventory (32 application tables + Owner-only schema_migrations)
 * governed by ADR-10 Decision 8 & C2 Conflict 3 Option A.
 */
export const ALL_33_TABLES = [
  "users",
  "roles",
  "user_roles",
  "subjects",
  "audit_events",
  "source_documents",
  "source_document_versions",
  "curriculum_versions",
  "curriculum_version_sources",
  "modules",
  "sequences",
  "seances",
  "competencies",
  "evaluation_criteria",
  "curriculum_source_links",
  "curriculum_issues",
  "curriculum_corrections",
  "instructor_amendments",
  "amendment_version_compatibilities",
  "curriculum_re_review_flags",
  "ai_runtime_settings",
  "ai_runs",
  "ai_run_checkpoints",
  "ai_run_events",
  "ai_run_sources",
  "ai_run_outputs",
  "background_jobs",
  "job_outbox",
  "source_index_manifests",
  "source_chunks",
  "session_templates",
  "session_template_versions",
  "schema_migrations",
] as const;

export interface ReconcileOptions {
  /**
   * Optional explicit migration owner when running under Arrangement B
   * (bootstrap_superuser invoking SET LOCAL ROLE <migrationOwner>).
   */
  migrationOwner?: string;
}

export interface VerifySecurityOptions {
  /** True ONLY in isolated PG17 test harness; production MUST be false (zero ipa_t8_learner_test). */
  allowLearnerTestRole?: boolean;
  /** Optional explicit expected migration owner. */
  expectedMigrationOwner?: string;
}

export interface SecurityPostureSummary {
  databaseName: string;
  migrationOwner: string;
  auditedTableCount: number;
  auditedRoutineCount: number;
  auditedSequenceCount: number;
}

const SAFE_PG_IDENT = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function quoteIdent(ident: string): string {
  if (!SAFE_PG_IDENT.test(ident)) {
    throw new Error(`Unsafe PostgreSQL identifier rejected: "${ident}"`);
  }
  return `"${ident}"`;
}

/**
 * Resolves and verifies the single migration owner across the 33-table inventory.
 */
export async function resolveVerifiedMigrationOwner(
  client: postgres.Sql,
  expectedOwner?: string,
): Promise<string> {
  const rows = await client<Array<{ relname: string; owner_name: string }>>`
    SELECT c.relname::text AS relname, r.rolname::text AS owner_name
    FROM pg_catalog.pg_class c
    INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    INNER JOIN pg_catalog.pg_roles r ON r.oid = c.relowner
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
    ORDER BY c.relname
  `;

  const discovered = new Set(rows.map((r) => r.relname));
  const missing = ALL_33_TABLES.filter((t) => !discovered.has(t));
  const unexpected = rows.map((r) => r.relname).filter((t) => !(ALL_33_TABLES as readonly string[]).includes(t));
  if (missing.length > 0 || unexpected.length > 0) {
    throw new Error(
      `33-table inventory mismatch: missing=[${missing.join(", ")}] unexpected=[${unexpected.join(", ")}]`,
    );
  }

  const owners = new Set(rows.map((r) => r.owner_name));
  if (owners.size !== 1) {
    throw new Error(
      `Expected single migration owner across all 33 tables, found: ${[...owners].join(", ")}`,
    );
  }
  const owner = [...owners][0]!;
  if (expectedOwner && owner !== expectedOwner) {
    throw new Error(`Expected migration owner "${expectedOwner}", found "${owner}".`);
  }
  return owner;
}

/**
 * Idempotent Phase 1 -> Phase 2A -> Phase 2B privilege, ownership, and default-ACL
 * reconciliation (ADR-10 Decision 8, Decision 10 Part 1, C2 Conflicts 1-3).
 *
 * Safe to run after fresh migrations AND after `pg_restore --no-owner --no-privileges`.
 */
export async function reconcileDatabasePrivileges(
  client: postgres.Sql,
  options: ReconcileOptions = {},
): Promise<{ migrationOwner: string }> {
  const verifiedOwner = await resolveVerifiedMigrationOwner(client, options.migrationOwner);
  const quotedOwner = quoteIdent(verifiedOwner);

  await client.begin(async (tx) => {
    const initRows = await tx<
      Array<{ current_user: string; is_super: boolean }>
    >`
      SELECT current_user::text AS current_user, r.rolsuper AS is_super
      FROM pg_catalog.pg_roles r
      WHERE r.rolname = current_user
    `;
    const initRow = initRows[0];
    if (!initRow) {
      throw new Error("Unable to resolve current_user during privilege reconciliation.");
    }
    const { current_user: initialUser, is_super: isSuper } = initRow;

    // Ensure required internal roles exist (important after restore into fresh cluster)
    if (isSuper) {
      await tx.unsafe(`
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'ipa_api') THEN
            CREATE ROLE ipa_api NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
          ELSE
            ALTER ROLE ipa_api NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
          END IF;

          IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'ipa_worker') THEN
            CREATE ROLE ipa_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
          ELSE
            ALTER ROLE ipa_worker NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
          END IF;

          IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'ipa_lock_helper_owner') THEN
            CREATE ROLE ipa_lock_helper_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
          ELSE
            ALTER ROLE ipa_lock_helper_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
          END IF;

          IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'ipa_learner_view_owner') THEN
            CREATE ROLE ipa_learner_view_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
          ELSE
            ALTER ROLE ipa_learner_view_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
          END IF;

          IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'ipa_learner_reader') THEN
            CREATE ROLE ipa_learner_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
          ELSE
            ALTER ROLE ipa_learner_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
          END IF;
        END
        $$;
      `);

      // Closed pg_auth_members allowlist: INHERIT FALSE, SET TRUE, ADMIN FALSE
      await tx.unsafe(`REVOKE ipa_learner_reader FROM ${quotedOwner}`);
      await tx.unsafe(
        `GRANT ipa_lock_helper_owner TO ${quotedOwner} WITH INHERIT FALSE, SET TRUE, ADMIN FALSE`,
      );
      await tx.unsafe(
        `GRANT ipa_learner_view_owner TO ${quotedOwner} WITH INHERIT FALSE, SET TRUE, ADMIN FALSE`,
      );
    }

    // Arrangement B: explicitly switch to v_verified_migration_owner if running as bootstrap superuser
    if (initialUser !== verifiedOwner) {
      await tx.unsafe(`SET LOCAL ROLE ${quotedOwner}`);
    }

    const phase1Rows = await tx<Array<{ current_user: string }>>`
      SELECT current_user::text AS current_user
    `;
    const phase1User = phase1Rows[0]?.current_user;
    if (phase1User !== verifiedOwner) {
      throw new Error(
        `Phase 1 identity mismatch: expected current_user="${verifiedOwner}", got "${phase1User}".`,
      );
    }

    // Phase 1: Re-assert ownership (post pg_restore --no-owner), DB/schema/table/routine/sequence/default ACLs
    await tx.unsafe(`
      DO $$
      DECLARE
        v_owner text := current_user;
        v_db text := pg_catalog.current_database();
        v_tbl text;
        v_fn record;
        v_seq record;
        v_def_ns record;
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
        -- Database privileges (Micro-Decision 1.4)
        EXECUTE pg_catalog.format(
          'REVOKE ALL ON DATABASE %I FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader',
          v_db
        );
        EXECUTE pg_catalog.format(
          'GRANT CONNECT ON DATABASE %I TO %I, ipa_api, ipa_worker, ipa_learner_reader',
          v_db, v_owner
        );

        -- Schema privileges (G1 policy)
        REVOKE ALL ON SCHEMA public FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader;
        GRANT USAGE ON SCHEMA public TO PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader;

        REVOKE ALL ON SCHEMA ipa_internal FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader;
        GRANT USAGE ON SCHEMA ipa_internal TO ipa_lock_helper_owner, ipa_api, ipa_worker;

        -- Re-assert ipa_internal helper ownership (needed after pg_restore --no-owner)
        IF EXISTS (
          SELECT 1 FROM pg_catalog.pg_proc p
          INNER JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'ipa_internal'
            AND p.proname IN ('assert_curriculum_version_approved_for_share', 'lock_and_verify_plan_stage5_context')
            AND p.proowner <> (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'ipa_lock_helper_owner')
        ) THEN
          GRANT CREATE ON SCHEMA ipa_internal TO ipa_lock_helper_owner;
          ALTER FUNCTION ipa_internal.assert_curriculum_version_approved_for_share(uuid) OWNER TO ipa_lock_helper_owner;
          ALTER FUNCTION ipa_internal.lock_and_verify_plan_stage5_context(uuid, uuid, integer, uuid, uuid[]) OWNER TO ipa_lock_helper_owner;
          REVOKE CREATE ON SCHEMA ipa_internal FROM ipa_lock_helper_owner;
        END IF;

        -- Re-assert learner_eligible_source_chunks ownership (needed after pg_restore --no-owner)
        IF EXISTS (
          SELECT 1 FROM pg_catalog.pg_class c
          INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public'
            AND c.relname = 'learner_eligible_source_chunks'
            AND c.relowner <> (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'ipa_learner_view_owner')
        ) THEN
          GRANT CREATE ON SCHEMA public TO ipa_learner_view_owner;
          ALTER VIEW public.learner_eligible_source_chunks OWNER TO ipa_learner_view_owner;
          REVOKE CREATE ON SCHEMA public FROM ipa_learner_view_owner;
        END IF;

        -- Per-table REVOKE ALL across all 33 tables
        FOREACH v_tbl IN ARRAY v_all_tables LOOP
          EXECUTE pg_catalog.format(
            'REVOKE ALL ON TABLE public.%I FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader',
            v_tbl
          );
        END LOOP;

        -- ipa_learner_view_owner exact 4-table SELECT
        GRANT SELECT ON public.source_chunks, public.instructor_amendments, public.curriculum_versions, public.amendment_version_compatibilities
          TO ipa_learner_view_owner;

        -- ipa_lock_helper_owner exact minimum column-scoped grants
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

        -- Complete 33-table ipa_api grant matrix
        GRANT SELECT ON public.users, public.roles, public.user_roles, public.ai_run_checkpoints, public.ai_run_sources, public.ai_run_outputs, public.source_chunks TO ipa_api;
        GRANT SELECT, INSERT ON public.audit_events, public.ai_run_events, public.curriculum_version_sources, public.curriculum_corrections, public.background_jobs, public.sequences, public.seances TO ipa_api;
        GRANT SELECT, INSERT, UPDATE ON public.source_documents, public.curriculum_versions, public.curriculum_issues, public.instructor_amendments, public.amendment_version_compatibilities, public.curriculum_re_review_flags, public.ai_runtime_settings, public.ai_runs, public.job_outbox, public.session_templates, public.session_template_versions TO ipa_api;
        GRANT SELECT, INSERT, DELETE ON public.modules, public.competencies, public.evaluation_criteria, public.curriculum_source_links TO ipa_api;
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.subjects TO ipa_api;
        GRANT SELECT, INSERT, UPDATE (parser_version, page_count, extraction_status, extracted_at, updated_at) ON public.source_document_versions TO ipa_api;
        GRANT SELECT, INSERT (subject_id), UPDATE (status, last_error, updated_at) ON public.source_index_manifests TO ipa_api;

        -- Complete 33-table ipa_worker grant matrix
        GRANT INSERT ON public.audit_events, public.ai_run_events TO ipa_worker;
        GRANT SELECT ON public.subjects, public.source_documents, public.source_document_versions, public.curriculum_versions, public.curriculum_version_sources, public.modules, public.sequences, public.seances, public.competencies, public.evaluation_criteria, public.curriculum_source_links, public.instructor_amendments, public.amendment_version_compatibilities, public.ai_runtime_settings, public.session_templates TO ipa_worker;
        GRANT SELECT, UPDATE ON public.ai_runs, public.background_jobs TO ipa_worker;
        GRANT SELECT, INSERT ON public.ai_run_checkpoints, public.ai_run_sources, public.ai_run_outputs, public.session_template_versions TO ipa_worker;
        GRANT SELECT, INSERT, UPDATE ON public.job_outbox TO ipa_worker;
        GRANT SELECT, INSERT (subject_id), UPDATE ON public.source_index_manifests TO ipa_worker;
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.source_chunks TO ipa_worker;

        -- Non-extension sequences in public / ipa_internal
        FOR v_seq IN
          SELECT n.nspname, c.relname
          FROM pg_catalog.pg_class c
          INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          WHERE c.relkind = 'S'
            AND n.nspname IN ('public', 'ipa_internal')
            AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
        LOOP
          EXECUTE pg_catalog.format(
            'REVOKE ALL ON SEQUENCE %I.%I FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader',
            v_seq.nspname, v_seq.relname
          );
        END LOOP;

        -- Owner-owned non-extension routines in public / ipa_internal
        FOR v_fn IN
          SELECT n.nspname, p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid) AS args
          FROM pg_catalog.pg_proc p
          INNER JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname IN ('public', 'ipa_internal')
            AND p.proowner = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = v_owner)
            AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
        LOOP
          EXECUTE pg_catalog.format(
            'REVOKE ALL ON ROUTINE %I.%I(%s) FROM PUBLIC, ipa_api, ipa_worker, ipa_lock_helper_owner, ipa_learner_view_owner, ipa_learner_reader',
            v_fn.nspname, v_fn.proname, v_fn.args
          );
        END LOOP;

        -- PG17 pg_default_acl: global + per-schema cleanup for migration owner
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

        -- Phase 2A: Reconcile ipa_internal helper functions as ipa_lock_helper_owner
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

        -- Phase 2B: Reconcile public.learner_eligible_source_chunks as ipa_learner_view_owner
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
    `);
  });

  return { migrationOwner: verifiedOwner };
}

/**
 * Verifies full post-migration / post-restore C2 security posture (ADR-10 Decision 8,
 * Decision 10 Part 1, and C2 Conflicts 1, 2, 3). Throws a descriptive error on any drift.
 */
export async function verifyDatabaseSecurityPosture(
  client: postgres.Sql,
  options: VerifySecurityOptions = {},
): Promise<SecurityPostureSummary> {
  const allowLearnerTestRole = options.allowLearnerTestRole ?? false;
  const migrationOwner = await resolveVerifiedMigrationOwner(client, options.expectedMigrationOwner);
  const dbNameRows = await client<Array<{ db_name: string }>>`
    SELECT current_database()::text AS db_name
  `;
  const databaseName = dbNameRows[0]?.db_name;
  if (!databaseName) {
    throw new Error("Unable to resolve current_database() during security posture verification.");
  }

  // 1. Production absence of test-only ipa_t8_learner_test
  if (!allowLearnerTestRole) {
    const [testRole] = await client<Array<{ exists: boolean }>>`
      SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'ipa_t8_learner_test') AS exists
    `;
    if (testRole?.exists) {
      throw new Error(
        'Security posture violation: test-only role "ipa_t8_learner_test" must not exist in production.',
      );
    }
  }

  // 2. Non-NULL datacl + PUBLIC database privilege catalog-vs-effective agreement
  const [dbAudit] = await client<
    Array<{
      datacl_is_null: boolean;
      eff_pub_connect: boolean;
      eff_pub_temp: boolean;
      eff_pub_create: boolean;
      cat_pub_connect: boolean;
      cat_pub_temp: boolean;
      cat_pub_create: boolean;
    }>
  >`
    SELECT
      d.datacl IS NULL AS datacl_is_null,
      has_database_privilege('public', d.datname, 'CONNECT') AS eff_pub_connect,
      has_database_privilege('public', d.datname, 'TEMP') AS eff_pub_temp,
      has_database_privilege('public', d.datname, 'CREATE') AS eff_pub_create,
      EXISTS (
        SELECT 1 FROM aclexplode(COALESCE(d.datacl, acldefault('d', d.datdba))) a
        WHERE a.grantee = 0 AND a.privilege_type = 'CONNECT'
      ) AS cat_pub_connect,
      EXISTS (
        SELECT 1 FROM aclexplode(COALESCE(d.datacl, acldefault('d', d.datdba))) a
        WHERE a.grantee = 0 AND a.privilege_type = 'TEMPORARY'
      ) AS cat_pub_temp,
      EXISTS (
        SELECT 1 FROM aclexplode(COALESCE(d.datacl, acldefault('d', d.datdba))) a
        WHERE a.grantee = 0 AND a.privilege_type = 'CREATE'
      ) AS cat_pub_create
    FROM pg_catalog.pg_database d
    WHERE d.datname = current_database()
  `;

  if (
    !dbAudit ||
    dbAudit.datacl_is_null ||
    dbAudit.eff_pub_connect ||
    dbAudit.eff_pub_temp ||
    dbAudit.eff_pub_create ||
    dbAudit.eff_pub_connect !== dbAudit.cat_pub_connect ||
    dbAudit.eff_pub_temp !== dbAudit.cat_pub_temp ||
    dbAudit.eff_pub_create !== dbAudit.cat_pub_create
  ) {
    throw new Error(`Database ACL posture violation on "${databaseName}": ${JSON.stringify(dbAudit)}`);
  }

  // 3. Approved G1 Schema PUBLIC policy (public vs ipa_internal)
  const schemaRows = await client<
    Array<{
      nspname: string;
      eff_pub_usage: boolean;
      eff_pub_create: boolean;
      cat_pub_usage: boolean;
      cat_pub_create: boolean;
    }>
  >`
    SELECT
      n.nspname::text AS nspname,
      has_schema_privilege('public', n.nspname, 'USAGE') AS eff_pub_usage,
      has_schema_privilege('public', n.nspname, 'CREATE') AS eff_pub_create,
      EXISTS (
        SELECT 1 FROM aclexplode(COALESCE(n.nspacl, acldefault('n', n.nspowner))) a
        WHERE a.grantee = 0 AND a.privilege_type = 'USAGE'
      ) AS cat_pub_usage,
      EXISTS (
        SELECT 1 FROM aclexplode(COALESCE(n.nspacl, acldefault('n', n.nspowner))) a
        WHERE a.grantee = 0 AND a.privilege_type = 'CREATE'
      ) AS cat_pub_create
    FROM pg_catalog.pg_namespace n
    WHERE n.nspname IN ('public', 'ipa_internal')
  `;
  const schemaMap = new Map(schemaRows.map((r) => [r.nspname, r]));
  const pubSchema = schemaMap.get("public");
  const internalSchema = schemaMap.get("ipa_internal");
  if (
    !pubSchema ||
    !pubSchema.eff_pub_usage ||
    pubSchema.eff_pub_create ||
    pubSchema.eff_pub_usage !== pubSchema.cat_pub_usage ||
    pubSchema.eff_pub_create !== pubSchema.cat_pub_create
  ) {
    throw new Error(`Schema public G1 policy violation: ${JSON.stringify(pubSchema)}`);
  }
  if (
    !internalSchema ||
    internalSchema.eff_pub_usage ||
    internalSchema.eff_pub_create ||
    internalSchema.eff_pub_usage !== internalSchema.cat_pub_usage ||
    internalSchema.eff_pub_create !== internalSchema.cat_pub_create
  ) {
    throw new Error(`Schema ipa_internal G1 policy violation: ${JSON.stringify(internalSchema)}`);
  }

  // 4. Non-extension routines in public & ipa_internal: non-NULL proacl & zero PUBLIC EXECUTE
  const routineRows = await client<
    Array<{
      nspname: string;
      proname: string;
      proowner: string;
      prosecdef: boolean;
      proconfig: string[] | null;
      proacl_is_null: boolean;
      eff_pub_exec: boolean;
      cat_pub_exec: boolean;
    }>
  >`
    SELECT
      n.nspname::text AS nspname,
      p.proname::text AS proname,
      r.rolname::text AS proowner,
      p.prosecdef,
      p.proconfig,
      p.proacl IS NULL AS proacl_is_null,
      has_function_privilege('public', p.oid, 'EXECUTE') AS eff_pub_exec,
      EXISTS (
        SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
        WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
      ) AS cat_pub_exec
    FROM pg_catalog.pg_proc p
    INNER JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    INNER JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
    WHERE n.nspname IN ('public', 'ipa_internal')
      AND p.prokind IN ('f', 'p', 'a', 'w')
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e'
      )
  `;

  for (const fn of routineRows) {
    if (fn.proacl_is_null || fn.eff_pub_exec || fn.cat_pub_exec || fn.eff_pub_exec !== fn.cat_pub_exec) {
      throw new Error(
        `Routine ACL violation on ${fn.nspname}.${fn.proname}: proacl_is_null=${fn.proacl_is_null} eff_pub_exec=${fn.eff_pub_exec} cat_pub_exec=${fn.cat_pub_exec}`,
      );
    }
    if (fn.nspname === "ipa_internal") {
      const hasPinnedSearchPath =
        Array.isArray(fn.proconfig) && fn.proconfig.includes("search_path=pg_catalog, pg_temp");
      if (!fn.prosecdef || fn.proowner !== "ipa_lock_helper_owner" || !hasPinnedSearchPath) {
        throw new Error(
          `ipa_internal helper hardening violation on ${fn.proname}: owner=${fn.proowner}, secdef=${fn.prosecdef}, proconfig=${JSON.stringify(fn.proconfig)}`,
        );
      }
    }
  }

  // 5. Inventory-based non-extension sequence audit (lowercase 's' in acldefault)
  const seqRows = await client<
    Array<{
      nspname: string;
      relname: string;
      eff_pub_usage: boolean;
      cat_pub_usage: boolean;
    }>
  >`
    SELECT
      n.nspname::text AS nspname,
      c.relname::text AS relname,
      has_sequence_privilege('public', c.oid, 'USAGE') AS eff_pub_usage,
      EXISTS (
        SELECT 1 FROM aclexplode(COALESCE(c.relacl, acldefault('s', c.relowner))) a
        WHERE a.grantee = 0 AND a.privilege_type = 'USAGE'
      ) AS cat_pub_usage
    FROM pg_catalog.pg_class c
    INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind = 'S'
      AND n.nspname IN ('public', 'ipa_internal')
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e'
      )
  `;
  if (seqRows.length > 0) {
    throw new Error(
      `Unexpected non-extension sequence(s) discovered without review: ${seqRows.map((s) => `${s.nspname}.${s.relname}`).join(", ")}`,
    );
  }

  // 6. PG17 pg_default_acl audit strictly across ('r', 'S', 'f', 'T', 'n')
  const defAclRows = await client<
    Array<{
      owner_name: string;
      defaclnamespace: string;
      defaclobjtype: string;
      has_non_owner_grant: boolean;
    }>
  >`
    SELECT
      r.rolname::text AS owner_name,
      da.defaclnamespace::text AS defaclnamespace,
      da.defaclobjtype::text AS defaclobjtype,
      EXISTS (
        SELECT 1
        FROM aclexplode(da.defaclacl) a
        WHERE a.grantee <> da.defaclrole
      ) AS has_non_owner_grant
    FROM pg_catalog.pg_default_acl da
    INNER JOIN pg_catalog.pg_roles r ON r.oid = da.defaclrole
  `;
  const validObjTypes = new Set(["r", "S", "f", "T", "n"]);
  let hasGlobalFnOverride = false;
  for (const row of defAclRows) {
    if (!validObjTypes.has(row.defaclobjtype)) {
      throw new Error(`Unexpected pg_default_acl defaclobjtype: ${row.defaclobjtype}`);
    }
    if (row.has_non_owner_grant) {
      throw new Error(
        `Unexpected non-owner grant in pg_default_acl for role=${row.owner_name} ns=${row.defaclnamespace} type=${row.defaclobjtype}`,
      );
    }
    if (row.owner_name === migrationOwner && row.defaclnamespace === "0" && row.defaclobjtype === "f") {
      hasGlobalFnOverride = true;
    }
  }
  if (!hasGlobalFnOverride) {
    throw new Error(
      `Missing mandatory global pg_default_acl override (${migrationOwner}, 0, 'f') revoking PUBLIC EXECUTE on future functions.`,
    );
  }

  // 7. Closed pg_auth_members allowlist (strictly INHERIT FALSE, SET TRUE, ADMIN FALSE)
  const memberRows = await client<
    Array<{
      role_name: string;
      member_name: string;
      inherit_option: boolean;
      set_option: boolean;
      admin_option: boolean;
    }>
  >`
    SELECT
      r.rolname::text AS role_name,
      m.rolname::text AS member_name,
      am.inherit_option,
      am.set_option,
      am.admin_option
    FROM pg_catalog.pg_auth_members am
    INNER JOIN pg_catalog.pg_roles r ON r.oid = am.roleid
    INNER JOIN pg_catalog.pg_roles m ON m.oid = am.member
    WHERE r.rolname NOT LIKE 'pg_%'
      AND m.rolname NOT LIKE 'pg_%'
  `;

  const allowedPairs = new Set<string>([
    `ipa_lock_helper_owner:${migrationOwner}`,
    `ipa_learner_view_owner:${migrationOwner}`,
  ]);
  if (allowLearnerTestRole) {
    allowedPairs.add("ipa_learner_reader:ipa_t8_learner_test");
  }

  const seenPairs = new Set<string>();
  for (const m of memberRows) {
    const key = `${m.role_name}:${m.member_name}`;
    if (!allowedPairs.has(key)) {
      throw new Error(`Unauthorized pg_auth_members entry: ${key}`);
    }
    if (m.inherit_option !== false || m.set_option !== true || m.admin_option !== false) {
      throw new Error(
        `Invalid pg_auth_members options on ${key}: inherit=${m.inherit_option}, set=${m.set_option}, admin=${m.admin_option}`,
      );
    }
    seenPairs.add(key);
  }
  for (const required of allowedPairs) {
    if (!seenPairs.has(required)) {
      throw new Error(`Missing required pg_auth_members entry: ${required}`);
    }
  }

  // 8. Verify critical C2 Conflict 2 & ADR-09 D3 triggers and constraints are enabled
  const triggerRows = await client<Array<{ tgname: string; tgenabled: string }>>`
    SELECT t.tgname::text AS tgname, t.tgenabled::text AS tgenabled
    FROM pg_catalog.pg_trigger t
    WHERE NOT t.tgisinternal
      AND t.tgname IN (
        'ai_run_outputs_immutable',
        'ai_run_sources_immutable',
        'source_index_manifests_api_update_guard',
        'plan_run_source_snapshot_membership',
        'plan_stage5_provenance_completeness'
      )
  `;
  const triggerMap = new Map(triggerRows.map((r) => [r.tgname, r.tgenabled]));
  for (const requiredTrigger of [
    "ai_run_outputs_immutable",
    "ai_run_sources_immutable",
    "source_index_manifests_api_update_guard",
    "plan_run_source_snapshot_membership",
    "plan_stage5_provenance_completeness",
  ]) {
    if (triggerMap.get(requiredTrigger) !== "O") {
      throw new Error(
        `Required security trigger "${requiredTrigger}" missing or disabled (state=${triggerMap.get(requiredTrigger) ?? "missing"}).`,
      );
    }
  }

  const [chkRow] = await client<Array<{ exists: boolean }>>`
    SELECT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_constraint c
      INNER JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
      WHERE t.relname = 'source_index_manifests'
        AND c.conname = 'source_index_manifests_indexed_requires_gen_chk'
        AND c.convalidated = true
    ) AS exists
  `;
  if (!chkRow?.exists) {
    throw new Error("Missing or unvalidated source_index_manifests_indexed_requires_gen_chk constraint.");
  }

  // 9. Verify learner_eligible_source_chunks ownership & strict SELECT for ipa_learner_reader only
  const [viewAudit] = await client<
    Array<{
      owner_name: string;
      reader_select: boolean;
      api_select: boolean;
      worker_select: boolean;
      pub_select: boolean;
    }>
  >`
    SELECT
      r.rolname::text AS owner_name,
      has_table_privilege('ipa_learner_reader', c.oid, 'SELECT') AS reader_select,
      has_table_privilege('ipa_api', c.oid, 'SELECT') AS api_select,
      has_table_privilege('ipa_worker', c.oid, 'SELECT') AS worker_select,
      has_table_privilege('public', c.oid, 'SELECT') AS pub_select
    FROM pg_catalog.pg_class c
    INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    INNER JOIN pg_catalog.pg_roles r ON r.oid = c.relowner
    WHERE n.nspname = 'public'
      AND c.relname = 'learner_eligible_source_chunks'
  `;
  if (
    !viewAudit ||
    viewAudit.owner_name !== "ipa_learner_view_owner" ||
    !viewAudit.reader_select ||
    viewAudit.api_select ||
    viewAudit.worker_select ||
    viewAudit.pub_select
  ) {
    throw new Error(`learner_eligible_source_chunks posture violation: ${JSON.stringify(viewAudit)}`);
  }

  // 10. Verify pg_db_role_setting has zero unexpected overrides on runtime/helper/learner roles
  const settingRows = await client<Array<{ rolname: string; setconfig: string[] }>>`
    SELECT r.rolname::text AS rolname, s.setconfig
    FROM pg_catalog.pg_db_role_setting s
    INNER JOIN pg_catalog.pg_roles r ON r.oid = s.setrole
    WHERE r.rolname IN (
      'ipa_api',
      'ipa_worker',
      'ipa_lock_helper_owner',
      'ipa_learner_view_owner',
      'ipa_learner_reader',
      'ipa_t8_learner_test'
    )
  `;
  if (settingRows.length > 0) {
    throw new Error(
      `Unexpected pg_db_role_setting overrides found on runtime/internal roles: ${JSON.stringify(settingRows)}`,
    );
  }

  return {
    databaseName,
    migrationOwner,
    auditedTableCount: ALL_33_TABLES.length,
    auditedRoutineCount: routineRows.length,
    auditedSequenceCount: seqRows.length,
  };
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  const env = loadMigrationEnv();
  const url = resolveMigrationDatabaseUrl(env.MIGRATION_DATABASE_URL, env.MIGRATION_TARGET_DB);
  const client = postgres(url, { max: 1 });
  try {
    await reconcileDatabasePrivileges(client);
    const summary = await verifyDatabaseSecurityPosture(client, { allowLearnerTestRole: false });
    console.log(
      `Privileges reconciled and verified on "${summary.databaseName}" (owner=${summary.migrationOwner}, tables=${summary.auditedTableCount}, routines=${summary.auditedRoutineCount}).`,
    );
  } finally {
    await client.end();
  }
}
