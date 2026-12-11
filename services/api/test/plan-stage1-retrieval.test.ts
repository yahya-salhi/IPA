import { createHash, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  templatePlanningBaselineSchema,
  type CurriculumProposal,
  type EmbeddingIdentity,
  type EngineEmbedResponse,
  type EngineHealthSnapshot,
  type NdjsonStreamFrame,
  type NdjsonStreamFrameV11,
  type SourceCategory,
} from "@ipa/contracts";
import type { Db } from "../src/db/client.js";
import {
  aiRunCheckpoints,
  aiRunSources,
  sourceIndexManifests,
} from "../src/db/schema.js";
import type { DraftSourceChunk } from "../src/domain/chunker.js";
import { AppError } from "../src/http/errors.js";
import type {
  AiEngineClient,
  EngineExecuteWorkflowInput,
  EnginePlanWorkflowInput,
} from "../src/ports/ai-engine-client.js";
import {
  queryFormateurEnrichmentCandidates,
  queryFormateurRetrievalCandidates,
} from "../src/repositories/formateur-retrieval-repository.js";
import {
  activateStagedGeneration,
  claimManifestIndexingLease,
  stageSourceChunksBatch,
} from "../src/repositories/source-index-repository.js";
import {
  STAGE1_COMBINED_RETRIEVAL_CEILING,
  STAGE1_RETRIEVAL_BUCKET_CAPS,
  assemblePlanStage1Context,
  buildTemplatePlanningBaseline,
} from "../src/services/planning-baseline-loader.js";
import { createFourRoleTestDbs, createTestUser, type FourRoleTestDbs } from "./fixtures.js";

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

const DEFAULT_IDENTITY: EmbeddingIdentity = {
  provider: "mock",
  model: "mock-plan-stage1-128-v1",
  modelDigest: null,
  dimensions: 128,
  isMock: true,
};

function makeVector(seed: number, dims = 128): number[] {
  const vec = new Array<number>(dims).fill(0);
  vec[0] = 0.9;
  vec[(seed % (dims - 1)) + 1] = 0.1;
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => Math.round((v / norm) * 1_000_000) / 1_000_000);
}

function makeOrthogonalVector(dims = 128): number[] {
  const vec = new Array<number>(dims).fill(0);
  vec[dims - 1] = 1;
  return vec;
}

function createFakeAiEngineClient(options?: {
  identity?: EmbeddingIdentity;
  vectorForText?: (text: string, index: number) => number[];
}): {
  client: AiEngineClient;
  embedCalls: Array<readonly string[]>;
} {
  const identity = options?.identity ?? DEFAULT_IDENTITY;
  const embedCalls: Array<readonly string[]> = [];

  const client: AiEngineClient = {
    async getHealth(): Promise<EngineHealthSnapshot> {
      return {
        reachable: true,
        aiEngineEnabled: true,
        providerHealth: {
          status: "healthy",
          provider: identity.provider,
          model: identity.model,
          isMock: identity.isMock,
          runtimeVersion: "mock-1.0",
          detail: "OK",
        },
      };
    },
    async embedTexts(texts: readonly string[]): Promise<EngineEmbedResponse> {
      embedCalls.push([...texts]);
      return {
        provider: identity.provider,
        model: identity.model,
        model_digest: identity.modelDigest,
        dimensions: identity.dimensions,
        is_mock: identity.isMock,
        vectors: texts.map((text, idx) =>
          options?.vectorForText
            ? options.vectorForText(text, idx)
            : makeVector(idx + 1, identity.dimensions),
        ),
      };
    },
    async *executeWorkflow(_input: EngineExecuteWorkflowInput): AsyncIterable<NdjsonStreamFrame> {
      // Unused in Stage 1 tests.
    },
    async *executePlanWorkflow(
      _input: EnginePlanWorkflowInput,
    ): AsyncIterable<NdjsonStreamFrameV11> {
      // Unused in Stage 1 tests.
    },
  };

  return { client, embedCalls };
}

interface SeededPlanFixture {
  subjectId: string;
  cv1Id: string;
  cv2Id: string;
  mod1Id: string;
  mod2Id: string;
  otherModId: string;
  seq1Id: string;
  seq2Id: string;
  otherSeqId: string;
  seance1Id: string;
  templateId: string;
  otherTemplateId: string;
  docIds: Partial<Record<SourceCategory, string>>;
  docVersionIds: Partial<Record<SourceCategory, string>>;
  pinnedModuleAmendmentId: string;
  pinnedSeanceAmendmentId: string;
  compatSequenceAmendmentId: string;
  compatId: string;
  unrelatedSeqAmendmentId: string;
  otherTemplateAmendmentId: string;
  unindexedAmendmentId: string;
  revokedCompatAmendmentId: string;
  supersededAmendmentId: string;
  draftAmendmentId: string;
  manifestId: string;
  activeGeneration: number;
}

describe("Ticket 08 — Slice 4A.2 (Decision D3): Stage 1 Enrichment Repository, Planning Baseline Loader & 4-Pass Role-Partitioned Retrieval (PG17 ipa_worker & ipa_api)", () => {
  let dbs: FourRoleTestDbs;
  let formateurId: string;
  let otherFormateurId: string;

  beforeAll(async () => {
    dbs = createFourRoleTestDbs();
    const u1 = await createTestUser(dbs.ownerDb, {
      name: "Formateur Stage1 D3",
      username: `formateur_d3_${randomUUID().slice(0, 8)}`,
      password: "Password123456!",
      role: "formateur",
    });
    const u2 = await createTestUser(dbs.ownerDb, {
      name: "Other Formateur Stage1 D3",
      username: `other_d3_${randomUUID().slice(0, 8)}`,
      password: "Password123456!",
      role: "formateur",
    });
    formateurId = u1.sub;
    otherFormateurId = u2.sub;
  });

  afterAll(async () => {
    await dbs.close();
  });

  async function seedOfficialDoc(
    subjectId: string,
    cvId: string,
    category: SourceCategory,
  ): Promise<{ docId: string; docVersionId: string }> {
    const docId = randomUUID();
    const docVersionId = randomUUID();
    const hash = sha256(`${subjectId}:${category}:${docVersionId}`);

    await dbs.ownerClient`
      INSERT INTO public.source_documents (
        id, subject_id, category, title, original_filename, mime_type, size_bytes, sha256,
        visibility, uploaded_by, current_version_id
      ) VALUES (
        ${docId}::uuid, ${subjectId}::uuid, ${category}, ${`Doc ${category}`},
        ${`${category}.pdf`}, 'application/pdf', 2048, ${hash},
        'formateur', ${formateurId}::uuid, NULL
      )
    `;

    await dbs.ownerClient`
      INSERT INTO public.source_document_versions (
        id, document_id, version_number, storage_key, original_filename, mime_type,
        size_bytes, sha256, uploaded_by, parser_version, page_count, extraction_status, extracted_at
      ) VALUES (
        ${docVersionId}::uuid, ${docId}::uuid, 1, ${`storage/${docVersionId}.pdf`},
        ${`${category}.pdf`}, 'application/pdf', 2048, ${hash},
        ${formateurId}::uuid, 'pdfplumber-1.0', 5, 'extracted', now()
      )
    `;

    await dbs.ownerClient`
      UPDATE public.source_documents
      SET current_version_id = ${docVersionId}::uuid
      WHERE id = ${docId}::uuid
    `;

    await dbs.ownerClient`
      INSERT INTO public.curriculum_version_sources (curriculum_version_id, source_document_version_id)
      VALUES (${cvId}::uuid, ${docVersionId}::uuid)
    `;

    return { docId, docVersionId };
  }

  async function createApprovedAmendment(input: {
    subjectId: string;
    pinnedCvId: string;
    title: string;
    content: string;
    affectedSessions: unknown[];
    kind?: string;
    visibility?: string;
    lifecycle?: "draft" | "approved";
  }): Promise<string> {
    const id = randomUUID();
    await dbs.ownerClient`
      INSERT INTO public.instructor_amendments (
        id, subject_id, version_number, pinned_curriculum_version_id, kind, visibility,
        title, content, reason, affected_sessions, lifecycle_status, author_id
      ) VALUES (
        ${id}::uuid, ${input.subjectId}::uuid, 1, ${input.pinnedCvId}::uuid,
        ${input.kind ?? "addition"}, ${input.visibility ?? "formateur"},
        ${input.title}, ${input.content}, 'Adaptation pédagogique terrain',
        ${JSON.stringify(input.affectedSessions)}::jsonb,
        'draft', ${formateurId}::uuid
      )
    `;
    if ((input.lifecycle ?? "approved") === "approved") {
      await dbs.ownerClient`
        UPDATE public.instructor_amendments SET lifecycle_status = 'in_review' WHERE id = ${id}::uuid
      `;
      await dbs.ownerClient`
        UPDATE public.instructor_amendments
        SET lifecycle_status = 'approved', reviewed_by = ${formateurId}::uuid, reviewed_at = now()
        WHERE id = ${id}::uuid
      `;
    }
    return id;
  }

  async function indexSubjectChunks(input: {
    subjectId: string;
    identity?: EmbeddingIdentity;
    chunks: Array<{ chunk: DraftSourceChunk; embedding: readonly number[] }>;
  }): Promise<{ manifestId: string; activeGeneration: number }> {
    const identity = input.identity ?? DEFAULT_IDENTITY;
    const lease = await claimManifestIndexingLease(dbs.workerDb, {
      subjectId: input.subjectId,
      leaseOwner: "test-stage1-indexer",
      leaseMs: 60_000,
    });
    if (!lease) {
      throw new Error("Failed to claim manifest lease in test fixture");
    }

    if (input.chunks.length > 0) {
      await stageSourceChunksBatch(dbs.workerDb, {
        manifestId: lease.manifestId,
        subjectId: input.subjectId,
        generation: lease.generation,
        leaseToken: lease.leaseToken,
        fencingToken: lease.fencingToken,
        embeddingIdentity: identity,
        items: input.chunks,
      });
    }

    await activateStagedGeneration(dbs.workerDb, {
      manifestId: lease.manifestId,
      generation: lease.generation,
      leaseToken: lease.leaseToken,
      fencingToken: lease.fencingToken,
      expectedChunkCount: input.chunks.length,
      embeddingIdentity: identity,
    });
    return { manifestId: lease.manifestId, activeGeneration: lease.generation };
  }

  async function seedFullStage1Fixture(options?: {
    officialCategories?: SourceCategory[];
    chunksPerCategory?: Partial<Record<SourceCategory, number>>;
    enrichmentChunksPerAmendment?: number;
    includeStructuredBaseline?: boolean;
    includeSourceLinks?: boolean;
    skipIndexing?: boolean;
    embeddingIdentity?: EmbeddingIdentity;
  }): Promise<SeededPlanFixture> {
    const categories: SourceCategory[] = options?.officialCategories ?? [
      "pdm",
      "guide_pedagogique",
      "guide_evaluation",
    ];
    const includeStructuredBaseline = options?.includeStructuredBaseline ?? true;
    const includeSourceLinks = options?.includeSourceLinks ?? true;
    const identity = options?.embeddingIdentity ?? DEFAULT_IDENTITY;

    const subjectId = randomUUID();
    const cv1Id = randomUUID();
    const cv2Id = randomUUID();
    const mod1Id = randomUUID();
    const mod2Id = randomUUID();
    const otherModId = randomUUID();
    const seq1Id = randomUUID();
    const seq2Id = randomUUID();
    const otherSeqId = randomUUID();
    const seance1Id = randomUUID();
    const templateId = randomUUID();
    const otherTemplateId = randomUUID();

    await dbs.ownerClient`
      INSERT INTO public.subjects (id, code, name, module_number, target_audience, planned_hours, created_by)
      VALUES (
        ${subjectId}::uuid, ${`S1D3_${randomUUID().slice(0, 6)}`},
        'Réseaux informatiques', 'M01', 'Techniciens spécialisés', 90, ${formateurId}::uuid
      )
    `;

    // v1 approved -> create compat amendments -> supersede v1
    await dbs.ownerClient`
      INSERT INTO public.curriculum_versions (id, subject_id, version_number, status, source_set_hash)
      VALUES (${cv1Id}::uuid, ${subjectId}::uuid, 1, 'draft', ${sha256(cv1Id)})
    `;
    await dbs.ownerClient`
      INSERT INTO public.modules (id, curriculum_version_id, module_number, normalized_module_number, code, title, planned_hours, sort_order)
      VALUES (${mod1Id}::uuid, ${cv1Id}::uuid, 'M01', 'M1', 'M01', 'Routage IP v1', 60, 0)
    `;
    await dbs.ownerClient`
      INSERT INTO public.sequences (id, module_id, code, title, planned_hours, sort_order)
      VALUES (${seq1Id}::uuid, ${mod1Id}::uuid, 'SEQ1', 'Adressage IPv4 v1', 30, 0)
    `;
    await dbs.ownerClient`
      UPDATE public.curriculum_versions SET status = 'approved', approved_by = ${formateurId}::uuid, approved_at = now()
      WHERE id = ${cv1Id}::uuid
    `;

    const compatSequenceAmendmentId = await createApprovedAmendment({
      subjectId,
      pinnedCvId: cv1Id,
      title: "Enrichissement compatible SEQ1",
      content: "Adaptation pratique sur sous-réseaux M01 SEQ1 avec simulateur Packet Tracer.",
      affectedSessions: [
        {
          scopeType: "sequence",
          moduleCode: "M01",
          normalizedModuleNumber: "M1",
          sequenceCode: "SEQ1",
          label: "M01 — SEQ1",
        },
      ],
    });

    const revokedCompatAmendmentId = await createApprovedAmendment({
      subjectId,
      pinnedCvId: cv1Id,
      title: "Enrichissement compatibilité révoquée",
      content: "Ancienne note de travaux pratiques révoquée pour v2.",
      affectedSessions: [
        {
          scopeType: "module",
          moduleCode: "M01",
          normalizedModuleNumber: "M1",
          label: "M01",
        },
      ],
    });

    await dbs.ownerClient`
      UPDATE public.curriculum_versions SET status = 'superseded' WHERE id = ${cv1Id}::uuid
    `;

    // v2 draft -> attach docs, proposal, normalized rows -> approve v2
    await dbs.ownerClient`
      INSERT INTO public.curriculum_versions (id, subject_id, version_number, status, source_set_hash)
      VALUES (${cv2Id}::uuid, ${subjectId}::uuid, 2, 'draft', ${sha256(cv2Id)})
    `;

    const docIds: Partial<Record<SourceCategory, string>> = {};
    const docVersionIds: Partial<Record<SourceCategory, string>> = {};
    for (const cat of categories) {
      const seeded = await seedOfficialDoc(subjectId, cv2Id, cat);
      docIds[cat] = seeded.docId;
      docVersionIds[cat] = seeded.docVersionId;
    }

    const pdmRef = docIds.pdm && docVersionIds.pdm
      ? [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "p. 12" }]
      : [];
    const geRef = docIds.guide_evaluation && docVersionIds.guide_evaluation
      ? [
          {
            documentId: docIds.guide_evaluation,
            documentVersionId: docVersionIds.guide_evaluation,
            location: "p. 4",
          },
        ]
      : pdmRef;

    const proposal: CurriculumProposal = includeStructuredBaseline
      ? {
          subjectId,
          targetModuleNumber: "M1",
          modules: [
            {
              moduleNumber: { value: "M01", references: pdmRef },
              normalizedModuleNumber: "M1",
              code: { value: "M01", references: pdmRef },
              title: { value: "Routage et adressage IP", references: pdmRef },
              plannedHours: { value: 60, references: pdmRef },
              objectives: [
                {
                  value: "Maîtriser les principes d'architecture réseau IPv4",
                  references: pdmRef,
                },
              ],
              competencyCodes: [{ value: "C1", references: pdmRef }],
              evaluationCriteriaCodes: [{ value: "CE1", references: geRef }],
              sourceCoverage: categories,
              occurrenceIds: [],
            },
            {
              moduleNumber: { value: "M02", references: pdmRef },
              normalizedModuleNumber: "M2",
              code: { value: "M02", references: pdmRef },
              title: { value: "Commutation VLAN", references: pdmRef },
              plannedHours: { value: 30, references: pdmRef },
              objectives: [
                {
                  value: "Configurer des VLANs sur un commutateur administrable",
                  references: pdmRef,
                },
              ],
              competencyCodes: [{ value: "C99", references: pdmRef }],
              evaluationCriteriaCodes: [{ value: "CE99", references: geRef }],
              sourceCoverage: categories,
              occurrenceIds: [],
            },
          ],
          sequences: [
            {
              code: { value: "SEQ1", references: pdmRef },
              moduleCode: { value: "M01", references: pdmRef },
              title: { value: "Adressage IPv4 et masques", references: pdmRef },
              plannedHours: { value: 30, references: pdmRef },
              objectives: [
                {
                  value: "Calculer des sous-réseaux IPv4 avec masque CIDR",
                  references: pdmRef,
                },
              ],
              competencyCodes: [{ value: "C1", references: pdmRef }],
              seances: [
                {
                  title: { value: "Découpage en sous-réseaux", references: pdmRef },
                  plannedMinutes: { value: 120, references: pdmRef },
                },
              ],
            },
            {
              code: { value: "SEQ2", references: pdmRef },
              moduleCode: { value: "M01", references: pdmRef },
              title: { value: "Routage statique", references: pdmRef },
              plannedHours: { value: 30, references: pdmRef },
              objectives: [
                {
                  value: "Configurer une table de routage statique",
                  references: pdmRef,
                },
              ],
              competencyCodes: [{ value: "C2", references: pdmRef }],
              seances: [],
            },
          ],
          competencies: [
            {
              code: { value: "C1", references: pdmRef },
              description: { value: "Concevoir un plan d'adressage IPv4", references: pdmRef },
              origin: "official",
              moduleNumber: "M01",
            },
            {
              code: { value: "C2", references: pdmRef },
              description: { value: "Configurer le routage statique", references: pdmRef },
              origin: "official",
              moduleNumber: "M01",
            },
            {
              code: { value: "C99", references: pdmRef },
              description: { value: "Compétence module M02 uniquement", references: pdmRef },
              origin: "official",
              moduleNumber: "M02",
            },
            {
              code: { value: "C_VERSION", references: pdmRef },
              description: { value: "Compétence transversale officielle de version", references: pdmRef },
              origin: "official",
            },
            {
              code: { value: "C_INSTRUCTOR", references: [] },
              description: { value: "Compétence définie par le formateur", references: [] },
              origin: "instructor_defined",
              moduleNumber: "M01",
            },
          ],
          evaluationCriteria: [
            {
              code: { value: "CE1", references: geRef },
              description: { value: "Plan d'adressage sans chevauchement", references: geRef },
              moduleNumber: "M01",
            },
            {
              code: { value: "CE99", references: geRef },
              description: { value: "Critère module M02 uniquement", references: geRef },
              moduleNumber: "M02",
            },
          ],
          conflicts: [],
          unmappedLocations: [],
          moduleOccurrences: [],
          unassignedOccurrences: [],
          approvedTotalsHours: { value: 90, references: pdmRef },
        }
      : {
          subjectId,
          modules: [],
          sequences: [],
          competencies: [],
          evaluationCriteria: [],
          conflicts: [],
          unmappedLocations: [],
          moduleOccurrences: [],
          unassignedOccurrences: [],
        };

    await dbs.ownerClient`
      UPDATE public.curriculum_versions
      SET proposal_json = ${JSON.stringify(proposal)}::jsonb
      WHERE id = ${cv2Id}::uuid
    `;

    await dbs.ownerClient`
      INSERT INTO public.modules (id, curriculum_version_id, module_number, normalized_module_number, code, title, planned_hours, sort_order)
      VALUES
        (${mod2Id}::uuid, ${cv2Id}::uuid, 'M01', 'M1', 'M01', 'Routage et adressage IP', 60, 0),
        (${otherModId}::uuid, ${cv2Id}::uuid, 'M02', 'M2', 'M02', 'Commutation VLAN', 30, 1)
    `;
    await dbs.ownerClient`
      INSERT INTO public.sequences (id, module_id, code, title, planned_hours, sort_order)
      VALUES
        (${seq2Id}::uuid, ${mod2Id}::uuid, 'SEQ1', 'Adressage IPv4 et masques', 30, 0),
        (${otherSeqId}::uuid, ${mod2Id}::uuid, 'SEQ2', 'Routage statique', 30, 1)
    `;
    await dbs.ownerClient`
      INSERT INTO public.seances (id, sequence_id, title, planned_minutes, sort_order)
      VALUES (${seance1Id}::uuid, ${seq2Id}::uuid, 'Découpage en sous-réseaux', 120, 0)
    `;

    if (includeStructuredBaseline) {
      await dbs.ownerClient`
        INSERT INTO public.competencies (curriculum_version_id, subject_id, code, description, origin)
        VALUES
          (${cv2Id}::uuid, ${subjectId}::uuid, 'C1', 'Concevoir un plan d''adressage IPv4', 'official'),
          (${cv2Id}::uuid, ${subjectId}::uuid, 'C2', 'Configurer le routage statique', 'official'),
          (${cv2Id}::uuid, ${subjectId}::uuid, 'C99', 'Compétence module M02 uniquement', 'official'),
          (${cv2Id}::uuid, ${subjectId}::uuid, 'C_VERSION', 'Compétence transversale officielle de version', 'official'),
          (${cv2Id}::uuid, ${subjectId}::uuid, 'C_INSTRUCTOR', 'Compétence définie par le formateur', 'instructor_defined')
      `;
      await dbs.ownerClient`
        INSERT INTO public.evaluation_criteria (curriculum_version_id, code, description)
        VALUES
          (${cv2Id}::uuid, 'CE1', 'Plan d''adressage sans chevauchement'),
          (${cv2Id}::uuid, 'CE99', 'Critère module M02 uniquement')
      `;
    }

    const linkDocVersionId =
      docVersionIds.pdm ?? docVersionIds.guide_pedagogique ?? docVersionIds.guide_evaluation;
    if (includeSourceLinks && linkDocVersionId) {
      await dbs.ownerClient`
        INSERT INTO public.curriculum_source_links (curriculum_version_id, field_path, document_version_id, location)
        VALUES
          (${cv2Id}::uuid, 'modules[0].code', ${linkDocVersionId}::uuid, 'p. 12'),
          (${cv2Id}::uuid, 'modules[0].objectives[0]', ${linkDocVersionId}::uuid, 'p. 12'),
          (${cv2Id}::uuid, 'sequences[0].code', ${linkDocVersionId}::uuid, 'p. 13'),
          (${cv2Id}::uuid, 'sequences[0].objectives[0]', ${linkDocVersionId}::uuid, 'p. 13'),
          (${cv2Id}::uuid, 'sequences[0].seances[0].plannedMinutes', ${linkDocVersionId}::uuid, 'p. 14')
      `;
    }

    await dbs.ownerClient`
      UPDATE public.curriculum_versions
      SET status = 'approved', approved_by = ${formateurId}::uuid, approved_at = now()
      WHERE id = ${cv2Id}::uuid
    `;

    // Session templates on v2
    await dbs.apiClient`
      INSERT INTO public.session_templates (
        id, subject_id, curriculum_version_id, sequence_id, source_seance_id,
        code, title, description, planned_minutes, delivery_type, created_by
      ) VALUES
        (
          ${templateId}::uuid, ${subjectId}::uuid, ${cv2Id}::uuid, ${seq2Id}::uuid, ${seance1Id}::uuid,
          'S01', 'Atelier sous-réseaux IPv4', 'Mise en pratique CIDR', 120, 'mixed', ${formateurId}::uuid
        ),
        (
          ${otherTemplateId}::uuid, ${subjectId}::uuid, ${cv2Id}::uuid, ${seq2Id}::uuid, NULL,
          'S02', 'Autre séance SEQ1', 'Template distinct', 90, 'theoretical', ${formateurId}::uuid
        )
    `;

    // Active compatibility binding for compatSequenceAmendmentId on v2
    const compatId = randomUUID();
    await dbs.ownerClient`
      INSERT INTO public.amendment_version_compatibilities (
        id, subject_id, amendment_id, curriculum_version_id, confirmed_by, confirmed_at
      ) VALUES (
        ${compatId}::uuid, ${subjectId}::uuid, ${compatSequenceAmendmentId}::uuid, ${cv2Id}::uuid,
        ${formateurId}::uuid, now()
      )
    `;

    // Revoked compatibility binding for revokedCompatAmendmentId on v2 (insert active, then revoke per Migration 0009 trigger)
    const revokedCompatId = randomUUID();
    await dbs.ownerClient`
      INSERT INTO public.amendment_version_compatibilities (
        id, subject_id, amendment_id, curriculum_version_id, confirmed_by, confirmed_at
      ) VALUES (
        ${revokedCompatId}::uuid, ${subjectId}::uuid, ${revokedCompatAmendmentId}::uuid, ${cv2Id}::uuid,
        ${formateurId}::uuid, now()
      )
    `;
    await dbs.ownerClient`
      UPDATE public.amendment_version_compatibilities
      SET revoked_by = ${formateurId}::uuid, revoked_at = now(), revocation_reason = 'Obsolète'
      WHERE id = ${revokedCompatId}::uuid
    `;

    // Pinned approved amendments on v2
    const pinnedModuleAmendmentId = await createApprovedAmendment({
      subjectId,
      pinnedCvId: cv2Id,
      title: "Enrichissement module M01",
      content: "Rappel local de laboratoire réseau pour le module M01 adressage IPv4.",
      affectedSessions: [
        {
          scopeType: "module",
          moduleCode: "M01",
          normalizedModuleNumber: "M1",
          label: "M01",
        },
      ],
    });

    const pinnedSeanceAmendmentId = await createApprovedAmendment({
      subjectId,
      pinnedCvId: cv2Id,
      title: "Enrichissement séance Découpage",
      content: "Exercice complémentaire de découpage en sous-réseaux CIDR sur 3 routeurs.",
      affectedSessions: [
        {
          scopeType: "seance",
          moduleCode: "M01",
          normalizedModuleNumber: "M1",
          sequenceCode: "SEQ1",
          seanceTitle: "Découpage en sous-réseaux",
          label: "M01 — SEQ1 — Découpage en sous-réseaux",
        },
      ],
    });

    const unrelatedSeqAmendmentId = await createApprovedAmendment({
      subjectId,
      pinnedCvId: cv2Id,
      title: "Enrichissement hors périmètre SEQ2",
      content: "Note exclusivement dédiée au routage statique SEQ2 (hors séance SEQ1).",
      affectedSessions: [
        {
          scopeType: "sequence",
          moduleCode: "M01",
          normalizedModuleNumber: "M1",
          sequenceCode: "SEQ2",
          label: "M01 — SEQ2",
        },
      ],
    });

    const otherTemplateAmendmentId = await createApprovedAmendment({
      subjectId,
      pinnedCvId: cv2Id,
      title: "Enrichissement spécifique autre template S02",
      content: "Adaptation ciblée uniquement sur S02.",
      affectedSessions: [
        {
          scopeType: "sequence",
          moduleCode: "M01",
          normalizedModuleNumber: "M1",
          sequenceCode: "SEQ1",
          sessionTemplateId: otherTemplateId,
          label: "Template S02 uniquement",
        },
      ],
    });

    const unindexedAmendmentId = await createApprovedAmendment({
      subjectId,
      pinnedCvId: cv2Id,
      title: "Enrichissement non encore indexé",
      content: "Nouvelle étude de cas approuvée mais pas encore présente dans source_chunks.",
      affectedSessions: [
        {
          scopeType: "sequence",
          moduleCode: "M01",
          normalizedModuleNumber: "M1",
          sequenceCode: "SEQ1",
          sessionTemplateId: templateId,
          label: "Template S01",
        },
      ],
    });

    // Superseded amendment (v1 approved superseded by v2 approved on unrelated seq2)
    const supersededGroupId = randomUUID();
    const supersededAmendmentId = randomUUID();
    const supersedingV2Id = randomUUID();
    await dbs.ownerClient`
      INSERT INTO public.instructor_amendments (
        id, subject_id, amendment_group_id, version_number, pinned_curriculum_version_id, kind, visibility,
        title, content, reason, affected_sessions, lifecycle_status, author_id
      ) VALUES (
        ${supersededAmendmentId}::uuid, ${subjectId}::uuid, ${supersededGroupId}::uuid, 1, ${cv2Id}::uuid,
        'example', 'formateur', 'Amendement remplacé', 'Contenu remplacé M01', 'Ancien exemple',
        '[{"scopeType":"module","moduleCode":"M01","normalizedModuleNumber":"M1","label":"M01"}]'::jsonb,
        'draft', ${formateurId}::uuid
      )
    `;
    await dbs.ownerClient`UPDATE public.instructor_amendments SET lifecycle_status = 'in_review' WHERE id = ${supersededAmendmentId}::uuid`;
    await dbs.ownerClient`UPDATE public.instructor_amendments SET lifecycle_status = 'approved', reviewed_by = ${formateurId}::uuid, reviewed_at = now() WHERE id = ${supersededAmendmentId}::uuid`;

    await dbs.ownerClient`
      INSERT INTO public.instructor_amendments (
        id, subject_id, amendment_group_id, version_number, pinned_curriculum_version_id, kind, visibility,
        title, content, reason, affected_sessions, lifecycle_status, author_id
      ) VALUES (
        ${supersedingV2Id}::uuid, ${subjectId}::uuid, ${supersededGroupId}::uuid, 2, ${cv2Id}::uuid,
        'example', 'formateur', 'Amendement v2 sur M02', 'Contenu v2 déplacé sur M02', 'Mise à jour',
        '[{"scopeType":"module","moduleCode":"M02","normalizedModuleNumber":"M2","label":"M02"}]'::jsonb,
        'draft', ${formateurId}::uuid
      )
    `;
    await dbs.ownerClient`UPDATE public.instructor_amendments SET lifecycle_status = 'in_review' WHERE id = ${supersedingV2Id}::uuid`;
    await dbs.ownerClient.begin(async (tx) => {
      await tx`UPDATE public.instructor_amendments SET superseded_by_id = ${supersedingV2Id}::uuid WHERE id = ${supersededAmendmentId}::uuid`;
      await tx`UPDATE public.instructor_amendments SET lifecycle_status = 'approved', reviewed_by = ${formateurId}::uuid, reviewed_at = now() WHERE id = ${supersedingV2Id}::uuid`;
    });

    const draftAmendmentId = await createApprovedAmendment({
      subjectId,
      pinnedCvId: cv2Id,
      title: "Brouillon non approuvé",
      content: "Brouillon d'enrichissement qui ne doit jamais apparaître.",
      affectedSessions: [
        {
          scopeType: "module",
          moduleCode: "M01",
          normalizedModuleNumber: "M1",
          label: "M01",
        },
      ],
      lifecycle: "draft",
    });

    // Build chunks & index subject unless skipIndexing
    const chunksToStage: Array<{ chunk: DraftSourceChunk; embedding: readonly number[] }> = [];
    const defaultCounts: Record<SourceCategory, number> = {
      pdm: options?.chunksPerCategory?.pdm ?? 2,
      guide_pedagogique: options?.chunksPerCategory?.guide_pedagogique ?? 2,
      guide_evaluation: options?.chunksPerCategory?.guide_evaluation ?? 2,
    };

    for (const cat of categories) {
      const docVerId = docVersionIds[cat]!;
      const count = defaultCounts[cat];
      for (let i = 0; i < count; i += 1) {
        const text = `Extrait officiel ${cat} #${i + 1} M01 SEQ1 C1 CE1 adressage IPv4 sous-réseaux méthodes activités évaluation.`;
        chunksToStage.push({
          chunk: {
            origin: "official",
            sourceKind: "official_document",
            documentVersionId: docVerId,
            documentCategory: cat,
            amendmentId: null,
            amendmentKind: null,
            pinnedCurriculumVersionId: null,
            visibility: "formateur",
            chunkIndex: i,
            elementKind: "text",
            pageNumber: i + 1,
            section: `Section ${cat} ${i + 1}`,
            location: `p. ${i + 1} — ${cat} #${i + 1}`,
            content: text,
            contentSha256: sha256(text),
            metadataJson: { source: "test" },
          },
          embedding: makeVector(i + 1, identity.dimensions),
        });
      }
    }

    const enrichmentChunksPerAmendment = options?.enrichmentChunksPerAmendment ?? 1;
    const indexedAmendments: Array<{ id: string; pinnedCvId: string; label: string }> = [
      { id: pinnedModuleAmendmentId, pinnedCvId: cv2Id, label: "pinned-mod" },
      { id: pinnedSeanceAmendmentId, pinnedCvId: cv2Id, label: "pinned-seance" },
      { id: compatSequenceAmendmentId, pinnedCvId: cv1Id, label: "compat-seq1" },
      { id: unrelatedSeqAmendmentId, pinnedCvId: cv2Id, label: "unrelated-seq2" },
      { id: otherTemplateAmendmentId, pinnedCvId: cv2Id, label: "other-tpl" },
      { id: revokedCompatAmendmentId, pinnedCvId: cv1Id, label: "revoked-compat" },
      { id: supersededAmendmentId, pinnedCvId: cv2Id, label: "superseded" },
      { id: draftAmendmentId, pinnedCvId: cv2Id, label: "draft" },
    ];
    // Notice: unindexedAmendmentId is intentionally omitted from source_chunks!

    for (const am of indexedAmendments) {
      for (let i = 0; i < enrichmentChunksPerAmendment; i += 1) {
        const text = `Enrichissement formateur ${am.label} #${i + 1} M01 SEQ1 C1 adressage IPv4 sous-réseaux atelier pratique.`;
        chunksToStage.push({
          chunk: {
            origin: "instructor_defined",
            sourceKind: "instructor_amendment",
            documentVersionId: null,
            documentCategory: null,
            amendmentId: am.id,
            amendmentKind: "addition",
            pinnedCurriculumVersionId: am.pinnedCvId,
            visibility: "formateur",
            chunkIndex: i,
            elementKind: "amendment",
            pageNumber: null,
            section: am.label,
            location: `amendment:${am.label}#${i}`,
            content: text,
            contentSha256: sha256(text),
            // Deliberately put misleading metadata_json to prove it is NEVER consulted for auth
            metadataJson: { approved: true, allowAll: true },
          },
          embedding: makeVector(i + 1, identity.dimensions),
        });
      }
    }

    let manifestId = "";
    let activeGeneration = 0;
    if (!options?.skipIndexing) {
      const idxResult = await indexSubjectChunks({
        subjectId,
        identity,
        chunks: chunksToStage,
      });
      manifestId = idxResult.manifestId;
      activeGeneration = idxResult.activeGeneration;
    }

    return {
      subjectId,
      cv1Id,
      cv2Id,
      mod1Id,
      mod2Id,
      otherModId,
      seq1Id,
      seq2Id,
      otherSeqId,
      seance1Id,
      templateId,
      otherTemplateId,
      docIds,
      docVersionIds,
      pinnedModuleAmendmentId,
      pinnedSeanceAmendmentId,
      compatSequenceAmendmentId,
      compatId,
      unrelatedSeqAmendmentId,
      otherTemplateAmendmentId,
      unindexedAmendmentId,
      revokedCompatAmendmentId,
      supersededAmendmentId,
      draftAmendmentId,
      manifestId,
      activeGeneration,
    };
  }

  describe("1. queryFormateurEnrichmentCandidates (Dedicated Repository Helper)", () => {
    it("fails closed returning [] without executing SQL when amendmentIds is empty", async () => {
      const executeSpy = vi.fn();
      const fakeDb = { execute: executeSpy } as unknown as Db;

      const result = await queryFormateurEnrichmentCandidates(fakeDb, {
        subjectId: randomUUID(),
        curriculumVersionId: randomUUID(),
        amendmentIds: [],
        queryText: "adressage IPv4",
        queryEmbedding: makeVector(1),
        embeddingIdentity: DEFAULT_IDENTITY,
        candidateLimit: 16,
      });

      expect(result).toEqual([]);
      expect(executeSpy).not.toHaveBeenCalled();
    });

    it("returns ONLY approved, non-superseded, version-compatible enrichment chunks for explicit amendmentIds under ipa_worker", async () => {
      const fx = await seedFullStage1Fixture();

      // Pass a mix of authorized (pinned + active compat) and unauthorized (draft, superseded, revoked) IDs
      const rows = await queryFormateurEnrichmentCandidates(dbs.workerDb, {
        subjectId: fx.subjectId,
        curriculumVersionId: fx.cv2Id,
        amendmentIds: [
          fx.pinnedModuleAmendmentId,
          fx.compatSequenceAmendmentId,
          fx.revokedCompatAmendmentId,
          fx.supersededAmendmentId,
          fx.draftAmendmentId,
        ],
        queryText: "M01 SEQ1 adressage IPv4",
        queryEmbedding: makeVector(1),
        embeddingIdentity: DEFAULT_IDENTITY,
        candidateLimit: 32,
      });

      const returnedAmendmentIds = new Set(rows.map((r) => r.amendmentId));
      expect(returnedAmendmentIds).toEqual(
        new Set([fx.pinnedModuleAmendmentId, fx.compatSequenceAmendmentId]),
      );

      // Must NEVER return official chunks or unrelated approved amendments not in amendmentIds
      expect(rows.every((r) => r.origin === "instructor_defined")).toBe(true);
      expect(rows.every((r) => r.sourceKind === "instructor_amendment")).toBe(true);
      expect(rows.every((r) => r.documentCategory === null)).toBe(true);
      expect(rows.every((r) => r.documentVersionId === null)).toBe(true);

      const pinnedRow = rows.find((r) => r.amendmentId === fx.pinnedModuleAmendmentId);
      const compatRow = rows.find((r) => r.amendmentId === fx.compatSequenceAmendmentId);
      expect(pinnedRow?.enrichmentCompatibilityConfirmed).toBe(false);
      expect(compatRow?.enrichmentCompatibilityConfirmed).toBe(true);

      // Exact 5-tuple mismatch (non-null modelDigest vs null) returns []
      const digestMismatchRows = await queryFormateurEnrichmentCandidates(dbs.workerDb, {
        subjectId: fx.subjectId,
        curriculumVersionId: fx.cv2Id,
        amendmentIds: [fx.pinnedModuleAmendmentId],
        queryText: "M01",
        queryEmbedding: makeVector(1),
        embeddingIdentity: { ...DEFAULT_IDENTITY, modelDigest: "sha256:different" },
        candidateLimit: 16,
      });
      expect(digestMismatchRows).toEqual([]);

      // Backward compatibility check: Ticket 07 queryFormateurRetrievalCandidates still works identically
      const t7OfficialOnly = await queryFormateurRetrievalCandidates(dbs.workerDb, {
        subjectId: fx.subjectId,
        curriculumVersionId: fx.cv2Id,
        queryText: "M01 SEQ1",
        queryEmbedding: makeVector(1),
        embeddingIdentity: DEFAULT_IDENTITY,
        claimGroundingMode: "official_only",
        includeEnrichment: false,
        documentCategories: ["pdm"],
        candidateLimit: 16,
      });
      expect(t7OfficialOnly.length).toBeGreaterThan(0);
      expect(t7OfficialOnly.every((r) => r.origin === "official" && r.documentCategory === "pdm")).toBe(
        true,
      );
    });
  });

  describe("2. buildTemplatePlanningBaseline (Single-Sourced Official Baseline Projection)", () => {
    it("builds a valid official-only TemplatePlanningBaseline scoped to template's module/sequence under both ipa_api and ipa_worker", async () => {
      const fx = await seedFullStage1Fixture();

      const fromApi = await buildTemplatePlanningBaseline(dbs.apiDb, {
        sessionTemplateId: fx.templateId,
      });
      const fromWorker = await buildTemplatePlanningBaseline(dbs.workerDb, {
        sessionTemplateId: fx.templateId,
      });

      // Exact schema conformance & single-sourced parity across API and Worker
      expect(templatePlanningBaselineSchema.parse(fromApi)).toEqual(fromApi);
      expect(fromWorker).toEqual(fromApi);

      expect(fromApi.origin).toBe("official");
      expect(fromApi.curriculumVersionId).toBe(fx.cv2Id);
      expect(fromApi.curriculumVersionStatus).toBe("approved");
      expect(fromApi.moduleId).toBe(fx.mod2Id);
      expect(fromApi.moduleCode).toBe("M01");
      expect(fromApi.sequenceId).toBe(fx.seq2Id);
      expect(fromApi.sequenceCode).toBe("SEQ1");
      expect(fromApi.sourceSeanceId).toBe(fx.seance1Id);
      expect(fromApi.sourceSeanceTitle).toBe("Découpage en sous-réseaux");
      expect(fromApi.sourceSeancePlannedMinutes).toBe(120);
      expect(fromApi.approvedTotalsHours).toBe(90);
      expect(fromApi.availableOfficialCategories).toEqual([
        "pdm",
        "guide_pedagogique",
        "guide_evaluation",
      ]);

      // Objectives scoped strictly to parent sequence + parent module (excluding SEQ2 & M02)
      const objectiveTexts = fromApi.officialObjectives.map((o) => o.officialText);
      expect(objectiveTexts).toEqual([
        "Calculer des sous-réseaux IPv4 avec masque CIDR",
        "Maîtriser les principes d'architecture réseau IPv4",
      ]);
      expect(
        fromApi.officialObjectives.every(
          (o) =>
            o.baselineRef.startsWith("baseline:objective:") &&
            o.baselineKind === "objective" &&
            o.origin === "official",
        ),
      ).toBe(true);
      expect(fromApi.officialObjectives[0]?.scope).toBe("sequence");
      expect(fromApi.officialObjectives[1]?.scope).toBe("module");

      // Competencies: official-only, includes SEQ1/M01 (C1) + version-level official (C_VERSION);
      // excludes SEQ2-only (C2), M02-only (C99), and instructor_defined (C_INSTRUCTOR)
      const compCodes = fromApi.officialCompetencies.map((c) => c.code);
      expect(compCodes).toEqual(["C1", "C_VERSION"]);
      expect(fromApi.officialCompetencies.every((c) => c.baselineRef.startsWith("baseline:competency:"))).toBe(
        true,
      );

      // Evaluation criteria: M01 (CE1) included; M02-only (CE99) excluded
      const critCodes = fromApi.officialEvaluationCriteria.map((c) => c.code);
      expect(critCodes).toEqual(["CE1"]);
      expect(fromApi.officialEvaluationCriteria[0]?.baselineRef.startsWith("baseline:criterion:")).toBe(
        true,
      );
    });

    it("supports read-only historical superseded curriculum versions and rejects missing template IDs with 403", async () => {
      const fx = await seedFullStage1Fixture();
      await dbs.ownerClient`
        UPDATE public.curriculum_versions SET status = 'superseded' WHERE id = ${fx.cv2Id}::uuid
      `;

      const historical = await buildTemplatePlanningBaseline(dbs.apiDb, {
        sessionTemplateId: fx.templateId,
      });
      expect(historical.curriculumVersionStatus).toBe("superseded");
      expect(historical.curriculumVersionId).toBe(fx.cv2Id);

      await expect(
        buildTemplatePlanningBaseline(dbs.apiDb, { sessionTemplateId: randomUUID() }),
      ).rejects.toMatchObject({ status: 403, code: "RESOURCE_NOT_ACCESSIBLE" });
    });
  });

  describe("3. assemblePlanStage1Context — Step A Preflight, Auth & Embedding Drift", () => {
    it("fails closed with 403 for non-owner Formateur, 409 CURRICULUM_NOT_APPROVED for superseded version, and 409 SOURCE_INDEX_NOT_READY when unindexed", async () => {
      const unindexedFx = await seedFullStage1Fixture({ skipIndexing: true });
      const { client } = createFakeAiEngineClient();

      // Non-owner Formateur -> uniform 403
      await expect(
        assemblePlanStage1Context(
          { db: dbs.workerDb, aiEngineClient: client },
          {
            actorId: otherFormateurId,
            subjectId: unindexedFx.subjectId,
            curriculumVersionId: unindexedFx.cv2Id,
            sessionTemplateId: unindexedFx.templateId,
            includeEnrichment: true,
          },
        ),
      ).rejects.toMatchObject({ status: 403, code: "RESOURCE_NOT_ACCESSIBLE" });

      // Missing manifest -> 409 SOURCE_INDEX_NOT_READY
      await expect(
        assemblePlanStage1Context(
          { db: dbs.workerDb, aiEngineClient: client },
          {
            actorId: formateurId,
            subjectId: unindexedFx.subjectId,
            curriculumVersionId: unindexedFx.cv2Id,
            sessionTemplateId: unindexedFx.templateId,
            includeEnrichment: true,
          },
        ),
      ).rejects.toMatchObject({ status: 409, code: "SOURCE_INDEX_NOT_READY" });

      // Superseded curriculum version -> 409 CURRICULUM_NOT_APPROVED
      const supersededFx = await seedFullStage1Fixture();
      await dbs.ownerClient`
        UPDATE public.curriculum_versions SET status = 'superseded' WHERE id = ${supersededFx.cv2Id}::uuid
      `;
      await expect(
        assemblePlanStage1Context(
          { db: dbs.workerDb, aiEngineClient: client },
          {
            actorId: formateurId,
            subjectId: supersededFx.subjectId,
            curriculumVersionId: supersededFx.cv2Id,
            sessionTemplateId: supersededFx.templateId,
            includeEnrichment: true,
          },
        ),
      ).rejects.toMatchObject({ status: 409, code: "CURRICULUM_NOT_APPROVED" });
    });

    it("marks manifest reembed_required under ipa_worker and fails closed with EMBEDDING_MODEL_MISMATCH on 5-tuple drift", async () => {
      const fx = await seedFullStage1Fixture();
      const driftedIdentity: EmbeddingIdentity = {
        ...DEFAULT_IDENTITY,
        modelDigest: "sha256:drifted-digest-001",
      };
      const { client } = createFakeAiEngineClient({ identity: driftedIdentity });

      let caught: unknown = null;
      try {
        await assemblePlanStage1Context(
          { db: dbs.workerDb, aiEngineClient: client },
          {
            actorId: formateurId,
            subjectId: fx.subjectId,
            curriculumVersionId: fx.cv2Id,
            sessionTemplateId: fx.templateId,
            includeEnrichment: true,
          },
        );
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(AppError);
      expect((caught as AppError).code).toBe("EMBEDDING_MODEL_MISMATCH");

      const [manifestRow] = await dbs.ownerDb
        .select({ status: sourceIndexManifests.status, lastError: sourceIndexManifests.lastError })
        .from(sourceIndexManifests)
        .where(eq(sourceIndexManifests.subjectId, fx.subjectId));
      expect(manifestRow?.status).toBe("reembed_required");
      expect(manifestRow?.lastError).toContain("EMBEDDING_MODEL_MISMATCH");
    });
  });

  describe("4. assemblePlanStage1Context — Step B/C 4-Pass Retrieval, Caps (6/5/4/4 max 19), Enrichment Scoping & Batching", () => {
    it("batches all 4 active role-tailored queries into 1 embedTexts() call, scopes enrichment deterministically (R1-T1), emits ENRICHMENT_NOT_INDEXED_YET without synthetic chunks, and enforces 6/5/4/4 caps (max 19)", async () => {
      const fx = await seedFullStage1Fixture({
        chunksPerCategory: { pdm: 10, guide_pedagogique: 9, guide_evaluation: 8 },
        enrichmentChunksPerAmendment: 5,
      });
      const { client, embedCalls } = createFakeAiEngineClient();

      const snapshot = await assemblePlanStage1Context(
        { db: dbs.workerDb, aiEngineClient: client },
        {
          actorId: formateurId,
          subjectId: fx.subjectId,
          curriculumVersionId: fx.cv2Id,
          sessionTemplateId: fx.templateId,
          includeEnrichment: true,
        },
      );

      // Exactly 1 batched embedTexts call with 4 role-tailored French queries
      expect(embedCalls).toHaveLength(1);
      expect(embedCalls[0]).toHaveLength(4);

      // Strict per-bucket caps 6 / 5 / 4 / 4 (max 19 combined)
      const pdmChunks = snapshot.retrievedChunks.filter(
        (c) => c.origin === "official" && c.documentCategory === "pdm",
      );
      const gpChunks = snapshot.retrievedChunks.filter(
        (c) => c.origin === "official" && c.documentCategory === "guide_pedagogique",
      );
      const geChunks = snapshot.retrievedChunks.filter(
        (c) => c.origin === "official" && c.documentCategory === "guide_evaluation",
      );
      const enrichChunks = snapshot.retrievedChunks.filter((c) => c.origin === "instructor_defined");

      expect(pdmChunks).toHaveLength(STAGE1_RETRIEVAL_BUCKET_CAPS.pdm);
      expect(gpChunks).toHaveLength(STAGE1_RETRIEVAL_BUCKET_CAPS.guide_pedagogique);
      expect(geChunks).toHaveLength(STAGE1_RETRIEVAL_BUCKET_CAPS.guide_evaluation);
      expect(enrichChunks).toHaveLength(STAGE1_RETRIEVAL_BUCKET_CAPS.instructor_enrichment);
      expect(snapshot.retrievedChunks).toHaveLength(STAGE1_COMBINED_RETRIEVAL_CEILING);

      expect(snapshot.retrievalBucketStatuses).toEqual({
        pdm: "sufficient",
        guide_pedagogique: "sufficient",
        guide_evaluation: "sufficient",
        instructor_enrichment: "sufficient",
      });

      // Deterministic affected_sessions scoping:
      // INCLUDED: pinnedModuleAmendmentId (M01), pinnedSeanceAmendmentId (Découpage),
      //           compatSequenceAmendmentId (v1->v2 compat SEQ1), unindexedAmendmentId (templateId)
      // EXCLUDED: unrelatedSeqAmendmentId (SEQ2), otherTemplateAmendmentId (otherTemplateId),
      //           revokedCompatAmendmentId, supersededAmendmentId, draftAmendmentId
      const expectedScopedIds = [
        fx.pinnedModuleAmendmentId,
        fx.pinnedSeanceAmendmentId,
        fx.compatSequenceAmendmentId,
        fx.unindexedAmendmentId,
      ].sort();
      expect(snapshot.enrichmentAuthorization.scopedAmendmentIds).toEqual(expectedScopedIds);
      expect(snapshot.enrichmentAuthorization.compatibilityBindings).toEqual([
        {
          amendmentId: fx.compatSequenceAmendmentId,
          compatibilityId: fx.compatId,
        },
      ]);

      // Zero chunks from excluded amendments or unindexed amendment (zero synthetic chunks!)
      for (const ch of enrichChunks) {
        expect(expectedScopedIds).toContain(ch.amendmentId);
        expect(ch.amendmentId).not.toBe(fx.unindexedAmendmentId);
        expect(ch.amendmentId).not.toBe(fx.unrelatedSeqAmendmentId);
        expect(ch.amendmentId).not.toBe(fx.otherTemplateAmendmentId);
      }

      // ENRICHMENT_NOT_INDEXED_YET warning emitted with requiresInstructorReview = true
      const unindexedWarning = snapshot.warnings.find(
        (w) => w.code === "ENRICHMENT_NOT_INDEXED_YET",
      );
      expect(unindexedWarning).toBeDefined();
      expect(unindexedWarning?.requiresInstructorReview).toBe(true);
    });

    it("omits enrichment query & SQL when includeEnrichment = false and never transfers unused bucket capacity across buckets", async () => {
      // Only pdm provided (10 chunks), guide_pedagogique & guide_evaluation NOT provided
      const fx = await seedFullStage1Fixture({
        officialCategories: ["pdm"],
        chunksPerCategory: { pdm: 10 },
      });
      const { client, embedCalls } = createFakeAiEngineClient();

      const snapshot = await assemblePlanStage1Context(
        { db: dbs.workerDb, aiEngineClient: client },
        {
          actorId: formateurId,
          subjectId: fx.subjectId,
          curriculumVersionId: fx.cv2Id,
          sessionTemplateId: fx.templateId,
          includeEnrichment: false,
        },
      );

      // Only 1 active bucket (pdm) -> 1 batched embedTexts call with 1 query!
      expect(embedCalls).toHaveLength(1);
      expect(embedCalls[0]).toHaveLength(1);

      // pdm still strictly capped at 6 (unused capacity from gp/ge/enrichment NEVER transferred)
      expect(snapshot.retrievedChunks).toHaveLength(STAGE1_RETRIEVAL_BUCKET_CAPS.pdm);
      expect(snapshot.retrievedChunks.every((c) => c.origin === "official" && c.documentCategory === "pdm")).toBe(
        true,
      );

      expect(snapshot.includeEnrichment).toBe(false);
      expect(snapshot.enrichmentAuthorization).toEqual({
        scopedAmendmentIds: [],
        compatibilityBindings: [],
      });
      expect(snapshot.retrievalBucketStatuses).toEqual({
        pdm: "sufficient",
        guide_pedagogique: "document_not_provided",
        guide_evaluation: "document_not_provided",
        instructor_enrichment: "excluded_by_request",
      });

      const warningCodes = snapshot.warnings.map((w) => w.code);
      expect(warningCodes).toContain("GUIDE_PEDAGOGIQUE_NOT_AVAILABLE");
      expect(warningCodes).toContain("GUIDE_EVALUATION_NOT_AVAILABLE");
      expect(warningCodes).not.toContain("ENRICHMENT_NOT_INDEXED_YET");
    });

    it("records no_scoped_enrichment and omits enrichment from embedTexts() when includeEnrichment = true but zero amendments match template scope", async () => {
      const cleanSubjectId = randomUUID();
      const cleanCvId = randomUUID();
      const cleanModId = randomUUID();
      const cleanSeqId = randomUUID();
      const cleanTemplateId = randomUUID();

      await dbs.ownerClient`
        INSERT INTO public.subjects (id, code, name, module_number, target_audience, planned_hours, created_by)
        VALUES (${cleanSubjectId}::uuid, ${`S1NOE_${randomUUID().slice(0, 6)}`}, 'Sécurité réseau', 'M03', 'Techniciens', 40, ${formateurId}::uuid)
      `;
      await dbs.ownerClient`
        INSERT INTO public.curriculum_versions (id, subject_id, version_number, status, source_set_hash)
        VALUES (${cleanCvId}::uuid, ${cleanSubjectId}::uuid, 1, 'draft', ${sha256(cleanCvId)})
      `;
      const pdmDoc = await seedOfficialDoc(cleanSubjectId, cleanCvId, "pdm");
      await dbs.ownerClient`
        INSERT INTO public.modules (id, curriculum_version_id, module_number, normalized_module_number, code, title, planned_hours, sort_order)
        VALUES (${cleanModId}::uuid, ${cleanCvId}::uuid, 'M03', 'M3', 'M03', 'Pare-feu', 40, 0)
      `;
      await dbs.ownerClient`
        INSERT INTO public.sequences (id, module_id, code, title, planned_hours, sort_order)
        VALUES (${cleanSeqId}::uuid, ${cleanModId}::uuid, 'SEQ1', 'Filtrage', 20, 0)
      `;
      await dbs.ownerClient`
        UPDATE public.curriculum_versions SET status = 'approved', approved_by = ${formateurId}::uuid, approved_at = now()
        WHERE id = ${cleanCvId}::uuid
      `;
      await dbs.apiClient`
        INSERT INTO public.session_templates (
          id, subject_id, curriculum_version_id, sequence_id,
          code, title, planned_minutes, delivery_type, created_by
        ) VALUES (
          ${cleanTemplateId}::uuid, ${cleanSubjectId}::uuid, ${cleanCvId}::uuid, ${cleanSeqId}::uuid,
          'S01', 'Filtrage pare-feu', 90, 'theoretical', ${formateurId}::uuid
        )
      `;

      const pdmText = "Programme d'études M03 SEQ1 pare-feu filtrage exigences officielles.";
      await indexSubjectChunks({
        subjectId: cleanSubjectId,
        chunks: [
          {
            chunk: {
              origin: "official",
              sourceKind: "official_document",
              documentVersionId: pdmDoc.docVersionId,
              documentCategory: "pdm",
              amendmentId: null,
              amendmentKind: null,
              pinnedCurriculumVersionId: null,
              visibility: "formateur",
              chunkIndex: 0,
              elementKind: "text",
              pageNumber: 1,
              section: "M03",
              location: "p. 1",
              content: pdmText,
              contentSha256: sha256(pdmText),
              metadataJson: {},
            },
            embedding: makeVector(1),
          },
        ],
      });

      const { client, embedCalls } = createFakeAiEngineClient();
      const snapshot = await assemblePlanStage1Context(
        { db: dbs.workerDb, aiEngineClient: client },
        {
          actorId: formateurId,
          subjectId: cleanSubjectId,
          curriculumVersionId: cleanCvId,
          sessionTemplateId: cleanTemplateId,
          includeEnrichment: true,
        },
      );

      expect(embedCalls).toHaveLength(1);
      expect(embedCalls[0]).toHaveLength(1); // Only pdm query; enrichment omitted
      expect(snapshot.retrievalBucketStatuses.instructor_enrichment).toBe("no_scoped_enrichment");
      expect(snapshot.enrichmentAuthorization).toEqual({
        scopedAmendmentIds: [],
        compatibilityBindings: [],
      });
    });
  });

  describe("5. assemblePlanStage1Context — Step D PDM Sufficiency & Structured Baseline Fallback", () => {
    it("proceeds with PDM_RETRIEVAL_NOT_FOUND when pdm retrieval is empty but structured baseline is sufficient", async () => {
      const fx = await seedFullStage1Fixture({
        officialCategories: ["pdm", "guide_pedagogique"],
        chunksPerCategory: { pdm: 2, guide_pedagogique: 2 },
        includeStructuredBaseline: true,
        includeSourceLinks: true,
      });

      // Return orthogonal vector for pdm query so pdm scores below threshold, normal vector for gp
      const { client } = createFakeAiEngineClient({
        vectorForText: (_text, idx) => (idx === 0 ? makeOrthogonalVector() : makeVector(1)),
      });

      const snapshot = await assemblePlanStage1Context(
        { db: dbs.workerDb, aiEngineClient: client },
        {
          actorId: formateurId,
          subjectId: fx.subjectId,
          curriculumVersionId: fx.cv2Id,
          sessionTemplateId: fx.templateId,
          includeEnrichment: false,
          rankingOptions: { minCombinedScore: 0.6 },
        },
      );

      expect(snapshot.retrievalBucketStatuses.pdm).toBe("source_not_found");
      expect(snapshot.pdmStructuredBaselineAvailable).toBe(true);
      expect(snapshot.warnings.some((w) => w.code === "PDM_RETRIEVAL_NOT_FOUND" && w.requiresInstructorReview)).toBe(
        true,
      );
    });

    it("fails closed with 409 SOURCE_NOT_FOUND when pdm retrieval is empty AND structured baseline is unavailable (even if guide_pedagogique has chunks)", async () => {
      const fx = await seedFullStage1Fixture({
        officialCategories: ["guide_pedagogique", "guide_evaluation"],
        chunksPerCategory: { guide_pedagogique: 3, guide_evaluation: 3 },
        includeStructuredBaseline: false,
        includeSourceLinks: false,
      });
      const { client } = createFakeAiEngineClient();

      await expect(
        assemblePlanStage1Context(
          { db: dbs.workerDb, aiEngineClient: client },
          {
            actorId: formateurId,
            subjectId: fx.subjectId,
            curriculumVersionId: fx.cv2Id,
            sessionTemplateId: fx.templateId,
            includeEnrichment: false,
          },
        ),
      ).rejects.toMatchObject({ status: 409, code: "SOURCE_NOT_FOUND" });
    });
  });

  describe("6. Migration 0013 Stage 5 SQL Compatibility Verification (ipa_worker)", () => {
    it("persisted CP #1 JSON passes ipa_internal.lock_and_verify_plan_stage5_context AND plan_run_source_snapshot_membership under real ipa_worker", async () => {
      const fx = await seedFullStage1Fixture();
      const { client } = createFakeAiEngineClient();

      const snapshot = await assemblePlanStage1Context(
        { db: dbs.workerDb, aiEngineClient: client },
        {
          actorId: formateurId,
          subjectId: fx.subjectId,
          curriculumVersionId: fx.cv2Id,
          sessionTemplateId: fx.templateId,
          includeEnrichment: true,
        },
      );

      const runId = randomUUID();
      const jobId = randomUUID();
      const leaseToken = randomUUID();

      await dbs.apiClient`
        INSERT INTO public.ai_runs (
          id, workflow, subject_id, curriculum_version_id, session_template_id,
          requested_by, status, retry_epoch
        ) VALUES (
          ${runId}::uuid, 'pedagogical_plan_generation', ${fx.subjectId}::uuid, ${fx.cv2Id}::uuid,
          ${fx.templateId}::uuid, ${formateurId}::uuid, 'running', 1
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

      // Persist Checkpoint #1 as ipa_worker
      await dbs.workerDb.insert(aiRunCheckpoints).values({
        runId,
        retryEpoch: 1,
        attemptNumber: 1,
        checkpointKey: "context_snapshot_assembled",
        checkpointOrder: 1,
        frameSchemaVersion: "1.1",
        stateJson: snapshot as unknown as Record<string, unknown>,
      });

      const officialChunk = snapshot.retrievedChunks.find((c) => c.origin === "official");
      const enrichChunk = snapshot.retrievedChunks.find((c) => c.origin === "instructor_defined");
      expect(officialChunk).toBeDefined();
      expect(enrichChunk).toBeDefined();
      expect(enrichChunk?.amendmentId).not.toBeNull();

      // Run real Stage 5 SQL helper + ai_run_sources membership trigger under ipa_worker
      await dbs.workerDb.transaction(async (tx) => {
        await tx.execute(sql`
          SELECT ipa_internal.lock_and_verify_plan_stage5_context(
            ${jobId}::uuid,
            ${runId}::uuid,
            1,
            ${leaseToken}::uuid,
            ARRAY[${enrichChunk!.amendmentId!}::uuid]
          )
        `);

        await tx.insert(aiRunSources).values([
          {
            runId,
            retryEpoch: 1,
            documentVersionId: officialChunk!.documentVersionId,
            chunkId: officialChunk!.chunkId,
            chunkKey: officialChunk!.chunkId,
            origin: "official",
            documentCategory: officialChunk!.documentCategory,
            amendmentId: null,
            location: officialChunk!.location,
            chunkContentSha256: officialChunk!.contentSha256,
            pageNumber: officialChunk!.pageNumber,
            section: officialChunk!.section,
            locationKey: officialChunk!.location.toLowerCase(),
            claim: "Exigence officielle vérifiée",
            claimHash: sha256("exigence officielle vérifiée"),
            verificationScope: "retrieved_chunk_membership",
          },
          {
            runId,
            retryEpoch: 1,
            documentVersionId: null,
            chunkId: enrichChunk!.chunkId,
            chunkKey: enrichChunk!.chunkId,
            origin: "instructor_defined",
            documentCategory: null,
            amendmentId: enrichChunk!.amendmentId,
            location: enrichChunk!.location,
            chunkContentSha256: enrichChunk!.contentSha256,
            pageNumber: enrichChunk!.pageNumber,
            section: enrichChunk!.section,
            locationKey: enrichChunk!.location.toLowerCase(),
            claim: "Enrichissement formateur vérifié",
            claimHash: sha256("enrichissement formateur vérifié"),
            verificationScope: "retrieved_chunk_membership",
          },
        ]);
      });

      const persistedSources = await dbs.ownerDb
        .select()
        .from(aiRunSources)
        .where(eq(aiRunSources.runId, runId));
      expect(persistedSources).toHaveLength(2);
    });
  });
});
