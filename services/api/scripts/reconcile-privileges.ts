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

export type TableName = (typeof ALL_33_TABLES)[number];

export const ALL_TABLE_PRIVILEGES = [
  "SELECT",
  "INSERT",
  "UPDATE",
  "DELETE",
  "TRUNCATE",
  "REFERENCES",
  "TRIGGER",
] as const;

export type TablePrivilege = (typeof ALL_TABLE_PRIVILEGES)[number];

export const COLUMN_PRIVILEGES = ["SELECT", "INSERT", "UPDATE", "REFERENCES"] as const;
export type ColumnPrivilege = (typeof COLUMN_PRIVILEGES)[number];

/**
 * Exact six non-owner principals governed by the 33-table deny-by-default privilege matrix
 * (ADR-10 Decision 8 §8.1–§8.2, C2 Conflicts 1–3, Migration 0013 §11.4).
 */
export const MATRIX_PRINCIPALS = [
  "public",
  "ipa_api",
  "ipa_worker",
  "ipa_lock_helper_owner",
  "ipa_learner_view_owner",
  "ipa_learner_reader",
] as const;

export type MatrixPrincipal = (typeof MATRIX_PRINCIPALS)[number];
export type AuditedPrincipal = MatrixPrincipal | "ipa_t8_learner_test";

export interface TablePrincipalExpectation {
  /** Exact table-level privileges allowed. All other verbs MUST be false (both direct and effective). */
  readonly table: readonly TablePrivilege[];
  /** Exact column-level privileges allowed for verbs NOT granted at table level. */
  readonly columns?: Readonly<Partial<Record<ColumnPrivilege, readonly string[]>>>;
}

const DENIED: TablePrincipalExpectation = { table: [] };

const API_MATRIX: Record<TableName, TablePrincipalExpectation> = {
  users: { table: ["SELECT"] },
  roles: { table: ["SELECT"] },
  user_roles: { table: ["SELECT"] },
  subjects: { table: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  audit_events: { table: ["SELECT", "INSERT"] },
  source_documents: { table: ["SELECT", "INSERT", "UPDATE"] },
  source_document_versions: {
    table: ["SELECT", "INSERT"],
    columns: {
      UPDATE: ["parser_version", "page_count", "extraction_status", "extracted_at", "updated_at"],
    },
  },
  curriculum_versions: { table: ["SELECT", "INSERT", "UPDATE"] },
  curriculum_version_sources: { table: ["SELECT", "INSERT"] },
  modules: { table: ["SELECT", "INSERT", "DELETE"] },
  sequences: { table: ["SELECT", "INSERT"] },
  seances: { table: ["SELECT", "INSERT"] },
  competencies: { table: ["SELECT", "INSERT", "DELETE"] },
  evaluation_criteria: { table: ["SELECT", "INSERT", "DELETE"] },
  curriculum_source_links: { table: ["SELECT", "INSERT", "DELETE"] },
  curriculum_issues: { table: ["SELECT", "INSERT", "UPDATE"] },
  curriculum_corrections: { table: ["SELECT", "INSERT"] },
  instructor_amendments: { table: ["SELECT", "INSERT", "UPDATE"] },
  amendment_version_compatibilities: { table: ["SELECT", "INSERT", "UPDATE"] },
  curriculum_re_review_flags: { table: ["SELECT", "INSERT", "UPDATE"] },
  ai_runtime_settings: { table: ["SELECT", "INSERT", "UPDATE"] },
  ai_runs: { table: ["SELECT", "INSERT", "UPDATE"] },
  ai_run_checkpoints: { table: ["SELECT"] },
  ai_run_events: { table: ["SELECT", "INSERT"] },
  ai_run_sources: { table: ["SELECT"] },
  ai_run_outputs: { table: ["SELECT"] },
  background_jobs: { table: ["SELECT", "INSERT"] },
  job_outbox: { table: ["SELECT", "INSERT", "UPDATE"] },
  source_index_manifests: {
    table: ["SELECT"],
    columns: {
      INSERT: ["subject_id"],
      UPDATE: ["status", "last_error", "updated_at"],
    },
  },
  source_chunks: { table: ["SELECT"] },
  session_templates: { table: ["SELECT", "INSERT", "UPDATE"] },
  session_template_versions: { table: ["SELECT", "INSERT", "UPDATE"] },
  schema_migrations: DENIED,
};

const WORKER_MATRIX: Record<TableName, TablePrincipalExpectation> = {
  users: DENIED,
  roles: DENIED,
  user_roles: DENIED,
  subjects: { table: ["SELECT"] },
  audit_events: { table: ["INSERT"] },
  source_documents: { table: ["SELECT"] },
  source_document_versions: { table: ["SELECT"] },
  curriculum_versions: { table: ["SELECT"] },
  curriculum_version_sources: { table: ["SELECT"] },
  modules: { table: ["SELECT"] },
  sequences: { table: ["SELECT"] },
  seances: { table: ["SELECT"] },
  competencies: { table: ["SELECT"] },
  evaluation_criteria: { table: ["SELECT"] },
  curriculum_source_links: { table: ["SELECT"] },
  curriculum_issues: DENIED,
  curriculum_corrections: DENIED,
  instructor_amendments: { table: ["SELECT"] },
  amendment_version_compatibilities: { table: ["SELECT"] },
  curriculum_re_review_flags: DENIED,
  ai_runtime_settings: { table: ["SELECT"] },
  ai_runs: { table: ["SELECT", "UPDATE"] },
  ai_run_checkpoints: { table: ["SELECT", "INSERT"] },
  ai_run_events: { table: ["INSERT"] },
  ai_run_sources: { table: ["SELECT", "INSERT"] },
  ai_run_outputs: { table: ["SELECT", "INSERT"] },
  background_jobs: { table: ["SELECT", "UPDATE"] },
  job_outbox: { table: ["SELECT", "INSERT", "UPDATE"] },
  source_index_manifests: {
    table: ["SELECT", "UPDATE"],
    columns: {
      INSERT: ["subject_id"],
    },
  },
  source_chunks: { table: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  session_templates: { table: ["SELECT"] },
  session_template_versions: { table: ["SELECT", "INSERT"] },
  schema_migrations: DENIED,
};

const LOCK_HELPER_OWNER_MATRIX: Partial<Record<TableName, TablePrincipalExpectation>> = {
  background_jobs: {
    table: [],
    columns: {
      SELECT: ["id", "run_id", "retry_epoch", "job_type", "status", "lease_token", "lease_expires_at"],
    },
  },
  ai_runs: {
    table: [],
    columns: {
      SELECT: [
        "id",
        "workflow",
        "subject_id",
        "curriculum_version_id",
        "session_template_id",
        "requested_by",
        "status",
        "retry_epoch",
        "input_refs_json",
      ],
    },
  },
  ai_run_checkpoints: {
    table: [],
    columns: {
      SELECT: ["run_id", "retry_epoch", "checkpoint_key", "state_json"],
    },
  },
  subjects: {
    table: [],
    columns: {
      SELECT: ["id", "created_by"],
      UPDATE: ["id"],
    },
  },
  curriculum_versions: {
    table: [],
    columns: {
      SELECT: ["id", "subject_id", "status"],
      UPDATE: ["id"],
    },
  },
  instructor_amendments: {
    table: [],
    columns: {
      SELECT: ["id", "subject_id", "pinned_curriculum_version_id", "lifecycle_status", "superseded_by_id"],
      UPDATE: ["id"],
    },
  },
  amendment_version_compatibilities: {
    table: [],
    columns: {
      SELECT: ["id", "subject_id", "amendment_id", "curriculum_version_id", "revoked_at"],
      UPDATE: ["id"],
    },
  },
  session_templates: {
    table: [],
    columns: {
      SELECT: ["id", "subject_id", "curriculum_version_id"],
      UPDATE: ["id"],
    },
  },
};

const LEARNER_VIEW_OWNER_TABLES = new Set<TableName>([
  "source_chunks",
  "instructor_amendments",
  "curriculum_versions",
  "amendment_version_compatibilities",
]);

/**
 * Authoritative 33-table × 6-principal expected privilege lookup (ADR-10 §8.1–§8.2 & C2 Conflicts 1–3).
 */
export function getExpectedTablePrivileges(
  table: TableName,
  principal: AuditedPrincipal,
): TablePrincipalExpectation {
  switch (principal) {
    case "ipa_api":
      return API_MATRIX[table];
    case "ipa_worker":
      return WORKER_MATRIX[table];
    case "ipa_lock_helper_owner":
      return LOCK_HELPER_OWNER_MATRIX[table] ?? DENIED;
    case "ipa_learner_view_owner":
      return LEARNER_VIEW_OWNER_TABLES.has(table) ? { table: ["SELECT"] } : DENIED;
    case "ipa_learner_reader":
    case "public":
    case "ipa_t8_learner_test":
      return DENIED;
  }
}

export type SecurityCheckStatus =
  | "verified"
  | "not_applicable"
  | "requires_trusted_bootstrap"
  | "failed";

export interface SecurityPostureChecks {
  tablePrivilegeMatrix: SecurityCheckStatus;
  columnPrivilegeMatrix: SecurityCheckStatus;
  roleAttributes: SecurityCheckStatus;
  runtimePasswordCatalog: SecurityCheckStatus;
  databaseAndSchemaBoundaries: SecurityCheckStatus;
  securityDefinerRoutines: SecurityCheckStatus;
  ownershipBoundaries: SecurityCheckStatus;
  defaultPrivileges: SecurityCheckStatus;
  sequenceInventoryAndAcls: SecurityCheckStatus;
  learnerViewAndIsolation: SecurityCheckStatus;
  securityTriggersAndConstraints: SecurityCheckStatus;
  roleSettings: SecurityCheckStatus;
}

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
  /**
   * Optional strict check on whether ipa_t8_learner_test holds CONNECT on the current DB
   * when allowLearnerTestRole is true (true for isolated test DB, false for cloned restore DBs).
   */
  expectLearnerTestConnect?: boolean;
  /** Optional explicit expected migration owner. */
  expectedMigrationOwner?: string;
  /**
   * When true (default), asserts ipa_api and ipa_worker have LOGIN enabled (and verifies
   * non-empty pg_authid passwords whenever current_user has SELECT on pg_catalog.pg_authid).
   */
  requireRuntimeLogin?: boolean;
}

export interface SecurityPostureSummary {
  databaseName: string;
  migrationOwner: string;
  auditedTableCount: number;
  auditedPrincipalCount: number;
  auditedRoutineCount: number;
  auditedSequenceCount: number;
  runtimePasswordCatalogChecked: boolean;
  checks: SecurityPostureChecks;
}

export const REQUIRED_C2_ROLES = [
  "ipa_api",
  "ipa_worker",
  "ipa_lock_helper_owner",
  "ipa_learner_view_owner",
  "ipa_learner_reader",
] as const;

export const INTERNAL_NOLOGIN_ROLES = [
  "ipa_lock_helper_owner",
  "ipa_learner_view_owner",
  "ipa_learner_reader",
] as const;

export const RUNTIME_LOGIN_ROLES = ["ipa_api", "ipa_worker"] as const;

export interface BootstrapPrerequisiteOptions {
  /** When true, requires ipa_api and ipa_worker to have LOGIN (and checks pg_authid password presence if superuser). */
  requireRuntimeLogin?: boolean;
}

export interface BootstrapPrerequisiteResult {
  runtimePasswordCatalogChecked: boolean;
}

type SqlExecutor = postgres.Sql | postgres.TransactionSql;

/**
 * Shared, Arrangement-A-safe catalog verifier for the five C2 roles, their exact non-privileged
 * attributes, optional runtime LOGIN/password checks, and the migration owner's exact
 * pg_auth_members prerequisites (zero role or membership DDL executed).
 */
export async function assertBootstrapRoleAndMembershipPrerequisites(
  client: SqlExecutor,
  migrationOwner: string,
  options: BootstrapPrerequisiteOptions = {},
): Promise<BootstrapPrerequisiteResult> {
  const requireRuntimeLogin = options.requireRuntimeLogin ?? false;

  const roleRows = await client<
    Array<{
      rolname: string;
      rolsuper: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
      rolinherit: boolean;
      rolreplication: boolean;
      rolbypassrls: boolean;
      rolcanlogin: boolean;
    }>
  >`
    SELECT
      r.rolname::text AS rolname,
      r.rolsuper,
      r.rolcreatedb,
      r.rolcreaterole,
      r.rolinherit,
      r.rolreplication,
      r.rolbypassrls,
      r.rolcanlogin
    FROM pg_catalog.pg_roles r
    WHERE r.rolname IN (
      'ipa_api',
      'ipa_worker',
      'ipa_lock_helper_owner',
      'ipa_learner_view_owner',
      'ipa_learner_reader'
    )
  `;

  const roleMap = new Map(roleRows.map((row) => [row.rolname, row]));

  for (const roleName of REQUIRED_C2_ROLES) {
    const role = roleMap.get(roleName);
    if (!role) {
      throw new Error(
        `Bootstrap prerequisite failed: required role "${roleName}" does not exist. Complete trusted bootstrap role provisioning before continuing as "${migrationOwner}".`,
      );
    }
    if (
      role.rolsuper ||
      role.rolcreatedb ||
      role.rolcreaterole ||
      role.rolinherit ||
      role.rolreplication ||
      role.rolbypassrls
    ) {
      throw new Error(
        `Bootstrap prerequisite failed: role "${roleName}" has invalid security attributes (rolsuper=${role.rolsuper}, rolcreatedb=${role.rolcreatedb}, rolcreaterole=${role.rolcreaterole}, rolinherit=${role.rolinherit}, rolreplication=${role.rolreplication}, rolbypassrls=${role.rolbypassrls}). Complete trusted bootstrap before continuing.`,
      );
    }
    if ((INTERNAL_NOLOGIN_ROLES as readonly string[]).includes(roleName) && role.rolcanlogin) {
      throw new Error(
        `Bootstrap prerequisite failed: internal role "${roleName}" must have NOLOGIN (found rolcanlogin=true). Complete trusted bootstrap before continuing.`,
      );
    }
    if (
      requireRuntimeLogin &&
      (RUNTIME_LOGIN_ROLES as readonly string[]).includes(roleName) &&
      !role.rolcanlogin
    ) {
      throw new Error(
        `Bootstrap prerequisite failed: runtime role "${roleName}" must have LOGIN enabled (found rolcanlogin=false). Run trusted bootstrap provision-roles before continuing.`,
      );
    }
  }

  // Verify runtime password presence via pg_catalog.pg_authid when readable (superuser / Arrangement B).
  // Never select, log, or include password hashes in errors.
  let runtimePasswordCatalogChecked = false;
  if (requireRuntimeLogin) {
    const [authidPriv] = await client<Array<{ can_read: boolean }>>`
      SELECT has_table_privilege(current_user, 'pg_catalog.pg_authid', 'SELECT') AS can_read
    `;
    if (authidPriv?.can_read) {
      const pwRows = await client<Array<{ rolname: string; has_password: boolean }>>`
        SELECT
          a.rolname::text AS rolname,
          (a.rolpassword IS NOT NULL AND length(a.rolpassword) > 0) AS has_password
        FROM pg_catalog.pg_authid a
        WHERE a.rolname IN ('ipa_api', 'ipa_worker')
      `;
      const pwMap = new Map(pwRows.map((row) => [row.rolname, row.has_password]));
      for (const runtimeRole of RUNTIME_LOGIN_ROLES) {
        if (!pwMap.get(runtimeRole)) {
          throw new Error(
            `Bootstrap prerequisite failed: runtime role "${runtimeRole}" has no password configured. Run trusted bootstrap provision-roles before continuing.`,
          );
        }
      }
      runtimePasswordCatalogChecked = true;
    }
  }

  // Verify migrationOwner memberships in pg_catalog.pg_auth_members
  const ownerMemberships = await client<
    Array<{
      role_name: string;
      inherit_option: boolean;
      set_option: boolean;
      admin_option: boolean;
    }>
  >`
    SELECT
      r.rolname::text AS role_name,
      am.inherit_option,
      am.set_option,
      am.admin_option
    FROM pg_catalog.pg_auth_members am
    INNER JOIN pg_catalog.pg_roles r ON r.oid = am.roleid
    INNER JOIN pg_catalog.pg_roles m ON m.oid = am.member
    WHERE m.rolname = ${migrationOwner}
      AND r.rolname IN ('ipa_learner_reader', 'ipa_lock_helper_owner', 'ipa_learner_view_owner')
  `;

  if (ownerMemberships.some((row) => row.role_name === "ipa_learner_reader")) {
    throw new Error(
      `Bootstrap prerequisite failed: migration owner "${migrationOwner}" must not be a member of "ipa_learner_reader". Revoke stale membership via trusted bootstrap before continuing.`,
    );
  }

  for (const requiredHelper of ["ipa_lock_helper_owner", "ipa_learner_view_owner"] as const) {
    const matching = ownerMemberships.filter((row) => row.role_name === requiredHelper);
    if (matching.length === 0) {
      throw new Error(
        `Bootstrap prerequisite failed: migration owner "${migrationOwner}" is missing required membership in "${requiredHelper}" (INHERIT FALSE, SET TRUE, ADMIN FALSE). Complete trusted bootstrap before continuing.`,
      );
    }
    const invalid = matching.find(
      (row) => row.inherit_option !== false || row.set_option !== true || row.admin_option !== false,
    );
    if (invalid) {
      throw new Error(
        `Bootstrap prerequisite failed: migration owner "${migrationOwner}" has invalid membership options in "${requiredHelper}" (inherit=${invalid.inherit_option}, set=${invalid.set_option}, admin=${invalid.admin_option}; expected inherit=false, set=true, admin=false). Complete trusted bootstrap before continuing.`,
      );
    }
  }

  return { runtimePasswordCatalogChecked };
}

/**
 * Trusted-bootstrap (superuser-only) role & membership provisioning helper.
 * Creates/hardens all 5 C2 roles and establishes exact (INHERIT FALSE, SET TRUE, ADMIN FALSE)
 * memberships for migrationOwner while revoking any stale ipa_learner_reader membership.
 */
export async function bootstrapRolesAndMemberships(
  client: SqlExecutor,
  migrationOwner: string,
): Promise<void> {
  const quotedOwner = quoteIdent(migrationOwner);
  const [caller] = await client<Array<{ current_user: string; is_super: boolean }>>`
    SELECT current_user::text AS current_user, r.rolsuper AS is_super
    FROM pg_catalog.pg_roles r
    WHERE r.rolname = current_user
  `;
  if (!caller?.is_super) {
    throw new Error(
      `Trusted bootstrap failed: bootstrapRolesAndMemberships requires superuser privileges, but connected as "${caller?.current_user ?? "unknown"}".`,
    );
  }

  await client.unsafe(`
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

  // Closed pg_auth_members allowlist: revoke only existing edges, then grant exact INHERIT FALSE, SET TRUE, ADMIN FALSE
  const existingEdges = await client<Array<{ role_name: string }>>`
    SELECT DISTINCT r.rolname::text AS role_name
    FROM pg_catalog.pg_auth_members am
    INNER JOIN pg_catalog.pg_roles r ON r.oid = am.roleid
    INNER JOIN pg_catalog.pg_roles m ON m.oid = am.member
    WHERE m.rolname = ${migrationOwner}
      AND r.rolname IN ('ipa_learner_reader', 'ipa_lock_helper_owner', 'ipa_learner_view_owner')
  `;
  for (const edge of existingEdges) {
    await client.unsafe(`REVOKE ${quoteIdent(edge.role_name)} FROM ${quotedOwner}`);
  }
  await client.unsafe(
    `GRANT ipa_lock_helper_owner TO ${quotedOwner} WITH INHERIT FALSE, SET TRUE, ADMIN FALSE`,
  );
  await client.unsafe(
    `GRANT ipa_learner_view_owner TO ${quotedOwner} WITH INHERIT FALSE, SET TRUE, ADMIN FALSE`,
  );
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
  client: SqlExecutor,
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

    // Arrangement B (superuser): idempotent role & membership bootstrap, then optional SET LOCAL ROLE
    // Arrangement A (non-superuser): zero role/membership DDL; strict prerequisite verification
    if (isSuper) {
      await bootstrapRolesAndMemberships(tx, verifiedOwner);
      if (initialUser !== verifiedOwner) {
        await tx.unsafe(`SET LOCAL ROLE ${quotedOwner}`);
      }
    } else {
      if (initialUser !== verifiedOwner) {
        throw new Error(
          `Arrangement A identity mismatch: non-superuser "${initialUser}" cannot reconcile privileges for distinct migration owner "${verifiedOwner}". Connect as "${verifiedOwner}" or use trusted bootstrap (Arrangement B).`,
        );
      }
      await assertBootstrapRoleAndMembershipPrerequisites(tx, verifiedOwner, {
        requireRuntimeLogin: false,
      });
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
 * Decision 10 Part 1, and C2 Conflicts 1, 2, 3) across all 33 tables × 6 authoritative
 * principals (plus test-only ipa_t8_learner_test when allowLearnerTestRole=true).
 * Throws a descriptive fail-closed error identifying object, principal, privilege, and
 * expected security condition on any drift.
 */
export async function verifyDatabaseSecurityPosture(
  client: SqlExecutor,
  options: VerifySecurityOptions = {},
): Promise<SecurityPostureSummary> {
  const allowLearnerTestRole = options.allowLearnerTestRole ?? false;
  const requireRuntimeLogin = options.requireRuntimeLogin ?? true;
  const migrationOwner = await resolveVerifiedMigrationOwner(client, options.expectedMigrationOwner);
  const dbNameRows = await client<Array<{ db_name: string }>>`
    SELECT current_database()::text AS db_name
  `;
  const databaseName = dbNameRows[0]?.db_name;
  if (!databaseName) {
    throw new Error("Unable to resolve current_database() during security posture verification.");
  }

  const auditedPrincipals: AuditedPrincipal[] = allowLearnerTestRole
    ? [...MATRIX_PRINCIPALS, "ipa_t8_learner_test"]
    : [...MATRIX_PRINCIPALS];
  const auditedNamedRoles = auditedPrincipals.filter((p): p is Exclude<AuditedPrincipal, "public"> => p !== "public");

  // 1a. Production absence vs. test-harness attribute audit of test-only ipa_t8_learner_test
  const [testRoleRow] = await client<
    Array<{
      rolname: string;
      rolsuper: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
      rolinherit: boolean;
      rolreplication: boolean;
      rolbypassrls: boolean;
      rolcanlogin: boolean;
    }>
  >`
    SELECT
      r.rolname::text AS rolname,
      r.rolsuper,
      r.rolcreatedb,
      r.rolcreaterole,
      r.rolinherit,
      r.rolreplication,
      r.rolbypassrls,
      r.rolcanlogin
    FROM pg_catalog.pg_roles r
    WHERE r.rolname = 'ipa_t8_learner_test'
  `;

  if (!allowLearnerTestRole) {
    if (testRoleRow) {
      throw new Error(
        'Security posture violation [object=pg_roles, principal=ipa_t8_learner_test]: test-only role "ipa_t8_learner_test" must not exist in production.',
      );
    }
  } else {
    if (!testRoleRow) {
      throw new Error(
        'Security posture violation [object=pg_roles, principal=ipa_t8_learner_test]: expected test-only role "ipa_t8_learner_test" is missing while allowLearnerTestRole=true.',
      );
    }
    if (
      !testRoleRow.rolcanlogin ||
      testRoleRow.rolsuper ||
      testRoleRow.rolcreatedb ||
      testRoleRow.rolcreaterole ||
      testRoleRow.rolinherit ||
      testRoleRow.rolreplication ||
      testRoleRow.rolbypassrls
    ) {
      throw new Error(
        `Security posture violation [object=pg_roles, principal=ipa_t8_learner_test]: invalid role attributes (${JSON.stringify(testRoleRow)}); expected LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS.`,
      );
    }
  }

  // 1b. Shared role, attribute, runtime LOGIN/password, and owner membership verification
  const { runtimePasswordCatalogChecked } = await assertBootstrapRoleAndMembershipPrerequisites(
    client,
    migrationOwner,
    { requireRuntimeLogin },
  );

  // 1c. Verify migrationOwner non-superuser arrangement does not gain CREATEROLE or BYPASSRLS
  const [ownerRoleRow] = await client<
    Array<{ rolsuper: boolean; rolcreaterole: boolean; rolbypassrls: boolean }>
  >`
    SELECT r.rolsuper, r.rolcreaterole, r.rolbypassrls
    FROM pg_catalog.pg_roles r
    WHERE r.rolname = ${migrationOwner}
  `;
  if (!ownerRoleRow) {
    throw new Error(
      `Security posture violation [object=pg_roles, principal=${migrationOwner}]: migration owner role not found.`,
    );
  }
  if (!ownerRoleRow.rolsuper && (ownerRoleRow.rolcreaterole || ownerRoleRow.rolbypassrls)) {
    throw new Error(
      `Security posture violation [object=pg_roles, principal=${migrationOwner}]: non-superuser migration owner must not have rolcreaterole=${ownerRoleRow.rolcreaterole} or rolbypassrls=${ownerRoleRow.rolbypassrls}.`,
    );
  }

  // 2. Complete 33-table × 6-principal (or 7 in test mode) table-level direct + effective matrix audit
  const tablePrivRows = await client<
    Array<{
      relname: TableName;
      principal: AuditedPrincipal;
      priv: TablePrivilege;
      effective_table: boolean;
      effective_any_col: boolean;
      direct_table: boolean;
      direct_grantable: boolean;
    }>
  >`
    WITH principals(principal, role_oid) AS (
      SELECT 'public'::text, 0::oid
      UNION ALL
      SELECT r.rolname::text, r.oid
      FROM pg_catalog.pg_roles r
      WHERE r.rolname = ANY(${auditedNamedRoles})
    ),
    tables AS (
      SELECT c.oid, c.relname::text AS relname, c.relowner, c.relacl
      FROM pg_catalog.pg_class c
      INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
    ),
    privs(priv) AS (
      VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')
    ),
    direct_table_acl AS (
      SELECT
        t.oid AS reloid,
        a.grantee AS grantee_oid,
        a.privilege_type::text AS priv,
        bool_or(a.is_grantable) AS is_grantable
      FROM tables t
      CROSS JOIN LATERAL aclexplode(COALESCE(t.relacl, acldefault('r', t.relowner))) a
      GROUP BY t.oid, a.grantee, a.privilege_type
    )
    SELECT
      t.relname,
      p.principal,
      pr.priv,
      has_table_privilege(p.principal, t.oid, pr.priv) AS effective_table,
      CASE
        WHEN pr.priv IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
          THEN has_any_column_privilege(p.principal, t.oid, pr.priv)
        ELSE false
      END AS effective_any_col,
      (d.priv IS NOT NULL) AS direct_table,
      COALESCE(d.is_grantable, false) AS direct_grantable
    FROM tables t
    CROSS JOIN principals p
    CROSS JOIN privs pr
    LEFT JOIN direct_table_acl d
      ON d.reloid = t.oid AND d.grantee_oid = p.role_oid AND d.priv = pr.priv
    ORDER BY t.relname, CASE WHEN p.principal = 'public' THEN 0 ELSE 1 END, p.principal, pr.priv
  `;

  const expectedRowCount = ALL_33_TABLES.length * auditedPrincipals.length * ALL_TABLE_PRIVILEGES.length;
  if (tablePrivRows.length !== expectedRowCount) {
    throw new Error(
      `Security posture violation [object=public.*]: expected ${expectedRowCount} table-privilege audit rows, got ${tablePrivRows.length}.`,
    );
  }

  for (const row of tablePrivRows) {
    const exp = getExpectedTablePrivileges(row.relname, row.principal);
    const expectTable = exp.table.includes(row.priv);
    const colList =
      row.priv === "SELECT" || row.priv === "INSERT" || row.priv === "UPDATE" || row.priv === "REFERENCES"
        ? exp.columns?.[row.priv]
        : undefined;
    const expectColOnly = !expectTable && Array.isArray(colList) && colList.length > 0;

    if (row.direct_grantable) {
      throw new Error(
        `Security posture violation [object=public.${row.relname}, principal=${row.principal}, privilege=${row.priv}]: unexpected WITH GRANT OPTION (expected non-grantable least privilege).`,
      );
    }

    if (row.principal === "public" && row.direct_table !== row.effective_table) {
      throw new Error(
        `Security posture violation [object=public.${row.relname}, principal=public, privilege=${row.priv}]: catalog-vs-effective PUBLIC mismatch (direct=${row.direct_table}, effective=${row.effective_table}).`,
      );
    }

    if (expectTable) {
      if (!row.effective_table || !row.direct_table) {
        throw new Error(
          `Security posture violation [object=public.${row.relname}, principal=${row.principal}, privilege=${row.priv}]: missing expected table-level privilege (direct=${row.direct_table}, effective=${row.effective_table}; expected direct=true, effective=true).`,
        );
      }
    } else if (expectColOnly) {
      if (row.effective_table || row.direct_table) {
        throw new Error(
          `Security posture violation [object=public.${row.relname}, principal=${row.principal}, privilege=${row.priv}]: column-scoped privilege expanded into table-level privilege (direct=${row.direct_table}, effective=${row.effective_table}; expected column-only on [${colList.join(", ")}]).`,
        );
      }
      if (!row.effective_any_col) {
        throw new Error(
          `Security posture violation [object=public.${row.relname}, principal=${row.principal}, privilege=${row.priv}]: missing expected column-level privilege on [${colList.join(", ")}].`,
        );
      }
    } else {
      if (row.effective_table || row.direct_table) {
        throw new Error(
          `Security posture violation [object=public.${row.relname}, principal=${row.principal}, privilege=${row.priv}]: unexpected table-level privilege (direct=${row.direct_table}, effective=${row.effective_table}; expected DENIED).`,
        );
      }
      if (row.effective_any_col) {
        throw new Error(
          `Security posture violation [object=public.${row.relname}, principal=${row.principal}, privilege=${row.priv}]: unexpected column-level privilege detected (expected DENIED across all columns).`,
        );
      }
    }
  }

  // 3. Complete column-level ACL audit (pg_attribute.attacl + has_column_privilege)
  const columnScopedTables = Array.from(
    new Set<TableName>([
      "source_document_versions",
      "source_index_manifests",
      "background_jobs",
      "ai_runs",
      "ai_run_checkpoints",
      "subjects",
      "curriculum_versions",
      "instructor_amendments",
      "amendment_version_compatibilities",
      "session_templates",
    ]),
  );

  const colPrivRows = await client<
    Array<{
      relname: TableName;
      attname: string;
      principal: AuditedPrincipal;
      priv: ColumnPrivilege;
      effective_col: boolean;
      direct_col: boolean;
      direct_grantable: boolean;
    }>
  >`
    WITH principals(principal, role_oid) AS (
      SELECT 'public'::text, 0::oid
      UNION ALL
      SELECT r.rolname::text, r.oid
      FROM pg_catalog.pg_roles r
      WHERE r.rolname = ANY(${auditedNamedRoles})
    ),
    cols AS (
      SELECT
        c.oid AS reloid,
        c.relname::text AS relname,
        c.relowner,
        a.attnum,
        a.attname::text AS attname,
        a.attacl
      FROM pg_catalog.pg_class c
      INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      INNER JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
      WHERE n.nspname = 'public'
        AND c.relkind = 'r'
        AND a.attnum > 0
        AND NOT a.attisdropped
    ),
    col_privs(priv) AS (
      VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')
    ),
    direct_col_acl AS (
      SELECT
        co.reloid,
        co.attnum,
        x.grantee AS grantee_oid,
        x.privilege_type::text AS priv,
        bool_or(x.is_grantable) AS is_grantable
      FROM cols co
      CROSS JOIN LATERAL aclexplode(COALESCE(co.attacl, acldefault('c', co.relowner))) x
      GROUP BY co.reloid, co.attnum, x.grantee, x.privilege_type
    )
    SELECT
      co.relname,
      co.attname,
      p.principal,
      cp.priv,
      has_column_privilege(p.principal, co.reloid, co.attnum, cp.priv) AS effective_col,
      (d.priv IS NOT NULL) AS direct_col,
      COALESCE(d.is_grantable, false) AS direct_grantable
    FROM cols co
    CROSS JOIN principals p
    CROSS JOIN col_privs cp
    LEFT JOIN direct_col_acl d
      ON d.reloid = co.reloid AND d.attnum = co.attnum AND d.grantee_oid = p.role_oid AND d.priv = cp.priv
    WHERE co.relname = ANY(${columnScopedTables})
       OR d.priv IS NOT NULL
       OR has_column_privilege(p.principal, co.reloid, co.attnum, cp.priv)
    ORDER BY co.relname, CASE WHEN p.principal = 'public' THEN 0 ELSE 1 END, p.principal, co.attname, cp.priv
  `;

  // Track which expected column grants were actually observed so missing columns fail closed
  const observedExpectedCols = new Set<string>();

  for (const row of colPrivRows) {
    const exp = getExpectedTablePrivileges(row.relname, row.principal);
    const hasTableLevel = exp.table.includes(row.priv);
    const expectedCols = exp.columns?.[row.priv] ?? [];
    const isExpectedCol = !hasTableLevel && expectedCols.includes(row.attname);

    if (row.direct_grantable) {
      throw new Error(
        `Security posture violation [object=public.${row.relname}.${row.attname}, principal=${row.principal}, privilege=${row.priv}]: unexpected column WITH GRANT OPTION.`,
      );
    }

    if (hasTableLevel) {
      // Table-level grant already covers all columns; stray direct attacl grants are forbidden
      if (row.direct_col) {
        throw new Error(
          `Security posture violation [object=public.${row.relname}.${row.attname}, principal=${row.principal}, privilege=${row.priv}]: unexpected direct column ACL (attacl) alongside table-level privilege.`,
        );
      }
      if (!row.effective_col) {
        throw new Error(
          `Security posture violation [object=public.${row.relname}.${row.attname}, principal=${row.principal}, privilege=${row.priv}]: missing effective column privilege under table-level grant.`,
        );
      }
    } else if (isExpectedCol) {
      if (!row.effective_col || !row.direct_col) {
        throw new Error(
          `Security posture violation [object=public.${row.relname}.${row.attname}, principal=${row.principal}, privilege=${row.priv}]: missing expected column-level privilege (direct=${row.direct_col}, effective=${row.effective_col}).`,
        );
      }
      observedExpectedCols.add(`${row.relname}|${row.principal}|${row.priv}|${row.attname}`);
    } else {
      if (row.effective_col || row.direct_col) {
        throw new Error(
          `Security posture violation [object=public.${row.relname}.${row.attname}, principal=${row.principal}, privilege=${row.priv}]: unexpected column-level privilege (direct=${row.direct_col}, effective=${row.effective_col}; expected DENIED).`,
        );
      }
    }
  }

  // Assert every expected column in the matrix actually existed and was verified
  for (const tbl of ALL_33_TABLES) {
    for (const principal of auditedPrincipals) {
      const exp = getExpectedTablePrivileges(tbl, principal);
      if (!exp.columns) continue;
      for (const priv of COLUMN_PRIVILEGES) {
        const cols = exp.columns[priv];
        if (!cols) continue;
        for (const col of cols) {
          const key = `${tbl}|${principal}|${priv}|${col}`;
          if (!observedExpectedCols.has(key)) {
            throw new Error(
              `Security posture violation [object=public.${tbl}.${col}, principal=${principal}, privilege=${priv}]: expected column-level grant was not found in catalog.`,
            );
          }
        }
      }
    }
  }

  // 4. Database ACL audit across ALL audited principals (NULL-safe acldefault('d', datdba) + effective)
  const [dbNullCheck] = await client<Array<{ datacl_is_null: boolean }>>`
    SELECT d.datacl IS NULL AS datacl_is_null
    FROM pg_catalog.pg_database d
    WHERE d.datname = current_database()
  `;
  if (!dbNullCheck || dbNullCheck.datacl_is_null) {
    throw new Error(
      `Security posture violation [object=database:${databaseName}, principal=public]: datacl must not be NULL (NULL implies default PUBLIC CONNECT/TEMP).`,
    );
  }

  const dbPrivRows = await client<
    Array<{
      principal: AuditedPrincipal;
      priv: "CONNECT" | "TEMP" | "CREATE";
      effective_db: boolean;
      direct_db: boolean;
      direct_grantable: boolean;
    }>
  >`
    WITH principals(principal, role_oid) AS (
      SELECT 'public'::text, 0::oid
      UNION ALL
      SELECT r.rolname::text, r.oid
      FROM pg_catalog.pg_roles r
      WHERE r.rolname = ANY(${auditedNamedRoles})
    ),
    db AS (
      SELECT d.datname, d.datdba, d.datacl
      FROM pg_catalog.pg_database d
      WHERE d.datname = current_database()
    ),
    privs(priv, cat_priv) AS (
      VALUES ('CONNECT', 'CONNECT'), ('TEMP', 'TEMPORARY'), ('CREATE', 'CREATE')
    ),
    direct_db_acl AS (
      SELECT
        a.grantee AS grantee_oid,
        a.privilege_type::text AS cat_priv,
        bool_or(a.is_grantable) AS is_grantable
      FROM db
      CROSS JOIN LATERAL aclexplode(COALESCE(db.datacl, acldefault('d', db.datdba))) a
      GROUP BY a.grantee, a.privilege_type
    )
    SELECT
      p.principal,
      pr.priv,
      has_database_privilege(p.principal, db.datname, pr.priv) AS effective_db,
      (d.cat_priv IS NOT NULL) AS direct_db,
      COALESCE(d.is_grantable, false) AS direct_grantable
    FROM db
    CROSS JOIN principals p
    CROSS JOIN privs pr
    LEFT JOIN direct_db_acl d
      ON d.grantee_oid = p.role_oid AND d.cat_priv = pr.cat_priv
    ORDER BY CASE WHEN p.principal = 'public' THEN 0 ELSE 1 END, p.principal, pr.priv
  `;

  const connectAllowedPrincipals = new Set<AuditedPrincipal>([
    "ipa_api",
    "ipa_worker",
    "ipa_learner_reader",
  ]);
  for (const row of dbPrivRows) {
    if (row.direct_grantable) {
      throw new Error(
        `Security posture violation [object=database:${databaseName}, principal=${row.principal}, privilege=${row.priv}]: unexpected database WITH GRANT OPTION.`,
      );
    }
    if (row.principal === "public" && row.direct_db !== row.effective_db) {
      throw new Error(
        `Security posture violation [object=database:${databaseName}, principal=public, privilege=${row.priv}]: catalog-vs-effective PUBLIC mismatch (direct=${row.direct_db}, effective=${row.effective_db}).`,
      );
    }
    if (row.priv === "TEMP" || row.priv === "CREATE") {
      if (row.effective_db || row.direct_db) {
        throw new Error(
          `Security posture violation [object=database:${databaseName}, principal=${row.principal}, privilege=${row.priv}]: unexpected database ${row.priv} privilege (direct=${row.direct_db}, effective=${row.effective_db}; expected DENIED).`,
        );
      }
      continue;
    }

    // CONNECT
    if (row.principal === "ipa_t8_learner_test") {
      if (row.direct_db !== row.effective_db) {
        throw new Error(
          `Security posture violation [object=database:${databaseName}, principal=ipa_t8_learner_test, privilege=CONNECT]: indirect/inherited CONNECT detected (direct=${row.direct_db}, effective=${row.effective_db}).`,
        );
      }
      if (
        options.expectLearnerTestConnect !== undefined &&
        row.effective_db !== options.expectLearnerTestConnect
      ) {
        throw new Error(
          `Security posture violation [object=database:${databaseName}, principal=ipa_t8_learner_test, privilege=CONNECT]: expected ${options.expectLearnerTestConnect}, got ${row.effective_db}.`,
        );
      }
      continue;
    }

    const expectConnect = connectAllowedPrincipals.has(row.principal);
    if (row.effective_db !== expectConnect || row.direct_db !== expectConnect) {
      throw new Error(
        `Security posture violation [object=database:${databaseName}, principal=${row.principal}, privilege=CONNECT]: direct=${row.direct_db}, effective=${row.effective_db} (expected ${expectConnect}).`,
      );
    }
  }

  // 5. Schema privileges across public & ipa_internal for ALL audited principals (G1 policy + ownership)
  const schemaOwnerRows = await client<Array<{ nspname: string; owner_name: string }>>`
    SELECT n.nspname::text AS nspname, r.rolname::text AS owner_name
    FROM pg_catalog.pg_namespace n
    INNER JOIN pg_catalog.pg_roles r ON r.oid = n.nspowner
    WHERE n.nspname IN ('public', 'ipa_internal')
  `;
  const schemaOwnerMap = new Map(schemaOwnerRows.map((r) => [r.nspname, r.owner_name]));
  const pubOwner = schemaOwnerMap.get("public");
  const internalOwner = schemaOwnerMap.get("ipa_internal");
  if (!pubOwner || (pubOwner !== migrationOwner && pubOwner !== "pg_database_owner")) {
    throw new Error(
      `Security posture violation [object=schema:public, principal=${pubOwner ?? "missing"}]: unexpected schema owner (expected ${migrationOwner} or pg_database_owner).`,
    );
  }
  if (internalOwner !== migrationOwner) {
    throw new Error(
      `Security posture violation [object=schema:ipa_internal, principal=${internalOwner ?? "missing"}]: unexpected schema owner (expected ${migrationOwner}).`,
    );
  }

  const schemaPrivRows = await client<
    Array<{
      nspname: "public" | "ipa_internal";
      principal: AuditedPrincipal;
      priv: "USAGE" | "CREATE";
      effective_schema: boolean;
      direct_schema: boolean;
      direct_grantable: boolean;
    }>
  >`
    WITH principals(principal, role_oid) AS (
      SELECT 'public'::text, 0::oid
      UNION ALL
      SELECT r.rolname::text, r.oid
      FROM pg_catalog.pg_roles r
      WHERE r.rolname = ANY(${auditedNamedRoles})
    ),
    schemas AS (
      SELECT n.oid, n.nspname::text AS nspname, n.nspowner, n.nspacl
      FROM pg_catalog.pg_namespace n
      WHERE n.nspname IN ('public', 'ipa_internal')
    ),
    privs(priv) AS (
      VALUES ('USAGE'), ('CREATE')
    ),
    direct_schema_acl AS (
      SELECT
        s.oid AS nspoid,
        a.grantee AS grantee_oid,
        a.privilege_type::text AS priv,
        bool_or(a.is_grantable) AS is_grantable
      FROM schemas s
      CROSS JOIN LATERAL aclexplode(COALESCE(s.nspacl, acldefault('n', s.nspowner))) a
      GROUP BY s.oid, a.grantee, a.privilege_type
    )
    SELECT
      s.nspname,
      p.principal,
      pr.priv,
      has_schema_privilege(p.principal, s.oid, pr.priv) AS effective_schema,
      (d.priv IS NOT NULL) AS direct_schema,
      COALESCE(d.is_grantable, false) AS direct_grantable
    FROM schemas s
    CROSS JOIN principals p
    CROSS JOIN privs pr
    LEFT JOIN direct_schema_acl d
      ON d.nspoid = s.oid AND d.grantee_oid = p.role_oid AND d.priv = pr.priv
    ORDER BY s.nspname, CASE WHEN p.principal = 'public' THEN 0 ELSE 1 END, p.principal, pr.priv
  `;

  const internalUsageAllowed = new Set<AuditedPrincipal>([
    "ipa_lock_helper_owner",
    "ipa_api",
    "ipa_worker",
  ]);

  for (const row of schemaPrivRows) {
    if (row.direct_grantable) {
      throw new Error(
        `Security posture violation [object=schema:${row.nspname}, principal=${row.principal}, privilege=${row.priv}]: unexpected schema WITH GRANT OPTION.`,
      );
    }
    if (row.principal === "public" && row.direct_schema !== row.effective_schema) {
      throw new Error(
        `Security posture violation [object=schema:${row.nspname}, principal=public, privilege=${row.priv}]: catalog-vs-effective PUBLIC mismatch (direct=${row.direct_schema}, effective=${row.effective_schema}).`,
      );
    }

    if (row.priv === "CREATE") {
      if (row.effective_schema || row.direct_schema) {
        throw new Error(
          `Security posture violation [object=schema:${row.nspname}, principal=${row.principal}, privilege=CREATE]: unexpected schema CREATE privilege (direct=${row.direct_schema}, effective=${row.effective_schema}; expected DENIED).`,
        );
      }
      continue;
    }

    // USAGE
    if (row.nspname === "public") {
      if (!row.effective_schema) {
        throw new Error(
          `Security posture violation [object=schema:public, principal=${row.principal}, privilege=USAGE]: missing expected USAGE under approved G1 policy.`,
        );
      }
      if (row.principal === "public" && !row.direct_schema) {
        throw new Error(
          "Security posture violation [object=schema:public, principal=public, privilege=USAGE]: PUBLIC USAGE missing from catalog ACL.",
        );
      }
    } else {
      // ipa_internal
      const expectUsage = internalUsageAllowed.has(row.principal);
      if (row.effective_schema !== expectUsage || row.direct_schema !== expectUsage) {
        throw new Error(
          `Security posture violation [object=schema:ipa_internal, principal=${row.principal}, privilege=USAGE]: direct=${row.direct_schema}, effective=${row.effective_schema} (expected ${expectUsage}).`,
        );
      }
    }
  }

  // 6. Non-extension routines & SECURITY DEFINER audit across public & ipa_internal for ALL audited principals
  const routineRows = await client<
    Array<{
      oid: string;
      nspname: string;
      proname: string;
      identity_args: string;
      proowner: string;
      prosecdef: boolean;
      proconfig: string[] | null;
      proacl_is_null: boolean;
    }>
  >`
    SELECT
      p.oid::text AS oid,
      n.nspname::text AS nspname,
      p.proname::text AS proname,
      pg_catalog.oidvectortypes(p.proargtypes)::text AS identity_args,
      r.rolname::text AS proowner,
      p.prosecdef,
      p.proconfig,
      p.proacl IS NULL AS proacl_is_null
    FROM pg_catalog.pg_proc p
    INNER JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    INNER JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
    WHERE n.nspname IN ('public', 'ipa_internal')
      AND p.prokind IN ('f', 'p', 'a', 'w')
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e'
      )
    ORDER BY n.nspname, p.proname, identity_args
  `;

  const routineExecRows = await client<
    Array<{
      proc_oid: string;
      principal: AuditedPrincipal;
      effective_exec: boolean;
      direct_exec: boolean;
      direct_grantable: boolean;
    }>
  >`
    WITH principals(principal, role_oid) AS (
      SELECT 'public'::text, 0::oid
      UNION ALL
      SELECT r.rolname::text, r.oid
      FROM pg_catalog.pg_roles r
      WHERE r.rolname = ANY(${auditedNamedRoles})
    ),
    procs AS (
      SELECT p.oid, p.proowner, p.proacl
      FROM pg_catalog.pg_proc p
      INNER JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname IN ('public', 'ipa_internal')
        AND p.prokind IN ('f', 'p', 'a', 'w')
        AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e'
        )
    ),
    direct_fn_acl AS (
      SELECT
        pr.oid AS proc_oid,
        a.grantee AS grantee_oid,
        bool_or(a.is_grantable) AS is_grantable
      FROM procs pr
      CROSS JOIN LATERAL aclexplode(COALESCE(pr.proacl, acldefault('f', pr.proowner))) a
      WHERE a.privilege_type = 'EXECUTE'
      GROUP BY pr.oid, a.grantee
    )
    SELECT
      pr.oid::text AS proc_oid,
      p.principal,
      has_function_privilege(p.principal, pr.oid, 'EXECUTE') AS effective_exec,
      (d.grantee_oid IS NOT NULL) AS direct_exec,
      COALESCE(d.is_grantable, false) AS direct_grantable
    FROM procs pr
    CROSS JOIN principals p
    LEFT JOIN direct_fn_acl d
      ON d.proc_oid = pr.oid AND d.grantee_oid = p.role_oid
    ORDER BY CASE WHEN p.principal = 'public' THEN 0 ELSE 1 END, p.principal
  `;

  type RoutineExecRow = (typeof routineExecRows)[number];
  const execByProc = new Map<string, RoutineExecRow[]>();
  for (const row of routineExecRows) {
    const list = execByProc.get(row.proc_oid) ?? [];
    list.push(row);
    execByProc.set(row.proc_oid, list);
  }

  const EXPECTED_INTERNAL_HELPERS: Record<string, ReadonlySet<AuditedPrincipal>> = {
    "assert_curriculum_version_approved_for_share(uuid)": new Set<AuditedPrincipal>([
      "ipa_lock_helper_owner",
      "ipa_api",
      "ipa_worker",
    ]),
    "lock_and_verify_plan_stage5_context(uuid, uuid, integer, uuid, uuid[])": new Set<AuditedPrincipal>([
      "ipa_lock_helper_owner",
      "ipa_worker",
    ]),
  };

  const seenInternalHelpers = new Set<string>();

  for (const fn of routineRows) {
    const signature = `${fn.proname}(${fn.identity_args})`;
    const qualified = `${fn.nspname}.${signature}`;
    if (fn.proacl_is_null) {
      throw new Error(
        `Security posture violation [object=routine:${qualified}, principal=public, privilege=EXECUTE]: proacl must not be NULL (NULL implies default PUBLIC EXECUTE).`,
      );
    }

    const execList = execByProc.get(fn.oid) ?? [];

    if (fn.nspname === "ipa_internal") {
      const allowedExec = EXPECTED_INTERNAL_HELPERS[signature];
      if (!allowedExec) {
        throw new Error(
          `Security posture violation [object=routine:${qualified}, principal=${fn.proowner}]: unexpected routine discovered in ipa_internal.`,
        );
      }
      seenInternalHelpers.add(signature);

      const hasPinnedSearchPath =
        Array.isArray(fn.proconfig) && fn.proconfig.includes("search_path=pg_catalog, pg_temp");
      if (!fn.prosecdef) {
        throw new Error(
          `Security posture violation [object=routine:${qualified}, principal=${fn.proowner}]: ipa_internal helper must be SECURITY DEFINER (prosecdef=false).`,
        );
      }
      if (fn.proowner !== "ipa_lock_helper_owner") {
        throw new Error(
          `Security posture violation [object=routine:${qualified}, principal=${fn.proowner}]: unexpected owner (expected ipa_lock_helper_owner).`,
        );
      }
      if (!hasPinnedSearchPath) {
        throw new Error(
          `Security posture violation [object=routine:${qualified}, principal=${fn.proowner}]: missing pinned search_path=pg_catalog, pg_temp (found proconfig=${JSON.stringify(fn.proconfig)}).`,
        );
      }

      for (const execRow of execList) {
        if (execRow.direct_grantable && execRow.principal !== "ipa_lock_helper_owner") {
          throw new Error(
            `Security posture violation [object=routine:${qualified}, principal=${execRow.principal}, privilege=EXECUTE]: unexpected WITH GRANT OPTION.`,
          );
        }
        if (execRow.principal === "public" && execRow.direct_exec !== execRow.effective_exec) {
          throw new Error(
            `Security posture violation [object=routine:${qualified}, principal=public, privilege=EXECUTE]: catalog-vs-effective PUBLIC mismatch.`,
          );
        }
        const expected = allowedExec.has(execRow.principal);
        if (execRow.effective_exec !== expected) {
          throw new Error(
            `Security posture violation [object=routine:${qualified}, principal=${execRow.principal}, privilege=EXECUTE]: effective=${execRow.effective_exec} (expected ${expected}).`,
          );
        }
        if (execRow.principal !== "ipa_lock_helper_owner" && execRow.direct_exec !== expected) {
          throw new Error(
            `Security posture violation [object=routine:${qualified}, principal=${execRow.principal}, privilege=EXECUTE]: direct=${execRow.direct_exec} (expected ${expected}).`,
          );
        }
      }
    } else {
      // public non-extension routines: must be owned by migrationOwner, non-SECURITY DEFINER, zero EXECUTE for all non-owner principals
      if (fn.proowner !== migrationOwner) {
        throw new Error(
          `Security posture violation [object=routine:${qualified}, principal=${fn.proowner}]: unexpected owner on public routine (expected ${migrationOwner}).`,
        );
      }
      if (fn.prosecdef) {
        throw new Error(
          `Security posture violation [object=routine:${qualified}, principal=${fn.proowner}]: unexpected SECURITY DEFINER routine in schema public.`,
        );
      }
      for (const execRow of execList) {
        if (execRow.principal === "public" && execRow.direct_exec !== execRow.effective_exec) {
          throw new Error(
            `Security posture violation [object=routine:${qualified}, principal=public, privilege=EXECUTE]: catalog-vs-effective PUBLIC mismatch.`,
          );
        }
        if (execRow.effective_exec || execRow.direct_exec) {
          throw new Error(
            `Security posture violation [object=routine:${qualified}, principal=${execRow.principal}, privilege=EXECUTE]: unexpected EXECUTE privilege on non-extension public routine (direct=${execRow.direct_exec}, effective=${execRow.effective_exec}; expected DENIED).`,
          );
        }
      }
    }
  }

  for (const requiredSig of Object.keys(EXPECTED_INTERNAL_HELPERS)) {
    if (!seenInternalHelpers.has(requiredSig)) {
      throw new Error(
        `Security posture violation [object=routine:ipa_internal.${requiredSig}, principal=ipa_lock_helper_owner]: required SECURITY DEFINER helper function is missing.`,
      );
    }
  }

  // 7. Object ownership boundaries across pg_class, pg_namespace, pg_proc
  const ownedClassViolations = await client<
    Array<{ nspname: string; relname: string; relkind: string; owner_name: string }>
  >`
    SELECT n.nspname::text AS nspname, c.relname::text AS relname, c.relkind::text AS relkind, r.rolname::text AS owner_name
    FROM pg_catalog.pg_class c
    INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    INNER JOIN pg_catalog.pg_roles r ON r.oid = c.relowner
    WHERE r.rolname = ANY(${auditedNamedRoles})
      AND NOT (n.nspname = 'public' AND c.relname = 'learner_eligible_source_chunks' AND c.relkind = 'v' AND r.rolname = 'ipa_learner_view_owner')
  `;
  if (ownedClassViolations.length > 0) {
    const v = ownedClassViolations[0]!;
    throw new Error(
      `Security posture violation [object=${v.nspname}.${v.relname}, principal=${v.owner_name}]: prohibited relation ownership (relkind=${v.relkind}).`,
    );
  }

  const ownedSchemaViolations = await client<Array<{ nspname: string; owner_name: string }>>`
    SELECT n.nspname::text AS nspname, r.rolname::text AS owner_name
    FROM pg_catalog.pg_namespace n
    INNER JOIN pg_catalog.pg_roles r ON r.oid = n.nspowner
    WHERE r.rolname = ANY(${auditedNamedRoles})
  `;
  if (ownedSchemaViolations.length > 0) {
    const v = ownedSchemaViolations[0]!;
    throw new Error(
      `Security posture violation [object=schema:${v.nspname}, principal=${v.owner_name}]: prohibited schema ownership.`,
    );
  }

  const ownedProcViolations = await client<
    Array<{ nspname: string; proname: string; owner_name: string }>
  >`
    SELECT n.nspname::text AS nspname, p.proname::text AS proname, r.rolname::text AS owner_name
    FROM pg_catalog.pg_proc p
    INNER JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    INNER JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
    WHERE r.rolname = ANY(${auditedNamedRoles})
      AND NOT (
        n.nspname = 'ipa_internal'
        AND r.rolname = 'ipa_lock_helper_owner'
        AND p.proname IN ('assert_curriculum_version_approved_for_share', 'lock_and_verify_plan_stage5_context')
      )
  `;
  if (ownedProcViolations.length > 0) {
    const v = ownedProcViolations[0]!;
    throw new Error(
      `Security posture violation [object=routine:${v.nspname}.${v.proname}, principal=${v.owner_name}]: prohibited routine ownership.`,
    );
  }

  // 8. Inventory-based non-extension sequence ACL audit (lowercase 's' in acldefault('s', relowner))
  const seqPrivRows = await client<
    Array<{
      nspname: string;
      relname: string;
      principal: AuditedPrincipal;
      priv: "USAGE" | "SELECT" | "UPDATE";
      effective_seq: boolean;
      direct_seq: boolean;
    }>
  >`
    WITH principals(principal, role_oid) AS (
      SELECT 'public'::text, 0::oid
      UNION ALL
      SELECT r.rolname::text, r.oid
      FROM pg_catalog.pg_roles r
      WHERE r.rolname = ANY(${auditedNamedRoles})
    ),
    seqs AS (
      SELECT c.oid, n.nspname::text AS nspname, c.relname::text AS relname, c.relowner, c.relacl
      FROM pg_catalog.pg_class c
      INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind = 'S'
        AND n.nspname IN ('public', 'ipa_internal')
        AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e'
        )
    ),
    privs(priv) AS (
      VALUES ('USAGE'), ('SELECT'), ('UPDATE')
    ),
    direct_seq_acl AS (
      SELECT
        s.oid AS seq_oid,
        a.grantee AS grantee_oid,
        a.privilege_type::text AS priv
      FROM seqs s
      CROSS JOIN LATERAL aclexplode(COALESCE(s.relacl, acldefault('s', s.relowner))) a
      GROUP BY s.oid, a.grantee, a.privilege_type
    )
    SELECT
      s.nspname,
      s.relname,
      p.principal,
      pr.priv,
      has_sequence_privilege(p.principal, s.oid, pr.priv) AS effective_seq,
      (d.priv IS NOT NULL) AS direct_seq
    FROM seqs s
    CROSS JOIN principals p
    CROSS JOIN privs pr
    LEFT JOIN direct_seq_acl d
      ON d.seq_oid = s.oid AND d.grantee_oid = p.role_oid AND d.priv = pr.priv
    ORDER BY s.nspname, s.relname, CASE WHEN p.principal = 'public' THEN 0 ELSE 1 END, p.principal, pr.priv
  `;

  const discoveredSequences = new Set<string>();
  for (const row of seqPrivRows) {
    const seqQualified = `${row.nspname}.${row.relname}`;
    discoveredSequences.add(seqQualified);
    if (row.principal === "public" && row.direct_seq !== row.effective_seq) {
      throw new Error(
        `Security posture violation [object=sequence:${seqQualified}, principal=public, privilege=${row.priv}]: catalog-vs-effective PUBLIC mismatch.`,
      );
    }
    if (row.effective_seq || row.direct_seq) {
      throw new Error(
        `Security posture violation [object=sequence:${seqQualified}, principal=${row.principal}, privilege=${row.priv}]: unexpected sequence privilege (direct=${row.direct_seq}, effective=${row.effective_seq}; expected DENIED).`,
      );
    }
  }
  if (discoveredSequences.size > 0) {
    throw new Error(
      `Security posture violation [object=sequence:${[...discoveredSequences].join(",")}]: unexpected non-extension sequence(s) discovered without review.`,
    );
  }

  // 9. PG17 pg_default_acl audit strictly across ('r', 'S', 'f', 'T', 'n')
  const defAclRows = await client<
    Array<{
      owner_name: string;
      defaclnamespace: string;
      schema_name: string | null;
      defaclobjtype: string;
      bad_grantee: string | null;
      bad_priv: string | null;
    }>
  >`
    SELECT
      r.rolname::text AS owner_name,
      da.defaclnamespace::text AS defaclnamespace,
      ns.nspname::text AS schema_name,
      da.defaclobjtype::text AS defaclobjtype,
      CASE
        WHEN bad.grantee = 0 THEN 'public'
        ELSE gr.rolname::text
      END AS bad_grantee,
      bad.privilege_type::text AS bad_priv
    FROM pg_catalog.pg_default_acl da
    INNER JOIN pg_catalog.pg_roles r ON r.oid = da.defaclrole
    LEFT JOIN pg_catalog.pg_namespace ns ON ns.oid = da.defaclnamespace
    LEFT JOIN LATERAL (
      SELECT a.grantee, a.privilege_type
      FROM aclexplode(da.defaclacl) a
      WHERE a.grantee <> da.defaclrole
      LIMIT 1
    ) bad ON true
    LEFT JOIN pg_catalog.pg_roles gr ON gr.oid = bad.grantee
  `;
  const validObjTypes = new Set(["r", "S", "f", "T", "n"]);
  let hasGlobalFnOverride = false;
  for (const row of defAclRows) {
    if (!validObjTypes.has(row.defaclobjtype)) {
      throw new Error(
        `Security posture violation [object=pg_default_acl, principal=${row.owner_name}]: unexpected defaclobjtype="${row.defaclobjtype}".`,
      );
    }
    if (row.bad_grantee !== null) {
      const scope = row.schema_name ? `schema:${row.schema_name}` : "global";
      throw new Error(
        `Security posture violation [object=pg_default_acl(${scope},type=${row.defaclobjtype},creator=${row.owner_name}), principal=${row.bad_grantee}, privilege=${row.bad_priv}]: unexpected non-owner default privilege grant.`,
      );
    }
    if (row.owner_name === migrationOwner && row.defaclnamespace === "0" && row.defaclobjtype === "f") {
      hasGlobalFnOverride = true;
    }
  }
  if (!hasGlobalFnOverride) {
    throw new Error(
      `Security posture violation [object=pg_default_acl(global,type=f), principal=${migrationOwner}]: missing mandatory global override (${migrationOwner}, 0, 'f') revoking PUBLIC EXECUTE on future functions.`,
    );
  }

  // 10. Closed pg_auth_members allowlist (strictly INHERIT FALSE, SET TRUE, ADMIN FALSE)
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
      throw new Error(
        `Security posture violation [object=pg_auth_members, principal=${m.member_name}]: unauthorized role membership in "${m.role_name}".`,
      );
    }
    if (m.inherit_option !== false || m.set_option !== true || m.admin_option !== false) {
      throw new Error(
        `Security posture violation [object=pg_auth_members(${m.role_name}), principal=${m.member_name}]: invalid membership options (inherit=${m.inherit_option}, set=${m.set_option}, admin=${m.admin_option}; expected inherit=false, set=true, admin=false).`,
      );
    }
    seenPairs.add(key);
  }
  for (const required of allowedPairs) {
    if (!seenPairs.has(required)) {
      throw new Error(
        `Security posture violation [object=pg_auth_members]: missing required role membership "${required}".`,
      );
    }
  }

  // 11. Verify critical C2 Conflict 2 & ADR-09 D3 triggers and constraints are enabled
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
        `Security posture violation [object=trigger:${requiredTrigger}]: missing or disabled (state=${triggerMap.get(requiredTrigger) ?? "missing"}).`,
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
    throw new Error(
      "Security posture violation [object=constraint:source_index_manifests_indexed_requires_gen_chk]: missing or unvalidated.",
    );
  }

  // 12. Verify learner_eligible_source_chunks ownership, security_barrier options & full 7-verb privilege matrix
  const [viewMeta] = await client<
    Array<{ owner_name: string; reloptions: string[] | null; relacl_is_null: boolean }>
  >`
    SELECT
      r.rolname::text AS owner_name,
      c.reloptions,
      c.relacl IS NULL AS relacl_is_null
    FROM pg_catalog.pg_class c
    INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    INNER JOIN pg_catalog.pg_roles r ON r.oid = c.relowner
    WHERE n.nspname = 'public'
      AND c.relname = 'learner_eligible_source_chunks'
      AND c.relkind = 'v'
  `;
  if (!viewMeta) {
    throw new Error(
      "Security posture violation [object=view:public.learner_eligible_source_chunks]: view does not exist.",
    );
  }
  if (viewMeta.owner_name !== "ipa_learner_view_owner") {
    throw new Error(
      `Security posture violation [object=view:public.learner_eligible_source_chunks, principal=${viewMeta.owner_name}]: unexpected view owner (expected ipa_learner_view_owner).`,
    );
  }
  const viewOpts = viewMeta.reloptions ?? [];
  if (!viewOpts.includes("security_barrier=true") || viewOpts.includes("security_invoker=true")) {
    throw new Error(
      `Security posture violation [object=view:public.learner_eligible_source_chunks]: invalid view reloptions (${JSON.stringify(viewOpts)}; expected security_barrier=true and security_invoker!=true).`,
    );
  }

  const viewPrivRows = await client<
    Array<{
      principal: AuditedPrincipal;
      priv: TablePrivilege;
      effective_view: boolean;
      direct_view: boolean;
      direct_grantable: boolean;
    }>
  >`
    WITH principals(principal, role_oid) AS (
      SELECT 'public'::text, 0::oid
      UNION ALL
      SELECT r.rolname::text, r.oid
      FROM pg_catalog.pg_roles r
      WHERE r.rolname = ANY(${auditedNamedRoles})
    ),
    v AS (
      SELECT c.oid, c.relowner, c.relacl
      FROM pg_catalog.pg_class c
      INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'learner_eligible_source_chunks' AND c.relkind = 'v'
    ),
    privs(priv) AS (
      VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')
    ),
    direct_view_acl AS (
      SELECT
        a.grantee AS grantee_oid,
        a.privilege_type::text AS priv,
        bool_or(a.is_grantable) AS is_grantable
      FROM v
      CROSS JOIN LATERAL aclexplode(COALESCE(v.relacl, acldefault('r', v.relowner))) a
      GROUP BY a.grantee, a.privilege_type
    )
    SELECT
      p.principal,
      pr.priv,
      has_table_privilege(p.principal, v.oid, pr.priv) AS effective_view,
      (d.priv IS NOT NULL) AS direct_view,
      COALESCE(d.is_grantable, false) AS direct_grantable
    FROM v
    CROSS JOIN principals p
    CROSS JOIN privs pr
    LEFT JOIN direct_view_acl d
      ON d.grantee_oid = p.role_oid AND d.priv = pr.priv
    ORDER BY CASE WHEN p.principal = 'public' THEN 0 ELSE 1 END, p.principal, pr.priv
  `;

  for (const row of viewPrivRows) {
    if (row.principal === "ipa_learner_view_owner") {
      // View owner implicitly holds owner privileges on its own view
      continue;
    }
    if (row.direct_grantable) {
      throw new Error(
        `Security posture violation [object=view:public.learner_eligible_source_chunks, principal=${row.principal}, privilege=${row.priv}]: unexpected WITH GRANT OPTION.`,
      );
    }
    if (row.principal === "public" && row.direct_view !== row.effective_view) {
      throw new Error(
        `Security posture violation [object=view:public.learner_eligible_source_chunks, principal=public, privilege=${row.priv}]: catalog-vs-effective PUBLIC mismatch.`,
      );
    }
    const expectSelect = row.principal === "ipa_learner_reader" && row.priv === "SELECT";
    if (row.effective_view !== expectSelect || row.direct_view !== expectSelect) {
      throw new Error(
        `Security posture violation [object=view:public.learner_eligible_source_chunks, principal=${row.principal}, privilege=${row.priv}]: direct=${row.direct_view}, effective=${row.effective_view} (expected ${expectSelect}).`,
      );
    }
  }

  // 13. Verify pg_db_role_setting has zero unexpected overrides on runtime/helper/learner roles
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
    const s = settingRows[0]!;
    throw new Error(
      `Security posture violation [object=pg_db_role_setting, principal=${s.rolname}]: unexpected role GUC override ${JSON.stringify(s.setconfig)}.`,
    );
  }

  const runtimePasswordCatalogStatus: SecurityCheckStatus = !requireRuntimeLogin
    ? "not_applicable"
    : runtimePasswordCatalogChecked
      ? "verified"
      : "requires_trusted_bootstrap";

  return {
    databaseName,
    migrationOwner,
    auditedTableCount: ALL_33_TABLES.length,
    auditedPrincipalCount: auditedPrincipals.length,
    auditedRoutineCount: routineRows.length,
    auditedSequenceCount: discoveredSequences.size,
    runtimePasswordCatalogChecked,
    checks: {
      tablePrivilegeMatrix: "verified",
      columnPrivilegeMatrix: "verified",
      roleAttributes: "verified",
      runtimePasswordCatalog: runtimePasswordCatalogStatus,
      databaseAndSchemaBoundaries: "verified",
      securityDefinerRoutines: "verified",
      ownershipBoundaries: "verified",
      defaultPrivileges: "verified",
      sequenceInventoryAndAcls: "verified",
      learnerViewAndIsolation: "verified",
      securityTriggersAndConstraints: "verified",
      roleSettings: "verified",
    },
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
