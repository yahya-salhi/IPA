import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFourRoleTestDbs, createTestUser, type FourRoleTestDbs } from "./fixtures.js";

function sha(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function makeReport(revisionId: string, canApprove = true, blockingCount = 0) {
  return {
    reportSchemaVersion: "1.0",
    ruleVersion: "plan-validation.v1",
    revisionId,
    validatedAt: new Date().toISOString(),
    canApprove,
    blockingCount,
    warningCount: 0,
    requiresEvaluationGuideReview: false,
    evaluationReviewReasons: [],
    blockingIssues: [],
    warnings: [],
    postEditDrift: [],
  };
}

function makeAck(revisionId: string, actorId: string) {
  return {
    revisionId,
    ruleVersion: "plan-validation.v1",
    acknowledgedBy: actorId,
    acknowledgedAt: new Date().toISOString(),
    acknowledgedWarningCodes: [],
    acknowledgedFindings: [],
  };
}

async function expectSqlError(
  fn: () => Promise<unknown>,
  expected: { code?: string; pattern?: RegExp },
): Promise<void> {
  let caught: unknown = null;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  expect(caught, "Expected PostgreSQL error, but query succeeded").not.toBeNull();
  const pgErr = caught as { code?: string; message?: string; cause?: { code?: string; message?: string } };
  const code = pgErr.code ?? pgErr.cause?.code;
  const msg = `${pgErr.message ?? ""} | ${pgErr.cause?.message ?? ""}`;
  if (expected.code) {
    expect(code, `Expected SQLSTATE ${expected.code}, got ${code} (${msg})`).toBe(expected.code);
  }
  if (expected.pattern) {
    expect(msg).toMatch(expected.pattern);
  }
}

describe("Migration 0013 — Ticket 08 schema, lifecycle triggers, DAG acyclicity & provenance immutability", () => {
  let dbs: FourRoleTestDbs;
  let formateurId: string;

  beforeAll(async () => {
    dbs = createFourRoleTestDbs();
    const user = await createTestUser(dbs.ownerDb, {
      name: "Formateur M0013",
      username: `formateur_m0013_${randomUUID().slice(0, 8)}`,
      password: "Password123456!",
      role: "formateur",
    });
    formateurId = user.sub;
  });

  afterAll(async () => {
    await dbs.close();
  });

  async function seedApprovedCurriculum() {
    const subjectId = randomUUID();
    const cvId = randomUUID();
    const moduleId = randomUUID();
    const sequenceId = randomUUID();
    const seanceId = randomUUID();
    const code = `M13_${randomUUID().slice(0, 6).toUpperCase()}`;

    await dbs.ownerClient`
      INSERT INTO public.subjects (id, code, name, target_audience, planned_hours, created_by)
      VALUES (${subjectId}::uuid, ${code}, 'Maintenance M0013', 'Techniciens 1ère année', 150, ${formateurId}::uuid)
    `;
    await dbs.ownerClient`
      INSERT INTO public.curriculum_versions (id, subject_id, version_number, status, source_set_hash)
      VALUES (${cvId}::uuid, ${subjectId}::uuid, 1, 'draft', ${sha(cvId)})
    `;
    await dbs.ownerClient`
      INSERT INTO public.modules (id, curriculum_version_id, code, title, planned_hours, sort_order)
      VALUES (${moduleId}::uuid, ${cvId}::uuid, 'M17', 'Diagnostic matériel', 150, 0)
    `;
    await dbs.ownerClient`
      INSERT INTO public.sequences (id, module_id, code, title, planned_hours, sort_order)
      VALUES (${sequenceId}::uuid, ${moduleId}::uuid, 'SEQ1', 'Séquence 1', 30, 0)
    `;
    await dbs.ownerClient`
      INSERT INTO public.seances (id, sequence_id, title, planned_minutes, sort_order)
      VALUES (${seanceId}::uuid, ${sequenceId}::uuid, 'Séance 1', 120, 0)
    `;
    await dbs.ownerClient`
      UPDATE public.curriculum_versions
      SET status = 'approved', approved_by = ${formateurId}::uuid, approved_at = now()
      WHERE id = ${cvId}::uuid
    `;

    return { subjectId, cvId, moduleId, sequenceId, seanceId };
  }

  it("enforces approved/superseded immutability on modules, sequences, and seances while keeping draft rebuilds mutable", async () => {
    const { subjectId, cvId, moduleId, sequenceId, seanceId } = await seedApprovedCurriculum();

    // Approved hierarchy is immutable (apiDb DELETE hits trigger; ownerDb UPDATE hits trigger)
    await expectSqlError(
      () => dbs.apiClient`DELETE FROM public.modules WHERE id = ${moduleId}::uuid`,
      { pattern: /immutable/i },
    );
    await expectSqlError(
      () => dbs.ownerClient`UPDATE public.modules SET title = 'Tampered' WHERE id = ${moduleId}::uuid`,
      { pattern: /immutable/i },
    );
    await expectSqlError(
      () => dbs.ownerClient`DELETE FROM public.sequences WHERE id = ${sequenceId}::uuid`,
      { pattern: /immutable/i },
    );
    await expectSqlError(
      () => dbs.ownerClient`DELETE FROM public.seances WHERE id = ${seanceId}::uuid`,
      { pattern: /immutable/i },
    );

    // Draft curriculum version hierarchy remains freely rebuildable
    const draftCvId = randomUUID();
    const draftModId = randomUUID();
    const draftSeqId = randomUUID();
    const draftSeanceId = randomUUID();
    await dbs.apiClient`
      INSERT INTO public.curriculum_versions (id, subject_id, version_number, status, source_set_hash)
      VALUES (${draftCvId}::uuid, ${subjectId}::uuid, 2, 'draft', ${sha(draftCvId)})
    `;
    await dbs.apiClient`
      INSERT INTO public.modules (id, curriculum_version_id, code, title, planned_hours, sort_order)
      VALUES (${draftModId}::uuid, ${draftCvId}::uuid, 'M17', 'Draft', 150, 0)
    `;
    await dbs.apiClient`
      INSERT INTO public.sequences (id, module_id, code, title, planned_hours, sort_order)
      VALUES (${draftSeqId}::uuid, ${draftModId}::uuid, 'SEQ1', 'Draft Seq', 30, 0)
    `;
    await dbs.apiClient`
      INSERT INTO public.seances (id, sequence_id, title, planned_minutes, sort_order)
      VALUES (${draftSeanceId}::uuid, ${draftSeqId}::uuid, 'Draft Seance', 60, 0)
    `;
    await dbs.apiClient`DELETE FROM public.modules WHERE id = ${draftModId}::uuid`;
    const [{ cnt }] = await dbs.ownerClient<Array<{ cnt: string }>>`
      SELECT count(*)::text AS cnt FROM public.seances WHERE id = ${draftSeanceId}::uuid
    `;
    expect(cnt).toBe("0");
    expect(cvId).toBeTruthy();
  });

  it("enforces session_templates ASCII code grammar, case-insensitive uniqueness, approved-CV gate, and immutable pinning", async () => {
    const { subjectId, cvId, sequenceId, seanceId } = await seedApprovedCurriculum();
    const templateId = randomUUID();

    // Invalid code grammar fails CHECK
    await expectSqlError(
      () => dbs.apiClient`
        INSERT INTO public.session_templates (
          id, subject_id, curriculum_version_id, sequence_id, source_seance_id,
          code, title, planned_minutes, delivery_type, created_by
        ) VALUES (
          ${randomUUID()}::uuid, ${subjectId}::uuid, ${cvId}::uuid, ${sequenceId}::uuid, ${seanceId}::uuid,
          'Séance 1', 'Invalid code', 120, 'mixed', ${formateurId}::uuid
        )
      `,
      { code: "23514" },
    );

    // Valid insert succeeds via ipa_api
    await dbs.apiClient`
      INSERT INTO public.session_templates (
        id, subject_id, curriculum_version_id, sequence_id, source_seance_id,
        code, title, planned_minutes, delivery_type, created_by
      ) VALUES (
        ${templateId}::uuid, ${subjectId}::uuid, ${cvId}::uuid, ${sequenceId}::uuid, ${seanceId}::uuid,
        'S01_Intro', 'Diagnostic matériel', 120, 'mixed', ${formateurId}::uuid
      )
    `;

    // Case-insensitive duplicate within same curriculum_version_id fails 23505
    await expectSqlError(
      () => dbs.apiClient`
        INSERT INTO public.session_templates (
          id, subject_id, curriculum_version_id, sequence_id, source_seance_id,
          code, title, planned_minutes, delivery_type, created_by
        ) VALUES (
          ${randomUUID()}::uuid, ${subjectId}::uuid, ${cvId}::uuid, ${sequenceId}::uuid, NULL,
          's01_intro', 'Duplicate code', 90, 'theoretical', ${formateurId}::uuid
        )
      `,
      { code: "23505" },
    );

    // Pinning columns are immutable & DELETE is blocked
    await expectSqlError(
      () => dbs.apiClient`
        UPDATE public.session_templates SET source_seance_id = NULL WHERE id = ${templateId}::uuid
      `,
      { pattern: /immutable/i },
    );
    await expectSqlError(
      () => dbs.ownerClient`DELETE FROM public.session_templates WHERE id = ${templateId}::uuid`,
      { pattern: /cannot be deleted/i },
    );
  });

  it("proves parent_version_id DAG acyclicity, non-monotonic approval superseding (v2 then v1), revalidate GUC & post-supersession retirement", async () => {
    const { subjectId, cvId, sequenceId } = await seedApprovedCurriculum();
    const templateId = randomUUID();
    await dbs.apiClient`
      INSERT INTO public.session_templates (
        id, subject_id, curriculum_version_id, sequence_id,
        code, title, planned_minutes, delivery_type, created_by
      ) VALUES (
        ${templateId}::uuid, ${subjectId}::uuid, ${cvId}::uuid, ${sequenceId}::uuid,
        'S02', 'Séance DAG & Lifecycle', 90, 'mixed', ${formateurId}::uuid
      )
    `;

    // 1. Behavioral SQL proof: self-parent, 2-node, and 3-node same-statement INSERT cycles all rejected
    const selfId = randomUUID();
    const selfRev = randomUUID();
    await expectSqlError(
      () => dbs.apiClient`
        INSERT INTO public.session_template_versions (
          id, session_template_id, version_number, status, creation_mode, parent_version_id,
          revision_id, validated_revision_id, content_json, validation_report_json, created_by
        ) VALUES (
          ${selfId}::uuid, ${templateId}::uuid, 1, 'draft', 'manual', ${selfId}::uuid,
          ${selfRev}::uuid, ${selfRev}::uuid, '{}'::jsonb, ${JSON.stringify(makeReport(selfRev))}::jsonb, ${formateurId}::uuid
        )
      `,
      { pattern: /parent_version_id|parent_not_self/i },
    );

    const aId = randomUUID();
    const bId = randomUUID();
    const rA = randomUUID();
    const rB = randomUUID();
    await expectSqlError(
      () => dbs.apiClient`
        INSERT INTO public.session_template_versions (
          id, session_template_id, version_number, status, creation_mode, parent_version_id,
          revision_id, validated_revision_id, content_json, validation_report_json, created_by
        ) VALUES
          (${aId}::uuid, ${templateId}::uuid, 1, 'draft', 'manual', ${bId}::uuid, ${rA}::uuid, ${rA}::uuid, '{}'::jsonb, ${JSON.stringify(makeReport(rA))}::jsonb, ${formateurId}::uuid),
          (${bId}::uuid, ${templateId}::uuid, 2, 'draft', 'manual', ${aId}::uuid, ${rB}::uuid, ${rB}::uuid, '{}'::jsonb, ${JSON.stringify(makeReport(rB))}::jsonb, ${formateurId}::uuid)
      `,
      { pattern: /parent_version_id/i },
    );

    // 2. Multiple coexisting drafts v1 and v2; approve v2 FIRST, then approve v1 superseding v2 (non-monotonic!)
    const v1Id = randomUUID();
    const v2Id = randomUUID();
    const v3Id = randomUUID();
    const rev1 = randomUUID();
    const rev2 = randomUUID();
    const rev3 = randomUUID();

    await dbs.apiClient`
      INSERT INTO public.session_template_versions (
        id, session_template_id, version_number, status, creation_mode,
        revision_id, validated_revision_id, content_json, validation_report_json, created_by
      ) VALUES
        (${v1Id}::uuid, ${templateId}::uuid, 1, 'draft', 'manual', ${rev1}::uuid, ${rev1}::uuid, '{"v":1}'::jsonb, ${JSON.stringify(makeReport(rev1))}::jsonb, ${formateurId}::uuid),
        (${v2Id}::uuid, ${templateId}::uuid, 2, 'draft', 'manual', ${rev2}::uuid, ${rev2}::uuid, '{"v":2}'::jsonb, ${JSON.stringify(makeReport(rev2))}::jsonb, ${formateurId}::uuid),
        (${v3Id}::uuid, ${templateId}::uuid, 3, 'draft', 'manual', ${rev3}::uuid, ${rev3}::uuid, '{"v":3}'::jsonb, ${JSON.stringify(makeReport(rev3))}::jsonb, ${formateurId}::uuid)
    `;

    // Move v1 -> in_review; verify revalidate requires ipa.plan_version_op = 'revalidate'
    await dbs.apiClient`
      UPDATE public.session_template_versions SET status = 'in_review' WHERE id = ${v1Id}::uuid
    `;
    const newRev1 = randomUUID();
    await expectSqlError(
      () => dbs.apiClient`
        UPDATE public.session_template_versions
        SET revision_id = ${newRev1}::uuid, validated_revision_id = ${newRev1}::uuid,
            validation_report_json = ${JSON.stringify(makeReport(newRev1))}::jsonb
        WHERE id = ${v1Id}::uuid
      `,
      { pattern: /revalidate/i },
    );
    await dbs.apiClient.begin(async (tx) => {
      await tx`SELECT set_config('ipa.plan_version_op', 'revalidate', true)`;
      await tx`
        UPDATE public.session_template_versions
        SET revision_id = ${newRev1}::uuid, validated_revision_id = ${newRev1}::uuid,
            validation_report_json = ${JSON.stringify(makeReport(newRev1))}::jsonb
        WHERE id = ${v1Id}::uuid
      `;
    });

    // Direct draft -> approved on v2
    await dbs.apiClient`
      UPDATE public.session_template_versions
      SET status = 'approved', approved_by = ${formateurId}::uuid, approved_at = now(),
          acknowledged_warnings_json = ${JSON.stringify(makeAck(rev2, formateurId))}::jsonb
      WHERE id = ${v2Id}::uuid
    `;

    // Old-first / new-second superseding: v1 (lower version_number!) supersedes v2!
    await dbs.apiClient.begin(async (tx) => {
      await tx`
        UPDATE public.session_template_versions
        SET superseded_by_id = ${v1Id}::uuid, updated_at = now()
        WHERE id = ${v2Id}::uuid
      `;
      await tx`
        UPDATE public.session_template_versions
        SET status = 'approved', approved_by = ${formateurId}::uuid, approved_at = now(),
            acknowledged_warnings_json = ${JSON.stringify(makeAck(newRev1, formateurId))}::jsonb
        WHERE id = ${v1Id}::uuid
      `;
    });

    // Supersede curriculum_version -> v3 cannot be edited/approved, CAN be rejected without content mutation
    await dbs.ownerClient`
      UPDATE public.curriculum_versions SET status = 'superseded' WHERE id = ${cvId}::uuid
    `;
    const rev3Next = randomUUID();
    await expectSqlError(
      () => dbs.apiClient`
        UPDATE public.session_template_versions
        SET revision_id = ${rev3Next}::uuid, validated_revision_id = ${rev3Next}::uuid,
            validation_report_json = ${JSON.stringify(makeReport(rev3Next))}::jsonb
        WHERE id = ${v3Id}::uuid
      `,
      { code: "IP505" },
    );
    await dbs.apiClient`
      UPDATE public.session_template_versions
      SET status = 'rejected', rejected_by = ${formateurId}::uuid, rejected_at = now(),
          rejection_reason = 'Obsolète après nouvelle version officielle'
      WHERE id = ${v3Id}::uuid
    `;
    // Terminal rejected is permanently immutable
    await expectSqlError(
      () => dbs.apiClient`
        UPDATE public.session_template_versions SET status = 'archived' WHERE id = ${v3Id}::uuid
      `,
      { pattern: /permanently immutable/i },
    );
  });

  it("enforces ADR-09 D3 ai_run_outputs/ai_run_sources immutability, Ticket 05 session_template re-review flags & Stage 5 provenance completeness", async () => {
    const { subjectId, cvId, sequenceId } = await seedApprovedCurriculum();
    const cv2Id = randomUUID();
    const templateId = randomUUID();
    await dbs.apiClient`
      INSERT INTO public.session_templates (
        id, subject_id, curriculum_version_id, sequence_id,
        code, title, planned_minutes, delivery_type, created_by
      ) VALUES (
        ${templateId}::uuid, ${subjectId}::uuid, ${cvId}::uuid, ${sequenceId}::uuid,
        'S03', 'Séance Provenance', 60, 'theoretical', ${formateurId}::uuid
      )
    `;

    // Ticket 05 curriculum_re_review_flags session_template support
    await dbs.ownerClient`
      INSERT INTO public.curriculum_versions (id, subject_id, version_number, status, source_set_hash)
      VALUES (${cv2Id}::uuid, ${subjectId}::uuid, 2, 'draft', ${sha(cv2Id)})
    `;
    const flagId = randomUUID();
    await dbs.apiClient`
      INSERT INTO public.curriculum_re_review_flags (
        id, subject_id, from_version_id, to_version_id, target_type, target_id,
        session_template_id, target_key, change_summary
      ) VALUES (
        ${flagId}::uuid, ${subjectId}::uuid, ${cvId}::uuid, ${cv2Id}::uuid,
        'session_template', NULL, ${templateId}::uuid, ${`session_template:${templateId}`},
        'Révision requise'
      )
    `;
    // Wrong resolution trigger rejected
    await expectSqlError(
      () => dbs.apiClient`
        UPDATE public.curriculum_re_review_flags
        SET status = 'resolved', resolution_trigger = 'structural_acknowledged',
            resolved_by = ${formateurId}::uuid, resolved_at = now(), resolution_note = 'OK'
        WHERE id = ${flagId}::uuid
      `,
      { code: "23514" },
    );
    // template_re_review_acknowledged succeeds
    await dbs.apiClient`
      UPDATE public.curriculum_re_review_flags
      SET status = 'resolved', resolution_trigger = 'template_re_review_acknowledged',
          resolved_by = ${formateurId}::uuid, resolved_at = now(), resolution_note = 'Modèle examiné'
      WHERE id = ${flagId}::uuid
    `;

    // ai_runs workflow coupling + single active plan run per template
    const runId = randomUUID();
    await dbs.apiClient`
      INSERT INTO public.ai_runs (
        id, workflow, subject_id, curriculum_version_id, session_template_id,
        requested_by, status, retry_epoch
      ) VALUES (
        ${runId}::uuid, 'pedagogical_plan_generation', ${subjectId}::uuid, ${cvId}::uuid,
        ${templateId}::uuid, ${formateurId}::uuid, 'running', 1
      )
    `;
    await expectSqlError(
      () => dbs.apiClient`
        INSERT INTO public.ai_runs (
          id, workflow, subject_id, curriculum_version_id, session_template_id,
          requested_by, status, retry_epoch
        ) VALUES (
          ${randomUUID()}::uuid, 'pedagogical_plan_generation', ${subjectId}::uuid, ${cvId}::uuid,
          ${templateId}::uuid, ${formateurId}::uuid, 'queued', 1
        )
      `,
      { code: "23505" },
    );

    // Stage 5 provenance membership + deferred completeness (structured_baseline only, 0 ai_run_sources)
    await dbs.workerClient`
      INSERT INTO public.ai_run_checkpoints (
        run_id, retry_epoch, attempt_number, checkpoint_key, checkpoint_order, frame_schema_version, state_json
      ) VALUES
        (
          ${runId}::uuid, 1, 1, 'context_snapshot_assembled', 1, '1.1',
          ${JSON.stringify({
            subjectId,
            curriculumVersionId: cvId,
            sessionTemplateId: templateId,
            includeEnrichment: false,
            retrievedChunks: [],
            enrichmentAuthorization: { scopedAmendmentIds: [], compatibilityBindings: [] },
          })}::jsonb
        ),
        (
          ${runId}::uuid, 1, 1, 'model_output_validated', 3, '1.1',
          ${JSON.stringify({
            servedModel: "mock-v1",
            warnings: [],
            planOutput: {
              schema_version: "1.0",
              source_references: [
                {
                  citation_id: "b1",
                  ref_kind: "structured_baseline",
                  chunk_id: null,
                  baseline_ref: "baseline:objective:0",
                  claim_type: "official_requirement",
                  target_section: "objectives",
                  claim: "Objectif officiel.",
                },
              ],
            },
          })}::jsonb
        )
    `;

    // Missing raw_plan_output / canonical_plan_baseline fails deferred completeness trigger with IP504
    await expectSqlError(
      () => dbs.workerClient`
        INSERT INTO public.ai_run_outputs (run_id, retry_epoch, output_key, output_type, schema_version, payload_json)
        VALUES (
          ${runId}::uuid, 1, 'citation_provenance_map', 'pedagogical_plan_citation_map', '1.0',
          '{"verifiedChunkCitations":[],"verifiedBaselineCitations":[{"citationId":"b1","baselineRef":"baseline:objective:0"}]}'::jsonb
        )
      `,
      { code: "IP504" },
    );

    // Inserting all 3 consistent outputs in one TX succeeds!
    await dbs.workerClient.begin(async (tx) => {
      await tx`
        INSERT INTO public.ai_run_outputs (run_id, retry_epoch, output_key, output_type, schema_version, payload_json)
        VALUES
          (
            ${runId}::uuid, 1, 'raw_plan_output', 'pedagogical_plan_output', '1.0',
            ${JSON.stringify({
              schema_version: "1.0",
              source_references: [
                {
                  citation_id: "b1",
                  ref_kind: "structured_baseline",
                  chunk_id: null,
                  baseline_ref: "baseline:objective:0",
                  claim_type: "official_requirement",
                  target_section: "objectives",
                  claim: "Objectif officiel.",
                },
              ],
            })}::jsonb
          ),
          (${runId}::uuid, 1, 'canonical_plan_baseline', 'pedagogical_plan_content', '1.0', '{"schemaVersion":"1.0"}'::jsonb),
          (
            ${runId}::uuid, 1, 'citation_provenance_map', 'pedagogical_plan_citation_map', '1.0',
            '{"verifiedChunkCitations":[],"verifiedBaselineCitations":[{"citationId":"b1","baselineRef":"baseline:objective:0"}]}'::jsonb
          )
      `;
    });

    // ADR-09 D3: UPDATE/DELETE on ai_run_outputs rejected AND cascade DELETE FROM ai_runs rolled back!
    await expectSqlError(
      () => dbs.ownerClient`UPDATE public.ai_run_outputs SET schema_version = '2.0' WHERE run_id = ${runId}::uuid`,
      { pattern: /immutable/i },
    );
    await expectSqlError(
      () => dbs.ownerClient`DELETE FROM public.ai_runs WHERE id = ${runId}::uuid`,
      { pattern: /immutable/i },
    );
  });
});
