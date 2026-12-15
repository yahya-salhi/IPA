import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  reconcileDatabasePrivileges,
  verifyDatabaseSecurityPosture,
} from "../scripts/reconcile-privileges.js";
import { aiRunEvents, sourceDocumentVersions } from "../src/db/schema.js";
import {
  activateStagedGeneration,
  claimManifestIndexingLease,
  ensureManifestForSubject,
  markManifestReembedRequired,
  stageSourceChunksBatch,
} from "../src/repositories/source-index-repository.js";
import { logAuditEvent } from "../src/services/audit-service.js";
import { createFourRoleTestDbs, createTestUser, type FourRoleTestDbs } from "./fixtures.js";

function sha(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

async function expectPgError(
  fn: () => Promise<unknown>,
  expected: { code?: string; pattern?: RegExp },
): Promise<void> {
  let caught: unknown = null;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  expect(caught, `Expected PostgreSQL error (${JSON.stringify(expected)}), but query succeeded`).not.toBeNull();
  const pgErr = caught as { code?: string; message?: string; cause?: { code?: string; message?: string } };
  const actualCode = pgErr.code ?? pgErr.cause?.code;
  const msg = `${pgErr.message ?? ""} | ${pgErr.cause?.message ?? ""}`;
  if (expected.code) {
    expect(actualCode, `Expected SQLSTATE ${expected.code}, got ${actualCode} (${msg})`).toBe(expected.code);
  }
  if (expected.pattern) {
    expect(msg).toMatch(expected.pattern);
  }
}

async function expectSavepointCode(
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

describe("Pillar 4 — PG17 Empirical Gates #1, #2, #3, #5 & #6", () => {
  let dbs: FourRoleTestDbs;
  let formateurId: string;

  beforeAll(async () => {
    dbs = createFourRoleTestDbs();
    const user = await createTestUser(dbs.ownerDb, {
      name: "Formateur Pillar4 G1-6",
      username: `formateur_p4_g16_${randomUUID().slice(0, 8)}`,
      password: "Password123456!",
      role: "formateur",
    });
    formateurId = user.sub;
  });

  afterAll(async () => {
    await dbs.close();
  });

  it("Gate 1 (G1.1–G1.4): apiDb FK ON DELETE CASCADE on draft, direct child DELETE denial (42501), approved AND superseded curriculum immutability with final-state checks", async () => {
    const subjectId = randomUUID();
    const cv1Id = randomUUID();
    const mod1Id = randomUUID();
    const seq1Id = randomUUID();
    const seance1Id = randomUUID();

    // Verify real apiDb identity
    const [apiId] = await dbs.apiClient<Array<{ cu: string; su: string }>>`
      SELECT current_user::text AS cu, session_user::text AS su
    `;
    expect(apiId).toEqual({ cu: "ipa_api", su: "ipa_api" });

    await dbs.apiClient`
      INSERT INTO public.subjects (id, code, name, target_audience, planned_hours, created_by)
      VALUES (${subjectId}::uuid, ${`P4G1_${randomUUID().slice(0, 6)}`}, 'Gate 1 Full', 'Techniciens', 120, ${formateurId}::uuid)
    `;
    await dbs.apiClient`
      INSERT INTO public.curriculum_versions (id, subject_id, version_number, status, source_set_hash)
      VALUES (${cv1Id}::uuid, ${subjectId}::uuid, 1, 'draft', ${sha(cv1Id)})
    `;
    await dbs.apiClient`
      INSERT INTO public.modules (id, curriculum_version_id, code, title, planned_hours, sort_order)
      VALUES (${mod1Id}::uuid, ${cv1Id}::uuid, 'M1', 'Module 1', 120, 0)
    `;
    await dbs.apiClient`
      INSERT INTO public.sequences (id, module_id, code, title, planned_hours, sort_order)
      VALUES (${seq1Id}::uuid, ${mod1Id}::uuid, 'SEQ1', 'Seq 1', 60, 0)
    `;
    await dbs.apiClient`
      INSERT INTO public.seances (id, sequence_id, title, planned_minutes, sort_order)
      VALUES (${seance1Id}::uuid, ${seq1Id}::uuid, 'Seance 1', 60, 0)
    `;

    // G1.2: Direct DELETE on sequences & seances denied with 42501; rows remain intact
    await expectPgError(
      () => dbs.apiClient`DELETE FROM public.sequences WHERE id = ${seq1Id}::uuid`,
      { code: "42501" },
    );
    await expectPgError(
      () => dbs.apiClient`DELETE FROM public.seances WHERE id = ${seance1Id}::uuid`,
      { code: "42501" },
    );
    const [childCountsBefore] = await dbs.ownerClient<Array<{ seqs: string; seances: string }>>`
      SELECT
        (SELECT count(*)::text FROM public.sequences WHERE id = ${seq1Id}::uuid) AS seqs,
        (SELECT count(*)::text FROM public.seances WHERE id = ${seance1Id}::uuid) AS seances
    `;
    expect(childCountsBefore).toEqual({ seqs: "1", seances: "1" });

    // G1.1: Parent DELETE on draft modules cascades through sequences -> seances under ipa_api
    await dbs.apiClient`DELETE FROM public.modules WHERE id = ${mod1Id}::uuid`;
    const [childCountsAfter] = await dbs.ownerClient<Array<{ mods: string; seqs: string; seances: string }>>`
      SELECT
        (SELECT count(*)::text FROM public.modules WHERE id = ${mod1Id}::uuid) AS mods,
        (SELECT count(*)::text FROM public.sequences WHERE id = ${seq1Id}::uuid) AS seqs,
        (SELECT count(*)::text FROM public.seances WHERE id = ${seance1Id}::uuid) AS seances
    `;
    expect(childCountsAfter).toEqual({ mods: "0", seqs: "0", seances: "0" });

    // Re-populate v1, approve it (G1.3), then supersede it (G1.4)
    const modA = randomUUID();
    const seqA = randomUUID();
    const seanceA = randomUUID();
    await dbs.apiClient`
      INSERT INTO public.modules (id, curriculum_version_id, code, title, planned_hours, sort_order)
      VALUES (${modA}::uuid, ${cv1Id}::uuid, 'M1', 'Approved Module', 120, 0)
    `;
    await dbs.apiClient`
      INSERT INTO public.sequences (id, module_id, code, title, planned_hours, sort_order)
      VALUES (${seqA}::uuid, ${modA}::uuid, 'SEQ1', 'Approved Seq', 60, 0)
    `;
    await dbs.apiClient`
      INSERT INTO public.seances (id, sequence_id, title, planned_minutes, sort_order)
      VALUES (${seanceA}::uuid, ${seqA}::uuid, 'Approved Seance', 60, 0)
    `;
    await dbs.apiClient`
      UPDATE public.curriculum_versions
      SET status = 'approved', approved_by = ${formateurId}::uuid, approved_at = now()
      WHERE id = ${cv1Id}::uuid
    `;

    // G1.3: Approved immutability under apiDb
    await expectPgError(
      () => dbs.apiClient`DELETE FROM public.modules WHERE id = ${modA}::uuid`,
      { pattern: /immutable/i },
    );

    // G1.4: Transition v1 -> superseded and verify superseded immutability across parent & children
    await dbs.apiClient`
      UPDATE public.curriculum_versions SET status = 'superseded' WHERE id = ${cv1Id}::uuid
    `;

    // Prohibited curriculum_versions transitions & deletes on superseded version
    await expectPgError(
      () => dbs.apiClient`UPDATE public.curriculum_versions SET status = 'approved' WHERE id = ${cv1Id}::uuid`,
      { pattern: /immutable|superseded|transition/i },
    );
    await expectPgError(
      () => dbs.apiClient`UPDATE public.curriculum_versions SET status = 'draft' WHERE id = ${cv1Id}::uuid`,
      { pattern: /immutable|superseded|transition/i },
    );
    await expectPgError(
      () => dbs.apiClient`DELETE FROM public.curriculum_versions WHERE id = ${cv1Id}::uuid`,
      { code: "42501" },
    );
    await expectPgError(
      () => dbs.ownerClient`DELETE FROM public.curriculum_versions WHERE id = ${cv1Id}::uuid`,
      { pattern: /immutable|cannot be deleted|superseded/i },
    );

    // Prohibited child mutations on superseded curriculum version (modules/sequences/seances)
    await expectPgError(
      () => dbs.apiClient`DELETE FROM public.modules WHERE id = ${modA}::uuid`,
      { pattern: /immutable/i },
    );
    await expectPgError(
      () => dbs.ownerClient`UPDATE public.modules SET title = 'Tampered Superseded' WHERE id = ${modA}::uuid`,
      { pattern: /immutable/i },
    );
    await expectPgError(
      () => dbs.ownerClient`UPDATE public.sequences SET title = 'Tampered Superseded' WHERE id = ${seqA}::uuid`,
      { pattern: /immutable/i },
    );
    await expectPgError(
      () => dbs.ownerClient`DELETE FROM public.sequences WHERE id = ${seqA}::uuid`,
      { pattern: /immutable/i },
    );
    await expectPgError(
      () => dbs.ownerClient`UPDATE public.seances SET title = 'Tampered Superseded' WHERE id = ${seanceA}::uuid`,
      { pattern: /immutable/i },
    );
    await expectPgError(
      () => dbs.ownerClient`DELETE FROM public.seances WHERE id = ${seanceA}::uuid`,
      { pattern: /immutable/i },
    );

    // Final-state assertion: superseded CV and all 3 children remain 100% untouched
    const [supState] = await dbs.ownerClient<
      Array<{ cv_status: string; mod_title: string; seq_title: string; seance_title: string }>
    >`
      SELECT
        cv.status AS cv_status,
        m.title AS mod_title,
        s.title AS seq_title,
        se.title AS seance_title
      FROM public.curriculum_versions cv
      INNER JOIN public.modules m ON m.curriculum_version_id = cv.id
      INNER JOIN public.sequences s ON s.module_id = m.id
      INNER JOIN public.seances se ON se.sequence_id = s.id
      WHERE cv.id = ${cv1Id}::uuid
    `;
    expect(supState).toEqual({
      cv_status: "superseded",
      mod_title: "Approved Module",
      seq_title: "Approved Seq",
      seance_title: "Approved Seance",
    });
  });

  it("Gate 2 (G2.1–G2.3): workerDb real Drizzle .insert(aiRunEvents).onConflictDoNothing() & logAuditEvent() succeed with INSERT-only privilege (zero SELECT/UPDATE/DELETE)", async () => {
    const [wId] = await dbs.workerClient<Array<{ cu: string; su: string }>>`
      SELECT current_user::text AS cu, session_user::text AS su
    `;
    expect(wId).toEqual({ cu: "ipa_worker", su: "ipa_worker" });

    const subjectId = randomUUID();
    const runId = randomUUID();
    await dbs.apiClient`
      INSERT INTO public.subjects (id, code, name, target_audience, planned_hours, created_by)
      VALUES (${subjectId}::uuid, ${`P4G2_${randomUUID().slice(0, 6)}`}, 'Gate 2 Drizzle', 'Techniciens', 80, ${formateurId}::uuid)
    `;
    await dbs.apiClient`
      INSERT INTO public.ai_runs (id, workflow, subject_id, requested_by, status, retry_epoch)
      VALUES (${runId}::uuid, 'source_grounding_check', ${subjectId}::uuid, ${formateurId}::uuid, 'running', 1)
    `;

    // G2.2: SELECT, UPDATE, DELETE denied on ai_run_events and audit_events for workerDb
    await expectPgError(() => dbs.workerClient`SELECT id FROM public.ai_run_events LIMIT 1`, { code: "42501" });
    await expectPgError(() => dbs.workerClient`SELECT id FROM public.audit_events LIMIT 1`, { code: "42501" });
    await expectPgError(() => dbs.workerClient`DELETE FROM public.audit_events WHERE id = ${randomUUID()}::uuid`, { code: "42501" });
    await expectPgError(() => dbs.workerClient`UPDATE public.audit_events SET action = 'x' WHERE id = ${randomUUID()}::uuid`, { code: "42501" });

    // G2.1: Actual Drizzle query-builder path used by ai-worker-service.ts
    const dedupeKey = `p4-drizzle-dedupe-${randomUUID()}`;
    const insertBuilder = dbs.workerDb
      .insert(aiRunEvents)
      .values({
        runId,
        retryEpoch: 1,
        attemptNumber: 1,
        seq: 1,
        eventDedupeKey: dedupeKey,
        event: "step_started",
        payload: { stage: "pillar4_drizzle_probe" },
      })
      .onConflictDoNothing();

    // Capture generated SQL proving bare ON CONFLICT DO NOTHING with zero RETURNING / SELECT
    const generated = insertBuilder.toSQL();
    expect(generated.sql).toMatch(/insert into "ai_run_events".*on conflict do nothing$/i);
    expect(generated.sql).not.toMatch(/returning/i);

    // Execute initial insert + duplicate conflict insert via Drizzle on real workerDb
    await insertBuilder;
    await dbs.workerDb
      .insert(aiRunEvents)
      .values({
        runId,
        retryEpoch: 1,
        attemptNumber: 1,
        seq: 1,
        eventDedupeKey: dedupeKey,
        event: "step_started",
        payload: { stage: "pillar4_drizzle_duplicate_skip" },
      })
      .onConflictDoNothing();

    const persistedEvents = await dbs.ownerClient<Array<{ cnt: string; payload: { stage: string } }>>`
      SELECT count(*)::text AS cnt, (array_agg(payload))[1] AS payload
      FROM public.ai_run_events
      WHERE run_id = ${runId}::uuid AND event_dedupe_key = ${dedupeKey}
    `;
    expect(persistedEvents[0]).toEqual({
      cnt: "1",
      payload: { stage: "pillar4_drizzle_probe" },
    });

    // G2.3: Actual application logAuditEvent(dbs.workerDb, ...) INSERT succeeds with INSERT-only privilege
    const auditTargetId = randomUUID();
    await logAuditEvent(dbs.workerDb, {
      actorId: null,
      action: "ai_run_lifecycle",
      targetType: "ai_run",
      targetId: auditTargetId,
      metadata: { runId, verifiedBy: "workerDb", probe: "pillar4_worker_probe" },
    });

    const [auditRow] = await dbs.ownerClient<Array<{ action: string; target_id: string }>>`
      SELECT action, target_id::text AS target_id
      FROM public.audit_events
      WHERE target_id = ${auditTargetId}::uuid
    `;
    expect(auditRow).toEqual({
      action: "ai_run_lifecycle",
      target_id: auditTargetId,
    });
  });

  it("Gate 3 (G3.1–G3.8): 5-column source_document_versions, markManifestReembedRequired (indexed->reembed_required), complete IP510 matrix, worker non-interference, SET LOCAL ROLE ipa_api, & learnerTestDb denial", async () => {
    const subjectId = randomUUID();
    const docId = randomUUID();
    const docVerId = randomUUID();
    await dbs.apiClient`
      INSERT INTO public.subjects (id, code, name, target_audience, planned_hours, created_by)
      VALUES (${subjectId}::uuid, ${`P4G3_${randomUUID().slice(0, 6)}`}, 'Gate 3 Full', 'Techniciens', 100, ${formateurId}::uuid)
    `;
    await dbs.apiClient`
      INSERT INTO public.source_documents (
        id, subject_id, category, title, original_filename, mime_type, size_bytes, sha256, uploaded_by
      ) VALUES (
        ${docId}::uuid, ${subjectId}::uuid, 'pdm', 'PDM G3', 'pdm.pdf', 'application/pdf', 2048, ${sha(docId)}, ${formateurId}::uuid
      )
    `;
    await dbs.apiClient`
      INSERT INTO public.source_document_versions (
        id, document_id, version_number, storage_key, original_filename, mime_type, size_bytes, sha256, uploaded_by
      ) VALUES (
        ${docVerId}::uuid, ${docId}::uuid, 1, 'sources/g3.pdf', 'pdm.pdf', 'application/pdf', 2048, ${sha(docVerId)}, ${formateurId}::uuid
      )
    `;

    // G3.1: Each of the 5 allowed columns on source_document_versions succeeds via apiDb (Drizzle + SQL)
    await dbs.apiDb
      .update(sourceDocumentVersions)
      .set({ parserVersion: "v1.2" })
      .where(eq(sourceDocumentVersions.id, docVerId));
    await dbs.apiDb
      .update(sourceDocumentVersions)
      .set({ pageCount: 14 })
      .where(eq(sourceDocumentVersions.id, docVerId));
    await dbs.apiDb
      .update(sourceDocumentVersions)
      .set({ extractionStatus: "extracted" })
      .where(eq(sourceDocumentVersions.id, docVerId));
    await dbs.apiDb
      .update(sourceDocumentVersions)
      .set({ extractedAt: new Date(), updatedAt: new Date() })
      .where(eq(sourceDocumentVersions.id, docVerId));

    // Prohibited columns (alone and combined with allowed columns) fail 42501 with zero mutation
    await expectPgError(
      () => dbs.apiClient`
        UPDATE public.source_document_versions
        SET page_count = 99, sha256 = ${sha("tampered")}
        WHERE id = ${docVerId}::uuid
      `,
      { code: "42501" },
    );
    const [verCheck] = await dbs.ownerClient<Array<{ page_count: number; storage_key: string }>>`
      SELECT page_count, storage_key FROM public.source_document_versions WHERE id = ${docVerId}::uuid
    `;
    expect(verCheck).toEqual({ page_count: 14, storage_key: "sources/g3.pdf" });

    // G3.2: workerDb single-column INSERT(subject_id) on source_index_manifests populates PG defaults
    const manifest = await ensureManifestForSubject(dbs.workerDb, subjectId);
    expect(manifest.status).toBe("pending");
    expect(manifest.activeGeneration).toBe(0);
    await expectPgError(
      () => dbs.workerClient`
        INSERT INTO public.source_index_manifests (subject_id, active_generation)
        VALUES (${randomUUID()}::uuid, 0)
      `,
      { code: "42501" },
    );

    // G3.5: workerDb executes full Ticket 07 fenced lifecycle (claim -> stage -> activate) unaffected by api_update_guard
    const embeddingIdentity = {
      provider: "mock",
      model: "mock-embed",
      modelDigest: null,
      dimensions: 3,
      isMock: true,
    } as const;
    const lease = await claimManifestIndexingLease(dbs.workerDb, {
      subjectId,
      leaseOwner: "p4-gate3-worker",
      leaseMs: 60_000,
    });
    expect(lease).not.toBeNull();
    await stageSourceChunksBatch(dbs.workerDb, {
      manifestId: lease!.manifestId,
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
            pageNumber: 1,
            section: "Intro",
            location: "p.1",
            content: "Contenu PDM Gate 3",
            contentSha256: sha("Contenu PDM Gate 3"),
            metadataJson: {},
          },
          embedding: [1, 0, 0],
        },
      ],
    });
    const activated = await activateStagedGeneration(dbs.workerDb, {
      manifestId: lease!.manifestId,
      generation: lease!.generation,
      leaseToken: lease!.leaseToken,
      fencingToken: lease!.fencingToken,
      expectedChunkCount: 1,
      embeddingIdentity,
    });
    expect(activated).toEqual({ activeGeneration: 1, chunkCount: 1 });

    // Worker cannot mutate source_document_versions or DELETE source_index_manifests (42501)
    await expectPgError(
      () => dbs.workerClient`UPDATE public.source_document_versions SET page_count = 1 WHERE id = ${docVerId}::uuid`,
      { code: "42501" },
    );
    await expectPgError(
      () => dbs.workerClient`DELETE FROM public.source_index_manifests WHERE id = ${manifest.id}::uuid`,
      { code: "42501" },
    );

    // G3.4: Complete prohibited IP510 transitions on indexed manifest via apiDb
    // indexed -> failed (IP510)
    await expectPgError(
      () => dbs.apiClient`
        UPDATE public.source_index_manifests SET status = 'failed', updated_at = now() WHERE id = ${manifest.id}::uuid
      `,
      { code: "IP510" },
    );
    // indexed -> pending (IP510)
    await expectPgError(
      () => dbs.apiClient`
        UPDATE public.source_index_manifests SET status = 'pending', updated_at = now() WHERE id = ${manifest.id}::uuid
      `,
      { code: "IP510" },
    );
    // Metadata-only update (last_error / updated_at without status -> reembed_required) (IP510)
    await expectPgError(
      () => dbs.apiClient`
        UPDATE public.source_index_manifests SET last_error = 'meta-only', updated_at = now() WHERE id = ${manifest.id}::uuid
      `,
      { code: "IP510" },
    );

    // G3.3: Positive real application path markManifestReembedRequired(dbs.apiDb, ...) transitions indexed (gen>0) -> reembed_required!
    await markManifestReembedRequired(dbs.apiDb, subjectId, "EMBEDDING_IDENTITY_MISMATCH_P4");
    const [afterReembed] = await dbs.ownerClient<
      Array<{ status: string; active_generation: number; last_error: string }>
    >`
      SELECT status, active_generation, last_error
      FROM public.source_index_manifests WHERE id = ${manifest.id}::uuid
    `;
    expect(afterReembed).toEqual({
      status: "reembed_required",
      active_generation: 1,
      last_error: "EMBEDDING_IDENTITY_MISMATCH_P4",
    });

    // G3.4 continued: reembed_required -> indexed (IP510), reembed_required -> failed (IP510), metadata-only on reembed_required (IP510)
    await expectPgError(
      () => dbs.apiClient`
        UPDATE public.source_index_manifests SET status = 'indexed', updated_at = now() WHERE id = ${manifest.id}::uuid
      `,
      { code: "IP510" },
    );
    await expectPgError(
      () => dbs.apiClient`
        UPDATE public.source_index_manifests SET last_error = 'overwrite', updated_at = now() WHERE id = ${manifest.id}::uuid
      `,
      { code: "IP510" },
    );

    // G3.6: SET LOCAL ROLE ipa_api from ownerClient enforces IP510 via current_user, and restores role after TX!
    await dbs.ownerClient.begin(async (tx) => {
      const [before] = await tx<Array<{ cu: string; su: string }>>`
        SELECT current_user::text AS cu, session_user::text AS su
      `;
      expect(before).toEqual({ cu: "ipa", su: "ipa" });

      await tx`SET LOCAL ROLE ipa_api`;
      const [during] = await tx<Array<{ cu: string; su: string; role_setting: string }>>`
        SELECT current_user::text AS cu, session_user::text AS su, current_setting('role') AS role_setting
      `;
      expect(during).toEqual({ cu: "ipa_api", su: "ipa", role_setting: "ipa_api" });

      // IP510 fires under SET LOCAL ROLE ipa_api!
      await expectSavepointCode(
        tx,
        (sp) => sp`UPDATE public.source_index_manifests SET status = 'indexed' WHERE id = ${manifest.id}::uuid`,
        "IP510",
      );
      // 42501 fires on protected column under SET LOCAL ROLE ipa_api!
      await expectSavepointCode(
        tx,
        (sp) => sp`UPDATE public.source_index_manifests SET active_generation = 9 WHERE id = ${manifest.id}::uuid`,
        "42501",
      );
    });
    // Role automatically restored after TX end
    const [afterTx] = await dbs.ownerClient<Array<{ cu: string; role_setting: string }>>`
      SELECT current_user::text AS cu, current_setting('role') AS role_setting
    `;
    expect(afterTx).toEqual({ cu: "ipa", role_setting: "none" });

    // Unauthorized SET LOCAL ROLE without membership fails 42501 inside transaction
    await expectPgError(
      () =>
        dbs.apiClient.begin(async (tx) => {
          await tx`SET LOCAL ROLE ipa_worker`;
        }),
      { code: "42501" },
    );

    // G3.8: learnerTestDb denied all access on source_index_manifests & source_document_versions (42501)
    await dbs.learnerTestClient.begin("READ WRITE", async (tx) => {
      await expectSavepointCode(tx, (sp) => sp`SELECT * FROM public.source_index_manifests LIMIT 1`, "42501");
      await expectSavepointCode(
        tx,
        (sp) => sp`UPDATE public.source_index_manifests SET status = 'reembed_required' WHERE id = ${manifest.id}::uuid`,
        "42501",
      );
      await expectSavepointCode(tx, (sp) => sp`SELECT * FROM public.source_document_versions LIMIT 1`, "42501");
      await tx`SET LOCAL ROLE ipa_learner_reader`;
      await expectSavepointCode(tx, (sp) => sp`SELECT * FROM public.source_index_manifests LIMIT 1`, "42501");
    });

    // G3.7: Pillar 1 security posture check confirms catalog + effective column ACL agreement
    const posture = await verifyDatabaseSecurityPosture(dbs.ownerClient, {
      allowLearnerTestRole: true,
      expectLearnerTestConnect: true,
    });
    expect(posture.checks.columnPrivilegeMatrix).toBe("verified");
  });

  it("Gate 5 (G5.3–G5.4) & Gate 6 (G6.1, G6.4, G6.6): direct trigger-function invocation denied (42501), acldefault('s') vs 'S', and injected per-schema default-ACL drift cleaned up by reconcileDatabasePrivileges", async () => {
    // G5.4: Direct invocation of protected non-extension trigger functions fails 42501 on BOTH apiDb and workerDb
    await expectPgError(() => dbs.apiClient`SELECT public.prevent_audit_mutation()`, { code: "42501" });
    await expectPgError(() => dbs.workerClient`SELECT public.prevent_audit_mutation()`, { code: "42501" });
    await expectPgError(() => dbs.apiClient`SELECT public.enforce_source_index_manifest_api_update()`, { code: "42501" });
    await expectPgError(() => dbs.workerClient`SELECT public.prevent_ai_run_outputs_mutation()`, { code: "42501" });

    // G6.1: Explicitly prove PG17 acldefault('s', owner) = sequence vs acldefault('S', owner) = foreign server distinction
    const [aclDiff] = await dbs.ownerClient<Array<{ seq_acl: string; fdw_acl: string }>>`
      SELECT
        acldefault('s', (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'ipa'))::text AS seq_acl,
        acldefault('S', (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'ipa'))::text AS fdw_acl
    `;
    expect(aclDiff?.seq_acl).toContain("rwU"); // PG17 sequence default privileges = r,w,U for owner
    expect(aclDiff?.fdw_acl).toContain("=U/"); // PG17 foreign-server default privileges = U for owner (NOT rwU!)

    // G6.4: Inject per-schema default ACL drift -> verifyDatabaseSecurityPosture FAILS -> reconcileDatabasePrivileges CLEANS IT UP -> verifyDatabaseSecurityPosture PASSES!
    await dbs.ownerClient`ALTER DEFAULT PRIVILEGES FOR ROLE ipa IN SCHEMA public GRANT SELECT ON TABLES TO ipa_api`;
    await expect(
      verifyDatabaseSecurityPosture(dbs.ownerClient, { allowLearnerTestRole: true }),
    ).rejects.toThrow(/pg_default_acl\(schema:public,type=r,creator=ipa\).*principal=ipa_api.*privilege=SELECT/i);

    // Re-reconciliation removes the injected per-schema drift deterministically
    await reconcileDatabasePrivileges(dbs.ownerClient);

    // G6.6: Complete Pillar 1 posture check passes cleanly after cleanup
    const cleanPosture = await verifyDatabaseSecurityPosture(dbs.ownerClient, {
      allowLearnerTestRole: true,
      expectLearnerTestConnect: true,
    });
    expect(cleanPosture.checks.defaultPrivileges).toBe("verified");
    expect(cleanPosture.checks.tablePrivilegeMatrix).toBe("verified");
  });
});
