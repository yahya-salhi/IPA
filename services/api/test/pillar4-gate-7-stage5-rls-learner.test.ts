import { createHash, randomUUID } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canonicalAffectedSessionKey } from "../src/domain/amendment-rules.js";
import { queryLearnerRetrievalCandidates } from "../src/repositories/learner-retrieval-repository.js";
import {
  activateStagedGeneration,
  claimManifestIndexingLease,
  stageSourceChunksBatch,
} from "../src/repositories/source-index-repository.js";
import { createFourRoleTestDbs, createTestUser, type FourRoleTestDbs } from "./fixtures.js";

function sha(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function unitVector(dims = 1536): number[] {
  const arr = new Array<number>(dims).fill(0);
  arr[0] = 1;
  return arr;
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
  expect(actualCode, `Expected ${expectedCode}, got ${actualCode} (${pgErr.message ?? ""})`).toBe(expectedCode);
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
  expect(actualCode, `Expected ${expectedCode}, got ${actualCode} (${pgErr.message ?? ""})`).toBe(expectedCode);
}

interface Stage5Fixture {
  subjectId: string;
  cv1Id: string;
  cv2Id: string;
  seq2Id: string;
  templateId: string;
  pinnedAmendmentId: string;
  compatAmendmentId: string;
  compatId: string;
  runId: string;
  jobId: string;
  leaseToken: string;
}

describe("Pillar 4 — Gate 7: Stage 5 Helper (IP501–IP507 + Happy Path), Direct UPDATE & SET ROLE Denials, Actual ai_run_sources Provenance, pg_temp Shadowing, RLS Non-Bypass & Learner B1–B6 + Liveness", () => {
  let dbs: FourRoleTestDbs;
  let formateurId: string;
  let otherFormateurId: string;

  beforeAll(async () => {
    dbs = createFourRoleTestDbs();
    const u1 = await createTestUser(dbs.ownerDb, {
      name: "Formateur P4 G7",
      username: `formateur_p4_g7_${randomUUID().slice(0, 8)}`,
      password: "Password123456!",
      role: "formateur",
    });
    const u2 = await createTestUser(dbs.ownerDb, {
      name: "Other Formateur P4 G7",
      username: `other_p4_g7_${randomUUID().slice(0, 8)}`,
      password: "Password123456!",
      role: "formateur",
    });
    formateurId = u1.sub;
    otherFormateurId = u2.sub;
  });

  afterAll(async () => {
    await dbs.close();
  });

  async function seedFullStage5Fixture(options?: {
    includeEnrichment?: boolean;
    includeCompat?: boolean;
    cp1Override?: Record<string, unknown>;
    omitCp1?: boolean;
  }): Promise<Stage5Fixture> {
    const includeEnrichment = options?.includeEnrichment ?? true;
    const includeCompat = options?.includeCompat ?? true;

    const subjectId = randomUUID();
    const cv1Id = randomUUID();
    const cv2Id = randomUUID();
    const mod1Id = randomUUID();
    const mod2Id = randomUUID();
    const seq2Id = randomUUID();
    const templateId = randomUUID();
    const pinnedAmendmentId = randomUUID();
    const compatAmendmentId = randomUUID();
    const compatId = randomUUID();
    const runId = randomUUID();
    const jobId = randomUUID();
    const leaseToken = randomUUID();

    await dbs.ownerClient`
      INSERT INTO public.subjects (id, code, name, target_audience, planned_hours, created_by)
      VALUES (${subjectId}::uuid, ${`G7_${randomUUID().slice(0, 6)}`}, 'Gate 7 Stage 5', 'Techniciens', 100, ${formateurId}::uuid)
    `;

    // cv1 approved -> create compatAmendment pinned to cv1 -> supersede cv1 -> approve cv2
    await dbs.ownerClient`
      INSERT INTO public.curriculum_versions (id, subject_id, version_number, status, source_set_hash)
      VALUES (${cv1Id}::uuid, ${subjectId}::uuid, 1, 'draft', ${sha(cv1Id)})
    `;
    await dbs.ownerClient`
      INSERT INTO public.modules (id, curriculum_version_id, code, title, planned_hours, sort_order)
      VALUES (${mod1Id}::uuid, ${cv1Id}::uuid, 'M1', 'M1 v1', 100, 0)
    `;
    await dbs.ownerClient`
      UPDATE public.curriculum_versions SET status = 'approved', approved_by = ${formateurId}::uuid, approved_at = now()
      WHERE id = ${cv1Id}::uuid
    `;
    await dbs.ownerClient`
      INSERT INTO public.instructor_amendments (
        id, subject_id, version_number, pinned_curriculum_version_id, kind, visibility,
        title, content, reason, affected_sessions, lifecycle_status, author_id
      ) VALUES (
        ${compatAmendmentId}::uuid, ${subjectId}::uuid, 1, ${cv1Id}::uuid, 'addition', 'apprenant',
        'Note v1 compatible', 'Contenu enrichissement v1', 'Adaptation terrain',
        '[{"scopeType":"module","moduleCode":"M1","label":"Module 1"}]'::jsonb,
        'draft', ${formateurId}::uuid
      )
    `;
    await dbs.ownerClient`
      UPDATE public.instructor_amendments SET lifecycle_status = 'in_review' WHERE id = ${compatAmendmentId}::uuid
    `;
    await dbs.ownerClient`
      UPDATE public.instructor_amendments
      SET lifecycle_status = 'approved', reviewed_by = ${formateurId}::uuid, reviewed_at = now()
      WHERE id = ${compatAmendmentId}::uuid
    `;
    await dbs.ownerClient`UPDATE public.curriculum_versions SET status = 'superseded' WHERE id = ${cv1Id}::uuid`;

    await dbs.ownerClient`
      INSERT INTO public.curriculum_versions (id, subject_id, version_number, status, source_set_hash)
      VALUES (${cv2Id}::uuid, ${subjectId}::uuid, 2, 'draft', ${sha(cv2Id)})
    `;
    await dbs.ownerClient`
      INSERT INTO public.modules (id, curriculum_version_id, code, title, planned_hours, sort_order)
      VALUES (${mod2Id}::uuid, ${cv2Id}::uuid, 'M1', 'M1 v2', 100, 0)
    `;
    await dbs.ownerClient`
      INSERT INTO public.sequences (id, module_id, code, title, planned_hours, sort_order)
      VALUES (${seq2Id}::uuid, ${mod2Id}::uuid, 'SEQ1', 'Seq 1', 50, 0)
    `;
    await dbs.ownerClient`
      UPDATE public.curriculum_versions SET status = 'approved', approved_by = ${formateurId}::uuid, approved_at = now()
      WHERE id = ${cv2Id}::uuid
    `;

    // Pinned amendment on cv2 + compatibility binding for compatAmendmentId on cv2
    await dbs.ownerClient`
      INSERT INTO public.instructor_amendments (
        id, subject_id, version_number, pinned_curriculum_version_id, kind, visibility,
        title, content, reason, affected_sessions, lifecycle_status, author_id
      ) VALUES (
        ${pinnedAmendmentId}::uuid, ${subjectId}::uuid, 1, ${cv2Id}::uuid, 'example', 'formateur',
        'Exemple v2', 'Contenu formateur v2', 'Exemple atelier',
        '[{"scopeType":"module","moduleCode":"M1","label":"Module 1"}]'::jsonb,
        'draft', ${formateurId}::uuid
      )
    `;
    await dbs.ownerClient`
      UPDATE public.instructor_amendments SET lifecycle_status = 'in_review' WHERE id = ${pinnedAmendmentId}::uuid
    `;
    await dbs.ownerClient`
      UPDATE public.instructor_amendments
      SET lifecycle_status = 'approved', reviewed_by = ${formateurId}::uuid, reviewed_at = now()
      WHERE id = ${pinnedAmendmentId}::uuid
    `;
    await dbs.ownerClient`
      INSERT INTO public.amendment_version_compatibilities (
        id, subject_id, amendment_id, curriculum_version_id, confirmed_by, confirmed_at
      ) VALUES (
        ${compatId}::uuid, ${subjectId}::uuid, ${compatAmendmentId}::uuid, ${cv2Id}::uuid,
        ${formateurId}::uuid, now()
      )
    `;

    await dbs.apiClient`
      INSERT INTO public.session_templates (
        id, subject_id, curriculum_version_id, sequence_id,
        code, title, planned_minutes, delivery_type, created_by
      ) VALUES (
        ${templateId}::uuid, ${subjectId}::uuid, ${cv2Id}::uuid, ${seq2Id}::uuid,
        'S07', 'Template Gate 7', 90, 'mixed', ${formateurId}::uuid
      )
    `;

    await dbs.apiClient`
      INSERT INTO public.ai_runs (
        id, workflow, subject_id, curriculum_version_id, session_template_id,
        requested_by, status, retry_epoch
      ) VALUES (
        ${runId}::uuid, 'pedagogical_plan_generation', ${subjectId}::uuid, ${cv2Id}::uuid,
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

    if (!options?.omitCp1) {
      const scopedIds = includeEnrichment
        ? includeCompat
          ? [pinnedAmendmentId, compatAmendmentId]
          : [pinnedAmendmentId]
        : [];
      const compatBindings = includeEnrichment && includeCompat ? [{ compatibilityId: compatId }] : [];

      const cp1 = options?.cp1Override ?? {
        subjectId,
        curriculumVersionId: cv2Id,
        sessionTemplateId: templateId,
        includeEnrichment,
        retrievedChunks: [],
        enrichmentAuthorization: {
          scopedAmendmentIds: scopedIds,
          compatibilityBindings: compatBindings,
        },
      };

      await dbs.workerClient`
        INSERT INTO public.ai_run_checkpoints (
          run_id, retry_epoch, attempt_number, checkpoint_key, checkpoint_order, frame_schema_version, state_json
        ) VALUES (
          ${runId}::uuid, 1, 1, 'context_snapshot_assembled', 1, '1.1', ${JSON.stringify(cp1)}::jsonb
        )
      `;
    }

    return {
      subjectId,
      cv1Id,
      cv2Id,
      seq2Id,
      templateId,
      pinnedAmendmentId,
      compatAmendmentId,
      compatId,
      runId,
      jobId,
      leaseToken,
    };
  }

  it("G7.1 & G7.3: Stage 5 happy path succeeds via workerDb and holds exact FOR SHARE / FOR UPDATE locks on all 5 protected domain tables", async () => {
    const fx = await seedFullStage5Fixture({ includeEnrichment: true, includeCompat: true });

    await dbs.workerClient.begin(async (tx) => {
      await tx`
        SELECT ipa_internal.lock_and_verify_plan_stage5_context(
          ${fx.jobId}::uuid,
          ${fx.runId}::uuid,
          1,
          ${fx.leaseToken}::uuid,
          ARRAY[${fx.pinnedAmendmentId}::uuid, ${fx.compatAmendmentId}::uuid]
        )
      `;

      // While worker TX holds the Stage 5 locks, concurrent FOR UPDATE NOWAIT from apiClient MUST fail with 55P03 on ALL 5 locked tables!
      await expectSqlState(
        () => dbs.apiClient`SELECT id FROM public.subjects WHERE id = ${fx.subjectId}::uuid FOR UPDATE NOWAIT`,
        "55P03",
      );
      await expectSqlState(
        () => dbs.apiClient`SELECT id FROM public.curriculum_versions WHERE id = ${fx.cv2Id}::uuid FOR UPDATE NOWAIT`,
        "55P03",
      );
      await expectSqlState(
        () => dbs.apiClient`SELECT id FROM public.instructor_amendments WHERE id = ${fx.pinnedAmendmentId}::uuid FOR UPDATE NOWAIT`,
        "55P03",
      );
      await expectSqlState(
        () => dbs.apiClient`SELECT id FROM public.instructor_amendments WHERE id = ${fx.compatAmendmentId}::uuid FOR UPDATE NOWAIT`,
        "55P03",
      );
      await expectSqlState(
        () => dbs.apiClient`SELECT id FROM public.amendment_version_compatibilities WHERE id = ${fx.compatId}::uuid FOR UPDATE NOWAIT`,
        "55P03",
      );
      await expectSqlState(
        () => dbs.apiClient`SELECT id FROM public.session_templates WHERE id = ${fx.templateId}::uuid FOR UPDATE NOWAIT`,
        "55P03",
      );
    });

    // After worker TX commits, all 5 locks are released cleanly
    const [unlocked] = await dbs.apiClient<Array<{ id: string }>>`
      SELECT id::text AS id FROM public.session_templates WHERE id = ${fx.templateId}::uuid FOR UPDATE NOWAIT
    `;
    expect(unlocked?.id).toBe(fx.templateId);
  });

  it("G7.2: Complete Stage 5 IP501–IP507 denial matrix on real PG17 with zero domain leaks", async () => {
    // IP501: Invalid / NULL params + direct top-level trigger helper invocation
    await expectSqlState(
      () => dbs.workerClient`
        SELECT ipa_internal.lock_and_verify_plan_stage5_context(NULL, ${randomUUID()}::uuid, 1, ${randomUUID()}::uuid, ARRAY[]::uuid[])
      `,
      "IP501",
    );
    await expectSqlState(
      () => dbs.workerClient`
        SELECT ipa_internal.lock_and_verify_plan_stage5_context(${randomUUID()}::uuid, ${randomUUID()}::uuid, 0, ${randomUUID()}::uuid, ARRAY[]::uuid[])
      `,
      "IP501",
    );
    await expectSqlState(
      () => dbs.workerClient`SELECT ipa_internal.assert_curriculum_version_approved_for_share(${randomUUID()}::uuid)`,
      "IP501",
    );

    // IP502: Wrong lease token & expired lease (zero domain locks acquired)
    const fx2 = await seedFullStage5Fixture();
    await expectSqlState(
      () => dbs.workerClient`
        SELECT ipa_internal.lock_and_verify_plan_stage5_context(
          ${fx2.jobId}::uuid, ${fx2.runId}::uuid, 1, ${randomUUID()}::uuid, ARRAY[]::uuid[]
        )
      `,
      "IP502",
    );
    await dbs.ownerClient`
      UPDATE public.background_jobs SET lease_expires_at = now() - interval '1 minute' WHERE id = ${fx2.jobId}::uuid
    `;
    await expectSqlState(
      () => dbs.workerClient`
        SELECT ipa_internal.lock_and_verify_plan_stage5_context(
          ${fx2.jobId}::uuid, ${fx2.runId}::uuid, 1, ${fx2.leaseToken}::uuid, ARRAY[]::uuid[]
        )
      `,
      "IP502",
    );

    // IP503: Retry epoch mismatch & run mismatch
    const fx3 = await seedFullStage5Fixture();
    await expectSqlState(
      () => dbs.workerClient`
        SELECT ipa_internal.lock_and_verify_plan_stage5_context(
          ${fx3.jobId}::uuid, ${fx3.runId}::uuid, 2, ${fx3.leaseToken}::uuid, ARRAY[]::uuid[]
        )
      `,
      "IP503",
    );
    await expectSqlState(
      () => dbs.workerClient`
        SELECT ipa_internal.lock_and_verify_plan_stage5_context(
          ${fx3.jobId}::uuid, ${randomUUID()}::uuid, 1, ${fx3.leaseToken}::uuid, ARRAY[]::uuid[]
        )
      `,
      "IP503",
    );

    // IP504: Missing CP#1, includeEnrichment=false with cited amendment, unscoped cited amendment
    const fx4Missing = await seedFullStage5Fixture({ omitCp1: true });
    await expectSqlState(
      () => dbs.workerClient`
        SELECT ipa_internal.lock_and_verify_plan_stage5_context(
          ${fx4Missing.jobId}::uuid, ${fx4Missing.runId}::uuid, 1, ${fx4Missing.leaseToken}::uuid, ARRAY[]::uuid[]
        )
      `,
      "IP504",
    );
    const fx4Excl = await seedFullStage5Fixture({ includeEnrichment: false });
    await expectSqlState(
      () => dbs.workerClient`
        SELECT ipa_internal.lock_and_verify_plan_stage5_context(
          ${fx4Excl.jobId}::uuid, ${fx4Excl.runId}::uuid, 1, ${fx4Excl.leaseToken}::uuid, ARRAY[${fx4Excl.pinnedAmendmentId}::uuid]
        )
      `,
      "IP504",
    );
    const fx4Unscoped = await seedFullStage5Fixture({ includeEnrichment: true, includeCompat: false });
    await expectSqlState(
      () => dbs.workerClient`
        SELECT ipa_internal.lock_and_verify_plan_stage5_context(
          ${fx4Unscoped.jobId}::uuid, ${fx4Unscoped.runId}::uuid, 1, ${fx4Unscoped.leaseToken}::uuid, ARRAY[${randomUUID()}::uuid]
        )
      `,
      "IP504",
    );

    // IP505: Superseded curriculum_version (partial lock on subjects released on TX rollback!)
    const fx5 = await seedFullStage5Fixture();
    await dbs.ownerClient`UPDATE public.curriculum_versions SET status = 'superseded' WHERE id = ${fx5.cv2Id}::uuid`;
    await expectSqlState(
      () => dbs.workerClient.begin(async (tx) => {
        await tx`
          SELECT ipa_internal.lock_and_verify_plan_stage5_context(
            ${fx5.jobId}::uuid, ${fx5.runId}::uuid, 1, ${fx5.leaseToken}::uuid, ARRAY[]::uuid[]
          )
        `;
      }),
      "IP505",
    );
    const [subjFree] = await dbs.apiClient<Array<{ id: string }>>`
      SELECT id::text AS id FROM public.subjects WHERE id = ${fx5.subjectId}::uuid FOR UPDATE NOWAIT
    `;
    expect(subjFree?.id).toBe(fx5.subjectId);

    // IP506: Revoked compatibility binding + subject ownership mismatch
    const fx6Revoked = await seedFullStage5Fixture({ includeEnrichment: true, includeCompat: true });
    await dbs.ownerClient`
      UPDATE public.amendment_version_compatibilities
      SET revoked_at = now(), revoked_by = ${formateurId}::uuid, revocation_reason = 'Obsolète v2'
      WHERE id = ${fx6Revoked.compatId}::uuid
    `;
    await expectSqlState(
      () => dbs.workerClient`
        SELECT ipa_internal.lock_and_verify_plan_stage5_context(
          ${fx6Revoked.jobId}::uuid, ${fx6Revoked.runId}::uuid, 1, ${fx6Revoked.leaseToken}::uuid,
          ARRAY[${fx6Revoked.compatAmendmentId}::uuid]
        )
      `,
      "IP506",
    );

    const fx6Owner = await seedFullStage5Fixture();
    await dbs.ownerClient`
      UPDATE public.subjects SET created_by = ${otherFormateurId}::uuid WHERE id = ${fx6Owner.subjectId}::uuid
    `;
    await expectSqlState(
      () => dbs.workerClient`
        SELECT ipa_internal.lock_and_verify_plan_stage5_context(
          ${fx6Owner.jobId}::uuid, ${fx6Owner.runId}::uuid, 1, ${fx6Owner.leaseToken}::uuid, ARRAY[]::uuid[]
        )
      `,
      "IP506",
    );

    // IP507: Checkpoint #1 domain bindings diverge from fenced ai_runs
    const fx7 = await seedFullStage5Fixture({
      cp1Override: {
        subjectId: randomUUID(), // forged subjectId mismatch!
        curriculumVersionId: randomUUID(),
        sessionTemplateId: randomUUID(),
        includeEnrichment: false,
        retrievedChunks: [],
        enrichmentAuthorization: { scopedAmendmentIds: [], compatibilityBindings: [] },
      },
    });
    await expectSqlState(
      () => dbs.workerClient`
        SELECT ipa_internal.lock_and_verify_plan_stage5_context(
          ${fx7.jobId}::uuid, ${fx7.runId}::uuid, 1, ${fx7.leaseToken}::uuid, ARRAY[]::uuid[]
        )
      `,
      "IP507",
    );
  });

  it("G7.4 & G7.5: Direct UPDATE denials (42501) on all 5 Conflict-1 locked tables + session_template_versions and prohibited SET ROLE denials across apiDb, workerDb, and learnerTestDb", async () => {
    const fx = await seedFullStage5Fixture();

    // G7.4: Direct UPDATE denied (42501) on all 5 Conflict-1 tables & session_template_versions via workerDb
    await expectSqlState(() => dbs.workerClient`UPDATE public.subjects SET name = 'x' WHERE id = ${fx.subjectId}::uuid`, "42501");
    await expectSqlState(() => dbs.workerClient`UPDATE public.curriculum_versions SET status = 'superseded' WHERE id = ${fx.cv2Id}::uuid`, "42501");
    await expectSqlState(() => dbs.workerClient`UPDATE public.instructor_amendments SET title = 'x' WHERE id = ${fx.pinnedAmendmentId}::uuid`, "42501");
    await expectSqlState(() => dbs.workerClient`UPDATE public.amendment_version_compatibilities SET revoked_at = now() WHERE id = ${fx.compatId}::uuid`, "42501");
    await expectSqlState(() => dbs.workerClient`UPDATE public.session_templates SET title = 'x' WHERE id = ${fx.templateId}::uuid`, "42501");
    await expectSqlState(() => dbs.workerClient`UPDATE public.session_template_versions SET status = 'approved' WHERE session_template_id = ${fx.templateId}::uuid`, "42501");

    // Verify zero rows mutated
    const [tpl] = await dbs.ownerClient<Array<{ title: string }>>`
      SELECT title FROM public.session_templates WHERE id = ${fx.templateId}::uuid
    `;
    expect(tpl?.title).toBe("Template Gate 7");

    // G7.5: Prohibited SET ROLE probes across apiDb, workerDb, and learnerTestDb
    for (const targetRole of ["ipa_worker", "ipa_lock_helper_owner", "ipa_learner_view_owner", "ipa_learner_reader"]) {
      await expectSqlState(() => dbs.apiClient.unsafe(`SET ROLE ${targetRole}`), "42501");
    }
    for (const targetRole of ["ipa_api", "ipa_lock_helper_owner", "ipa_learner_view_owner", "ipa_learner_reader"]) {
      await expectSqlState(() => dbs.workerClient.unsafe(`SET ROLE ${targetRole}`), "42501");
    }
    for (const targetRole of ["ipa_api", "ipa_worker", "ipa_lock_helper_owner", "ipa_learner_view_owner"]) {
      await expectSqlState(() => dbs.learnerTestClient.unsafe(`SET ROLE ${targetRole}`), "42501");
    }
  });

  it("G7.6: Actual ai_run_sources provenance rows (official PDM + scoped enrichment), negative IP504 provenance checks, and immutability", async () => {
    const fx = await seedFullStage5Fixture({ omitCp1: true });
    const docId = randomUUID();
    const docVerId = randomUUID();
    const officialChunkId = randomUUID();
    const enrichChunkId = randomUUID();
    const officialSha = sha("official-pdm-chunk-text");
    const enrichSha = sha("enrichment-amendment-chunk-text");

    await dbs.ownerClient`
      INSERT INTO public.source_documents (
        id, subject_id, category, title, original_filename, mime_type, size_bytes, sha256, uploaded_by
      ) VALUES (
        ${docId}::uuid, ${fx.subjectId}::uuid, 'pdm', 'PDM Prov', 'pdm.pdf', 'application/pdf', 512, ${sha(docId)}, ${formateurId}::uuid
      )
    `;
    await dbs.ownerClient`
      INSERT INTO public.source_document_versions (
        id, document_id, version_number, storage_key, original_filename, mime_type, size_bytes, sha256, uploaded_by
      ) VALUES (
        ${docVerId}::uuid, ${docId}::uuid, 1, 'sources/prov.pdf', 'pdm.pdf', 'application/pdf', 512, ${sha(docVerId)}, ${formateurId}::uuid
      )
    `;

    // Insert CP#1 & CP#2 with real official + scoped enrichment chunks
    await dbs.workerClient`
      INSERT INTO public.ai_run_checkpoints (
        run_id, retry_epoch, attempt_number, checkpoint_key, checkpoint_order, frame_schema_version, state_json
      ) VALUES
        (
          ${fx.runId}::uuid, 1, 1, 'context_snapshot_assembled', 1, '1.1',
          ${JSON.stringify({
            subjectId: fx.subjectId,
            curriculumVersionId: fx.cv2Id,
            sessionTemplateId: fx.templateId,
            includeEnrichment: true,
            retrievedChunks: [
              {
                chunkId: officialChunkId,
                origin: "official",
                documentCategory: "pdm",
                documentVersionId: docVerId,
                amendmentId: null,
                contentSha256: officialSha,
                location: "p.12",
              },
              {
                chunkId: enrichChunkId,
                origin: "instructor_defined",
                documentCategory: null,
                documentVersionId: null,
                amendmentId: fx.pinnedAmendmentId,
                contentSha256: enrichSha,
                location: "amendment:section1",
              },
            ],
            enrichmentAuthorization: {
              scopedAmendmentIds: [fx.pinnedAmendmentId],
              compatibilityBindings: [],
            },
          })}::jsonb
        ),
        (
          ${fx.runId}::uuid, 1, 1, 'model_output_validated', 3, '1.1',
          ${JSON.stringify({
            servedModel: "mock-v1",
            warnings: [],
            planOutput: {
              schema_version: "1.0",
              source_references: [
                {
                  citation_id: "c_off_1",
                  ref_kind: "retrieved_chunk",
                  chunk_id: officialChunkId,
                  baseline_ref: null,
                  claim_type: "official_requirement",
                  target_section: "objectives",
                  claim: "Claim 1",
                },
                {
                  citation_id: "c_off_2",
                  ref_kind: "retrieved_chunk",
                  chunk_id: officialChunkId,
                  baseline_ref: null,
                  claim_type: "official_requirement",
                  target_section: "activities",
                  claim: "Claim 2 deduped to same ai_run_sources row",
                },
                {
                  citation_id: "c_enr_1",
                  ref_kind: "retrieved_chunk",
                  chunk_id: enrichChunkId,
                  baseline_ref: null,
                  claim_type: "instructor_enrichment",
                  target_section: "activities",
                  claim: "Enrichment claim",
                },
              ],
            },
          })}::jsonb
        )
    `;

    // Negative IP504: forged unretrieved chunk rejected by BEFORE INSERT trigger
    await expectSqlState(
      () => dbs.workerClient`
        INSERT INTO public.ai_run_sources (
          run_id, retry_epoch, chunk_id, origin, document_category, document_version_id,
          amendment_id, location, chunk_content_sha256, claim, claim_hash, verification_scope
        ) VALUES (
          ${fx.runId}::uuid, 1, ${randomUUID()}::uuid, 'official', 'pdm', ${docVerId}::uuid,
          NULL, 'p.12', ${officialSha}, 'Forged claim', ${sha("Forged claim")}, 'retrieved_chunk_membership'
        )
      `,
      "IP504",
    );

    // Negative IP504: correct chunk_id with wrong amendment_id rejected!
    await expectSqlState(
      () => dbs.workerClient`
        INSERT INTO public.ai_run_sources (
          run_id, retry_epoch, chunk_id, origin, document_category, document_version_id,
          amendment_id, location, chunk_content_sha256, claim, claim_hash, verification_scope
        ) VALUES (
          ${fx.runId}::uuid, 1, ${enrichChunkId}::uuid, 'instructor_defined', NULL, NULL,
          ${fx.compatAmendmentId}::uuid, 'amendment:section1', ${enrichSha}, 'Wrong amend', ${sha("Wrong amend")}, 'retrieved_chunk_membership'
        )
      `,
      "IP504",
    );

    // Positive: Insert 2 deduplicated ai_run_sources rows + all 3 ai_run_outputs in one TX
    const srcOffId = randomUUID();
    const srcEnrId = randomUUID();
    const rawRefs = [
      {
        citation_id: "c_off_1",
        ref_kind: "retrieved_chunk",
        chunk_id: officialChunkId,
        baseline_ref: null,
        claim_type: "official_requirement",
        target_section: "objectives",
        claim: "Claim 1",
      },
      {
        citation_id: "c_off_2",
        ref_kind: "retrieved_chunk",
        chunk_id: officialChunkId,
        baseline_ref: null,
        claim_type: "official_requirement",
        target_section: "activities",
        claim: "Claim 2 deduped to same ai_run_sources row",
      },
      {
        citation_id: "c_enr_1",
        ref_kind: "retrieved_chunk",
        chunk_id: enrichChunkId,
        baseline_ref: null,
        claim_type: "instructor_enrichment",
        target_section: "activities",
        claim: "Enrichment claim",
      },
    ];

    await dbs.workerClient.begin(async (tx) => {
      await tx`
        INSERT INTO public.ai_run_sources (
          id, run_id, retry_epoch, chunk_id, origin, document_category, document_version_id,
          amendment_id, location, chunk_content_sha256, claim, claim_hash, verification_scope
        ) VALUES
          (
            ${srcOffId}::uuid, ${fx.runId}::uuid, 1, ${officialChunkId}::uuid, 'official', 'pdm',
            ${docVerId}::uuid, NULL, 'p.12', ${officialSha}, 'Official PDM claim', ${sha("Official PDM claim")}, 'retrieved_chunk_membership'
          ),
          (
            ${srcEnrId}::uuid, ${fx.runId}::uuid, 1, ${enrichChunkId}::uuid, 'instructor_defined', NULL,
            NULL, ${fx.pinnedAmendmentId}::uuid, 'amendment:section1', ${enrichSha}, 'Enrichment claim', ${sha("Enrichment claim")}, 'retrieved_chunk_membership'
          )
      `;

      await tx`
        INSERT INTO public.ai_run_outputs (run_id, retry_epoch, output_key, output_type, schema_version, payload_json)
        VALUES
          (${fx.runId}::uuid, 1, 'raw_plan_output', 'pedagogical_plan_output', '1.0', ${JSON.stringify({ schema_version: "1.0", source_references: rawRefs })}::jsonb),
          (${fx.runId}::uuid, 1, 'canonical_plan_baseline', 'pedagogical_plan_content', '1.0', '{"schemaVersion":"1.0"}'::jsonb),
          (
            ${fx.runId}::uuid, 1, 'citation_provenance_map', 'pedagogical_plan_citation_map', '1.0',
            ${JSON.stringify({
              verifiedChunkCitations: [
                {
                  citationId: "c_off_1",
                  aiRunSourceId: srcOffId,
                  chunkId: officialChunkId,
                  origin: "official",
                  documentCategory: "pdm",
                  documentVersionId: docVerId,
                  amendmentId: null,
                },
                {
                  citationId: "c_off_2",
                  aiRunSourceId: srcOffId,
                  chunkId: officialChunkId,
                  origin: "official",
                  documentCategory: "pdm",
                  documentVersionId: docVerId,
                  amendmentId: null,
                },
                {
                  citationId: "c_enr_1",
                  aiRunSourceId: srcEnrId,
                  chunkId: enrichChunkId,
                  origin: "instructor_defined",
                  documentCategory: null,
                  documentVersionId: null,
                  amendmentId: fx.pinnedAmendmentId,
                },
              ],
              verifiedBaselineCitations: [],
            })}::jsonb
          )
      `;
    });

    // Verify persisted ai_run_sources rows and immutability
    const persistedSources = await dbs.apiClient<
      Array<{ id: string; origin: string; document_category: string | null; amendment_id: string | null }>
    >`
      SELECT id::text AS id, origin, document_category, amendment_id::text AS amendment_id
      FROM public.ai_run_sources
      WHERE run_id = ${fx.runId}::uuid
      ORDER BY origin
    `;
    expect(persistedSources).toEqual([
      { id: srcEnrId, origin: "instructor_defined", document_category: null, amendment_id: fx.pinnedAmendmentId },
      { id: srcOffId, origin: "official", document_category: "pdm", amendment_id: null },
    ]);

    await expect(
      dbs.ownerClient`UPDATE public.ai_run_sources SET location = 'tampered' WHERE id = ${srcOffId}::uuid`,
    ).rejects.toThrow(/immutable/i);
    await expect(
      dbs.ownerClient`DELETE FROM public.ai_run_sources WHERE id = ${srcOffId}::uuid`,
    ).rejects.toThrow(/immutable/i);
  });

  it("G7.7 & G7.8: pg_temp shadowing probe & RLS non-bypass probe for ipa_lock_helper_owner (rolled back cleanly)", async () => {
    const fx = await seedFullStage5Fixture();

    // G7.7: pg_temp shadowing probe — temporarily grant TEMP inside a rolled-back TX, shadow subjects & ai_runs in pg_temp,
    // and prove ipa_internal.lock_and_verify_plan_stage5_context ignores pg_temp completely!
    const ROLLBACK = Symbol("ROLLBACK");
    try {
      await dbs.ownerClient.begin(async (tx) => {
        await tx`GRANT TEMP ON DATABASE ipa_test TO ipa_worker`;
        await tx`SET LOCAL ROLE ipa_worker`;
        await tx`CREATE TEMP TABLE subjects (id uuid, created_by uuid)`;
        await tx`INSERT INTO pg_temp.subjects VALUES (${fx.subjectId}::uuid, ${otherFormateurId}::uuid)`;
        await tx`CREATE TEMP TABLE curriculum_versions (id uuid, subject_id uuid, status text)`;
        await tx`INSERT INTO pg_temp.curriculum_versions VALUES (${fx.cv2Id}::uuid, ${fx.subjectId}::uuid, 'superseded')`;

        // If the SECURITY DEFINER helper resolved pg_temp.*, it would fail with IP506/IP505;
        // because search_path = pg_catalog, pg_temp AND SQL is schema-qualified public.*, it SUCCEEDS cleanly!
        await tx`
          SELECT ipa_internal.lock_and_verify_plan_stage5_context(
            ${fx.jobId}::uuid, ${fx.runId}::uuid, 1, ${fx.leaseToken}::uuid, ARRAY[]::uuid[]
          )
        `;
        throw ROLLBACK;
      });
    } catch (err) {
      if (err !== ROLLBACK) throw err;
    }

    // G7.8: RLS non-bypass probe — enable & force restrictive RLS policy USING (false) on subjects inside a rolled-back TX
    // and prove ipa_lock_helper_owner (rolbypassrls = false, non-owner) does NOT bypass RLS (fails IP506)!
    let rlsCaught: unknown = null;
    try {
      await dbs.ownerClient.begin(async (tx) => {
        await tx`ALTER TABLE public.subjects ENABLE ROW LEVEL SECURITY`;
        await tx`ALTER TABLE public.subjects FORCE ROW LEVEL SECURITY`;
        await tx`CREATE POLICY _p4_deny_all_subjects ON public.subjects FOR ALL TO PUBLIC USING (false)`;
        await tx`SET LOCAL ROLE ipa_worker`;
        try {
          await tx`
            SELECT ipa_internal.lock_and_verify_plan_stage5_context(
              ${fx.jobId}::uuid, ${fx.runId}::uuid, 1, ${fx.leaseToken}::uuid, ARRAY[]::uuid[]
            )
          `;
        } catch (err) {
          rlsCaught = err;
        }
        throw ROLLBACK;
      });
    } catch (err) {
      if (err !== ROLLBACK) throw err;
    }
    expect(rlsCaught).not.toBeNull();
    const rlsCode = (rlsCaught as { code?: string; cause?: { code?: string } }).code ??
      (rlsCaught as { cause?: { code?: string } }).cause?.code;
    expect(rlsCode).toBe("IP506");
  });

  it("G7.9 & G7.10: Complete Learner B1–B6 matrix + real queryLearnerRetrievalCandidates filtering (visible vs invisible rows) + post-B6 liveness check", async () => {
    const fx = await seedFullStage5Fixture();
    const otherSubjectId = randomUUID();
    const otherCvId = randomUUID();
    const otherAmendmentId = randomUUID();
    const docId = randomUUID();
    const docVerId = randomUUID();
    const vecArr = unitVector(1536);
    const embeddingIdentity = {
      provider: "mock",
      model: "mock-embed",
      modelDigest: null,
      dimensions: 1536,
      isMock: true,
    } as const;

    // Create a second subject with an apprenant amendment to prove zero cross-subject leakage
    await dbs.ownerClient`
      INSERT INTO public.subjects (id, code, name, target_audience, planned_hours, created_by)
      VALUES (${otherSubjectId}::uuid, ${`G7O_${randomUUID().slice(0, 6)}`}, 'Other Subject', 'Techniciens', 40, ${formateurId}::uuid)
    `;
    await dbs.ownerClient`
      INSERT INTO public.curriculum_versions (id, subject_id, version_number, status, source_set_hash)
      VALUES (${otherCvId}::uuid, ${otherSubjectId}::uuid, 1, 'draft', ${sha(otherCvId)})
    `;
    await dbs.ownerClient`
      UPDATE public.curriculum_versions SET status = 'approved', approved_by = ${formateurId}::uuid, approved_at = now()
      WHERE id = ${otherCvId}::uuid
    `;
    await dbs.ownerClient`
      INSERT INTO public.instructor_amendments (
        id, subject_id, version_number, pinned_curriculum_version_id, kind, visibility,
        title, content, reason, affected_sessions, lifecycle_status, author_id
      ) VALUES (
        ${otherAmendmentId}::uuid, ${otherSubjectId}::uuid, 1, ${otherCvId}::uuid, 'addition', 'apprenant',
        'Autre matière', 'Contenu autre matière', 'Contexte autre',
        '[{"scopeType":"module","moduleCode":"M1","label":"Module 1"}]'::jsonb,
        'draft', ${formateurId}::uuid
      )
    `;
    await dbs.ownerClient`
      UPDATE public.instructor_amendments SET lifecycle_status = 'in_review' WHERE id = ${otherAmendmentId}::uuid
    `;
    await dbs.ownerClient`
      UPDATE public.instructor_amendments
      SET lifecycle_status = 'approved', reviewed_by = ${formateurId}::uuid, reviewed_at = now()
      WHERE id = ${otherAmendmentId}::uuid
    `;
    await dbs.ownerClient`
      INSERT INTO public.source_documents (
        id, subject_id, category, title, original_filename, mime_type, size_bytes, sha256, uploaded_by
      ) VALUES (
        ${docId}::uuid, ${fx.subjectId}::uuid, 'pdm', 'PDM Lrn', 'pdm.pdf', 'application/pdf', 256, ${sha(docId)}, ${formateurId}::uuid
      )
    `;
    await dbs.ownerClient`
      INSERT INTO public.source_document_versions (
        id, document_id, version_number, storage_key, original_filename, mime_type, size_bytes, sha256, uploaded_by
      ) VALUES (
        ${docVerId}::uuid, ${docId}::uuid, 1, 'sources/lrn.pdf', 'pdm.pdf', 'application/pdf', 256, ${sha(docVerId)}, ${formateurId}::uuid
      )
    `;

    // Stage & activate real source_chunks via workerDb repository functions for:
    // (1) Eligible apprenant compatible amendment on fx.subjectId (SHOULD BE VISIBLE)
    // (2) Formateur-only amendment on fx.subjectId (MUST BE INVISIBLE)
    // (3) Official PDM chunk on fx.subjectId (MUST BE INVISIBLE)
    // (4) Cross-subject apprenant amendment on otherSubjectId (MUST BE INVISIBLE)
    const leaseMain = await claimManifestIndexingLease(dbs.workerDb, {
      subjectId: fx.subjectId,
      leaseOwner: "p4-g7-worker",
      leaseMs: 60_000,
    });
    expect(leaseMain).not.toBeNull();
    const insertedMainIds = await stageSourceChunksBatch(dbs.workerDb, {
      manifestId: leaseMain!.manifestId,
      subjectId: fx.subjectId,
      generation: leaseMain!.generation,
      leaseToken: leaseMain!.leaseToken,
      fencingToken: leaseMain!.fencingToken,
      embeddingIdentity,
      items: [
        {
          chunk: {
            origin: "instructor_defined",
            sourceKind: "instructor_amendment",
            documentVersionId: null,
            documentCategory: null,
            amendmentId: fx.compatAmendmentId,
            amendmentKind: "addition",
            pinnedCurriculumVersionId: fx.cv1Id,
            visibility: "apprenant",
            chunkIndex: 0,
            elementKind: "amendment",
            pageNumber: null,
            section: null,
            location: "amendment:eligible",
            content: "Diagnostic panne alimentation apprenant autorisé",
            contentSha256: sha("Diagnostic panne alimentation apprenant autorisé"),
            metadataJson: {},
          },
          embedding: vecArr,
        },
        {
          chunk: {
            origin: "instructor_defined",
            sourceKind: "instructor_amendment",
            documentVersionId: null,
            documentCategory: null,
            amendmentId: fx.pinnedAmendmentId,
            amendmentKind: "example",
            pinnedCurriculumVersionId: fx.cv2Id,
            visibility: "formateur",
            chunkIndex: 1,
            elementKind: "amendment",
            pageNumber: null,
            section: null,
            location: "amendment:formateur",
            content: "Corrigé secret formateur uniquement",
            contentSha256: sha("Corrigé secret formateur uniquement"),
            metadataJson: {},
          },
          embedding: vecArr,
        },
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
            chunkIndex: 2,
            elementKind: "text",
            pageNumber: 1,
            section: "PDM",
            location: "p.1",
            content: "Programme officiel réservé formateur",
            contentSha256: sha("Programme officiel réservé formateur"),
            metadataJson: {},
          },
          embedding: vecArr,
        },
      ],
    });
    const eligibleChunkId = insertedMainIds[0]!;
    await activateStagedGeneration(dbs.workerDb, {
      manifestId: leaseMain!.manifestId,
      generation: leaseMain!.generation,
      leaseToken: leaseMain!.leaseToken,
      fencingToken: leaseMain!.fencingToken,
      expectedChunkCount: 3,
      embeddingIdentity,
    });

    const leaseOther = await claimManifestIndexingLease(dbs.workerDb, {
      subjectId: otherSubjectId,
      leaseOwner: "p4-g7-worker",
      leaseMs: 60_000,
    });
    expect(leaseOther).not.toBeNull();
    await stageSourceChunksBatch(dbs.workerDb, {
      manifestId: leaseOther!.manifestId,
      subjectId: otherSubjectId,
      generation: leaseOther!.generation,
      leaseToken: leaseOther!.leaseToken,
      fencingToken: leaseOther!.fencingToken,
      embeddingIdentity,
      items: [
        {
          chunk: {
            origin: "instructor_defined",
            sourceKind: "instructor_amendment",
            documentVersionId: null,
            documentCategory: null,
            amendmentId: otherAmendmentId,
            amendmentKind: "addition",
            pinnedCurriculumVersionId: otherCvId,
            visibility: "apprenant",
            chunkIndex: 0,
            elementKind: "amendment",
            pageNumber: null,
            section: null,
            location: "amendment:other",
            content: "Diagnostic panne alimentation autre matière",
            contentSha256: sha("Diagnostic panne alimentation autre matière"),
            metadataJson: {},
          },
          embedding: vecArr,
        },
      ],
    });
    await activateStagedGeneration(dbs.workerDb, {
      manifestId: leaseOther!.manifestId,
      generation: leaseOther!.generation,
      leaseToken: leaseOther!.leaseToken,
      fencingToken: leaseOther!.fencingToken,
      expectedChunkCount: 1,
      embeddingIdentity,
    });

    // Execute real queryLearnerRetrievalCandidates on learnerTestDb!
    const unlockedKey = canonicalAffectedSessionKey({
      scopeType: "module",
      moduleCode: "M1",
      label: "Module 1",
    });
    const candidates = await queryLearnerRetrievalCandidates(dbs.learnerTestDb, {
      subjectId: fx.subjectId,
      curriculumVersionId: fx.cv2Id,
      unlockedSessionKeys: new Set([unlockedKey]),
      queryText: "Diagnostic panne alimentation",
      queryEmbedding: vecArr,
      embeddingIdentity,
      candidateLimit: 10,
    });
    expect(candidates.map((c) => c.chunkId)).toEqual([eligibleChunkId]);
    expect(candidates[0]?.visibility).toBe("apprenant");
    expect(candidates[0]?.subjectId).toBe(fx.subjectId);

    // B1–B6 comprehensive assertions on learnerTestDb (BEGIN READ WRITE for 42501 vs 25006 distinction)
    await dbs.learnerTestClient.begin("READ WRITE", async (tx) => {
      // B1/B2/B6: Direct base table & direct view SELECT fail 42501 before SET LOCAL ROLE
      await expectSavepointSqlState(tx, (sp) => sp`SELECT * FROM public.source_chunks LIMIT 1`, "42501");
      await expectSavepointSqlState(tx, (sp) => sp`SELECT * FROM public.learner_eligible_source_chunks LIMIT 1`, "42501");
      // B5: CREATE TEMP TABLE & CREATE TABLE fail 42501 (not 25006!)
      await expectSavepointSqlState(tx, (sp) => sp`CREATE TEMP TABLE _b5_tmp (id int)`, "42501");
      await expectSavepointSqlState(tx, (sp) => sp`CREATE TABLE public._b5_tbl (id int)`, "42501");
      // B6: ipa_internal USAGE denied
      await expectSavepointSqlState(
        tx,
        (sp) => sp`SELECT ipa_internal.assert_curriculum_version_approved_for_share(${fx.cv2Id}::uuid)`,
        "42501",
      );
      // Even after SET LOCAL ROLE ipa_learner_reader, base tables & writes remain denied
      await tx`SET LOCAL ROLE ipa_learner_reader`;
      await expectSavepointSqlState(tx, (sp) => sp`SELECT * FROM public.source_chunks LIMIT 1`, "42501");
      await expectSavepointSqlState(tx, (sp) => sp`DELETE FROM public.source_chunks`, "42501");
      await expectSavepointSqlState(tx, (sp) => sp`DELETE FROM public.learner_eligible_source_chunks`, "55000");
      await expectSavepointSqlState(tx, (sp) => sp`CREATE TEMP TABLE _b5_tmp2 (id int)`, "42501");
    });

    // G7.10: Post-B6 liveness check outside transaction — connection usable, role reset to 'none', exact identity intact!
    const [postB6] = await dbs.learnerTestClient<
      Array<{ cu: string; su: string; role_setting: string; alive: number }>
    >`
      SELECT
        current_user::text AS cu,
        session_user::text AS su,
        current_setting('role') AS role_setting,
        1::int AS alive
    `;
    expect(postB6).toEqual({
      cu: "ipa_t8_learner_test",
      su: "ipa_t8_learner_test",
      role_setting: "none",
      alive: 1,
    });
  });
});
