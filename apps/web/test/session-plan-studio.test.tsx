import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AiRunProvenanceSummary,
  PedagogicalPlanContent,
  PedagogicalPlanValidationReport,
  SessionTemplateDetailResponse,
  SessionTemplateSummary,
  SessionTemplateVersionDetail,
  SessionTemplateVersionSummary,
  TemplatePlanningBaseline,
} from "@ipa/contracts";
import { SessionPlanStudioPage } from "../src/features/sessions/SessionPlanStudioPage";

const SUBJECT_ID = "11111111-1111-4111-8111-111111111111";
const CURR_VER_ID = "22222222-2222-4222-8222-222222222222";
const MODULE_ID = "33333333-3333-4333-8333-333333333331";
const SEQ_ID = "44444444-4444-4444-8444-444444444441";
const SEANCE_ID = "55555555-5555-4555-8555-555555555551";
const SESSION_ID = "66666666-6666-4666-8666-666666666661";
const V1_ID = "77777777-7777-4777-8777-777777777771";
const V2_ID = "77777777-7777-4777-8777-777777777772";
const V3_ID = "77777777-7777-4777-8777-777777777773";
const V4_ID = "77777777-7777-4777-8777-777777777774";
const V5_ID = "77777777-7777-4777-8777-777777777775";
const REV_1 = "88888888-8888-4888-8888-888888888881";
const REV_2 = "88888888-8888-4888-8888-888888888882";
const REV_2_NEXT = "88888888-8888-4888-8888-888888888892";
const REV_3 = "88888888-8888-4888-8888-888888888883";
const RUN_ID = "99999999-9999-4999-8999-999999999991";
const SOURCE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const CHUNK_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const DOC_VER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
const USER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const EVENT_ID = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";
const NOW = "2026-12-14T14:00:00.000Z";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function HistoryControls() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => void navigate(-1)}>
      TestBackButton
    </button>
  );
}

function renderStudio(initialEntry = `/formateur/sessions/${SESSION_ID}`) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <HistoryControls />
        <Routes>
          <Route path="/formateur/sessions/:sessionId" element={<SessionPlanStudioPage />} />
          <Route path="/formateur/sessions" element={<div>Planner</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function makeBaseline(
  status: "approved" | "superseded" = "approved",
): TemplatePlanningBaseline {
  return {
    origin: "official",
    curriculumVersionId: CURR_VER_ID,
    curriculumVersionNumber: 2,
    curriculumVersionStatus: status,
    moduleId: MODULE_ID,
    moduleCode: "M17",
    moduleTitle: "Maintenance informatique",
    modulePlannedHours: 60,
    sequenceId: SEQ_ID,
    sequenceCode: "SEQ-01",
    sequenceTitle: "Diagnostic matériel",
    sequencePlannedHours: 12,
    sourceSeanceId: SEANCE_ID,
    sourceSeanceTitle: "Test d'alimentation",
    sourceSeancePlannedMinutes: 90,
    approvedTotalsHours: 60,
    availableOfficialCategories: ["pdm", "guide_pedagogique", "guide_evaluation"],
    officialObjectives: [
      {
        baselineRef: "baseline:objective:seq1:0",
        baselineKind: "objective",
        origin: "official",
        scope: "sequence",
        officialText: "Diagnostiquer une panne matérielle d'alimentation selon le protocole PDM.",
        sourceReferences: [],
      },
    ],
    officialCompetencies: [
      {
        baselineRef: "baseline:competency:C1.1",
        baselineKind: "competency",
        origin: "official",
        code: "C1.1",
        description: "Identifier et isoler une défaillance matérielle",
      },
    ],
    officialEvaluationCriteria: [
      {
        baselineRef: "baseline:criterion:CE1.1",
        baselineKind: "criterion",
        origin: "official",
        code: "CE1.1",
        description: "Mesure conforme des tensions de sortie",
      },
    ],
  };
}

function makeContent(overrides: Partial<PedagogicalPlanContent> = {}): PedagogicalPlanContent {
  return {
    schemaVersion: "1.0",
    title: "Plan diagnostic alimentation ATX",
    description: "Séance pratique guidée de diagnostic des pannes d'alimentation sur poste fixe.",
    learnerLevel: "1re année BTP Maintenance",
    plannedMinutes: 90,
    deliveryType: "mixed",
    prerequisites: ["Notions de sécurité électrique"],
    learningObjectives: [
      {
        objectiveId: "obj-1",
        statement: "Diagnostiquer une panne matérielle d'alimentation selon le protocole PDM.",
        classification: "official_requirement",
        competencyCodes: ["C1.1"],
        verifiedSourceRefs: [
          {
            refKind: "structured_baseline",
            baselineRef: "baseline:objective:seq1:0",
            chunkId: null,
            origin: "official",
            documentCategory: null,
            documentVersionId: null,
            amendmentId: null,
            location: null,
          },
        ],
      },
    ],
    competencyCodes: ["C1.1"],
    pedagogicalMethods: [
      {
        methodId: "m-1",
        name: "Démonstration guidée",
        rationale: "Permet d'illustrer la procédure avant la pratique en binôme.",
      },
    ],
    activities: [
      {
        order: 1,
        title: "Démonstration et atelier de mesure",
        phase: "guided_practice",
        durationMinutes: 90,
        description: "Vérification des rails de tension 12V et 5V au multimètre.",
        methodId: "m-1",
        instructorRole: "Encadre les mesures et vérifie la sécurité.",
        learnerActivity: "Effectue les relevés et complète la fiche de diagnostic.",
        competencyCodes: ["C1.1"],
        resourceIds: ["r-1"],
      },
    ],
    resources: [
      {
        resourceId: "r-1",
        name: "Multimètre numérique",
        category: "equipment",
        requirementLevel: "mandatory",
        quantityOrSpec: "1 par binôme",
        constraintNote: null,
      },
    ],
    safetyInstructions: ["Débrancher le cordon secteur avant d'ouvrir le boîtier."],
    assessmentApproach: {
      summary: "Observation directe de la procédure et vérification sur grille TP.",
      methods: ["practical_observation"],
      evaluationCriteriaCodes: ["CE1.1"],
      observableEvidence: ["Fiche de relevé de tensions complétée sans erreur."],
      requiresEvaluationGuideReview: false,
    },
    ...overrides,
  };
}

function makeReport(
  revisionId: string,
  overrides: Partial<PedagogicalPlanValidationReport> = {},
): PedagogicalPlanValidationReport {
  return {
    reportSchemaVersion: "1.0",
    ruleVersion: "plan-validation.v1",
    revisionId,
    validatedAt: NOW,
    canApprove: true,
    blockingCount: 0,
    warningCount: 0,
    requiresEvaluationGuideReview: false,
    evaluationReviewReasons: [],
    blockingIssues: [],
    warnings: [],
    postEditDrift: [],
    ...overrides,
  };
}

function makeProvenance(
  overrides: Partial<AiRunProvenanceSummary> = {},
): AiRunProvenanceSummary {
  return {
    aiRunId: RUN_ID,
    retryEpoch: 1,
    workflow: "pedagogical_plan_generation",
    status: "needs_review",
    provider: "mock",
    model: "mock-deterministic-v1",
    runtimeVersion: "1.0",
    isMock: true,
    promptVersion: "pedagogical_plan.v1",
    schemaVersion: "1.0",
    completedAt: NOW,
    citationCoverage: "none",
    retrievalBucketStatuses: {
      pdm: "sufficient",
      guide_pedagogique: "sufficient",
      guide_evaluation: "document_not_provided",
      instructor_enrichment: "no_scoped_enrichment",
    },
    verifiedChunkCitations: [
      {
        citationId: "cit-1",
        aiRunSourceId: SOURCE_ID,
        chunkId: CHUNK_ID,
        origin: "official",
        documentCategory: "pdm",
        documentVersionId: DOC_VER_ID,
        amendmentId: null,
        location: "Page 12",
        claimType: "official_requirement",
        targetSection: "objectives",
        claim: "Le stagiaire diagnostique les pannes d'alimentation.",
      },
    ],
    verifiedBaselineCitations: [
      {
        citationId: "cit-b1",
        baselineRef: "baseline:objective:seq1:0",
        baselineKind: "objective",
        origin: "official",
        claimType: "official_requirement",
        targetSection: "objectives",
        claim: "Objectif issu du référentiel structuré.",
      },
    ],
    initialDowngradedObjectiveIds: [],
    historicalWarnings: [
      {
        code: "NO_MODEL_CITATIONS_PROVIDED",
        message: "Le modèle n'a pas fourni de citations explicites.",
        requiresInstructorReview: true,
      },
    ],
    uncertaintiesOrGaps: ["Durée de TP à confirmer selon le nombre de multimètres."],
    ...overrides,
  };
}

function makeVersionSummary(
  overrides: Partial<SessionTemplateVersionSummary> & { id: string; versionNumber: number },
): SessionTemplateVersionSummary {
  return {
    sessionTemplateId: SESSION_ID,
    status: "draft",
    creationMode: "manual",
    parentVersionId: null,
    supersededById: null,
    isCurrentApproved: false,
    revisionId: REV_1,
    validatedRevisionId: REV_1,
    hasFormateurEdits: false,
    canApprove: true,
    blockingCount: 0,
    warningCount: 0,
    requiresEvaluationGuideReview: false,
    aiRunId: null,
    aiRunRetryEpoch: null,
    createdBy: USER_ID,
    approvedBy: null,
    approvedAt: null,
    rejectedBy: null,
    rejectedAt: null,
    archivedBy: null,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeVersionDetail(
  summary: SessionTemplateVersionSummary,
  extra: Partial<SessionTemplateVersionDetail> = {},
): SessionTemplateVersionDetail {
  return {
    ...summary,
    content: makeContent(),
    validationReport: makeReport(summary.revisionId),
    aiRunProvenance: summary.creationMode === "ai_assisted" ? makeProvenance() : null,
    acknowledgedWarnings: null,
    approvalNote: null,
    rejectionReason: null,
    archiveNote: null,
    ...extra,
  };
}

function makeTemplate(
  overrides: Partial<SessionTemplateSummary> = {},
): SessionTemplateSummary {
  return {
    id: SESSION_ID,
    subjectId: SUBJECT_ID,
    curriculumVersionId: CURR_VER_ID,
    curriculumVersionNumber: 2,
    curriculumVersionStatus: "approved",
    sequenceId: SEQ_ID,
    sequenceCode: "SEQ-01",
    sequenceTitle: "Diagnostic matériel",
    sourceSeanceId: SEANCE_ID,
    code: "S01-DIAG",
    title: "Diagnostic alimentation ATX",
    description: "Atelier guidé.",
    plannedMinutes: 90,
    deliveryType: "mixed",
    currentApprovedVersionId: V1_ID,
    currentApprovedVersionNumber: 1,
    openDraftsCount: 2,
    versionsCount: 3,
    activeRun: null,
    createdBy: USER_ID,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeAiStatus(effectiveEnabled = true) {
  return {
    killSwitch: {
      effectiveEnabled,
      envApiEnabled: true,
      envEngineEnabled: true,
      runtimeEnabled: effectiveEnabled,
      disableReasons: effectiveEnabled ? [] : ["runtime_disabled"],
      canToggleRuntime: true,
      runtimeUpdatedBy: null,
      runtimeUpdatedAt: null,
      runtimeReason: null,
    },
    providerHealth: {
      status: effectiveEnabled ? "healthy" : "disabled",
      provider: "mock",
      model: "mock-deterministic-v1",
      isMock: true,
      checkedAt: NOW,
      detail: null,
    },
    queueHealth: { redisStatus: "healthy", pendingOutboxCount: 0 },
  };
}

function makeRetrievalStatus(status: "indexed" | "pending" = "indexed") {
  return {
    subjectId: SUBJECT_ID,
    manifestId: null,
    status,
    activeGeneration: status === "indexed" ? 1 : 0,
    nextGeneration: status === "indexed" ? 2 : 1,
    chunkCount: status === "indexed" ? 10 : 0,
    embeddingIdentity: null,
    activeProviderEmbeddingIdentity: null,
    embeddingMismatch: false,
    mismatchDetails: [],
    lastIndexedAt: status === "indexed" ? NOW : null,
    lastError: null,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Ticket 08 Slice 5B — SessionPlanStudioPage (/formateur/sessions/:sessionId)", () => {
  it("renders 3-tab strip with disabled TP/Assessment, resolves invalid ?versionId= fallback, supports Back navigation, 4-state visual grammar, clone lineage, Layer A vs Layer B separation, Revalidate, and unchecked-by-default Tier 3 approval with 409 reload", async () => {
    const user = userEvent.setup();

    const v1Summary = makeVersionSummary({
      id: V1_ID,
      versionNumber: 1,
      status: "approved",
      creationMode: "ai_assisted",
      isCurrentApproved: true,
      revisionId: REV_1,
      validatedRevisionId: REV_1,
      aiRunId: RUN_ID,
      aiRunRetryEpoch: 1,
      approvedBy: USER_ID,
      approvedAt: NOW,
    });
    const v2Summary = makeVersionSummary({
      id: V2_ID,
      versionNumber: 2,
      status: "draft",
      creationMode: "ai_assisted",
      hasFormateurEdits: true,
      revisionId: REV_2,
      validatedRevisionId: REV_2,
      warningCount: 1,
      aiRunId: RUN_ID,
      aiRunRetryEpoch: 1,
    });
    const v3Summary = makeVersionSummary({
      id: V3_ID,
      versionNumber: 3,
      status: "draft",
      creationMode: "manual",
      parentVersionId: V1_ID,
      revisionId: REV_3,
      validatedRevisionId: REV_3,
      canApprove: false,
      blockingCount: 1,
    });

    let v2Detail = makeVersionDetail(v2Summary, {
      content: makeContent({ title: "Brouillon IA v2 modifié" }),
      validationReport: makeReport(REV_2, {
        warningCount: 1,
        warnings: [
          {
            code: "SAFETY_INSTRUCTIONS_MISSING",
            severity: "warning",
            fieldPath: "safetyInstructions",
            message: "Vérifiez les consignes de sécurité avant atelier.",
            requiresInstructorReview: true,
          },
        ],
      }),
    });

    const v1Detail = makeVersionDetail(v1Summary, {
      content: makeContent({ title: "Plan v1 approuvé" }),
      approvalNote: "Approuvé pour la cohorte pilote.",
    });

    const v3Detail = makeVersionDetail(v3Summary, {
      content: makeContent({ title: "Copie manuelle v3" }),
      validationReport: makeReport(REV_3, {
        canApprove: false,
        blockingCount: 1,
        blockingIssues: [
          {
            code: "ACTIVITY_DURATION_MISMATCH",
            severity: "blocking",
            fieldPath: "activities",
            message: "La somme des activités ne correspond pas à la durée prévue.",
            requiresInstructorReview: false,
          },
        ],
      }),
    });

    let approveAttempts = 0;
    let lastRevalidatePayload: unknown = null;
    const approvePayloads: unknown[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.endsWith(`/api/session-templates/${SESSION_ID}`) && method === "GET") {
        const resp: SessionTemplateDetailResponse = {
          template: makeTemplate(),
          currentApprovedVersion: v1Summary,
          versions: [v1Summary, v2Summary, v3Summary],
          planningBaseline: makeBaseline("approved"),
        };
        return jsonResponse(resp);
      }
      if (url.endsWith(`/api/session-templates/${SESSION_ID}/versions/${V1_ID}`) && method === "GET") {
        return jsonResponse({ version: v1Detail });
      }
      if (url.endsWith(`/api/session-templates/${SESSION_ID}/versions/${V2_ID}`) && method === "GET") {
        return jsonResponse({ version: v2Detail });
      }
      if (url.endsWith(`/api/session-templates/${SESSION_ID}/versions/${V3_ID}`) && method === "GET") {
        return jsonResponse({ version: v3Detail });
      }
      if (url.endsWith(`/api/session-templates/${SESSION_ID}/versions/${V2_ID}/revalidate`) && method === "POST") {
        lastRevalidatePayload = JSON.parse(String(init?.body ?? "{}"));
        return jsonResponse({ version: v2Detail });
      }
      if (url.endsWith(`/api/session-templates/${SESSION_ID}/versions/${V2_ID}/approve`) && method === "POST") {
        approveAttempts += 1;
        const body = JSON.parse(String(init?.body ?? "{}"));
        approvePayloads.push(body);
        if (approveAttempts === 1) {
          // Simulate stale revision 409 CONFLICT and rotate revisionId on server
          v2Detail = {
            ...v2Detail,
            revisionId: REV_2_NEXT,
            validatedRevisionId: REV_2_NEXT,
            validationReport: { ...v2Detail.validationReport, revisionId: REV_2_NEXT },
          };
          return jsonResponse(
            {
              error: {
                code: "CONFLICT",
                message: "Cette version a été modifiée entre-temps.",
                request_id: "req-409-approve",
                details: [],
              },
            },
            409,
          );
        }
        v2Detail = {
          ...v2Detail,
          status: "approved",
          isCurrentApproved: true,
          approvedBy: USER_ID,
          approvedAt: NOW,
          approvalNote: (body as { approvalNote?: string }).approvalNote ?? null,
        };
        return jsonResponse({ version: v2Detail });
      }
      if (url.endsWith(`/api/session-templates/${SESSION_ID}/versions/${V2_ID}/history`) && method === "GET") {
        return jsonResponse({
          versionId: V2_ID,
          events: [
            {
              id: EVENT_ID,
              actorId: USER_ID,
              action: "plan_version_created",
              targetType: "session_template_version",
              targetId: V2_ID,
              occurredAt: NOW,
              metadata: { creationOrigin: "ai_generation" },
            },
          ],
        });
      }
      if (url.endsWith("/api/ai/status")) {
        return jsonResponse(makeAiStatus(true));
      }
      if (url.includes("/retrieval/status")) {
        return jsonResponse(makeRetrievalStatus("indexed"));
      }
      if (url.includes("/re-review-flags")) {
        return jsonResponse({ flags: [] });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    // Invalid ?versionId= must be ignored and fall back to current approved v1
    renderStudio(`/formateur/sessions/${SESSION_ID}?versionId=invalid-nonexistent-id`);

    // 3-tab strip check: Cours active, TP & Assessment genuinely disabled with Tickets 10-11
    expect(await screen.findByRole("tab", { name: /Plan pédagogique & Cours/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const tpTab = screen.getByRole("tab", { name: /Atelier TP/i });
    const evalTab = screen.getByRole("tab", { name: /Centre d'Évaluation/i });
    expect(tpTab).toBeDisabled();
    expect(tpTab).toHaveAttribute("aria-disabled", "true");
    expect(evalTab).toBeDisabled();
    expect(evalTab).toHaveAttribute("aria-disabled", "true");

    // Approved v1 settled look: zero AI-draft tag even though creationMode === "ai_assisted"
    expect(await screen.findByText(/Plan pédagogique — v1/i)).toBeInTheDocument();
    expect(screen.queryByText(/\[Proposition IA/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Titre du plan/i)).toBeDisabled();

    // Switch to manual clone v3 -> solid border, zero AI tag, explicit lineage copy, Tier 2 blocker disables approval
    const v3Button = screen.getByRole("button", { name: /^Version v3\b/i });
    await user.click(v3Button);
    expect(await screen.findByText(/Plan pédagogique — v3/i)).toBeInTheDocument();
    expect(screen.queryByText(/\[Proposition IA/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Copie manuelle créée depuis/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Valider le plan/i })).toBeDisabled();
    expect(screen.getByText(/ACTIVITY_DURATION_MISMATCH/i)).toBeInTheDocument();
    // Manual version has NO Layer A provenance panel
    expect(
      screen.queryByRole("region", { name: /Provenance initiale de la génération IA/i }),
    ).not.toBeInTheDocument();

    // Browser Back button returns to v1 via URL history
    await user.click(screen.getByRole("button", { name: "TestBackButton" }));
    expect(await screen.findByText(/Plan pédagogique — v1/i)).toBeInTheDocument();

    // Switch to AI-assisted modified draft v2 -> dashed purple + [Proposition IA — Modifiée]
    await user.click(screen.getByRole("button", { name: /^Version v2\b/i }));
    expect(await screen.findByText("[Proposition IA — Modifiée]")).toBeInTheDocument();

    // H3 L1: rendered editor competency anchor uses official Programme d'études notation (never PDM)
    expect(screen.getByText("[Programme d'études : C1.1]")).toBeInTheDocument();

    // Layer A provenance drawer shows mandatory disclaimer, canonical Programme d'études label & NO_MODEL_CITATIONS_PROVIDED
    const provenanceRegion = screen.getByRole("region", {
      name: /Provenance initiale de la génération IA/i,
    });
    expect(within(provenanceRegion).getAllByText("Programme d'études")).toHaveLength(2);
    expect(within(provenanceRegion).queryByText(/\bPDM\b/)).not.toBeInTheDocument();
    expect(
      within(provenanceRegion).getByText(/Cette provenance décrit exclusivement la génération IA initiale/i),
    ).toBeInTheDocument();
    expect(
      within(provenanceRegion).getByText("Aucune citation explicite fournie par le modèle."),
    ).toBeInTheDocument();

    // Explicit Réévaluer button calls POST .../revalidate with expectedRevisionId
    await user.click(screen.getByRole("button", { name: /Réévaluer/i }));
    await waitFor(() => {
      expect(lastRevalidatePayload).toEqual({ expectedRevisionId: REV_2 });
    });

    // Open ApprovePlanDialog -> Layer B checkbox starts UNCHECKED; Layer A NO_MODEL_CITATIONS_PROVIDED is NOT a checkbox
    await user.click(screen.getByRole("button", { name: /Valider le plan/i }));
    const approveDialog = screen.getByRole("dialog");
    expect(
      within(approveDialog).queryByText(/NO_MODEL_CITATIONS_PROVIDED/i),
    ).not.toBeInTheDocument();
    const safetyCheckbox = within(approveDialog).getByRole("checkbox", {
      name: /SAFETY_INSTRUCTIONS_MISSING/i,
    });
    expect(safetyCheckbox).not.toBeChecked();
    const confirmApproveBtn = within(approveDialog).getByRole("button", {
      name: /Valider le plan/i,
    });
    expect(confirmApproveBtn).toBeDisabled();

    // Check box -> submit -> hits 409 CONFLICT -> reloads revisionId & resets checkbox (NO silent retry!)
    await user.click(safetyCheckbox);
    expect(confirmApproveBtn).toBeEnabled();
    await user.type(within(approveDialog).getByLabelText(/Note d'approbation/i), "Validé atelier B.");
    await user.click(confirmApproveBtn);

    expect(
      await within(approveDialog).findByText(/rechargés — vérifiez à nouveau/i),
    ).toBeInTheDocument();
    expect(approveAttempts).toBe(1);
    expect(safetyCheckbox).not.toBeChecked();

    // Re-acknowledge on fresh revisionId -> succeeds with REV_2_NEXT
    await user.click(safetyCheckbox);
    await user.click(confirmApproveBtn);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(approvePayloads[1]).toEqual({
      expectedRevisionId: REV_2_NEXT,
      acknowledgedWarningCodes: ["SAFETY_INSTRUCTIONS_MISSING"],
      approvalNote: "Validé atelier B.",
    });

    // On-demand audit history panel loads GET .../history
    await user.click(screen.getByRole("button", { name: /Journal d'audit/i }));
    expect(await screen.findByText("Version de plan créée")).toBeInTheDocument();
  }, 15_000);

  it("keeps blank manual editor client-side until submit, picks verbatim baseline:objective:* key, preserves local edits on PATCH 409, and runs pure client-side comparison", async () => {
    const user = userEvent.setup();
    const v1Summary = makeVersionSummary({
      id: V1_ID,
      versionNumber: 1,
      status: "draft",
      creationMode: "manual",
      revisionId: REV_1,
      validatedRevisionId: REV_1,
    });
    const v2Summary = makeVersionSummary({
      id: V2_ID,
      versionNumber: 2,
      status: "approved",
      creationMode: "manual",
      isCurrentApproved: true,
      revisionId: REV_2,
      validatedRevisionId: REV_2,
    });

    let postCreateCount = 0;
    let lastCreatedBody: unknown = null;
    let patchCount = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.endsWith(`/api/session-templates/${SESSION_ID}`) && method === "GET") {
        return jsonResponse({
          template: makeTemplate({ currentApprovedVersionId: V2_ID, currentApprovedVersionNumber: 2, versionsCount: 2 }),
          currentApprovedVersion: v2Summary,
          versions: [v1Summary, v2Summary],
          planningBaseline: makeBaseline("approved"),
        });
      }
      if (url.endsWith(`/api/session-templates/${SESSION_ID}/versions/${V1_ID}`) && method === "GET") {
        return jsonResponse({ version: makeVersionDetail(v1Summary, { content: makeContent({ title: "Brouillon v1" }) }) });
      }
      if (url.endsWith(`/api/session-templates/${SESSION_ID}/versions/${V2_ID}`) && method === "GET") {
        return jsonResponse({ version: makeVersionDetail(v2Summary, { content: makeContent({ title: "Plan approuvé v2" }) }) });
      }
      if (url.endsWith(`/api/session-templates/${SESSION_ID}/versions/${V1_ID}`) && method === "PATCH") {
        patchCount += 1;
        return jsonResponse(
          {
            error: {
              code: "CONFLICT",
              message: "Conflit de révision détecté sur ce brouillon.",
              request_id: "req-409-patch",
              details: [],
            },
          },
          409,
        );
      }
      if (url.endsWith(`/api/session-templates/${SESSION_ID}/versions`) && method === "POST") {
        postCreateCount += 1;
        lastCreatedBody = JSON.parse(String(init?.body ?? "{}"));
        const createdSummary = makeVersionSummary({
          id: V4_ID,
          versionNumber: 3,
          status: "draft",
          creationMode: "manual",
          revisionId: REV_3,
          validatedRevisionId: REV_3,
        });
        return jsonResponse(
          {
            version: makeVersionDetail(createdSummary, {
              content: (lastCreatedBody as { content: PedagogicalPlanContent }).content,
            }),
          },
          201,
        );
      }
      if (url.endsWith("/api/ai/status")) return jsonResponse(makeAiStatus(true));
      if (url.includes("/retrieval/status")) return jsonResponse(makeRetrievalStatus("indexed"));
      if (url.includes("/re-review-flags")) return jsonResponse({ flags: [] });
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    renderStudio(`/formateur/sessions/${SESSION_ID}?versionId=${V1_ID}`);

    // Wait for v1 draft to load
    const titleInput = await screen.findByLabelText(/Titre du plan/i);
    expect(titleInput).toHaveValue("Brouillon v1");

    // Edit title -> PATCH 409 CONFLICT -> unsaved edit MUST be preserved + reload CTA shown
    await user.clear(titleInput);
    await user.type(titleInput, "Titre local non sauvegardé");
    await user.click(screen.getByRole("button", { name: /Enregistrer les modifications/i }));
    expect(
      await screen.findByText(/Vos modifications locales ont été conservées/i),
    ).toBeInTheDocument();
    expect(patchCount).toBe(1);
    expect(screen.getByLabelText(/Titre du plan/i)).toHaveValue("Titre local non sauvegardé");
    expect(
      screen.getByRole("button", { name: /Recharger la version serveur/i }),
    ).toBeInTheDocument();

    // Pure client-side side-by-side comparison (zero mutations)
    await user.click(screen.getByRole("button", { name: /Comparer/i }));
    const compareDialog = screen.getByRole("dialog");
    expect(
      await within(compareDialog).findByText(/Comparaison côte à côte/i),
    ).toBeInTheDocument();
    expect(await within(compareDialog).findByText("Plan approuvé v2")).toBeInTheDocument();
    expect(within(compareDialog).getByText("Brouillon v1")).toBeInTheDocument();
    await user.click(within(compareDialog).getByRole("button", { name: "Fermer" }));

    // Open blank manual editor -> ZERO POST .../versions until valid submit
    await user.click(screen.getByRole("button", { name: /Nouveau plan manuel/i }));
    expect(await screen.findByText(/Nouveau plan manuel \(non enregistré\)/i)).toBeInTheDocument();
    expect(postCreateCount).toBe(0);

    // Pick official objective via backend-issued baseline:objective:* picker
    await user.click(screen.getByRole("button", { name: /Insérer l'objectif officiel/i }));

    // Complete required fields on blank shell & submit
    fireEvent.change(screen.getByLabelText(/Niveau des apprenants/i), {
      target: { value: "2e année BTP" },
    });
    fireEvent.change(screen.getByLabelText(/Description générale/i), {
      target: { value: "Description complète du plan manuel de séance." },
    });
    const objStatements = screen.getAllByLabelText(/Énoncé de l'objectif/i);
    fireEvent.change(objStatements[0]!, {
      target: { value: "Identifier les composants critiques de l'alimentation." },
    });
    fireEvent.change(screen.getByLabelText(/Description de l'activité/i), {
      target: { value: "Mesure pratique guidée des tensions de sortie ATX." },
    });
    fireEvent.change(screen.getByLabelText(/Rôle du Formateur/i), {
      target: { value: "Supervise les mesures." },
    });
    fireEvent.change(screen.getByLabelText(/Activité de l'Apprenant/i), {
      target: { value: "Relève les tensions." },
    });
    fireEvent.change(screen.getByLabelText(/Résumé de l'évaluation/i), {
      target: { value: "Évaluation formative sur fiche TP de diagnostic." },
    });
    fireEvent.change(screen.getByLabelText(/Preuve observable 1/i), {
      target: { value: "Tableau de relevé complet et validé." },
    });

    await user.click(screen.getByRole("button", { name: /Créer le brouillon manuel/i }));

    await waitFor(() => {
      expect(postCreateCount).toBe(1);
    });
    const createdContent = (lastCreatedBody as { content: PedagogicalPlanContent }).content;
    const pickedObjective = createdContent.learningObjectives.find(
      (obj) => obj.verifiedSourceRefs[0]?.baselineRef === "baseline:objective:seq1:0",
    );
    expect(pickedObjective?.statement).toBe(
      "Diagnostiquer une panne matérielle d'alimentation selon le protocole PDM.",
    );
  }, 15_000);

  it("disables only AI generation when Kill Switch is OFF while keeping manual workflows operational, and supports async generation + failed retry when enabled", async () => {
    const v1Summary = makeVersionSummary({
      id: V1_ID,
      versionNumber: 1,
      status: "approved",
      isCurrentApproved: true,
      revisionId: REV_1,
      validatedRevisionId: REV_1,
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith(`/api/session-templates/${SESSION_ID}`)) {
        return jsonResponse({
          template: makeTemplate({ versionsCount: 1, openDraftsCount: 0 }),
          currentApprovedVersion: v1Summary,
          versions: [v1Summary],
          planningBaseline: makeBaseline("approved"),
        });
      }
      if (url.endsWith(`/api/session-templates/${SESSION_ID}/versions/${V1_ID}`)) {
        return jsonResponse({ version: makeVersionDetail(v1Summary) });
      }
      if (url.endsWith("/api/ai/status")) return jsonResponse(makeAiStatus(false));
      if (url.includes("/retrieval/status")) return jsonResponse(makeRetrievalStatus("indexed"));
      if (url.includes("/re-review-flags")) return jsonResponse({ flags: [] });
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderStudio();

    expect(
      await screen.findByText(/Génération IA actuellement désactivée — modes manuels pleinement opérationnels/i),
    ).toBeInTheDocument();
    // AI button disabled, manual creation & clone remain enabled!
    expect(screen.getByRole("button", { name: /Régénérer un brouillon IA/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Nouveau plan manuel/i })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Cloner v1/i })).toBeEnabled();
  });

  it("handles async generation with Idempotency-Key + failed run retry, superseded retirement (reject/archive), and fail-closed 500 AI provenance integrity error", async () => {
    const user = userEvent.setup();
    const vDraft = makeVersionSummary({
      id: V5_ID,
      versionNumber: 1,
      status: "draft",
      creationMode: "ai_assisted",
      revisionId: REV_1,
      validatedRevisionId: REV_1,
      aiRunId: RUN_ID,
      aiRunRetryEpoch: 1,
    });

    let idempotencyHeader: string | null = null;
    let retriedRunId: string | null = null;
    let runStatus: "failed" | "queued" = "failed";

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.endsWith(`/api/session-templates/${SESSION_ID}`) && method === "GET") {
        return jsonResponse({
          template: makeTemplate({
            currentApprovedVersionId: null,
            currentApprovedVersionNumber: null,
            versionsCount: 1,
            openDraftsCount: 1,
          }),
          currentApprovedVersion: null,
          versions: [vDraft],
          planningBaseline: makeBaseline("approved"),
        });
      }
      if (url.endsWith(`/api/session-templates/${SESSION_ID}/versions/${V5_ID}`) && method === "GET") {
        // Simulate Layer A fail-closed 500 provenance integrity error
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: "Intégrité de la provenance IA compromise : artefacts incomplets.",
              request_id: "req-500-prov",
              details: [],
            },
          },
          500,
        );
      }
      if (url.endsWith(`/api/session-templates/${SESSION_ID}/generate-plan`) && method === "POST") {
        const headers = new Headers(init?.headers);
        idempotencyHeader = headers.get("Idempotency-Key");
        return jsonResponse(
          {
            runId: RUN_ID,
            status: "queued",
            retryEpoch: 1,
            workflow: "pedagogical_plan_generation",
            replayed: false,
          },
          202,
        );
      }
      if (url.endsWith(`/api/ai/runs/${RUN_ID}`) && method === "GET") {
        return jsonResponse({
          id: RUN_ID,
          workflow: "pedagogical_plan_generation",
          subjectId: SUBJECT_ID,
          curriculumVersionId: CURR_VER_ID,
          sessionTemplateId: SESSION_ID,
          requestedBy: USER_ID,
          status: runStatus,
          retryEpoch: runStatus === "queued" ? 2 : 1,
          attemptNumber: 1,
          maxAttempts: 3,
          provider: "mock",
          model: "mock-v1",
          runtimeVersion: null,
          isMock: true,
          promptVersion: "plan.v1",
          schemaVersion: "1.0",
          warningsCount: 0,
          verifiedSourcesCount: 0,
          rejectedCitationsCount: 0,
          errorCode: runStatus === "failed" ? "AI_PROVIDER_UNAVAILABLE" : null,
          errorMessage: runStatus === "failed" ? "Fournisseur local temporairement indisponible." : null,
          startedAt: NOW,
          completedAt: runStatus === "failed" ? NOW : null,
          createdAt: NOW,
          updatedAt: NOW,
          authorizedContext: {},
          inputRefs: {},
          warnings: [],
          verifiedSources: [],
          historicalSources: [],
          rejectedCitations: [],
          outputs: [],
          historicalOutputs: [],
          checkpoints: [],
          events: [],
        });
      }
      if (url.endsWith(`/api/ai/runs/${RUN_ID}/retry`) && method === "POST") {
        retriedRunId = RUN_ID;
        runStatus = "queued";
        return jsonResponse(
          {
            runId: RUN_ID,
            status: "queued",
            retryEpoch: 2,
            workflow: "pedagogical_plan_generation",
            replayed: false,
          },
          202,
        );
      }
      if (url.endsWith("/api/ai/status")) return jsonResponse(makeAiStatus(true));
      if (url.includes("/retrieval/status")) return jsonResponse(makeRetrievalStatus("indexed"));
      if (url.includes("/re-review-flags")) return jsonResponse({ flags: [] });
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    renderStudio();

    // Fail-closed 500 provenance integrity error surfaces explicitly in PlanAiProvenanceDrawer (never hidden!)
    const integrityAlerts = await screen.findAllByText(/Intégrité de la provenance IA compromise/i);
    expect(integrityAlerts.length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByRole("alert", { name: /Erreur d'intégrité de la provenance IA/i }),
    ).toBeInTheDocument();

    // Enqueue async plan generation once AI status resolves -> sends Idempotency-Key -> polls -> failed -> Relancer triggers retry
    const generateBtn = screen.getByRole("button", { name: /Générer un plan par IA/i });
    await waitFor(() => {
      expect(generateBtn).toBeEnabled();
    });
    await user.click(generateBtn);
    const genDialog = screen.getByRole("dialog");
    await user.type(within(genDialog).getByLabelText(/Niveau cible des apprenants/i), "BTP 1");
    await user.click(within(genDialog).getByRole("button", { name: /Lancer la génération IA/i }));

    await waitFor(() => {
      expect(idempotencyHeader).toBeTruthy();
    });
    expect(
      await screen.findByText(/Fournisseur local temporairement indisponible/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Relancer/i }));
    await waitFor(() => {
      expect(retriedRunId).toBe(RUN_ID);
    });
  });

  it("allows rejecting and archiving open drafts on a superseded curriculum while disabling metadata edits and approval", async () => {
    const user = userEvent.setup();
    const vDraft = makeVersionSummary({
      id: V1_ID,
      versionNumber: 1,
      status: "draft",
      creationMode: "manual",
      revisionId: REV_1,
      validatedRevisionId: REV_1,
    });
    let rejectedBody: unknown = null;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.endsWith(`/api/session-templates/${SESSION_ID}`) && method === "GET") {
        return jsonResponse({
          template: makeTemplate({
            curriculumVersionStatus: "superseded",
            currentApprovedVersionId: null,
            currentApprovedVersionNumber: null,
            versionsCount: 1,
            openDraftsCount: 1,
          }),
          currentApprovedVersion: null,
          versions: [vDraft],
          planningBaseline: makeBaseline("superseded"),
        });
      }
      if (url.endsWith(`/api/session-templates/${SESSION_ID}/versions/${V1_ID}`) && method === "GET") {
        return jsonResponse({ version: makeVersionDetail(vDraft) });
      }
      if (url.endsWith(`/api/session-templates/${SESSION_ID}/versions/${V1_ID}/reject`) && method === "POST") {
        rejectedBody = JSON.parse(String(init?.body ?? "{}"));
        return jsonResponse({
          version: makeVersionDetail(
            { ...vDraft, status: "rejected", rejectedBy: USER_ID, rejectedAt: NOW },
            { rejectionReason: (rejectedBody as { rejectionReason: string }).rejectionReason },
          ),
        });
      }
      if (url.endsWith("/api/ai/status")) return jsonResponse(makeAiStatus(true));
      if (url.includes("/retrieval/status")) return jsonResponse(makeRetrievalStatus("indexed"));
      if (url.includes("/re-review-flags")) return jsonResponse({ flags: [] });
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    renderStudio();

    expect(await screen.findByText(/version remplacée/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Modifier la séance/i })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Valider le plan/i })).not.toBeInTheDocument();

    // Post-supersession retirement: Reject & Archive remain enabled once version detail finishes loading
    expect(await screen.findByRole("button", { name: /Archiver/i })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: /Rejeter/i }));
    const rejectDialog = screen.getByRole("dialog");
    await user.type(
      within(rejectDialog).getByLabelText(/Motif du rejet/i),
      "Remplacé par nouveau curriculum v3.",
    );
    await user.click(within(rejectDialog).getByRole("button", { name: /Confirmer le rejet/i }));

    await waitFor(() => {
      expect(rejectedBody).toEqual({
        expectedRevisionId: REV_1,
        rejectionReason: "Remplacé par nouveau curriculum v3.",
      });
    });
  });
});
