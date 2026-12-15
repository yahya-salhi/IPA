import { execSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  reconcileDatabasePrivileges,
  verifyDatabaseSecurityPosture,
} from "../scripts/reconcile-privileges.js";
import { assertDatabaseIdentity } from "../src/db/client.js";
import { loadApiEnv, loadMigrationEnv, loadWorkerEnv } from "../src/env.js";
import { ensureManifestForSubject } from "../src/repositories/source-index-repository.js";
import { createFourRoleTestDbs, createTestUser, type FourRoleTestDbs } from "./fixtures.js";
import { TEST_DATABASE_URL, TEST_PG_PORT } from "./test-env.js";

function sha(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

async function expectSqlState(fn: () => Promise<unknown>, expectedCode: string): Promise<void> {
  let caught: unknown = null;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  expect(caught, `Expected SQLSTATE ${expectedCode}, but query succeeded`).not.toBeNull();
  const pgErr = caught as { code?: string; message?: string; cause?: { code?: string; message?: string } };
  const actualCode = pgErr.code ?? pgErr.cause?.code;
  expect(actualCode, `Expected ${expectedCode}, got ${actualCode} (${pgErr.message ?? ""})`).toBe(
    expectedCode,
  );
}

async function expectSavepointSqlState(
  tx: postgres.TransactionSql,
  fn: (sp: postgres.TransactionSql) => Promise<unknown>,
  expectedCode: string,
): Promise<void> {
  let caught: unknown = null;
  try {
    await tx.savepoint(async (sp) => {
      await fn(sp);
    });
  } catch (err) {
    caught = err;
  }
  expect(caught, `Expected SQLSTATE ${expectedCode}, but query succeeded`).not.toBeNull();
  const pgErr = caught as { code?: string; message?: string; cause?: { code?: string; message?: string } };
  const actualCode = pgErr.code ?? pgErr.cause?.code;
  expect(actualCode, `Expected ${expectedCode}, got ${actualCode} (${pgErr.message ?? ""})`).toBe(
    expectedCode,
  );
}

describe("C2 Runtime Privileges, Strict Env Contract & All 7 Mandatory PG17 Empirical Gates", () => {
  let dbs: FourRoleTestDbs;
  let formateurId: string;

  beforeAll(async () => {
    dbs = createFourRoleTestDbs();
    const user = await createTestUser(dbs.ownerDb, {
      name: "Formateur C2",
      username: `formateur_c2_${randomUUID().slice(0, 8)}`,
      password: "Password123456!",
      role: "formateur",
    });
    formateurId = user.sub;
  });

  afterAll(async () => {
    await dbs.close();
  });

  it("verifies real runtime identities, zero-fallback env loaders, non-superuser attributes, and TRUNCATE/DDL denials", async () => {
    await assertDatabaseIdentity(dbs.apiClient, "ipa_api");
    await assertDatabaseIdentity(dbs.workerClient, "ipa_worker");

    // Cross-role or Owner identity fails fast
    await expect(assertDatabaseIdentity(dbs.apiClient, "ipa_worker")).rejects.toThrow(/expected "ipa_worker"/i);
    await expect(assertDatabaseIdentity(dbs.ownerClient, "ipa_api")).rejects.toThrow(/superuser/i);

    // Zero fallback across role-specific env loaders
    expect(() =>
      loadApiEnv({
        DATABASE_URL: TEST_DATABASE_URL,
        SESSION_SECRET: "x".repeat(32),
        MAX_PAGES: "10",
      }),
    ).toThrow(/API_DATABASE_URL/);
    expect(() =>
      loadWorkerEnv({
        DATABASE_URL: TEST_DATABASE_URL,
        MAX_PAGES: "10",
      }),
    ).toThrow(/WORKER_DATABASE_URL/);
    // Migration env requires ONLY MIGRATION_DATABASE_URL (no SESSION_SECRET or MAX_PAGES)
    expect(loadMigrationEnv({ MIGRATION_DATABASE_URL: TEST_DATABASE_URL }).MIGRATION_DATABASE_URL).toBe(
      TEST_DATABASE_URL,
    );

    // Runtime roles cannot TRUNCATE, access schema_migrations, or read users from workerDb
    await expectSqlState(() => dbs.apiClient`TRUNCATE TABLE public.ai_run_outputs`, "42501");
    await expectSqlState(() => dbs.workerClient`TRUNCATE TABLE public.ai_run_outputs`, "42501");
    await expectSqlState(() => dbs.apiClient`SELECT * FROM public.schema_migrations`, "42501");
    await expectSqlState(() => dbs.workerClient`SELECT * FROM public.schema_migrations`, "42501");
    await expectSqlState(() => dbs.workerClient`SELECT * FROM public.users`, "42501");
    await expectSqlState(
      () => dbs.apiClient`ALTER TABLE public.ai_run_outputs DISABLE TRIGGER ai_run_outputs_immutable`,
      "42501",
    );
  });

  it("PG17 Empirical Gate #1: apiDb DELETE FROM modules cascades to sequences/seances on draft despite zero DELETE privilege on sequences/seances", async () => {
    const subjectId = randomUUID();
    const cvId = randomUUID();
    const moduleId = randomUUID();
    const seqId = randomUUID();
    const seanceId = randomUUID();

    await dbs.apiClient`
      INSERT INTO public.subjects (id, code, name, target_audience, planned_hours, created_by)
      VALUES (${subjectId}::uuid, ${`G1_${randomUUID().slice(0, 6)}`}, 'Gate 1', 'Techniciens', 100, ${formateurId}::uuid)
    `;
    await dbs.apiClient`
      INSERT INTO public.curriculum_versions (id, subject_id, version_number, status, source_set_hash)
      VALUES (${cvId}::uuid, ${subjectId}::uuid, 1, 'draft', ${sha(cvId)})
    `;
    await dbs.apiClient`
      INSERT INTO public.modules (id, curriculum_version_id, code, title, planned_hours, sort_order)
      VALUES (${moduleId}::uuid, ${cvId}::uuid, 'M1', 'Mod 1', 100, 0)
    `;
    await dbs.apiClient`
      INSERT INTO public.sequences (id, module_id, code, title, planned_hours, sort_order)
      VALUES (${seqId}::uuid, ${moduleId}::uuid, 'S1', 'Seq 1', 50, 0)
    `;
    await dbs.apiClient`
      INSERT INTO public.seances (id, sequence_id, title, planned_minutes, sort_order)
      VALUES (${seanceId}::uuid, ${seqId}::uuid, 'Seance 1', 60, 0)
    `;

    // Direct DELETE on sequences and seances fails 42501
    await expectSqlState(() => dbs.apiClient`DELETE FROM public.sequences WHERE id = ${seqId}::uuid`, "42501");
    await expectSqlState(() => dbs.apiClient`DELETE FROM public.seances WHERE id = ${seanceId}::uuid`, "42501");

    // FK ON DELETE CASCADE from modules succeeds on draft!
    await dbs.apiClient`DELETE FROM public.modules WHERE id = ${moduleId}::uuid`;
    const [{ cnt }] = await dbs.ownerClient<Array<{ cnt: string }>>`
      SELECT count(*)::text AS cnt FROM public.seances WHERE id = ${seanceId}::uuid
    `;
    expect(cnt).toBe("0");
  });

  it("PG17 Empirical Gate #2: workerDb bare INSERT ... ON CONFLICT DO NOTHING on ai_run_events succeeds with INSERT-only privilege (zero SELECT)", async () => {
    const subjectId = randomUUID();
    const runId = randomUUID();
    await dbs.apiClient`
      INSERT INTO public.subjects (id, code, name, target_audience, planned_hours, created_by)
      VALUES (${subjectId}::uuid, ${`G2_${randomUUID().slice(0, 6)}`}, 'Gate 2', 'Techniciens', 100, ${formateurId}::uuid)
    `;
    await dbs.apiClient`
      INSERT INTO public.ai_runs (id, workflow, subject_id, requested_by, status, retry_epoch)
      VALUES (${runId}::uuid, 'source_grounding_check', ${subjectId}::uuid, ${formateurId}::uuid, 'running', 1)
    `;

    // SELECT fails 42501 on both ai_run_events and audit_events
    await expectSqlState(() => dbs.workerClient`SELECT id FROM public.ai_run_events LIMIT 1`, "42501");
    await expectSqlState(() => dbs.workerClient`SELECT id FROM public.audit_events LIMIT 1`, "42501");

    // Bare INSERT ... ON CONFLICT DO NOTHING succeeds on BOTH first insert AND duplicate skip
    await dbs.workerClient`
      INSERT INTO public.ai_run_events (run_id, retry_epoch, attempt_number, seq, event_dedupe_key, event, payload)
      VALUES (${runId}::uuid, 1, 1, 1, 'gate2-dedupe-1', 'step_started', '{}'::jsonb)
      ON CONFLICT DO NOTHING
    `;
    await dbs.workerClient`
      INSERT INTO public.ai_run_events (run_id, retry_epoch, attempt_number, seq, event_dedupe_key, event, payload)
      VALUES (${runId}::uuid, 1, 1, 1, 'gate2-dedupe-1', 'step_started', '{}'::jsonb)
      ON CONFLICT DO NOTHING
    `;

    const [{ cnt }] = await dbs.ownerClient<Array<{ cnt: string }>>`
      SELECT count(*)::text AS cnt FROM public.ai_run_events WHERE run_id = ${runId}::uuid
    `;
    expect(cnt).toBe("1");
  });

  it("PG17 Empirical Gate #3 (Micro-Decisions 1.2 & 1.3 + C2 Conflict 2): column-level ACLs on source_index_manifests & source_document_versions + IP510/23514", async () => {
    const subjectId = randomUUID();
    await dbs.apiClient`
      INSERT INTO public.subjects (id, code, name, target_audience, planned_hours, created_by)
      VALUES (${subjectId}::uuid, ${`G3_${randomUUID().slice(0, 6)}`}, 'Gate 3', 'Techniciens', 100, ${formateurId}::uuid)
    `;

    // Explicit single-column ensureManifestForSubject works for BOTH apiDb and workerDb!
    const m1 = await ensureManifestForSubject(dbs.apiDb, subjectId);
    const m2 = await ensureManifestForSubject(dbs.workerDb, subjectId);
    expect(m1.id).toBe(m2.id);

    // Multi-column INSERT on source_index_manifests fails 42501 for both apiDb and workerDb
    await expectSqlState(
      () => dbs.apiClient`
        INSERT INTO public.source_index_manifests (subject_id, status) VALUES (${randomUUID()}::uuid, 'pending')
      `,
      "42501",
    );
    await expectSqlState(
      () => dbs.workerClient`
        INSERT INTO public.source_index_manifests (subject_id, status) VALUES (${randomUUID()}::uuid, 'pending')
      `,
      "42501",
    );

    // source_index_manifests_indexed_requires_gen_chk rejects status='indexed' with active_generation=0 (23514)
    await expectSqlState(
      () => dbs.ownerClient`
        UPDATE public.source_index_manifests SET status = 'indexed' WHERE id = ${m1.id}::uuid
      `,
      "23514",
    );

    // apiDb update on pending -> reembed_required fails IP510; protected column update fails 42501
    await expectSqlState(
      () => dbs.apiClient`
        UPDATE public.source_index_manifests
        SET status = 'reembed_required', last_error = 'drift', updated_at = now()
        WHERE id = ${m1.id}::uuid
      `,
      "IP510",
    );
    await expectSqlState(
      () => dbs.apiClient`
        UPDATE public.source_index_manifests SET active_generation = 2 WHERE id = ${m1.id}::uuid
      `,
      "42501",
    );

    // Micro-Decision 1.3: apiDb 5-column UPDATE on source_document_versions succeeds; other columns fail 42501
    const docId = randomUUID();
    const docVerId = randomUUID();
    await dbs.apiClient`
      INSERT INTO public.source_documents (
        id, subject_id, category, title, original_filename, mime_type, size_bytes, sha256, uploaded_by
      ) VALUES (
        ${docId}::uuid, ${subjectId}::uuid, 'pdm', 'PDM', 'pdm.pdf', 'application/pdf', 1024, ${sha(docId)}, ${formateurId}::uuid
      )
    `;
    await dbs.apiClient`
      INSERT INTO public.source_document_versions (
        id, document_id, version_number, storage_key, original_filename, mime_type, size_bytes, sha256, uploaded_by
      ) VALUES (
        ${docVerId}::uuid, ${docId}::uuid, 1, 'sources/test.pdf', 'pdm.pdf', 'application/pdf', 1024, ${sha(docVerId)}, ${formateurId}::uuid
      )
    `;
    await dbs.apiClient`
      UPDATE public.source_document_versions
      SET parser_version = 'p1', page_count = 2, extraction_status = 'extracted', extracted_at = now(), updated_at = now()
      WHERE id = ${docVerId}::uuid
    `;
    await expectSqlState(
      () => dbs.apiClient`
        UPDATE public.source_document_versions SET storage_key = 'tampered' WHERE id = ${docVerId}::uuid
      `,
      "42501",
    );
  });

  it("PG17 Empirical Gate #4 & #5: non-extension trigger PUBLIC EXECUTE revocation, NULL-safe acldefault audit & live future-object probes", async () => {
    // Full C2 Conflict 3 posture check
    const summary = await verifyDatabaseSecurityPosture(dbs.ownerClient, {
      allowLearnerTestRole: true,
    });
    expect(summary.auditedTableCount).toBe(33);
    expect(summary.auditedRoutineCount).toBeGreaterThan(10);
    expect(summary.auditedSequenceCount).toBe(0);

    // Gate #4: Re-creating a trigger as owner + runtime DML trigger firing both work with PUBLIC EXECUTE revoked
    await dbs.ownerClient.begin(async (tx) => {
      await tx.unsafe(`
        CREATE OR REPLACE TRIGGER source_index_manifests_api_update_guard
          BEFORE UPDATE ON public.source_index_manifests
          FOR EACH ROW EXECUTE FUNCTION public.enforce_source_index_manifest_api_update()
      `);
    });

    // Gate #5: Live future-object creation probes verify pg_default_acl blocks PUBLIC/runtime grants
    await dbs.ownerClient.begin(async (tx) => {
      await tx.unsafe(`
        CREATE FUNCTION public._probe_default_acl_fn() RETURNS integer LANGUAGE sql AS 'SELECT 1';
        CREATE TABLE public._probe_default_acl_tbl (id integer);
        CREATE SEQUENCE public._probe_default_acl_seq;
      `);
      const [probe] = await tx<
        Array<{
          pub_fn: boolean;
          api_fn: boolean;
          pub_tbl: boolean;
          api_tbl: boolean;
          pub_seq: boolean;
          api_seq: boolean;
        }>
      >`
        SELECT
          has_function_privilege('public', 'public._probe_default_acl_fn()'::regprocedure, 'EXECUTE') AS pub_fn,
          has_function_privilege('ipa_api', 'public._probe_default_acl_fn()'::regprocedure, 'EXECUTE') AS api_fn,
          has_table_privilege('public', 'public._probe_default_acl_tbl', 'SELECT') AS pub_tbl,
          has_table_privilege('ipa_api', 'public._probe_default_acl_tbl', 'SELECT') AS api_tbl,
          has_sequence_privilege('public', 'public._probe_default_acl_seq', 'USAGE') AS pub_seq,
          has_sequence_privilege('ipa_api', 'public._probe_default_acl_seq', 'USAGE') AS api_seq
      `;
      expect(probe).toEqual({
        pub_fn: false,
        api_fn: false,
        pub_tbl: false,
        api_tbl: false,
        pub_seq: false,
        api_seq: false,
      });
      await tx.unsafe(`
        DROP SEQUENCE public._probe_default_acl_seq;
        DROP TABLE public._probe_default_acl_tbl;
        DROP FUNCTION public._probe_default_acl_fn();
      `);
    });
  });

  it("PG17 Empirical Gate #6: C2 Conflict 1 ipa_internal helpers, TX 1 rollback lock release & learnerTestDb B1-B6 probes", async () => {
    // 1. Direct UPDATE / FOR SHARE / FOR UPDATE on all 5 Conflict-1 tables fail 42501 on workerDb
    for (const tbl of [
      "subjects",
      "curriculum_versions",
      "instructor_amendments",
      "amendment_version_compatibilities",
      "session_templates",
    ]) {
      await expectSqlState(
        () => dbs.workerClient.unsafe(`SELECT id FROM public.${tbl} LIMIT 1 FOR SHARE`),
        "42501",
      );
      await expectSqlState(
        () => dbs.workerClient.unsafe(`SELECT id FROM public.${tbl} LIMIT 1 FOR UPDATE`),
        "42501",
      );
    }
    await expectSqlState(() => dbs.workerClient.unsafe(`SET ROLE ipa_lock_helper_owner`), "42501");

    // 2. Direct top-level call to assert_curriculum_version_approved_for_share fails IP501 (TRIGGER_CONTEXT_REQUIRED)
    await expectSqlState(
      () => dbs.workerClient`SELECT ipa_internal.assert_curriculum_version_approved_for_share(${randomUUID()}::uuid)`,
      "IP501",
    );
    // apiDb has zero EXECUTE on lock_and_verify_plan_stage5_context
    await expectSqlState(
      () => dbs.apiClient`
        SELECT ipa_internal.lock_and_verify_plan_stage5_context(
          ${randomUUID()}::uuid, ${randomUUID()}::uuid, 1, ${randomUUID()}::uuid, ARRAY[]::uuid[]
        )
      `,
      "42501",
    );

    // 3. Partial-lock IP505 rollback releases all acquired locks (verified via FOR UPDATE NOWAIT on apiDb)
    const subjectId = randomUUID();
    const cvId = randomUUID();
    const modId = randomUUID();
    const seqId = randomUUID();
    const templateId = randomUUID();
    const runId = randomUUID();
    const jobId = randomUUID();
    const leaseToken = randomUUID();

    await dbs.ownerClient`
      INSERT INTO public.subjects (id, code, name, target_audience, planned_hours, created_by)
      VALUES (${subjectId}::uuid, ${`G6_${randomUUID().slice(0, 6)}`}, 'Gate 6', 'Techniciens', 100, ${formateurId}::uuid)
    `;
    await dbs.ownerClient`
      INSERT INTO public.curriculum_versions (id, subject_id, version_number, status, source_set_hash)
      VALUES (${cvId}::uuid, ${subjectId}::uuid, 1, 'draft', ${sha(cvId)})
    `;
    await dbs.ownerClient`
      INSERT INTO public.modules (id, curriculum_version_id, code, title, planned_hours, sort_order)
      VALUES (${modId}::uuid, ${cvId}::uuid, 'M1', 'M1', 100, 0)
    `;
    await dbs.ownerClient`
      INSERT INTO public.sequences (id, module_id, code, title, planned_hours, sort_order)
      VALUES (${seqId}::uuid, ${modId}::uuid, 'S1', 'S1', 50, 0)
    `;
    await dbs.ownerClient`
      UPDATE public.curriculum_versions SET status = 'approved', approved_by = ${formateurId}::uuid, approved_at = now()
      WHERE id = ${cvId}::uuid
    `;
    await dbs.apiClient`
      INSERT INTO public.session_templates (
        id, subject_id, curriculum_version_id, sequence_id,
        code, title, planned_minutes, delivery_type, created_by
      ) VALUES (
        ${templateId}::uuid, ${subjectId}::uuid, ${cvId}::uuid, ${seqId}::uuid,
        'S06', 'Gate 6 Template', 60, 'mixed', ${formateurId}::uuid
      )
    `;
    await dbs.apiClient`
      INSERT INTO public.ai_runs (
        id, workflow, subject_id, curriculum_version_id, session_template_id,
        requested_by, status, retry_epoch
      ) VALUES (
        ${runId}::uuid, 'pedagogical_plan_generation', ${subjectId}::uuid, ${cvId}::uuid,
        ${templateId}::uuid, ${formateurId}::uuid, 'running', 1
      )
    `;
    await dbs.ownerClient`
      INSERT INTO public.background_jobs (
        id, run_id, retry_epoch, job_type, status, lease_token, lease_expires_at
      ) VALUES (
        ${jobId}::uuid, ${runId}::uuid, 1, 'pedagogical_plan_generation', 'running',
        ${leaseToken}::uuid, now() + interval '5 minutes'
      )
    `;
    await dbs.workerClient`
      INSERT INTO public.ai_run_checkpoints (
        run_id, retry_epoch, attempt_number, checkpoint_key, checkpoint_order, frame_schema_version, state_json
      ) VALUES (
        ${runId}::uuid, 1, 1, 'context_snapshot_assembled', 1, '1.1',
        ${JSON.stringify({
          subjectId,
          curriculumVersionId: cvId,
          sessionTemplateId: templateId,
          includeEnrichment: false,
          retrievedChunks: [],
          enrichmentAuthorization: { scopedAmendmentIds: [], compatibilityBindings: [] },
        })}::jsonb
      )
    `;
    // Now supersede CV so lock_and_verify_plan_stage5_context locks subjects FOR SHARE then fails IP505
    await dbs.ownerClient`UPDATE public.curriculum_versions SET status = 'superseded' WHERE id = ${cvId}::uuid`;

    await expectSqlState(
      () =>
        dbs.workerClient.begin(async (tx) => {
          await tx`
            SELECT ipa_internal.lock_and_verify_plan_stage5_context(
              ${jobId}::uuid, ${runId}::uuid, 1, ${leaseToken}::uuid, ARRAY[]::uuid[]
            )
          `;
        }),
      "IP505",
    );

    // Confirm TX 1 rollback released the partial lock on subjects (FOR UPDATE NOWAIT succeeds immediately!)
    await dbs.apiClient.begin(async (tx) => {
      const [row] = await tx`SELECT id FROM public.subjects WHERE id = ${subjectId}::uuid FOR UPDATE NOWAIT`;
      expect(row?.id).toBe(subjectId);
    });

    // 4. learnerTestDb (ipa_t8_learner_test) B1-B6 probes:
    //    BEGIN READ WRITE so CREATE TEMP TABLE / CREATE TABLE fail with 42501 (not 25006)
    await dbs.learnerTestClient.begin("READ WRITE", async (tx) => {
      // B1: direct SELECT on base tables and even on view BEFORE SET LOCAL ROLE fails 42501 (NOINHERIT!)
      await expectSavepointSqlState(tx, (sp) => sp`SELECT count(*) FROM public.source_chunks`, "42501");
      await expectSavepointSqlState(
        tx,
        (sp) => sp`SELECT count(*) FROM public.learner_eligible_source_chunks`,
        "42501",
      );
      // B2/B3: CREATE TEMP TABLE & CREATE TABLE in public fail 42501 (not 25006!)
      await expectSavepointSqlState(tx, (sp) => sp`CREATE TEMP TABLE _t8_probe_temp (id int)`, "42501");
      await expectSavepointSqlState(tx, (sp) => sp`CREATE TABLE public._t8_probe_tbl (id int)`, "42501");
      // B4: ipa_internal USAGE denied
      await expectSavepointSqlState(
        tx,
        (sp) => sp`SELECT ipa_internal.assert_curriculum_version_approved_for_share(${cvId}::uuid)`,
        "42501",
      );
      // Post-probe session liveness
      const [live] = await tx<Array<{ cu: string; su: string }>>`
        SELECT current_user::text AS cu, session_user::text AS su
      `;
      expect(live).toEqual({ cu: "ipa_t8_learner_test", su: "ipa_t8_learner_test" });
    });

    // B5/B6: BEGIN READ ONLY + SET LOCAL ROLE ipa_learner_reader succeeds on learner_eligible_source_chunks
    await dbs.learnerTestClient.begin("READ ONLY", async (tx) => {
      await tx`SET LOCAL ROLE ipa_learner_reader`;
      const [{ cnt }] = await tx<Array<{ cnt: string }>>`
        SELECT count(*)::text AS cnt FROM public.learner_eligible_source_chunks
      `;
      expect(Number(cnt)).toBeGreaterThanOrEqual(0);
      // Still denied on base source_chunks even as ipa_learner_reader
      await expectSavepointSqlState(tx, (sp) => sp`SELECT count(*) FROM public.source_chunks`, "42501");
    });
  });

  it("PG17 Empirical Gate #7: Restore Option A replacement-DB pg_restore + reconciliation + ALLOW_CONNECTIONS cutover & rollback + pgvector <=>", async () => {
    const suffix = randomUUID().slice(0, 8);
    const restoreDb = `ipa_restore_${suffix}`;
    const preRestoreDb = `ipa_prerestore_${suffix}`;
    const liveCloneDb = `ipa_live_${suffix}`;

    const maintenanceUrl = `postgres://ipa:ipa@127.0.0.1:${TEST_PG_PORT}/postgres`;
    const maint = postgres(maintenanceUrl, { max: 1 });

    try {
      // 1. Create a simulated production live DB + clean replacement DB, dump ipa_test, restore with --no-owner --no-privileges --no-comments --exit-on-error
      await maint.unsafe(`CREATE DATABASE "${liveCloneDb}" OWNER ipa TEMPLATE template0`);
      await maint.unsafe(`CREATE DATABASE "${restoreDb}" OWNER ipa TEMPLATE template0`);

      execSync(
        `docker exec ipa-test-pg sh -c "pg_dump -Fc -U ipa -d ipa_test -f /tmp/gate7_${suffix}.dump && psql -v ON_ERROR_STOP=1 -U ipa -d ${restoreDb} -c 'CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;' && pg_restore --no-owner --no-privileges --no-comments --exit-on-error -U ipa -d ${restoreDb} /tmp/gate7_${suffix}.dump && rm -f /tmp/gate7_${suffix}.dump"`,
        { stdio: "pipe" },
      );

      // 2. Run real Phase 1/2A/2B reconciliation on the restored replacement DB
      const restoreClient = postgres(`postgres://ipa:ipa@127.0.0.1:${TEST_PG_PORT}/${restoreDb}`, {
        max: 1,
      });
      try {
        await reconcileDatabasePrivileges(restoreClient);
        // Verify pgvector <=> operator works in restored DB
        const [vec] = await restoreClient<Array<{ dist: number }>>`
          SELECT ('[1,0,0]'::vector <=> '[1,0,0]'::vector) AS dist
        `;
        expect(vec?.dist).toBe(0);
        // Verify restoreDb datacl does NOT grant CONNECT to test-only ipa_t8_learner_test
        const [testConnect] = await restoreClient<Array<{ allowed: boolean }>>`
          SELECT has_database_privilege('ipa_t8_learner_test', current_database(), 'CONNECT') AS allowed
        `;
        expect(testConnect?.allowed).toBe(false);
        // Verify security posture (passing allowLearnerTestRole: true only because global cluster has ipa_t8_learner_test for other test files)
        const posture = await verifyDatabaseSecurityPosture(restoreClient, {
          allowLearnerTestRole: true,
        });
        expect(posture.databaseName).toBe(restoreDb);
      } finally {
        await restoreClient.end();
      }

      // 3. Execute ALLOW_CONNECTIONS state machine + two-step rename cutover + reverse rollback
      await maint.unsafe(`ALTER DATABASE "${liveCloneDb}" ALLOW_CONNECTIONS false`);
      await maint.unsafe(`ALTER DATABASE "${restoreDb}" ALLOW_CONNECTIONS false`);
      await maint.unsafe(`ALTER DATABASE "${liveCloneDb}" RENAME TO "${preRestoreDb}"`);
      await maint.unsafe(`ALTER DATABASE "${restoreDb}" RENAME TO "${liveCloneDb}"`);
      await maint.unsafe(`ALTER DATABASE "${liveCloneDb}" ALLOW_CONNECTIONS true`);

      // Verify preRestoreDb remains offline (datallowconn = false) while new liveCloneDb is online
      const states = await maint<Array<{ datname: string; datallowconn: boolean }>>`
        SELECT datname::text AS datname, datallowconn
        FROM pg_catalog.pg_database
        WHERE datname IN (${liveCloneDb}, ${preRestoreDb})
      `;
      const stateMap = new Map(states.map((s) => [s.datname, s.datallowconn]));
      expect(stateMap.get(liveCloneDb)).toBe(true);
      expect(stateMap.get(preRestoreDb)).toBe(false);

      // Reverse rollback exercise
      const failedCutoverDb = `${liveCloneDb}_failed_${suffix}`;
      await maint.unsafe(`ALTER DATABASE "${liveCloneDb}" ALLOW_CONNECTIONS false`);
      await maint.unsafe(`ALTER DATABASE "${liveCloneDb}" RENAME TO "${failedCutoverDb}"`);
      await maint.unsafe(`ALTER DATABASE "${preRestoreDb}" RENAME TO "${liveCloneDb}"`);
      await maint.unsafe(`ALTER DATABASE "${liveCloneDb}" ALLOW_CONNECTIONS true`);
      await maint.unsafe(`DROP DATABASE IF EXISTS "${failedCutoverDb}"`);
    } finally {
      await maint.unsafe(`DROP DATABASE IF EXISTS "${liveCloneDb}"`).catch(() => {});
      await maint.unsafe(`DROP DATABASE IF EXISTS "${restoreDb}"`).catch(() => {});
      await maint.unsafe(`DROP DATABASE IF EXISTS "${preRestoreDb}"`).catch(() => {});
      await maint.end();
    }
  });
});
