import { execSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyMigrations } from "../scripts/migrate.js";
import { provisionRuntimeRoles } from "../scripts/provision-roles.js";
import {
  bootstrapRolesAndMemberships,
  reconcileDatabasePrivileges,
  verifyDatabaseSecurityPosture,
} from "../scripts/reconcile-privileges.js";
import { runMigrateService } from "../scripts/run-migrate-service.js";
import { assertDatabaseIdentity, createDbFromUrl } from "../src/db/client.js";
import type { MigrationEnv } from "../src/env.js";
import {
  activateStagedGeneration,
  claimManifestIndexingLease,
  stageSourceChunksBatch,
} from "../src/repositories/source-index-repository.js";

const CONTAINER_NAME = "ipa-pillar4-pg17";
const PG_PORT = 5441;
const SUPER_USER = "postgres";
const SUPER_PASS = "pillar4_super_pass_2026";
const API_PASS = "Pillar4ApiPass!2026";
const WORKER_PASS = "Pillar4WorkerPass!2026";
const NONSUPER_OWNER = "ipa_p4_nonsuper_owner";
const NONSUPER_PASS = "Pillar4NonSuper!2026";

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(here, "../../../database/migrations");

function sha(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function zeroVectorLiteral(dims = 1536): string {
  const arr = new Array<number>(dims).fill(0);
  arr[0] = 1;
  return `[${arr.join(",")}]`;
}

function dbUrl(user: string, pass: string, dbName: string): string {
  return `postgresql://${user}:${encodeURIComponent(pass)}@127.0.0.1:${PG_PORT}/${dbName}`;
}

function makeMigrationEnv(url: string): MigrationEnv {
  return {
    MIGRATION_DATABASE_URL: url,
    MIGRATION_TARGET_DB: undefined,
    POSTGRES_API_PASSWORD: API_PASS,
    POSTGRES_WORKER_PASSWORD: WORKER_PASS,
    SEED_FORMATEUR_NAME: "Formateur Pillar4",
    SEED_FORMATEUR_USERNAME: "formateur_p4_seed",
    SEED_FORMATEUR_PASSWORD: "SeedFormateurPass!2026",
  };
}

async function waitForPostgres(url: string): Promise<void> {
  const client = postgres(url, { max: 1 });
  try {
    for (let i = 0; i < 60; i += 1) {
      try {
        await client`SELECT 1`;
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    throw new Error("Isolated Pillar 4 PG17 container did not become ready within 30s");
  } finally {
    await client.end().catch(() => {});
  }
}

const PRE_0013_APP_TABLES = [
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
] as const;

async function countPre0013Tables(client: postgres.Sql): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const tbl of PRE_0013_APP_TABLES) {
    const [row] = await client.unsafe<Array<{ cnt: string }>>(
      `SELECT count(*)::text AS cnt FROM public."${tbl}"`,
    );
    counts[tbl] = Number(row?.cnt ?? "0");
  }
  return counts;
}

/**
 * Applies migrations 0001..0012 into `dbName` and seeds realistic Ticket 03–07 data across
 * all 30 pre-0013 application tables (plus schema_migrations).
 */
async function buildPopulatedPre0013Database(
  maint: postgres.Sql,
  dbName: string,
  ownerRole: string,
): Promise<{
  userId: string;
  subjectId: string;
  cv1SupersededId: string;
  cv2ApprovedId: string;
  mod2Id: string;
  runId: string;
  manifestId: string;
  chunkId: string;
  preCounts: Record<string, number>;
}> {
  await maint.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await maint.unsafe(`CREATE DATABASE "${dbName}" OWNER "${ownerRole}" TEMPLATE template0`);

  const { db: drizzleDb, client: db } = createDbFromUrl(dbUrl(SUPER_USER, SUPER_PASS, dbName), { max: 1 });
  try {
    await db`CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public`;
    await db`CREATE TABLE IF NOT EXISTS schema_migrations (
      filename text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`;

    const preFiles = (await readdir(migrationsDir))
      .filter((f) => f.endsWith(".sql") && f < "0013_")
      .sort();
    expect(preFiles).toHaveLength(12);

    for (const file of preFiles) {
      const sqlText = await readFile(path.join(migrationsDir, file), "utf8");
      await db.begin(async (tx) => {
        await tx.unsafe(sqlText);
        await tx`INSERT INTO schema_migrations (filename) VALUES (${file})`;
      });
    }

    // Seed realistic data across ALL 30 pre-0013 application tables
    const roleId = randomUUID();
    const userId = randomUUID();
    const subjectId = randomUUID();
    const docId = randomUUID();
    const docVerId = randomUUID();
    const cv1SupersededId = randomUUID();
    const cv2ApprovedId = randomUUID();
    const mod1Id = randomUUID();
    const seq1Id = randomUUID();
    const mod2Id = randomUUID();
    const seq2Id = randomUUID();
    const seance2Id = randomUUID();
    const compId = randomUUID();
    const critId = randomUUID();
    const amend1Id = randomUUID();
    const compatId = randomUUID();
    const runId = randomUUID();
    const jobId = randomUUID();
    const vecArr = new Array<number>(1536).fill(0);
    vecArr[0] = 1;

    await db`INSERT INTO public.roles (id, name, label) VALUES (${roleId}::uuid, 'formateur', 'Formateur') ON CONFLICT (name) DO NOTHING`;
    const [rRow] = await db<Array<{ id: string }>>`SELECT id::text AS id FROM public.roles WHERE name = 'formateur'`;
    const effectiveRoleId = rRow!.id;

    await db`
      INSERT INTO public.users (id, name, username, password_hash)
      VALUES (${userId}::uuid, 'Formateur Legacy', 'formateur_legacy', '$2b$10$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
    `;
    await db`INSERT INTO public.user_roles (user_id, role_id) VALUES (${userId}::uuid, ${effectiveRoleId}::uuid)`;

    await db`
      INSERT INTO public.subjects (id, code, name, target_audience, planned_hours, created_by)
      VALUES (${subjectId}::uuid, 'LEG01', 'Maintenance Legacy', 'Techniciens', 150, ${userId}::uuid)
    `;
    await db`
      INSERT INTO public.audit_events (actor_id, action, target_type, target_id, metadata)
      VALUES (${userId}::uuid, 'subject.created', 'subject', ${subjectId}::uuid, '{"legacy":true}'::jsonb)
    `;
    await db`
      INSERT INTO public.source_documents (
        id, subject_id, category, title, original_filename, mime_type, size_bytes, sha256, uploaded_by
      ) VALUES (
        ${docId}::uuid, ${subjectId}::uuid, 'pdm', 'PDM Legacy', 'pdm.pdf', 'application/pdf', 1024, ${sha(docId)}, ${userId}::uuid
      )
    `;
    await db`
      INSERT INTO public.source_document_versions (
        id, document_id, version_number, storage_key, original_filename, mime_type, size_bytes, sha256, uploaded_by, page_count
      ) VALUES (
        ${docVerId}::uuid, ${docId}::uuid, 1, 'sources/legacy.pdf', 'pdm.pdf', 'application/pdf', 1024, ${sha(docVerId)}, ${userId}::uuid, 24
      )
    `;

    // cv1 (approved -> superseded) + amendment pinned to cv1
    await db`
      INSERT INTO public.curriculum_versions (id, subject_id, version_number, status, source_set_hash)
      VALUES (${cv1SupersededId}::uuid, ${subjectId}::uuid, 1, 'draft', ${sha(cv1SupersededId)})
    `;
    await db`
      INSERT INTO public.curriculum_version_sources (curriculum_version_id, source_document_version_id)
      VALUES (${cv1SupersededId}::uuid, ${docVerId}::uuid)
    `;
    await db`
      INSERT INTO public.modules (id, curriculum_version_id, code, title, planned_hours, sort_order)
      VALUES (${mod1Id}::uuid, ${cv1SupersededId}::uuid, 'M01', 'Module Legacy v1', 150, 0)
    `;
    await db`
      INSERT INTO public.sequences (id, module_id, code, title, planned_hours, sort_order)
      VALUES (${seq1Id}::uuid, ${mod1Id}::uuid, 'SEQ1', 'Seq Legacy v1', 50, 0)
    `;
    await db`
      INSERT INTO public.seances (sequence_id, title, planned_minutes, sort_order)
      VALUES (${seq1Id}::uuid, 'Seance Legacy v1', 60, 0)
    `;
    await db`
      UPDATE public.curriculum_versions SET status = 'approved', approved_by = ${userId}::uuid, approved_at = now()
      WHERE id = ${cv1SupersededId}::uuid
    `;
    await db`
      INSERT INTO public.instructor_amendments (
        id, subject_id, version_number, pinned_curriculum_version_id, kind, visibility,
        title, content, reason, affected_sessions, lifecycle_status, author_id
      ) VALUES (
        ${amend1Id}::uuid, ${subjectId}::uuid, 1, ${cv1SupersededId}::uuid, 'addition', 'apprenant',
        'Note Legacy', 'Explication pratique', 'Adaptation locale', '[{"code":"S01"}]'::jsonb,
        'draft', ${userId}::uuid
      )
    `;
    await db`
      UPDATE public.instructor_amendments SET lifecycle_status = 'in_review' WHERE id = ${amend1Id}::uuid
    `;
    await db`
      UPDATE public.instructor_amendments
      SET lifecycle_status = 'approved', reviewed_by = ${userId}::uuid, reviewed_at = now()
      WHERE id = ${amend1Id}::uuid
    `;
    await db`UPDATE public.curriculum_versions SET status = 'superseded' WHERE id = ${cv1SupersededId}::uuid`;

    // cv2 (approved) + full hierarchy + issues + corrections + source links + compatibility + re-review flag
    await db`
      INSERT INTO public.curriculum_versions (id, subject_id, version_number, status, source_set_hash)
      VALUES (${cv2ApprovedId}::uuid, ${subjectId}::uuid, 2, 'draft', ${sha(cv2ApprovedId)})
    `;
    await db`
      INSERT INTO public.curriculum_version_sources (curriculum_version_id, source_document_version_id)
      VALUES (${cv2ApprovedId}::uuid, ${docVerId}::uuid)
    `;
    await db`
      INSERT INTO public.modules (id, curriculum_version_id, code, title, planned_hours, sort_order)
      VALUES (${mod2Id}::uuid, ${cv2ApprovedId}::uuid, 'M01', 'Module Legacy v2', 150, 0)
    `;
    await db`
      INSERT INTO public.sequences (id, module_id, code, title, planned_hours, sort_order)
      VALUES (${seq2Id}::uuid, ${mod2Id}::uuid, 'SEQ1', 'Seq Legacy v2', 60, 0)
    `;
    await db`
      INSERT INTO public.seances (id, sequence_id, title, planned_minutes, sort_order)
      VALUES (${seance2Id}::uuid, ${seq2Id}::uuid, 'Seance Legacy v2', 90, 0)
    `;
    await db`
      INSERT INTO public.competencies (id, curriculum_version_id, subject_id, code, description, origin)
      VALUES (${compId}::uuid, ${cv2ApprovedId}::uuid, ${subjectId}::uuid, 'C01', 'Diagnostiquer un circuit', 'official')
    `;
    await db`
      INSERT INTO public.evaluation_criteria (id, curriculum_version_id, code, description)
      VALUES (${critId}::uuid, ${cv2ApprovedId}::uuid, 'CE01', 'Mesure conforme au schéma')
    `;
    await db`
      INSERT INTO public.curriculum_source_links (curriculum_version_id, field_path, document_version_id, location)
      VALUES (${cv2ApprovedId}::uuid, 'modules[0].title', ${docVerId}::uuid, 'p.4')
    `;
    const [cv2RevRow] = await db<Array<{ revision_id: string }>>`
      SELECT revision_id::text AS revision_id FROM public.curriculum_versions WHERE id = ${cv2ApprovedId}::uuid
    `;
    await db`
      INSERT INTO public.curriculum_issues (curriculum_version_id, revision_id, code, severity, field_path, message)
      VALUES (${cv2ApprovedId}::uuid, ${cv2RevRow!.revision_id}::uuid, 'DURATION_CHECK', 'warning', 'modules[0].planned_hours', 'Vérifier durée')
    `;
    await db`
      INSERT INTO public.curriculum_corrections (curriculum_version_id, field_path, value, decided_by)
      VALUES (${cv2ApprovedId}::uuid, 'modules[0].title', '"Module Legacy v2"'::jsonb, ${userId}::uuid)
    `;
    await db`
      UPDATE public.curriculum_versions SET status = 'approved', approved_by = ${userId}::uuid, approved_at = now()
      WHERE id = ${cv2ApprovedId}::uuid
    `;
    await db`
      INSERT INTO public.amendment_version_compatibilities (
        id, subject_id, amendment_id, curriculum_version_id, confirmed_by, confirmed_at
      ) VALUES (
        ${compatId}::uuid, ${subjectId}::uuid, ${amend1Id}::uuid, ${cv2ApprovedId}::uuid, ${userId}::uuid, now()
      )
    `;
    await db`
      INSERT INTO public.curriculum_re_review_flags (
        subject_id, from_version_id, to_version_id, target_type, target_id, target_key, change_summary
      ) VALUES (
        ${subjectId}::uuid, ${cv1SupersededId}::uuid, ${cv2ApprovedId}::uuid, 'module', NULL,
        'module:M01', 'Mise à jour mineure'
      )
    `;

    // Ticket 06 AI run + checkpoint + event + source + output + job + outbox
    await db`
      INSERT INTO public.ai_runs (
        id, workflow, subject_id, curriculum_version_id, requested_by, status, retry_epoch
      ) VALUES (
        ${runId}::uuid, 'source_grounding_check', ${subjectId}::uuid, ${cv2ApprovedId}::uuid, ${userId}::uuid, 'succeeded', 1
      )
    `;
    await db`
      INSERT INTO public.ai_run_checkpoints (
        run_id, retry_epoch, attempt_number, checkpoint_key, checkpoint_order, frame_schema_version, state_json
      ) VALUES (
        ${runId}::uuid, 1, 1, 'grounding_snapshot', 1, '1.0', '{"legacy":true}'::jsonb
      )
    `;
    await db`
      INSERT INTO public.ai_run_events (run_id, retry_epoch, attempt_number, seq, event_dedupe_key, event, payload)
      VALUES (${runId}::uuid, 1, 1, 1, 'legacy-evt-1', 'run_completed', '{"ok":true}'::jsonb)
    `;
    await db`
      INSERT INTO public.ai_run_sources (
        run_id, retry_epoch, document_version_id, origin, document_category, location,
        claim, claim_hash, verification_scope
      ) VALUES (
        ${runId}::uuid, 1, ${docVerId}::uuid, 'official', 'pdm', 'p.4',
        'Claim legacy vérifié', ${sha("Claim legacy vérifié")}, 'identity_and_scope_only'
      )
    `;
    await db`
      INSERT INTO public.ai_run_outputs (run_id, retry_epoch, output_key, output_type, schema_version, payload_json)
      VALUES (${runId}::uuid, 1, 'grounding_report', 'source_grounding_check', '1.0', '{"grounded":true}'::jsonb)
    `;
    await db`
      INSERT INTO public.background_jobs (id, run_id, retry_epoch, job_type, status)
      VALUES (${jobId}::uuid, ${runId}::uuid, 1, 'source_grounding_check', 'completed')
    `;
    await db`
      INSERT INTO public.job_outbox (
        background_job_id, run_id, retry_epoch, dispatch_seq, job_name, bullmq_job_id, payload_json, status, published_at
      ) VALUES (
        ${jobId}::uuid, ${runId}::uuid, 1, 1, 'source_grounding_check', ${`legacy-bull-${runId}`}, '{}'::jsonb, 'published', now()
      )
    `;

    // Ticket 07 source_index_manifests (status='indexed', active_generation=1) + active source_chunks via real Ticket 07 repo
    const embeddingIdentity = {
      provider: "mock",
      model: "mock-embed",
      modelDigest: null,
      dimensions: 1536,
      isMock: true,
    } as const;
    const lease = await claimManifestIndexingLease(drizzleDb, {
      subjectId,
      leaseOwner: "legacy-indexer",
      leaseMs: 60_000,
    });
    expect(lease).not.toBeNull();
    const manifestId = lease!.manifestId;
    const insertedChunkIds = await stageSourceChunksBatch(drizzleDb, {
      manifestId,
      subjectId,
      generation: lease!.generation,
      leaseToken: lease!.leaseToken,
      fencingToken: lease!.fencingToken,
      embeddingIdentity,
      items: [
        {
          chunk: {
            origin: "official",
            sourceKind: "official_document",
            documentVersionId: docVerId,
            documentCategory: "pdm",
            amendmentId: null,
            amendmentKind: null,
            pinnedCurriculumVersionId: null,
            visibility: "formateur",
            chunkIndex: 0,
            elementKind: "text",
            pageNumber: 4,
            section: "Diagnostic",
            location: "p.4",
            content: "Diagnostic électrique legacy indexé",
            contentSha256: sha("Diagnostic électrique legacy indexé"),
            metadataJson: {},
          },
          embedding: vecArr,
        },
      ],
    });
    const chunkId = insertedChunkIds[0]!;
    await activateStagedGeneration(drizzleDb, {
      manifestId,
      generation: lease!.generation,
      leaseToken: lease!.leaseToken,
      fencingToken: lease!.fencingToken,
      expectedChunkCount: 1,
      embeddingIdentity,
    });

    if (ownerRole !== SUPER_USER) {
      await db.unsafe(`
        DO $$
        DECLARE v_rec record;
        BEGIN
          FOR v_rec IN
            SELECT c.relname FROM pg_catalog.pg_class c
            INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind = 'r'
          LOOP
            EXECUTE pg_catalog.format('ALTER TABLE public.%I OWNER TO %I', v_rec.relname, '${ownerRole}');
          END LOOP;
          FOR v_rec IN
            SELECT p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid) AS args
            FROM pg_catalog.pg_proc p
            INNER JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
          LOOP
            EXECUTE pg_catalog.format('ALTER FUNCTION public.%I(%s) OWNER TO %I', v_rec.proname, v_rec.args, '${ownerRole}');
          END LOOP;
        END
        $$;
      `);
      await db.unsafe(`REVOKE ipa_learner_reader FROM "${SUPER_USER}"`);
    }

    const preCounts = await countPre0013Tables(db);
    // Confirm every single one of the 30 pre-0013 application tables is populated!
    for (const tbl of PRE_0013_APP_TABLES) {
      expect(preCounts[tbl], `Pre-0013 table "${tbl}" should have >= 1 seeded row`).toBeGreaterThanOrEqual(1);
    }

    return {
      userId,
      subjectId,
      cv1SupersededId,
      cv2ApprovedId,
      mod2Id,
      runId,
      manifestId,
      chunkId,
      preCounts,
    };
  } finally {
    await db.end();
  }
}

describe("Pillar 4 — Section 12 Populated Pre-0013 Upgrade + Atomic Rollback & Gate 4/5 Non-Superuser Transitions", () => {
  let maint: postgres.Sql;

  beforeAll(async () => {
    try {
      execSync(`docker rm -f ${CONTAINER_NAME}`, { stdio: "ignore" });
    } catch {
      // ignore
    }

    execSync(
      `docker run --rm -d --name ${CONTAINER_NAME} -e POSTGRES_USER=${SUPER_USER} -e POSTGRES_PASSWORD=${SUPER_PASS} -e POSTGRES_DB=postgres -p 127.0.0.1:${PG_PORT}:5432 pgvector/pgvector:0.8.0-pg17`,
      { stdio: "pipe" },
    );

    const maintUrl = dbUrl(SUPER_USER, SUPER_PASS, "postgres");
    await waitForPostgres(maintUrl);
    maint = postgres(maintUrl, { max: 1 });

    await maint.unsafe(`
      CREATE ROLE "${NONSUPER_OWNER}"
        LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS
        PASSWORD '${NONSUPER_PASS}';
    `);
  }, 60_000);

  afterAll(async () => {
    await maint?.end().catch(() => {});
    try {
      execSync(`docker rm -f ${CONTAINER_NAME}`, { stdio: "ignore" });
    } catch {
      // ignore
    }
  });

  it("G12.1–G12.5: Populated 30-table pre-0013 DB fails atomically on Section 10 violation (zero partial 0013 objects), preserves all data, then retries & passes full 33x6 posture + pgvector + TCP auth", async () => {
    const dbName = "p4_populated_upgrade";
    const fx = await buildPopulatedPre0013Database(maint, dbName, SUPER_USER);

    const superDb = postgres(dbUrl(SUPER_USER, SUPER_PASS, dbName), { max: 1 });
    try {
      // --- G12.5: Inject real Section 10 failure condition (status='indexed' with active_generation=0) ---
      const badSubjectId = randomUUID();
      await superDb`
        INSERT INTO public.subjects (id, code, name, target_audience, planned_hours, created_by)
        VALUES (${badSubjectId}::uuid, 'BAD10', 'Bad Legacy Manifest', 'Techniciens', 20, ${fx.userId}::uuid)
      `;
      await superDb`
        INSERT INTO public.source_index_manifests (subject_id, status, active_generation)
        VALUES (${badSubjectId}::uuid, 'indexed', 0)
      `;
      const countsWithBadRow = await countPre0013Tables(superDb);

      // Migration 0013 runs Sections 1..9 then aborts at Section 10 with MIGRATION_0013_ABORTED!
      await expect(applyMigrations(superDb)).rejects.toThrow(/MIGRATION_0013_ABORTED/i);

      // Verify 100% atomic rollback: ZERO 0013 tables, ZERO ipa_internal schema, 0013 NOT recorded, all 30 pre-0013 tables intact!
      const [rollbackCheck] = await superDb<
        Array<{
          has_session_templates: boolean;
          has_session_template_versions: boolean;
          has_ipa_internal: boolean;
          has_0013_record: boolean;
        }>
      >`
        SELECT
          to_regclass('public.session_templates') IS NOT NULL AS has_session_templates,
          to_regclass('public.session_template_versions') IS NOT NULL AS has_session_template_versions,
          EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'ipa_internal') AS has_ipa_internal,
          EXISTS (SELECT 1 FROM public.schema_migrations WHERE filename LIKE '0013_%') AS has_0013_record
      `;
      expect(rollbackCheck).toEqual({
        has_session_templates: false,
        has_session_template_versions: false,
        has_ipa_internal: false,
        has_0013_record: false,
      });
      expect(await countPre0013Tables(superDb)).toEqual(countsWithBadRow);

      // Remove the invalid legacy row (cascade removes its bad manifest) and retry full migrate service!
      await superDb`DELETE FROM public.subjects WHERE id = ${badSubjectId}::uuid`;
      expect(await countPre0013Tables(superDb)).toEqual(fx.preCounts);

      // --- G12.3 & G12.4: Full Migration 0013 + reconcile + provision-roles + posture verification ---
      const upgradeRes = await runMigrateService(makeMigrationEnv(dbUrl(SUPER_USER, SUPER_PASS, dbName)), {
        skipRoleProvisioning: false,
      });
      expect(upgradeRes.appliedMigrations).toEqual(["0013_pedagogical_plan_and_role_isolation.sql"]);
      expect(upgradeRes.posture.auditedTableCount).toBe(33);
      expect(upgradeRes.posture.auditedPrincipalCount).toBe(6);
      expect(upgradeRes.posture.checks.tablePrivilegeMatrix).toBe("verified");
      expect(upgradeRes.posture.checks.columnPrivilegeMatrix).toBe("verified");
      expect(upgradeRes.posture.checks.runtimePasswordCatalog).toBe("verified");

      // Every single pre-0013 table preserved (seedFormateurAccount appends seeded user/role/user_role + audit_events)
      const postCounts = await countPre0013Tables(superDb);
      for (const tbl of PRE_0013_APP_TABLES) {
        if (tbl === "users" || tbl === "user_roles" || tbl === "roles") {
          expect(postCounts[tbl]).toBe(fx.preCounts[tbl]! + 1);
        } else if (tbl === "audit_events") {
          expect(postCounts[tbl]).toBeGreaterThanOrEqual(fx.preCounts[tbl]!);
        } else {
          expect(postCounts[tbl], `Post-upgrade count mismatch on "${tbl}"`).toBe(fx.preCounts[tbl]);
        }
      }
      // Explicitly confirm original legacy audit_event row survived upgrade intact
      const [legacyAudit] = await superDb<Array<{ action: string }>>`
        SELECT action FROM public.audit_events WHERE target_id = ${fx.subjectId}::uuid AND action = 'subject.created'
      `;
      expect(legacyAudit?.action).toBe("subject.created");

      // Pre-existing approved module & historical ai_run_outputs are now protected by 0013 immutability triggers!
      await expect(
        superDb`UPDATE public.modules SET title = 'Tampered' WHERE id = ${fx.mod2Id}::uuid`,
      ).rejects.toThrow(/immutable/i);
      await expect(
        superDb`UPDATE public.ai_run_outputs SET schema_version = '9.9' WHERE run_id = ${fx.runId}::uuid`,
      ).rejects.toThrow(/immutable/i);

      // Real TCP runtime authentication + pgvector retrieval on pre-existing indexed source_chunks!
      const apiConn = postgres(dbUrl("ipa_api", API_PASS, dbName), { max: 1 });
      const workerConn = postgres(dbUrl("ipa_worker", WORKER_PASS, dbName), { max: 1 });
      try {
        await assertDatabaseIdentity(apiConn, "ipa_api");
        await assertDatabaseIdentity(workerConn, "ipa_worker");

        const [retrieved] = await apiConn<Array<{ id: string; dist: number }>>`
          SELECT id::text AS id, (embedding <=> ${zeroVectorLiteral(1536)}::vector) AS dist
          FROM public.source_chunks
          WHERE id = ${fx.chunkId}::uuid
        `;
        expect(retrieved).toEqual({ id: fx.chunkId, dist: 0 });
      } finally {
        await apiConn.end();
        await workerConn.end();
      }
    } finally {
      await superDb.end();
      // Always clean up DB & superuser memberships before non-superuser Gate 4/5 test
      await maint.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => {});
      await maint
        .unsafe(`REVOKE ipa_lock_helper_owner, ipa_learner_view_owner FROM "${SUPER_USER}"`)
        .catch(() => {});
    }
  });

  it("Gate 4 (G4.1–G4.5) & Gate 5 (G5.2): Genuine NOSUPERUSER NOCREATEROLE migration owner executes Phase 1 -> 2A -> return -> 2B -> return AND non-superuser CREATE OR REPLACE TRIGGER after PUBLIC EXECUTE revocation", async () => {
    const dbName = "p4_nonsuper_g4_g5";
    await buildPopulatedPre0013Database(maint, dbName, NONSUPER_OWNER);

    // Trusted bootstrap pre-provisions roles, memberships, and runtime passwords for NONSUPER_OWNER
    await bootstrapRolesAndMemberships(maint, NONSUPER_OWNER);
    await provisionRuntimeRoles(maint, { apiPassword: API_PASS, workerPassword: WORKER_PASS });

    const ownerUrl = dbUrl(NONSUPER_OWNER, NONSUPER_PASS, dbName);
    const nonSuper = postgres(ownerUrl, { max: 1 });
    try {
      // Confirm genuine NOSUPERUSER NOCREATEROLE identity
      const [id] = await nonSuper<
        Array<{ cu: string; su: string; rolsuper: boolean; rolcreaterole: boolean }>
      >`
        SELECT current_user::text AS cu, session_user::text AS su, r.rolsuper, r.rolcreaterole
        FROM pg_catalog.pg_roles r WHERE r.rolname = current_user
      `;
      expect(id).toEqual({
        cu: NONSUPER_OWNER,
        su: NONSUPER_OWNER,
        rolsuper: false,
        rolcreaterole: false,
      });

      // Apply 0013 + reconcile via genuine non-superuser Arrangement A
      await applyMigrations(nonSuper);
      await reconcileDatabasePrivileges(nonSuper);

      // G4.2–G4.5: Explicitly record current_user, session_user, current_setting('role') across Phase 1 -> 2A -> return -> 2B -> return!
      await nonSuper.begin(async (tx) => {
        const [p1] = await tx<Array<{ cu: string; su: string; rs: string }>>`
          SELECT current_user::text AS cu, session_user::text AS su, current_setting('role') AS rs
        `;
        expect(p1).toEqual({ cu: NONSUPER_OWNER, su: NONSUPER_OWNER, rs: "none" });

        // Phase 2A transition
        await tx`SET LOCAL ROLE ipa_lock_helper_owner`;
        const [p2a] = await tx<Array<{ cu: string; su: string; rs: string }>>`
          SELECT current_user::text AS cu, session_user::text AS su, current_setting('role') AS rs
        `;
        expect(p2a).toEqual({
          cu: "ipa_lock_helper_owner",
          su: NONSUPER_OWNER,
          rs: "ipa_lock_helper_owner",
        });

        // Explicit SET LOCAL ROLE return to migration owner (NOT RESET ROLE)
        await tx.unsafe(`SET LOCAL ROLE "${NONSUPER_OWNER}"`);
        const [ret1] = await tx<Array<{ cu: string; su: string; rs: string }>>`
          SELECT current_user::text AS cu, session_user::text AS su, current_setting('role') AS rs
        `;
        expect(ret1).toEqual({ cu: NONSUPER_OWNER, su: NONSUPER_OWNER, rs: NONSUPER_OWNER });

        // Phase 2B transition
        await tx`SET LOCAL ROLE ipa_learner_view_owner`;
        const [p2b] = await tx<Array<{ cu: string; su: string; rs: string }>>`
          SELECT current_user::text AS cu, session_user::text AS su, current_setting('role') AS rs
        `;
        expect(p2b).toEqual({
          cu: "ipa_learner_view_owner",
          su: NONSUPER_OWNER,
          rs: "ipa_learner_view_owner",
        });

        // Explicit SET LOCAL ROLE return to migration owner
        await tx.unsafe(`SET LOCAL ROLE "${NONSUPER_OWNER}"`);
        const [ret2] = await tx<Array<{ cu: string; su: string; rs: string }>>`
          SELECT current_user::text AS cu, session_user::text AS su, current_setting('role') AS rs
        `;
        expect(ret2).toEqual({ cu: NONSUPER_OWNER, su: NONSUPER_OWNER, rs: NONSUPER_OWNER });
      });

      // G5.2: Genuine NON-SUPERUSER CREATE OR REPLACE TRIGGER after PUBLIC EXECUTE has been revoked on trigger functions!
      const [pubExecCheck] = await nonSuper<Array<{ pub_exec: boolean; owner: string }>>`
        SELECT
          has_function_privilege('public', 'public.enforce_source_index_manifest_api_update()'::regprocedure, 'EXECUTE') AS pub_exec,
          r.rolname::text AS owner
        FROM pg_catalog.pg_proc p
        INNER JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
        WHERE p.oid = 'public.enforce_source_index_manifest_api_update()'::regprocedure
      `;
      expect(pubExecCheck).toEqual({ pub_exec: false, owner: NONSUPER_OWNER });

      await nonSuper.begin(async (tx) => {
        await tx.unsafe(`
          CREATE OR REPLACE TRIGGER source_index_manifests_api_update_guard
            BEFORE UPDATE ON public.source_index_manifests
            FOR EACH ROW EXECUTE FUNCTION public.enforce_source_index_manifest_api_update()
        `);
      });

      // Verify full posture passes cleanly under Arrangement A
      const posture = await verifyDatabaseSecurityPosture(nonSuper, {
        allowLearnerTestRole: false,
        expectedMigrationOwner: NONSUPER_OWNER,
        requireRuntimeLogin: true,
      });
      expect(posture.checks.tablePrivilegeMatrix).toBe("verified");
      expect(posture.checks.securityTriggersAndConstraints).toBe("verified");
      expect(posture.checks.runtimePasswordCatalog).toBe("requires_trusted_bootstrap");
    } finally {
      await nonSuper.end();
    }

    await maint.unsafe(`DROP DATABASE "${dbName}" WITH (FORCE)`);
  });
});
