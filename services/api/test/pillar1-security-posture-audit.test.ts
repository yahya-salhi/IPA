import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ALL_33_TABLES,
  MATRIX_PRINCIPALS,
  verifyDatabaseSecurityPosture,
  type VerifySecurityOptions,
} from "../scripts/reconcile-privileges.js";
import { createFourRoleTestDbs, type FourRoleTestDbs } from "./fixtures.js";

const ROLLBACK_SENTINEL = Symbol("ROLLBACK_SENTINEL");

/**
 * Runs a temporary mutation + posture check inside a single PG17 transaction and
 * ALWAYS rolls back so the shared test database remains 100% untouched.
 */
async function expectPostureViolationInRollbackTx(
  client: postgres.Sql,
  mutate: (tx: postgres.TransactionSql) => Promise<void>,
  expectedPattern: RegExp,
  options: VerifySecurityOptions = { allowLearnerTestRole: true, expectLearnerTestConnect: true },
): Promise<void> {
  let caughtError: unknown = null;
  try {
    await client.begin(async (tx) => {
      await mutate(tx);
      try {
        await verifyDatabaseSecurityPosture(tx, options);
      } catch (err) {
        caughtError = err;
      }
      throw ROLLBACK_SENTINEL;
    });
  } catch (err) {
    if (err !== ROLLBACK_SENTINEL) {
      throw err;
    }
  }
  expect(
    caughtError,
    `Expected verifyDatabaseSecurityPosture to reject matching ${expectedPattern}, but it passed`,
  ).not.toBeNull();
  const message = caughtError instanceof Error ? caughtError.message : String(caughtError);
  expect(message).toMatch(expectedPattern);
}

describe("Pillar 1 — Complete 33-Table × 6-Principal Security Posture Audit on Real PG17", () => {
  let dbs: FourRoleTestDbs;

  beforeAll(() => {
    dbs = createFourRoleTestDbs();
  });

  afterAll(async () => {
    await dbs.close();
  });

  it("1 & 16. Passes complete 33-table × 6-principal (+ test learner role) audit under Arrangement B with all 12 checks verified", async () => {
    expect(ALL_33_TABLES).toHaveLength(33);
    expect(MATRIX_PRINCIPALS).toEqual([
      "public",
      "ipa_api",
      "ipa_worker",
      "ipa_lock_helper_owner",
      "ipa_learner_view_owner",
      "ipa_learner_reader",
    ]);

    const summary = await verifyDatabaseSecurityPosture(dbs.ownerClient, {
      allowLearnerTestRole: true,
      expectLearnerTestConnect: true,
      requireRuntimeLogin: true,
    });

    expect(summary.databaseName).toBe("ipa_test");
    expect(summary.migrationOwner).toBe("ipa");
    expect(summary.auditedTableCount).toBe(33);
    expect(summary.auditedPrincipalCount).toBe(7); // 6 authoritative principals + test-only ipa_t8_learner_test
    expect(summary.auditedRoutineCount).toBeGreaterThan(10);
    expect(summary.auditedSequenceCount).toBe(0);
    expect(summary.runtimePasswordCatalogChecked).toBe(true);
    expect(summary.checks).toEqual({
      tablePrivilegeMatrix: "verified",
      columnPrivilegeMatrix: "verified",
      roleAttributes: "verified",
      runtimePasswordCatalog: "verified",
      databaseAndSchemaBoundaries: "verified",
      securityDefinerRoutines: "verified",
      ownershipBoundaries: "verified",
      defaultPrivileges: "verified",
      sequenceInventoryAndAcls: "verified",
      learnerViewAndIsolation: "verified",
      securityTriggersAndConstraints: "verified",
      roleSettings: "verified",
    });

    // When requireRuntimeLogin=false, runtimePasswordCatalog is explicitly reported as not_applicable
    const preLoginSummary = await verifyDatabaseSecurityPosture(dbs.ownerClient, {
      allowLearnerTestRole: true,
      expectLearnerTestConnect: true,
      requireRuntimeLogin: false,
    });
    expect(preLoginSummary.checks.runtimePasswordCatalog).toBe("not_applicable");
  });

  it("2. Detects missing expected table-level privileges across runtime and internal principals", async () => {
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`REVOKE SELECT ON TABLE public.subjects FROM ipa_worker`;
      },
      /public\.subjects.*principal=ipa_worker.*privilege=SELECT.*missing expected table-level privilege/i,
    );

    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`REVOKE INSERT ON TABLE public.ai_run_events FROM ipa_worker`;
      },
      /public\.ai_run_events.*principal=ipa_worker.*privilege=INSERT.*missing expected table-level privilege/i,
    );

    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`REVOKE SELECT ON TABLE public.source_chunks FROM ipa_learner_view_owner`;
      },
      /public\.source_chunks.*principal=ipa_learner_view_owner.*privilege=SELECT.*missing expected table-level privilege/i,
    );
  });

  it("3. Detects unexpected additional table-level privileges (including TRUNCATE, DELETE, UPDATE on Conflict-1 tables, schema_migrations, and WITH GRANT OPTION)", async () => {
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT UPDATE ON TABLE public.subjects TO ipa_worker`;
      },
      /public\.subjects.*principal=ipa_worker.*privilege=UPDATE.*unexpected table-level privilege/i,
    );

    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT TRUNCATE ON TABLE public.ai_run_outputs TO ipa_api`;
      },
      /public\.ai_run_outputs.*principal=ipa_api.*privilege=TRUNCATE.*unexpected table-level privilege/i,
    );

    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT SELECT ON TABLE public.users TO ipa_worker`;
      },
      /public\.users.*principal=ipa_worker.*privilege=SELECT.*unexpected table-level privilege/i,
    );

    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT DELETE ON TABLE public.sequences TO ipa_api`;
      },
      /public\.sequences.*principal=ipa_api.*privilege=DELETE.*unexpected table-level privilege/i,
    );

    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT SELECT ON TABLE public.schema_migrations TO ipa_api`;
      },
      /public\.schema_migrations.*principal=ipa_api.*privilege=SELECT.*unexpected table-level privilege/i,
    );

    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT SELECT ON TABLE public.users TO ipa_api WITH GRANT OPTION`;
      },
      /public\.users.*principal=ipa_api.*privilege=SELECT.*WITH GRANT OPTION/i,
    );
  });

  it("4. Detects missing expected column-level privileges (source_document_versions, source_index_manifests, ipa_lock_helper_owner)", async () => {
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`REVOKE UPDATE (updated_at) ON TABLE public.source_document_versions FROM ipa_api`;
      },
      /public\.source_document_versions\.updated_at.*principal=ipa_api.*privilege=UPDATE.*missing expected column-level privilege/i,
    );

    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`REVOKE INSERT (subject_id) ON TABLE public.source_index_manifests FROM ipa_worker`;
      },
      /public\.source_index_manifests.*principal=ipa_worker.*privilege=INSERT.*missing expected column-level privilege/i,
    );

    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`REVOKE UPDATE (id) ON TABLE public.subjects FROM ipa_lock_helper_owner`;
      },
      /public\.subjects.*principal=ipa_lock_helper_owner.*privilege=UPDATE.*missing expected column-level privilege/i,
    );
  });

  it("5. Detects unexpected column-level grants and column-to-table privilege expansion", async () => {
    // Excessive column grant on source_document_versions
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT UPDATE (storage_key) ON TABLE public.source_document_versions TO ipa_api`;
      },
      /public\.source_document_versions\.storage_key.*principal=ipa_api.*privilege=UPDATE.*unexpected column-level privilege/i,
    );

    // Column-scoped grant accidentally expanded to table-level UPDATE
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT UPDATE ON TABLE public.source_document_versions TO ipa_api`;
      },
      /public\.source_document_versions.*principal=ipa_api.*privilege=UPDATE.*expanded into table-level privilege/i,
    );

    // Excessive column grant on ipa_lock_helper_owner
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT SELECT (name) ON TABLE public.subjects TO ipa_lock_helper_owner`;
      },
      /public\.subjects\.name.*principal=ipa_lock_helper_owner.*privilege=SELECT.*unexpected column-level privilege/i,
    );

    // Unexpected column-level grant on a DENIED table (users for ipa_worker)
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT SELECT (username) ON TABLE public.users TO ipa_worker`;
      },
      /public\.users.*principal=ipa_worker.*privilege=SELECT.*unexpected column-level privilege/i,
    );
  });

  it("6. Detects incorrect role attributes and missing runtime passwords under Arrangement B", async () => {
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`ALTER ROLE ipa_api BYPASSRLS`;
      },
      /role "ipa_api" has invalid security attributes.*rolbypassrls=true/i,
    );

    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`ALTER ROLE ipa_learner_view_owner LOGIN`;
      },
      /internal role "ipa_learner_view_owner" must have NOLOGIN/i,
    );

    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`ALTER ROLE ipa_worker PASSWORD NULL`;
      },
      /runtime role "ipa_worker" has no password configured/i,
    );
  });

  it("7. Detects unexpected PUBLIC privileges across tables, schemas, databases, and routines", async () => {
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT SELECT ON TABLE public.users TO PUBLIC`;
      },
      /public\.users.*principal=public.*privilege=SELECT.*unexpected table-level privilege/i,
    );

    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT CREATE ON SCHEMA public TO PUBLIC`;
      },
      /schema:public.*principal=public.*privilege=CREATE.*unexpected schema CREATE/i,
    );

    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT TEMP ON DATABASE ipa_test TO PUBLIC`;
      },
      /database:ipa_test.*principal=public.*privilege=TEMP.*unexpected database TEMP/i,
    );

    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT EXECUTE ON FUNCTION public.prevent_audit_mutation() TO PUBLIC`;
      },
      /routine:public\.prevent_audit_mutation\(\).*principal=public.*privilege=EXECUTE.*unexpected EXECUTE/i,
    );
  });

  it("8 & 9. Detects incorrect SECURITY DEFINER ownership, EXECUTE grants, and search_path pinning", async () => {
    // Unauthorized EXECUTE grant on Stage 5 helper to ipa_api
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`SET LOCAL ROLE ipa_lock_helper_owner`;
        await tx`GRANT EXECUTE ON FUNCTION ipa_internal.lock_and_verify_plan_stage5_context(uuid, uuid, integer, uuid, uuid[]) TO ipa_api`;
        await tx`SET LOCAL ROLE ipa`;
      },
      /routine:ipa_internal\.lock_and_verify_plan_stage5_context.*principal=ipa_api.*privilege=EXECUTE/i,
    );

    // Missing expected EXECUTE grant on assert_curriculum_version_approved_for_share for ipa_api
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`SET LOCAL ROLE ipa_lock_helper_owner`;
        await tx`REVOKE EXECUTE ON FUNCTION ipa_internal.assert_curriculum_version_approved_for_share(uuid) FROM ipa_api`;
        await tx`SET LOCAL ROLE ipa`;
      },
      /routine:ipa_internal\.assert_curriculum_version_approved_for_share.*principal=ipa_api.*privilege=EXECUTE/i,
    );

    // Wrong owner on SECURITY DEFINER helper
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`ALTER FUNCTION ipa_internal.assert_curriculum_version_approved_for_share(uuid) OWNER TO ipa`;
      },
      /routine:ipa_internal\.assert_curriculum_version_approved_for_share.*principal=ipa.*unexpected owner.*ipa_lock_helper_owner/i,
    );

    // Removed pinned search_path on SECURITY DEFINER helper
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`ALTER FUNCTION ipa_internal.assert_curriculum_version_approved_for_share(uuid) RESET search_path`;
      },
      /routine:ipa_internal\.assert_curriculum_version_approved_for_share.*missing pinned search_path=pg_catalog, pg_temp/i,
    );

    // Unauthorized SECURITY DEFINER routine created in public
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`
          CREATE FUNCTION public._probe_bad_secdef() RETURNS integer
          LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS 'SELECT 1'
        `;
      },
      /routine:public\._probe_bad_secdef\(\).*unexpected SECURITY DEFINER/i,
    );
  });

  it("10. Detects incorrect pg_default_acl entries (tables, functions, sequences) and verifies future objects remain locked down", async () => {
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`ALTER DEFAULT PRIVILEGES FOR ROLE ipa IN SCHEMA public GRANT SELECT ON TABLES TO ipa_api`;
      },
      /pg_default_acl\(schema:public,type=r,creator=ipa\).*principal=ipa_api.*privilege=SELECT/i,
    );

    // Restoring built-in global PUBLIC EXECUTE removes the (ipa, 0, 'f') override row in PG17
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`ALTER DEFAULT PRIVILEGES FOR ROLE ipa GRANT EXECUTE ON FUNCTIONS TO PUBLIC`;
      },
      /pg_default_acl\(global,type=f\).*principal=ipa.*missing mandatory global override.*revoking PUBLIC EXECUTE/i,
    );

    // Schema-scoped non-owner default function grant
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`ALTER DEFAULT PRIVILEGES FOR ROLE ipa IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO ipa_api`;
      },
      /pg_default_acl\(schema:public,type=f,creator=ipa\).*principal=ipa_api.*privilege=EXECUTE/i,
    );

    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`ALTER DEFAULT PRIVILEGES FOR ROLE ipa IN SCHEMA public GRANT USAGE ON SEQUENCES TO ipa_worker`;
      },
      /pg_default_acl\(schema:public,type=S,creator=ipa\).*principal=ipa_worker.*privilege=USAGE/i,
    );

    // Live future-object probe across both public and ipa_internal (rolled back cleanly)
    await dbs.ownerClient.begin(async (tx) => {
      await tx.unsafe(`
        CREATE FUNCTION public._p1_future_fn() RETURNS integer LANGUAGE sql AS 'SELECT 1';
        CREATE FUNCTION ipa_internal._p1_future_internal_fn() RETURNS integer LANGUAGE sql AS 'SELECT 1';
        CREATE TABLE public._p1_future_tbl (id int);
        CREATE SEQUENCE public._p1_future_seq;
      `);
      const [probe] = await tx<
        Array<{
          pub_fn: boolean;
          int_fn_pub: boolean;
          int_fn_api: boolean;
          tbl_pub: boolean;
          tbl_worker: boolean;
          seq_pub: boolean;
          seq_api: boolean;
        }>
      >`
        SELECT
          has_function_privilege('public', 'public._p1_future_fn()'::regprocedure, 'EXECUTE') AS pub_fn,
          has_function_privilege('public', 'ipa_internal._p1_future_internal_fn()'::regprocedure, 'EXECUTE') AS int_fn_pub,
          has_function_privilege('ipa_api', 'ipa_internal._p1_future_internal_fn()'::regprocedure, 'EXECUTE') AS int_fn_api,
          has_table_privilege('public', 'public._p1_future_tbl', 'SELECT') AS tbl_pub,
          has_table_privilege('ipa_worker', 'public._p1_future_tbl', 'SELECT') AS tbl_worker,
          has_sequence_privilege('public', 'public._p1_future_seq', 'USAGE') AS seq_pub,
          has_sequence_privilege('ipa_api', 'public._p1_future_seq', 'USAGE') AS seq_api
      `;
      expect(probe).toEqual({
        pub_fn: false,
        int_fn_pub: false,
        int_fn_api: false,
        tbl_pub: false,
        tbl_worker: false,
        seq_pub: false,
        seq_api: false,
      });
      await tx.unsafe(`
        DROP SEQUENCE public._p1_future_seq;
        DROP TABLE public._p1_future_tbl;
        DROP FUNCTION ipa_internal._p1_future_internal_fn();
        DROP FUNCTION public._p1_future_fn();
      `);
    });
  });

  it("11. Detects unexpected ipa_internal schema access (PUBLIC, learner roles, CREATE)", async () => {
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT USAGE ON SCHEMA ipa_internal TO PUBLIC`;
      },
      /schema:ipa_internal.*principal=public.*privilege=USAGE/i,
    );

    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT USAGE ON SCHEMA ipa_internal TO ipa_learner_reader`;
      },
      /schema:ipa_internal.*principal=ipa_learner_reader.*privilege=USAGE/i,
    );

    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT CREATE ON SCHEMA ipa_internal TO ipa_api`;
      },
      /schema:ipa_internal.*principal=ipa_api.*privilege=CREATE/i,
    );
  });

  it("12. Detects learner test role isolation violations and verifies live learnerTestDb boundary", async () => {
    // Production mode (allowLearnerTestRole=false) MUST reject ipa_t8_learner_test
    await expect(
      verifyDatabaseSecurityPosture(dbs.ownerClient, { allowLearnerTestRole: false }),
    ).rejects.toThrow(/principal=ipa_t8_learner_test.*must not exist in production/i);

    // Direct base table grant to ipa_t8_learner_test
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT SELECT ON TABLE public.source_chunks TO ipa_t8_learner_test`;
      },
      /public\.source_chunks.*principal=ipa_t8_learner_test.*privilege=SELECT.*unexpected table-level privilege/i,
    );

    // Direct view grant to ipa_t8_learner_test (bypassing SET LOCAL ROLE ipa_learner_reader)
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT SELECT ON TABLE public.learner_eligible_source_chunks TO ipa_t8_learner_test`;
      },
      /view:public\.learner_eligible_source_chunks.*principal=ipa_t8_learner_test.*privilege=SELECT/i,
    );

    // TEMP privilege granted to ipa_t8_learner_test
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT TEMP ON DATABASE ipa_test TO ipa_t8_learner_test`;
      },
      /database:ipa_test.*principal=ipa_t8_learner_test.*privilege=TEMP/i,
    );

    // Unauthorized ipa_learner_reader membership on ipa_api
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`GRANT ipa_learner_reader TO ipa_api WITH INHERIT FALSE, SET TRUE, ADMIN FALSE`;
      },
      /pg_auth_members.*principal=ipa_api.*unauthorized role membership in "ipa_learner_reader"/i,
    );

    // Live learnerTestDb boundary check
    await dbs.learnerTestClient.begin("READ ONLY", async (tx) => {
      await tx`SET LOCAL ROLE ipa_learner_reader`;
      const [row] = await tx<Array<{ cu: string; su: string }>>`
        SELECT current_user::text AS cu, session_user::text AS su
      `;
      expect(row).toEqual({ cu: "ipa_learner_reader", su: "ipa_t8_learner_test" });
    });
  });

  it("13 & 14. Verifies sequence ACL (lowercase 's' acldefault) & NULL ACL expansion via acldefault + aclexplode", async () => {
    // Unreviewed sequence with NULL relacl (triggers acldefault('s', relowner) path and inventory fail-closed)
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`CREATE SEQUENCE public._probe_unreviewed_seq`;
      },
      /sequence:public\._probe_unreviewed_seq.*unexpected non-extension sequence/i,
    );

    // Sequence with PUBLIC USAGE granted
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        await tx`CREATE SEQUENCE public._probe_pub_seq`;
        await tx`GRANT USAGE ON SEQUENCE public._probe_pub_seq TO PUBLIC`;
      },
      /sequence:public\._probe_pub_seq.*principal=public.*privilege=USAGE.*unexpected sequence privilege/i,
    );

    // NULL proacl handling: prove acldefault('f', owner) exposes PUBLIC EXECUTE when proacl IS NULL,
    // and verifyDatabaseSecurityPosture rejects NULL proacl fail-closed
    await expectPostureViolationInRollbackTx(
      dbs.ownerClient,
      async (tx) => {
        // Temporarily re-enable PG's built-in default so a newly created function gets proacl = NULL
        await tx`ALTER DEFAULT PRIVILEGES FOR ROLE ipa GRANT EXECUTE ON FUNCTIONS TO PUBLIC`;
        await tx`CREATE FUNCTION public._probe_null_proacl() RETURNS integer LANGUAGE sql AS 'SELECT 1'`;
        const [nullProbe] = await tx<
          Array<{ proacl_is_null: boolean; cat_pub_exec: boolean; eff_pub_exec: boolean }>
        >`
          SELECT
            p.proacl IS NULL AS proacl_is_null,
            EXISTS (
              SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
              WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
            ) AS cat_pub_exec,
            has_function_privilege('public', p.oid, 'EXECUTE') AS eff_pub_exec
          FROM pg_catalog.pg_proc p
          WHERE p.oid = 'public._probe_null_proacl()'::regprocedure
        `;
        expect(nullProbe).toEqual({
          proacl_is_null: true,
          cat_pub_exec: true,
          eff_pub_exec: true,
        });
        // Restore global default ACL so the audit specifically fails on the NULL-proacl routine itself
        await tx`ALTER DEFAULT PRIVILEGES FOR ROLE ipa REVOKE ALL ON FUNCTIONS FROM PUBLIC`;
      },
      /routine:public\._probe_null_proacl\(\).*principal=public.*privilege=EXECUTE.*proacl must not be NULL/i,
    );
  });

  it("Post-test sanity check: shared ipa_test database remains 100% clean after all negative rollback probes", async () => {
    const summary = await verifyDatabaseSecurityPosture(dbs.ownerClient, {
      allowLearnerTestRole: true,
      expectLearnerTestConnect: true,
      requireRuntimeLogin: true,
    });
    expect(summary.auditedTableCount).toBe(33);
    expect(summary.checks.tablePrivilegeMatrix).toBe("verified");
    expect(summary.checks.columnPrivilegeMatrix).toBe("verified");
  });
});
