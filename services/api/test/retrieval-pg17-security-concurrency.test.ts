import { createHash, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { EmbeddingIdentity } from "@ipa/contracts";
import type { Db } from "../src/db/client.js";
import {
  aiRunSources,
  aiRuns,
  curriculumVersions,
  instructorAmendments,
  sourceChunks,
  sourceDocumentVersions,
  sourceDocuments,
  sourceIndexManifests,
  subjects,
} from "../src/db/schema.js";
import type { DraftSourceChunk } from "../src/domain/chunker.js";
import {
  activateStagedGeneration,
  claimManifestIndexingLease,
  cleanupAbandonedStagingGeneration,
  ensureManifestForSubject,
  reapOrphanedManifestLeases,
  releaseFailedManifestLease,
  setIndexingTxContext,
  stageSourceChunksBatch,
} from "../src/repositories/source-index-repository.js";
import { createTestDb, createTestUser } from "./fixtures.js";
import { TEST_DATABASE_URL } from "./test-env.js";

const TEST_IDENTITY: EmbeddingIdentity = {
  provider: "mock",
  model: "mock-feature-hash-128-v1",
  modelDigest: null,
  dimensions: 4,
  isMock: true,
};

function sha(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

async function expectPgError(fn: () => Promise<unknown>, pattern: RegExp): Promise<void> {
  let caught: unknown = null;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  expect(caught, `Expected error matching ${pattern}, but promise resolved`).not.toBeNull();
  const errObj = caught as { message?: string; cause?: { message?: string; detail?: string } };
  const combined = [
    errObj?.message ?? "",
    errObj?.cause?.message ?? "",
    errObj?.cause?.detail ?? "",
    String(caught),
  ].join(" | ");
  expect(combined).toMatch(pattern);
}

function makeAmendmentDraftChunk(
  amendmentId: string,
  pinnedCvId: string,
  chunkIndex: number,
  content: string,
  visibility: "formateur" | "apprenant" = "apprenant",
): DraftSourceChunk {
  return {
    origin: "instructor_defined",
    sourceKind: "instructor_amendment",
    documentVersionId: null,
    documentCategory: null,
    amendmentId,
    amendmentKind: "example",
    pinnedCurriculumVersionId: pinnedCvId,
    visibility,
    chunkIndex,
    elementKind: "amendment",
    pageNumber: null,
    section: "Exemple",
    location: `amendement:${amendmentId}:v1#part-${chunkIndex + 1}`,
    content,
    contentSha256: sha(content),
    metadataJson: { testChunkIndex: chunkIndex },
  };
}

describe("Ticket 07 PostgreSQL 17 — migration, privileges, triggers, GUC fail-closed, concurrency & reaper", () => {
  let db: Db;
  let close: () => Promise<void>;
  let rawClient: postgres.Sql;
  let formateurId: string;

  beforeAll(async () => {
    const conn = createTestDb();
    db = conn.db;
    close = conn.close;
    rawClient = postgres(TEST_DATABASE_URL, { max: 6 });
    const user = await createTestUser(db, {
      name: "Formateur PG17",
      username: `formateur_pg17_${randomUUID().slice(0, 8)}`,
      password: "Password123!",
      role: "formateur",
    });
    formateurId = user.sub;
  });

  afterAll(async () => {
    await rawClient.end();
    await close();
  });

  async function seedSubjectWithAmendment(): Promise<{
    subjectId: string;
    curriculumVersionId: string;
    amendmentId: string;
    documentVersionId: string;
  }> {
    const code = `PG17-${randomUUID().slice(0, 8).toUpperCase()}`;
    const [subj] = await db
      .insert(subjects)
      .values({
        code,
        name: "Réseaux PG17",
        targetAudience: "TS",
        plannedHours: 60,
        createdBy: formateurId,
      })
      .returning({ id: subjects.id });
    const subjectId = subj!.id;

    const [cv] = await db
      .insert(curriculumVersions)
      .values({
        subjectId,
        versionNumber: 1,
        status: "approved",
        approvedBy: formateurId,
        approvedAt: new Date(),
      })
      .returning({ id: curriculumVersions.id });
    const curriculumVersionId = cv!.id;

    const [doc] = await db
      .insert(sourceDocuments)
      .values({
        subjectId,
        category: "pdm",
        title: "Programme d'études",
        originalFilename: "programme.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1024,
        sha256: sha(`doc-${subjectId}`),
        uploadedBy: formateurId,
      })
      .returning({ id: sourceDocuments.id });

    const [docVer] = await db
      .insert(sourceDocumentVersions)
      .values({
        documentId: doc!.id,
        versionNumber: 1,
        storageKey: `${subjectId}/programme.pdf`,
        originalFilename: "programme.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1024,
        sha256: sha(`doc-${subjectId}`),
        uploadedBy: formateurId,
        pageCount: 5,
      })
      .returning({ id: sourceDocumentVersions.id });

    const [am] = await db
      .insert(instructorAmendments)
      .values({
        subjectId,
        versionNumber: 1,
        pinnedCurriculumVersionId: curriculumVersionId,
        origin: "instructor_defined",
        kind: "example",
        visibility: "apprenant",
        title: "Exemple VLAN",
        content: "Configurer VLAN 10 et VLAN 20.",
        reason: "Illustration pratique",
        affectedSessions: [
          {
            scopeType: "seance",
            moduleCode: "M04",
            normalizedModuleNumber: "04",
            sequenceCode: "SEQ1",
            seanceTitle: "VLAN",
            label: "Séance VLAN",
          },
        ],
        lifecycleStatus: "draft",
        authorId: formateurId,
      })
      .returning({ id: instructorAmendments.id });

    await db
      .update(instructorAmendments)
      .set({ lifecycleStatus: "in_review" })
      .where(eq(instructorAmendments.id, am!.id));
    await db
      .update(instructorAmendments)
      .set({ lifecycleStatus: "approved", reviewedBy: formateurId, reviewedAt: new Date() })
      .where(eq(instructorAmendments.id, am!.id));

    return {
      subjectId,
      curriculumVersionId,
      amendmentId: am!.id,
      documentVersionId: docVer!.id,
    };
  }

  beforeEach(async () => {
    // Clean any test-specific temporary role/table left over from prior runs.
    await rawClient.unsafe(`DROP TABLE IF EXISTS future_instructor_private_probe`);
    await rawClient.unsafe(`DROP ROLE IF EXISTS ipa_t7_tcp_learner`);
  });

  // =========================================================================
  // 1. Migration schema, pgvector extension & historical ai_run_sources safety
  // =========================================================================
  it("verifies pgvector extension, exact 30-column source_chunks schema, and non-fabricated historical ai_run_sources", async () => {
    const [ext] = await rawClient<{ extname: string }[]>`
      SELECT extname FROM pg_extension WHERE extname = 'vector'
    `;
    expect(ext?.extname).toBe("vector");

    const cols = await rawClient<{ column_name: string }[]>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'source_chunks'
      ORDER BY ordinal_position
    `;
    expect(cols).toHaveLength(30);

    // Insert a legacy-style Ticket 06 ai_run_sources row (chunk_id = NULL, location = NULL, chunk_content_sha256 = NULL)
    const { subjectId, documentVersionId } = await seedSubjectWithAmendment();
    const [run] = await db
      .insert(aiRuns)
      .values({
        workflow: "source_grounding_check",
        subjectId,
        requestedBy: formateurId,
      })
      .returning({ id: aiRuns.id });

    await db.insert(aiRunSources).values({
      runId: run!.id,
      retryEpoch: 1,
      documentVersionId,
      chunkId: null,
      chunkKey: "",
      origin: "official",
      documentCategory: "pdm",
      pageNumber: 1,
      section: null,
      location: null,
      chunkContentSha256: null,
      locationKey: "p:1|s:",
      claim: "Historical Ticket 06 citation preserved without fabricated hash.",
      claimHash: sha("historical-t6"),
      verificationScope: "identity_and_scope_only",
    });

    const [saved] = await db
      .select()
      .from(aiRunSources)
      .where(eq(aiRunSources.runId, run!.id));
    expect(saved?.location).toBeNull();
    expect(saved?.chunkContentSha256).toBeNull();

    // Conversely, any chunk-backed citation MUST supply non-empty location + 64-char chunk_content_sha256.
    await expectPgError(
      () =>
        db.insert(aiRunSources).values({
          runId: run!.id,
          retryEpoch: 1,
          documentVersionId,
          chunkId: randomUUID(),
          chunkKey: "chunk-missing-hash",
          origin: "official",
          documentCategory: "pdm",
          location: null,
          chunkContentSha256: null,
          locationKey: "x",
          claim: "Invalid chunk citation missing hash",
          claimHash: sha("invalid-chunk-missing-hash"),
          verificationScope: "retrieved_chunk_membership",
        }),
      /ai_run_sources_chunk_provenance_chk/i,
    );
  });

  // =========================================================================
  // 2. PostgreSQL role & least-privilege audit (including independent TCP role)
  // =========================================================================
  it("proves dedicated view owner & learner reader privileges via SET LOCAL ROLE and independent TCP login", async () => {
    // Audit role attributes
    const roleRows = await rawClient<
      {
        rolname: string;
        rolsuper: boolean;
        rolcanlogin: boolean;
        rolinherit: boolean;
        rolbypassrls: boolean;
        rolcreatedb: boolean;
        rolcreaterole: boolean;
      }[]
    >`
      SELECT rolname, rolsuper, rolcanlogin, rolinherit, rolbypassrls, rolcreatedb, rolcreaterole
      FROM pg_roles
      WHERE rolname IN ('ipa_learner_view_owner', 'ipa_learner_reader')
      ORDER BY rolname
    `;
    expect(roleRows).toHaveLength(2);
    for (const r of roleRows) {
      expect(r.rolsuper).toBe(false);
      expect(r.rolcanlogin).toBe(false);
      expect(r.rolinherit).toBe(false);
      expect(r.rolbypassrls).toBe(false);
      expect(r.rolcreatedb).toBe(false);
      expect(r.rolcreaterole).toBe(false);
    }

    // View owner & reloptions audit
    const [viewMeta] = await rawClient<
      { viewowner: string; reloptions: string[] | null }[]
    >`
      SELECT pg_get_userbyid(c.relowner) AS viewowner, c.reloptions
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'learner_eligible_source_chunks'
    `;
    expect(viewMeta?.viewowner).toBe("ipa_learner_view_owner");
    expect(viewMeta?.reloptions).toEqual(
      expect.arrayContaining(["security_barrier=true", "security_invoker=false"]),
    );

    // Schema public privileges: USAGE yes, CREATE no for both learner roles
    const [schemaPrivs] = await rawClient<
      {
        owner_usage: boolean;
        owner_create: boolean;
        reader_usage: boolean;
        reader_create: boolean;
        reader_temp: boolean;
        owner_temp: boolean;
        app_temp: boolean;
      }[]
    >`
      SELECT
        has_schema_privilege('ipa_learner_view_owner', 'public', 'USAGE') AS owner_usage,
        has_schema_privilege('ipa_learner_view_owner', 'public', 'CREATE') AS owner_create,
        has_schema_privilege('ipa_learner_reader', 'public', 'USAGE') AS reader_usage,
        has_schema_privilege('ipa_learner_reader', 'public', 'CREATE') AS reader_create,
        has_database_privilege('ipa_learner_reader', current_database(), 'TEMP') AS reader_temp,
        has_database_privilege('ipa_learner_view_owner', current_database(), 'TEMP') AS owner_temp,
        has_database_privilege('ipa', current_database(), 'TEMP') AS app_temp
    `;
    expect(schemaPrivs).toEqual({
      owner_usage: true,
      owner_create: false,
      reader_usage: true,
      reader_create: false,
      reader_temp: false,
      owner_temp: false,
      app_temp: true,
    });

    // Existing app role (`ipa`) can still create temporary tables (TEMP preserved)
    await rawClient.begin(async (tx) => {
      await tx.unsafe(`CREATE TEMP TABLE ipa_temp_workflow_probe (x int) ON COMMIT DROP`);
      await tx.unsafe(`INSERT INTO ipa_temp_workflow_probe VALUES (42)`);
    });

    // View owner holds SELECT strictly on the 4 required base tables, zero DML, zero unrelated tables
    const ownerTablePrivs = await rawClient<
      { table_name: string; privilege_type: string }[]
    >`
      SELECT table_name, privilege_type
      FROM information_schema.role_table_grants
      WHERE grantee = 'ipa_learner_view_owner'
        AND table_schema = 'public'
      ORDER BY table_name, privilege_type
    `;
    const nonViewGrants = ownerTablePrivs.filter(
      (g) => g.table_name !== "learner_eligible_source_chunks",
    );
    expect(nonViewGrants).toEqual([
      { table_name: "amendment_version_compatibilities", privilege_type: "SELECT" },
      { table_name: "curriculum_versions", privilege_type: "SELECT" },
      { table_name: "instructor_amendments", privilege_type: "SELECT" },
      { table_name: "source_chunks", privilege_type: "SELECT" },
    ]);

    // Verify ALTER DEFAULT PRIVILEGES blocks future instructor-private tables from both learner roles
    await rawClient.unsafe(`
      CREATE TABLE future_instructor_private_probe (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        secret_solution text NOT NULL
      );
      INSERT INTO future_instructor_private_probe (secret_solution) VALUES ('TP-SOLUTION-TOP-SECRET');
    `);

    // Independent TCP connection authenticated as a restricted non-superuser LOGIN role
    // granted ipa_learner_reader (proving real PostgreSQL 17 authentication boundary)
    await rawClient.unsafe(`
      CREATE ROLE ipa_t7_tcp_learner LOGIN PASSWORD 'learner_probe_pass'
        NOSUPERUSER NOCREATEDB NOCREATEROLE INHERIT NOBYPASSRLS;
      GRANT ipa_learner_reader TO ipa_t7_tcp_learner;
    `);
    const tcpUrl = new URL(TEST_DATABASE_URL);
    tcpUrl.username = "ipa_t7_tcp_learner";
    tcpUrl.password = "learner_probe_pass";
    const learnerConn = postgres(tcpUrl.toString(), { max: 1 });
    try {
      // Allowed: SELECT from learner_eligible_source_chunks
      const viewRows = await learnerConn`SELECT count(*)::int AS c FROM learner_eligible_source_chunks`;
      expect(typeof viewRows[0]?.c).toBe("number");

      // Denied: direct SELECT on source_chunks, instructor_amendments, source_documents, users, future table
      for (const table of [
        "source_chunks",
        "instructor_amendments",
        "source_documents",
        "users",
        "future_instructor_private_probe",
      ]) {
        await expect(
          learnerConn.unsafe(`SELECT * FROM ${table} LIMIT 1`),
        ).rejects.toThrow(/permission denied/i);
      }

      // Denied: CREATE TEMP TABLE, CREATE TABLE, ALTER/REPLACE VIEW
      await expect(
        learnerConn.unsafe(`CREATE TEMP TABLE forbidden_tmp (x int)`),
      ).rejects.toThrow(/permission denied/i);
      await expect(
        learnerConn.unsafe(`CREATE TABLE public.forbidden_tbl (x int)`),
      ).rejects.toThrow(/permission denied/i);
      await expect(
        learnerConn.unsafe(
          `CREATE OR REPLACE VIEW learner_eligible_source_chunks AS SELECT 1 AS hacked`,
        ),
      ).rejects.toThrow(/must be owner|permission denied/i);
    } finally {
      await learnerConn.end();
      await rawClient.unsafe(`DROP TABLE IF EXISTS future_instructor_private_probe`);
      await rawClient.unsafe(`DROP ROLE IF EXISTS ipa_t7_tcp_learner`);
    }
  });

  // =========================================================================
  // 3. Stale worker staging fencing (INSERT/UPDATE/DELETE) & active protection
  // =========================================================================
  it("fences stale INSERT/UPDATE/DELETE after lease expiry or newer claim and protects active chunks & CASCADE", async () => {
    const { subjectId, curriculumVersionId, amendmentId } = await seedSubjectWithAmendment();

    // Claim gen 1, stage 2 chunks, activate gen 1
    const lease1 = await claimManifestIndexingLease(db, {
      subjectId,
      leaseOwner: "worker-1",
      leaseMs: 10_000,
    });
    expect(lease1).not.toBeNull();
    const g1Ids = await stageSourceChunksBatch(db, {
      manifestId: lease1!.manifestId,
      subjectId,
      generation: lease1!.generation,
      leaseToken: lease1!.leaseToken,
      fencingToken: lease1!.fencingToken,
      embeddingIdentity: TEST_IDENTITY,
      items: [
        { chunk: makeAmendmentDraftChunk(amendmentId, curriculumVersionId, 0, "g1 chunk 0"), embedding: [1, 0, 0, 0] },
        { chunk: makeAmendmentDraftChunk(amendmentId, curriculumVersionId, 1, "g1 chunk 1"), embedding: [0, 1, 0, 0] },
      ],
    });
    await activateStagedGeneration(db, {
      manifestId: lease1!.manifestId,
      generation: lease1!.generation,
      leaseToken: lease1!.leaseToken,
      fencingToken: lease1!.fencingToken,
      expectedChunkCount: 2,
      embeddingIdentity: TEST_IDENTITY,
    });

    // Claim gen 2 and stage 1 chunk
    const lease2 = await claimManifestIndexingLease(db, {
      subjectId,
      leaseOwner: "worker-2",
      leaseMs: 10_000,
    });
    expect(lease2!.generation).toBe(2);
    expect(lease2!.fencingToken).toBe(2n);
    const [g2ChunkId] = await stageSourceChunksBatch(db, {
      manifestId: lease2!.manifestId,
      subjectId,
      generation: lease2!.generation,
      leaseToken: lease2!.leaseToken,
      fencingToken: lease2!.fencingToken,
      embeddingIdentity: TEST_IDENTITY,
      items: [
        { chunk: makeAmendmentDraftChunk(amendmentId, curriculumVersionId, 0, "g2 chunk 0"), embedding: [0, 0, 1, 0] },
      ],
    });

    // Active chunk cannot be updated or deleted via staging operations
    await expectPgError(
      () =>
        db.transaction(async (tx) => {
          await setIndexingTxContext(tx, {
            op: "staging",
            leaseToken: lease2!.leaseToken,
            fencingToken: lease2!.fencingToken,
          });
          await tx
            .update(sourceChunks)
            .set({ content: "tampered active" })
            .where(eq(sourceChunks.id, g1Ids[0]!));
        }),
      /ACTIVE_CHUNK_IMMUTABLE/i,
    );

    await expectPgError(
      () =>
        db.transaction(async (tx) => {
          await setIndexingTxContext(tx, {
            op: "staging",
            leaseToken: lease2!.leaseToken,
            fencingToken: lease2!.fencingToken,
          });
          await tx.delete(sourceChunks).where(eq(sourceChunks.id, g1Ids[0]!));
        }),
      /ACTIVE_CHUNK_DELETE_FORBIDDEN/i,
    );

    // Expire lease2 in DB -> stale worker INSERT, UPDATE, and DELETE must ALL fail via clock_timestamp()
    await rawClient`
      UPDATE source_index_manifests
      SET indexing_lease_expires_at = clock_timestamp() - interval '2 seconds'
      WHERE id = ${lease2!.manifestId}::uuid
    `;

    await expectPgError(
      () =>
        stageSourceChunksBatch(db, {
          manifestId: lease2!.manifestId,
          subjectId,
          generation: lease2!.generation,
          leaseToken: lease2!.leaseToken,
          fencingToken: lease2!.fencingToken,
          embeddingIdentity: TEST_IDENTITY,
          items: [
            { chunk: makeAmendmentDraftChunk(amendmentId, curriculumVersionId, 1, "stale insert"), embedding: [0, 0, 0, 1] },
          ],
        }),
      /STALE_INDEXING_LEASE/i,
    );

    await expectPgError(
      () =>
        db.transaction(async (tx) => {
          await setIndexingTxContext(tx, {
            op: "staging",
            leaseToken: lease2!.leaseToken,
            fencingToken: lease2!.fencingToken,
          });
          await tx
            .update(sourceChunks)
            .set({ content: "stale update" })
            .where(eq(sourceChunks.id, g2ChunkId!));
        }),
      /STALE_INDEXING_LEASE/i,
    );

    await expectPgError(
      () =>
        db.transaction(async (tx) => {
          await setIndexingTxContext(tx, {
            op: "staging",
            leaseToken: lease2!.leaseToken,
            fencingToken: lease2!.fencingToken,
          });
          await tx.delete(sourceChunks).where(eq(sourceChunks.id, g2ChunkId!));
        }),
      /STALE_INDEXING_LEASE/i,
    );

    // Worker 3 claims gen 3 (fence 3); lease2 (fence 2) remains permanently rejected
    const lease3 = await claimManifestIndexingLease(db, {
      subjectId,
      leaseOwner: "worker-3",
      leaseMs: 10_000,
    });
    expect(lease3!.generation).toBe(3);
    expect(lease3!.fencingToken).toBe(3n);
    expect(lease3!.previousAbandonedAttempt).toEqual({ generation: 2, fencingToken: 2n });

    // Clean abandoned gen 2 without touching active gen 1
    const cleaned = await cleanupAbandonedStagingGeneration(db, {
      manifestId: lease3!.manifestId,
      abandonedGeneration: 2,
      abandonedFencingToken: 2n,
    });
    expect(cleaned).toBe(1);

    // Parent manifest ON DELETE CASCADE succeeds cleanly through deferred trigger
    await db.delete(sourceIndexManifests).where(eq(sourceIndexManifests.id, lease3!.manifestId));
    const remaining = await db
      .select({ id: sourceChunks.id })
      .from(sourceChunks)
      .where(eq(sourceChunks.subjectId, subjectId));
    expect(remaining).toHaveLength(0);
  });

  // =========================================================================
  // 4. Strengthened enforce_manifest_activation_fence() + ALL 4 GUC mutations
  // =========================================================================
  it("enforces all 4 activation aggregate invariants and fails closed on all 4 mid-TX GUC mutations", async () => {
    const { subjectId, curriculumVersionId, amendmentId } = await seedSubjectWithAmendment();

    // Activate gen 1 (2 chunks)
    const lease1 = await claimManifestIndexingLease(db, {
      subjectId,
      leaseOwner: "w1",
      leaseMs: 10_000,
    });
    await stageSourceChunksBatch(db, {
      manifestId: lease1!.manifestId,
      subjectId,
      generation: 1,
      leaseToken: lease1!.leaseToken,
      fencingToken: 1n,
      embeddingIdentity: TEST_IDENTITY,
      items: [
        { chunk: makeAmendmentDraftChunk(amendmentId, curriculumVersionId, 0, "g1-a"), embedding: [1, 0, 0, 0] },
        { chunk: makeAmendmentDraftChunk(amendmentId, curriculumVersionId, 1, "g1-b"), embedding: [0, 1, 0, 0] },
      ],
    });
    await activateStagedGeneration(db, {
      manifestId: lease1!.manifestId,
      generation: 1,
      leaseToken: lease1!.leaseToken,
      fencingToken: 1n,
      expectedChunkCount: 2,
      embeddingIdentity: TEST_IDENTITY,
    });

    // Claim gen 2 (fence 2) and stage 3 chunks
    const lease2 = await claimManifestIndexingLease(db, {
      subjectId,
      leaseOwner: "w2",
      leaseMs: 15_000,
    });
    const g2Ids = await stageSourceChunksBatch(db, {
      manifestId: lease2!.manifestId,
      subjectId,
      generation: 2,
      leaseToken: lease2!.leaseToken,
      fencingToken: 2n,
      embeddingIdentity: TEST_IDENTITY,
      items: [
        { chunk: makeAmendmentDraftChunk(amendmentId, curriculumVersionId, 0, "g2-0"), embedding: [0, 0, 1, 0] },
        { chunk: makeAmendmentDraftChunk(amendmentId, curriculumVersionId, 1, "g2-1"), embedding: [0, 0, 0, 1] },
        { chunk: makeAmendmentDraftChunk(amendmentId, curriculumVersionId, 2, "g2-2"), embedding: [0.5, 0.5, 0.5, 0.5] },
      ],
    });

    const assertGen1StillIntact = async () => {
      const [m] = await db
        .select()
        .from(sourceIndexManifests)
        .where(eq(sourceIndexManifests.id, lease2!.manifestId));
      expect(m?.activeGeneration).toBe(1);
      expect(m?.chunkCount).toBe(2);
      const activeRows = await db
        .select({ indexGeneration: sourceChunks.indexGeneration })
        .from(sourceChunks)
        .where(eq(sourceChunks.manifestId, lease2!.manifestId));
      const g1ActiveCount = activeRows.filter((r) => r.indexGeneration === 1).length;
      expect(g1ActiveCount).toBe(2);
    };

    // --- Aggregate Negative 1: Active chunk in target gen with wrong staging_fencing_token ---
    await rawClient.begin(async (tx) => {
      await tx.unsafe(`ALTER TABLE source_chunks DISABLE TRIGGER USER`);
      await tx`
        INSERT INTO source_chunks (
          manifest_id, index_generation, staging_fencing_token, is_active,
          subject_id, origin, source_kind, amendment_id, amendment_kind,
          pinned_curriculum_version_id, visibility, chunk_index, element_kind,
          location, content, content_sha256, embedding, embedding_provider,
          embedding_model, embedding_dimensions, is_mock
        ) VALUES (
          ${lease2!.manifestId}::uuid, 2, 99, true,
          ${subjectId}::uuid, 'instructor_defined', 'instructor_amendment',
          ${amendmentId}::uuid, 'example', ${curriculumVersionId}::uuid,
          'apprenant', 99, 'amendment', 'corrupt', 'corrupt wrong fence',
          ${sha("corrupt")}, '[1,0,0,0]'::vector, 'mock', 'mock-feature-hash-128-v1', 4, true
        )
      `;
      await tx.unsafe(`ALTER TABLE source_chunks ENABLE TRIGGER USER`);
    });
    await expectPgError(
      () =>
        activateStagedGeneration(db, {
          manifestId: lease2!.manifestId,
          generation: 2,
          leaseToken: lease2!.leaseToken,
          fencingToken: 2n,
          expectedChunkCount: 3,
          embeddingIdentity: TEST_IDENTITY,
        }),
      /MANIFEST_ACTIVATION_CHUNK_MISMATCH.*active_invalid=1/,
    );
    await rawClient.begin(async (tx) => {
      await tx.unsafe(`ALTER TABLE source_chunks DISABLE TRIGGER USER`);
      await tx`DELETE FROM source_chunks WHERE manifest_id = ${lease2!.manifestId}::uuid AND staging_fencing_token = 99`;
      await tx.unsafe(`ALTER TABLE source_chunks ENABLE TRIGGER USER`);
    });
    await assertGen1StillIntact();

    // --- Aggregate Negative 2: Old gen 1 still active ---
    await expectPgError(
      () =>
        db.transaction(async (tx) => {
          await setIndexingTxContext(tx, {
            op: "activation",
            leaseToken: lease2!.leaseToken,
            fencingToken: 2n,
          });
          await tx
            .update(sourceChunks)
            .set({ isActive: true })
            .where(
              and(
                eq(sourceChunks.manifestId, lease2!.manifestId),
                eq(sourceChunks.indexGeneration, 2),
              ),
            );
          await tx
            .update(sourceIndexManifests)
            .set({
              activeGeneration: 2,
              chunkCount: 3,
              leasedGeneration: null,
              indexingLeaseToken: null,
              indexingLeaseOwner: null,
              indexingLeaseExpiresAt: null,
              embeddingProvider: "mock",
              embeddingModel: "mock-feature-hash-128-v1",
              embeddingDimensions: 4,
              status: "indexed",
            })
            .where(eq(sourceIndexManifests.id, lease2!.manifestId));
        }),
      /MANIFEST_ACTIVATION_CHUNK_MISMATCH.*active_invalid=2/,
    );
    await assertGen1StillIntact();

    // --- Aggregate Negative 3: Inactive chunk remaining in target gen ---
    await expectPgError(
      () =>
        db.transaction(async (tx) => {
          await setIndexingTxContext(tx, {
            op: "activation",
            leaseToken: lease2!.leaseToken,
            fencingToken: 2n,
          });
          await tx
            .update(sourceChunks)
            .set({ isActive: false })
            .where(
              and(
                eq(sourceChunks.manifestId, lease2!.manifestId),
                eq(sourceChunks.indexGeneration, 1),
              ),
            );
          await tx.execute(sql`
            UPDATE source_chunks SET is_active = true
            WHERE id IN (${g2Ids[0]}::uuid, ${g2Ids[1]}::uuid)
          `);
          await tx
            .update(sourceIndexManifests)
            .set({
              activeGeneration: 2,
              chunkCount: 2,
              leasedGeneration: null,
              indexingLeaseToken: null,
              indexingLeaseOwner: null,
              indexingLeaseExpiresAt: null,
              embeddingProvider: "mock",
              embeddingModel: "mock-feature-hash-128-v1",
              embeddingDimensions: 4,
              status: "indexed",
            })
            .where(eq(sourceIndexManifests.id, lease2!.manifestId));
        }),
      /MANIFEST_ACTIVATION_CHUNK_MISMATCH.*inactive_target=1/,
    );
    await assertGen1StillIntact();

    // --- Aggregate Negative 4: chunk_count mismatch ---
    await expectPgError(
      () =>
        activateStagedGeneration(db, {
          manifestId: lease2!.manifestId,
          generation: 2,
          leaseToken: lease2!.leaseToken,
          fencingToken: 2n,
          expectedChunkCount: 2, // 3 active, claims 2
          embeddingIdentity: TEST_IDENTITY,
        }),
      /MANIFEST_ACTIVATION_CHUNK_MISMATCH.*active_exact=3, chunk_count=2/,
    );
    await assertGen1StillIntact();

    // --- Application invariant: setIndexingTxContext forbids double-call in same TX ---
    await expectPgError(
      () =>
        db.transaction(async (tx) => {
          await setIndexingTxContext(tx, {
            op: "activation",
            leaseToken: lease2!.leaseToken,
            fencingToken: 2n,
          });
          await setIndexingTxContext(tx, {
            op: "staging",
            leaseToken: lease2!.leaseToken,
            fencingToken: 2n,
          });
        }),
      /INDEXING_TX_CONTEXT_ALREADY_SET/,
    );

    // --- GUC Mutation Negative 1: activation -> staging before COMMIT ---
    await expectPgError(
      () =>
        activateStagedGeneration(db, {
          manifestId: lease2!.manifestId,
          generation: 2,
          leaseToken: lease2!.leaseToken,
          fencingToken: 2n,
          expectedChunkCount: 3,
          embeddingIdentity: TEST_IDENTITY,
          beforeCommitHook: async (tx) => {
            await tx.execute(sql`SELECT set_config('ipa.indexing_op', 'staging', true)`);
          },
        }),
      /STALE_INDEXING_LEASE_AT_COMMIT/,
    );
    await assertGen1StillIntact();

    // --- GUC Mutation Negative 2: activation -> reaper_cleanup before COMMIT ---
    await expectPgError(
      () =>
        activateStagedGeneration(db, {
          manifestId: lease2!.manifestId,
          generation: 2,
          leaseToken: lease2!.leaseToken,
          fencingToken: 2n,
          expectedChunkCount: 3,
          embeddingIdentity: TEST_IDENTITY,
          beforeCommitHook: async (tx) => {
            await tx.execute(sql`SELECT set_config('ipa.indexing_op', 'reaper_cleanup', true)`);
          },
        }),
      /INVALID_REAPER_CLEANUP_AT_COMMIT/,
    );
    await assertGen1StillIntact();

    // --- GUC Mutation Negative 3: mutate ipa.indexing_lease_token before COMMIT ---
    await expectPgError(
      () =>
        activateStagedGeneration(db, {
          manifestId: lease2!.manifestId,
          generation: 2,
          leaseToken: lease2!.leaseToken,
          fencingToken: 2n,
          expectedChunkCount: 3,
          embeddingIdentity: TEST_IDENTITY,
          beforeCommitHook: async (tx) => {
            await tx.execute(
              sql`SELECT set_config('ipa.indexing_lease_token', ${randomUUID()}, true)`,
            );
          },
        }),
      /STALE_INDEXING_LEASE_AT_COMMIT/,
    );
    await assertGen1StillIntact();

    // --- GUC Mutation Negative 4: mutate ipa.indexing_fencing_token before COMMIT ---
    await expectPgError(
      () =>
        activateStagedGeneration(db, {
          manifestId: lease2!.manifestId,
          generation: 2,
          leaseToken: lease2!.leaseToken,
          fencingToken: 2n,
          expectedChunkCount: 3,
          embeddingIdentity: TEST_IDENTITY,
          beforeCommitHook: async (tx) => {
            await tx.execute(sql`SELECT set_config('ipa.indexing_fencing_token', '999', true)`);
          },
        }),
      /STALE_INDEXING_LEASE_AT_COMMIT/,
    );
    await assertGen1StillIntact();

    // --- Positive atomic activation + purge succeeds with constant GUC ---
    const activated = await activateStagedGeneration(db, {
      manifestId: lease2!.manifestId,
      generation: 2,
      leaseToken: lease2!.leaseToken,
      fencingToken: 2n,
      expectedChunkCount: 3,
      embeddingIdentity: TEST_IDENTITY,
    });
    expect(activated).toEqual({ activeGeneration: 2, chunkCount: 3 });

    const finalChunks = await db
      .select({
        indexGeneration: sourceChunks.indexGeneration,
        isActive: sourceChunks.isActive,
      })
      .from(sourceChunks)
      .where(eq(sourceChunks.manifestId, lease2!.manifestId));
    expect(finalChunks).toHaveLength(3);
    expect(finalChunks.every((c) => c.indexGeneration === 2 && c.isActive)).toBe(true);
  });

  // =========================================================================
  // 5. Concurrent worker race, commit-time expiry, and idempotent reaper
  // =========================================================================
  it("handles concurrent claim races, commit-time expiry, failed-lease preservation, and idempotent reaping", async () => {
    const { subjectId, curriculumVersionId, amendmentId } = await seedSubjectWithAmendment();
    await ensureManifestForSubject(db, subjectId);

    // Concurrent claims: strictly 1 wins, others get null
    const claims = await Promise.all([
      claimManifestIndexingLease(db, { subjectId, leaseOwner: "race-1", leaseMs: 10_000 }),
      claimManifestIndexingLease(db, { subjectId, leaseOwner: "race-2", leaseMs: 10_000 }),
      claimManifestIndexingLease(db, { subjectId, leaseOwner: "race-3", leaseMs: 10_000 }),
    ]);
    const winners = claims.filter((c) => c !== null);
    expect(winners).toHaveLength(1);
    const lease1 = winners[0]!;

    // Stage & activate gen 1
    await stageSourceChunksBatch(db, {
      manifestId: lease1.manifestId,
      subjectId,
      generation: lease1.generation,
      leaseToken: lease1.leaseToken,
      fencingToken: lease1.fencingToken,
      embeddingIdentity: TEST_IDENTITY,
      items: [
        { chunk: makeAmendmentDraftChunk(amendmentId, curriculumVersionId, 0, "gen1-keep"), embedding: [1, 0, 0, 0] },
      ],
    });
    await activateStagedGeneration(db, {
      manifestId: lease1.manifestId,
      generation: lease1.generation,
      leaseToken: lease1.leaseToken,
      fencingToken: lease1.fencingToken,
      expectedChunkCount: 1,
      embeddingIdentity: TEST_IDENTITY,
    });

    // Claim gen 2, stage chunk, then expire mid-transaction before COMMIT -> deferred trigger aborts!
    const lease2 = await claimManifestIndexingLease(db, {
      subjectId,
      leaseOwner: "short-lease",
      leaseMs: 1_000,
    });
    expect(lease2!.generation).toBe(2);
    await expectPgError(
      () =>
        db.transaction(async (tx) => {
          await setIndexingTxContext(tx, {
            op: "staging",
            leaseToken: lease2!.leaseToken,
            fencingToken: lease2!.fencingToken,
          });
          await tx.execute(sql`
            INSERT INTO source_chunks (
              manifest_id, index_generation, staging_fencing_token, is_active,
              subject_id, origin, source_kind, amendment_id, amendment_kind,
              pinned_curriculum_version_id, visibility, chunk_index, element_kind,
              location, content, content_sha256, embedding, embedding_provider,
              embedding_model, embedding_dimensions, is_mock
            ) VALUES (
              ${lease2!.manifestId}::uuid, 2, ${lease2!.fencingToken.toString()}::bigint, false,
              ${subjectId}::uuid, 'instructor_defined', 'instructor_amendment',
              ${amendmentId}::uuid, 'example', ${curriculumVersionId}::uuid,
              'apprenant', 0, 'amendment', 'loc', 'commit-expiry-test',
              ${sha("commit-expiry-test")}, '[0,1,0,0]'::vector, 'mock', 'mock-feature-hash-128-v1', 4, true
            )
          `);
          // Sleep past the 1s lease BEFORE commit so BEFORE trigger passed but DEFERRED trigger catches expiry!
          await new Promise((r) => setTimeout(r, 1250));
        }),
      /STALE_INDEXING_LEASE_AT_COMMIT/,
    );

    // Now stage under a fresh lease3, abandon it (expire it), and run reapOrphanedManifestLeases twice (idempotency)
    const lease3 = await claimManifestIndexingLease(db, {
      subjectId,
      leaseOwner: "abandoned-worker",
      leaseMs: 10_000,
    });
    expect(lease3!.generation).toBe(3);
    await stageSourceChunksBatch(db, {
      manifestId: lease3!.manifestId,
      subjectId,
      generation: lease3!.generation,
      leaseToken: lease3!.leaseToken,
      fencingToken: lease3!.fencingToken,
      embeddingIdentity: TEST_IDENTITY,
      items: [
        { chunk: makeAmendmentDraftChunk(amendmentId, curriculumVersionId, 0, "abandoned-g3"), embedding: [0, 0, 1, 0] },
      ],
    });
    await rawClient`
      UPDATE source_index_manifests
      SET indexing_lease_expires_at = clock_timestamp() - interval '5 seconds'
      WHERE id = ${lease3!.manifestId}::uuid
    `;

    const reap1 = await reapOrphanedManifestLeases(db);
    expect(reap1.reapedManifests).toBeGreaterThanOrEqual(1);
    expect(reap1.deletedStagingChunks).toBeGreaterThanOrEqual(1);

    // Second sweep is cleanly idempotent
    const reap2 = await reapOrphanedManifestLeases(db);
    expect(reap2.reapedManifests).toBe(0);
    expect(reap2.deletedStagingChunks).toBe(0);

    // Active gen 1 survived reaping completely intact; fencing token advanced monotonically
    const [mAfter] = await db
      .select()
      .from(sourceIndexManifests)
      .where(eq(sourceIndexManifests.id, lease3!.manifestId));
    expect(mAfter?.activeGeneration).toBe(1);
    expect(mAfter?.status).toBe("indexed");
    expect(mAfter!.activeFencingToken > lease3!.fencingToken).toBe(true);

    // Failed lease release also preserves active gen 1 and removes only failed staging rows
    const lease4 = await claimManifestIndexingLease(db, {
      subjectId,
      leaseOwner: "failing-worker",
      leaseMs: 10_000,
    });
    await stageSourceChunksBatch(db, {
      manifestId: lease4!.manifestId,
      subjectId,
      generation: lease4!.generation,
      leaseToken: lease4!.leaseToken,
      fencingToken: lease4!.fencingToken,
      embeddingIdentity: TEST_IDENTITY,
      items: [
        { chunk: makeAmendmentDraftChunk(amendmentId, curriculumVersionId, 0, "failed-g4"), embedding: [0, 0, 0, 1] },
      ],
    });
    const released = await releaseFailedManifestLease(db, {
      manifestId: lease4!.manifestId,
      leaseToken: lease4!.leaseToken,
      fencingToken: lease4!.fencingToken,
      generation: lease4!.generation,
      errorMessage: "SIMULATED_EMBED_CRASH",
    });
    expect(released).toBe(true);

    const surviving = await db
      .select({ indexGeneration: sourceChunks.indexGeneration, isActive: sourceChunks.isActive })
      .from(sourceChunks)
      .where(eq(sourceChunks.manifestId, lease4!.manifestId));
    expect(surviving).toEqual([{ indexGeneration: 1, isActive: true }]);
  });
});
