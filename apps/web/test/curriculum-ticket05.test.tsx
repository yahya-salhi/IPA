import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AmendmentCompatibilityRecord,
  CurriculumCompareResponse,
  CurriculumReReviewFlagDto,
  CurriculumVersionSummaryDto,
  ExtractionResponse,
  InstructorAmendmentDto,
  SourceDocument,
  SourceDocumentVersionHistoryResponse,
  Subject,
} from "@ipa/contracts";
import { CurriculumStudioPage } from "../src/features/curriculum/CurriculumStudioPage";

const SUBJECT_ID = "11111111-1111-4111-8111-111111111111";
const PDM_DOC_ID = "22222222-2222-4222-8222-222222222222";
const PDM_V1_ID = "33333333-3333-4333-8333-333333333333";
const PDM_V2_ID = "33333333-3333-4333-8333-333333333334";
const VERSION_1_ID = "66666666-6666-4666-8666-666666666666";
const VERSION_2_ID = "77777777-7777-4777-8777-777777777777";
const USER_ID = "88888888-8888-4888-8888-888888888888";
const GROUP_1_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AMENDMENT_1_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const AMENDMENT_2_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const COMPAT_1_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const COMPAT_2_ID = "dddddddd-dddd-4ddd-8ddd-ddddddddddde";
const STRUCT_FLAG_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const AMEND_FLAG_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff";

const PDM_REF = { documentId: PDM_DOC_ID, documentVersionId: PDM_V1_ID, location: "page 1" };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeSubject(): Subject {
  return {
    id: SUBJECT_ID,
    code: "MAINT-T05",
    name: "Maintenance informatique",
    moduleNumber: null,
    description: "Programme pilote",
    targetAudience: "BTP",
    plannedHours: 40,
    status: "active",
    createdAt: "2026-11-20T10:00:00.000Z",
    updatedAt: "2026-11-20T10:00:00.000Z",
  };
}

function makeSource(): SourceDocument {
  return {
    id: PDM_DOC_ID,
    versionId: PDM_V2_ID,
    subjectId: SUBJECT_ID,
    category: "pdm",
    originalFilename: "pdm_v2.pdf",
    mimeType: "application/pdf",
    sizeBytes: 4096,
    sha256: "b".repeat(64),
    storageKey: "pdm_v2.pdf",
    versionNumber: 2,
    parserVersion: "1.0.0",
    uploadedBy: USER_ID,
    uploadedAt: "2026-11-24T10:00:00.000Z",
  };
}

function makeSourceHistory(): SourceDocumentVersionHistoryResponse {
  return {
    documentId: PDM_DOC_ID,
    subjectId: SUBJECT_ID,
    category: "pdm",
    currentVersionId: PDM_V2_ID,
    versions: [
      {
        id: PDM_V2_ID,
        documentId: PDM_DOC_ID,
        subjectId: SUBJECT_ID,
        category: "pdm",
        versionNumber: 2,
        originalFilename: "pdm_v2.pdf",
        mimeType: "application/pdf",
        sizeBytes: 4096,
        sha256: "b".repeat(64),
        parserVersion: "1.0.0",
        extractionStatus: "extracted",
        extractedAt: "2026-11-24T10:05:00.000Z",
        uploadedBy: USER_ID,
        uploadedAt: "2026-11-24T10:00:00.000Z",
        isCurrent: true,
      },
      {
        id: PDM_V1_ID,
        documentId: PDM_DOC_ID,
        subjectId: SUBJECT_ID,
        category: "pdm",
        versionNumber: 1,
        originalFilename: "pdm_v1_original.pdf",
        mimeType: "application/pdf",
        sizeBytes: 2048,
        sha256: "a".repeat(64),
        parserVersion: "1.0.0",
        extractionStatus: "extracted",
        extractedAt: "2026-11-23T10:05:00.000Z",
        uploadedBy: USER_ID,
        uploadedAt: "2026-11-23T10:00:00.000Z",
        isCurrent: false,
      },
    ],
  };
}

function makeExtraction(
  versionId: string,
  versionNumber: number,
  status: "draft" | "approved" | "superseded",
): ExtractionResponse {
  return {
    versionId,
    proposal: {
      subjectId: SUBJECT_ID,
      approvedTotalsHours: { value: versionNumber === 1 ? 35 : 40, references: [PDM_REF] },
      modules: [
        {
          moduleNumber: { value: "01", references: [PDM_REF] },
          normalizedModuleNumber: "1",
          code: { value: "M01", references: [PDM_REF] },
          title: {
            value:
              versionNumber === 1 ? "Maintenance matérielle" : "Maintenance matérielle avancée",
            references: [PDM_REF],
          },
          plannedHours: { value: versionNumber === 1 ? 35 : 40, references: [PDM_REF] },
          objectives: [],
          competencyCodes: [{ value: "C01", references: [PDM_REF] }],
          evaluationCriteriaCodes: [],
          sourceCoverage: ["pdm"],
          occurrenceIds: [],
        },
      ],
      sequences: [
        {
          code: { value: "S01", references: [PDM_REF] },
          moduleCode: { value: "M01", references: [PDM_REF] },
          title: { value: "Diagnostic BIOS", references: [PDM_REF] },
          plannedHours: { value: versionNumber === 1 ? 35 : 40, references: [PDM_REF] },
          objectives: [{ value: "Diagnostiquer un PC", references: [PDM_REF] }],
          competencyCodes: [{ value: "C01", references: [PDM_REF] }],
          seances: [
            {
              title: { value: "Séance 1 — BIOS", references: [PDM_REF] },
              plannedMinutes: { value: 120, references: [PDM_REF] },
            },
          ],
        },
      ],
      competencies: [
        {
          code: { value: "C01", references: [PDM_REF] },
          description: { value: "Diagnostiquer un poste", references: [PDM_REF] },
          origin: "official",
        },
      ],
      evaluationCriteria: [],
      conflicts: [],
      unmappedLocations: [],
      moduleOccurrences: [],
      unassignedOccurrences: [],
    },
    issues: [],
    version: {
      versionNumber,
      status,
      staleRevision: false,
      approvedBy: status === "draft" ? null : USER_ID,
      approvedAt: status === "draft" ? null : "2026-11-24T09:00:00.000Z",
    },
    appliedCorrections: [],
  };
}

function makeCompareResponse(): CurriculumCompareResponse {
  return {
    subjectId: SUBJECT_ID,
    fromVersion: {
      id: VERSION_1_ID,
      subjectId: SUBJECT_ID,
      versionNumber: 1,
      status: "superseded",
      staleRevision: false,
      approvedBy: USER_ID,
      approvedAt: "2026-11-23T11:00:00.000Z",
    },
    toVersion: {
      id: VERSION_2_ID,
      subjectId: SUBJECT_ID,
      versionNumber: 2,
      status: "approved",
      staleRevision: false,
      supersedesVersionId: VERSION_1_ID,
      approvedBy: USER_ID,
      approvedAt: "2026-11-24T11:00:00.000Z",
    },
    diff: {
      officialTotalHours: { changeKind: "modified", before: 35, after: 40 },
      modules: [
        {
          key: "module:1",
          label: "01 — Maintenance matérielle avancée",
          parentKey: null,
          changeKind: "modified",
          changedFields: [{ field: "plannedHours", before: 35, after: 40 }],
        },
      ],
      sequences: [
        {
          key: "module:1|sequence:S01",
          label: "S01 — Diagnostic BIOS",
          parentKey: "module:1",
          changeKind: "unchanged",
          changedFields: [],
        },
      ],
      seances: [
        {
          key: "module:1|sequence:S01|seance:SÉANCE 1 — BIOS",
          label: "S01 — Séance 1 — BIOS",
          parentKey: "module:1|sequence:S01",
          changeKind: "unchanged",
          changedFields: [],
        },
      ],
      competencies: [],
      evaluationCriteria: [],
      sourceVersions: [
        {
          documentId: PDM_DOC_ID,
          category: "pdm",
          changeKind: "modified",
          fromVersion: {
            versionId: PDM_V1_ID,
            versionNumber: 1,
            originalFilename: "pdm_v1_original.pdf",
            sha256: "a".repeat(64),
          },
          toVersion: {
            versionId: PDM_V2_ID,
            versionNumber: 2,
            originalFilename: "pdm_v2.pdf",
            sha256: "b".repeat(64),
          },
        },
      ],
      summary: { addedCount: 0, removedCount: 0, modifiedCount: 3, unchangedCount: 2 },
    },
  };
}

function makeAmendment(overrides: Partial<InstructorAmendmentDto> = {}): InstructorAmendmentDto {
  return {
    id: AMENDMENT_1_ID,
    subjectId: SUBJECT_ID,
    amendmentGroupId: GROUP_1_ID,
    versionNumber: 1,
    pinnedCurriculumVersionId: VERSION_1_ID,
    pinnedCurriculumVersionNumber: 1,
    pinnedCurriculumVersionStatus: "superseded",
    origin: "instructor_defined",
    kind: "example",
    visibility: "apprenant",
    title: "Exemple atelier BIOS",
    content: "Procédure locale adaptée aux postes du laboratoire.",
    reason: "Parc matériel spécifique à la salle 2.",
    affectedSessions: [
      {
        scopeType: "seance",
        moduleCode: "M01",
        normalizedModuleNumber: "1",
        sequenceCode: "S01",
        seanceSortOrder: 0,
        seanceTitle: "Séance 1 — BIOS",
        label: "M01 · S01 · Séance 1 — BIOS",
      },
    ],
    lifecycleStatus: "approved",
    authorId: USER_ID,
    reviewedBy: USER_ID,
    reviewedAt: "2026-11-23T12:00:00.000Z",
    reviewNote: "Validé sur v1",
    supersededById: null,
    isCurrentApproved: true,
    canApprove: false,
    eligibility: "confirmation_required",
    enrichmentCompatibilityConfirmed: false,
    confirmedVersions: [],
    createdAt: "2026-11-23T11:30:00.000Z",
    updatedAt: "2026-11-23T12:00:00.000Z",
    ...overrides,
  };
}

function renderStudio(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(
    [
      { path: "/formateur/subjects/:subjectId/curriculum", element: <CurriculumStudioPage /> },
      { path: "/formateur/curriculum/:versionId", element: <CurriculumStudioPage /> },
      { path: "/formateur/subjects", element: <div>Liste des matières</div> },
    ],
    { initialEntries: [initialEntry] },
  );
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Ticket 05 — Three Workspaces, Amendments, Comparison & Deep-link", () => {
  it("supports official source version history and full amendment lifecycle (draft -> in_review -> approval lock on draft -> reject -> vN+1)", async () => {
    const user = userEvent.setup({ delay: null });
    const versions: CurriculumVersionSummaryDto[] = [
      {
        id: VERSION_1_ID,
        subjectId: SUBJECT_ID,
        versionNumber: 1,
        status: "draft",
        staleRevision: false,
        approvedBy: null,
        approvedAt: null,
      },
    ];
    let amendments: InstructorAmendmentDto[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const pathname = new URL(url, "http://localhost").pathname;
      const method = init?.method ?? "GET";

      if (pathname === "/api/subjects") return jsonResponse({ subjects: [makeSubject()] });
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/sources`)
        return jsonResponse({ documents: [makeSource()] });
      if (pathname === `/api/curriculum/sources/${PDM_DOC_ID}/versions`)
        return jsonResponse(makeSourceHistory());
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/versions`)
        return jsonResponse({ versions });
      if (pathname === `/api/curriculum/versions/${VERSION_1_ID}`)
        return jsonResponse(makeExtraction(VERSION_1_ID, 1, "draft"));
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/amendments` && method === "GET") {
        return jsonResponse({ targetCurriculumVersionId: null, amendments });
      }
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/amendments` && method === "POST") {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        const created = makeAmendment({
          id: AMENDMENT_1_ID,
          versionNumber: 1,
          pinnedCurriculumVersionId: VERSION_1_ID,
          pinnedCurriculumVersionNumber: 1,
          pinnedCurriculumVersionStatus: "draft",
          title: String(body.title),
          content: String(body.content),
          reason: String(body.reason),
          lifecycleStatus: "draft",
          reviewedBy: null,
          reviewedAt: null,
          reviewNote: null,
          isCurrentApproved: false,
          canApprove: false,
          eligibility: "not_eligible",
        });
        amendments = [created];
        return jsonResponse({ amendment: created }, 201);
      }
      if (pathname === `/api/curriculum/amendments/${AMENDMENT_1_ID}/submit`) {
        amendments = amendments.map((a) =>
          a.id === AMENDMENT_1_ID ? { ...a, lifecycleStatus: "in_review", canApprove: false } : a,
        );
        return jsonResponse({ amendment: amendments[0] });
      }
      if (pathname === `/api/curriculum/amendments/${AMENDMENT_1_ID}/reject`) {
        const body = JSON.parse(String(init?.body)) as { reviewNote: string };
        amendments = amendments.map((a) =>
          a.id === AMENDMENT_1_ID
            ? {
                ...a,
                lifecycleStatus: "rejected",
                reviewedBy: USER_ID,
                reviewedAt: "2026-11-24T11:00:00.000Z",
                reviewNote: body.reviewNote,
              }
            : a,
        );
        return jsonResponse({ amendment: amendments[0] });
      }
      if (pathname === `/api/curriculum/amendments/${AMENDMENT_1_ID}/versions`) {
        const body = JSON.parse(String(init?.body)) as { title?: string };
        const v2 = makeAmendment({
          id: AMENDMENT_2_ID,
          versionNumber: 2,
          pinnedCurriculumVersionId: VERSION_1_ID,
          pinnedCurriculumVersionNumber: 1,
          pinnedCurriculumVersionStatus: "draft",
          title: body.title ?? "Exemple v2",
          lifecycleStatus: "draft",
          reviewedBy: null,
          reviewedAt: null,
          reviewNote: null,
          isCurrentApproved: false,
          canApprove: false,
          eligibility: "not_eligible",
        });
        amendments = [v2, ...amendments];
        return jsonResponse({ amendment: v2 }, 201);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    renderStudio(`/formateur/subjects/${SUBJECT_ID}/curriculum`);

    // 1. Inspect immutable source version history in Workspace 1
    await user.click(await screen.findByRole("button", { name: /1\. Importer/i }));
    await user.click(await screen.findByRole("button", { name: /Historique des versions/i }));
    expect(await screen.findByText("pdm_v1_original.pdf")).toBeInTheDocument();
    expect(screen.getByText("Version actuelle")).toBeInTheDocument();
    expect(screen.getByText("Historique immuable")).toBeInTheDocument();

    // 2. Switch to Workspace 2 (Enrichissement pédagogique)
    await user.click(screen.getByRole("tab", { name: /Enrichissement pédagogique/i }));
    expect(await screen.findByText(/instructor_defined/i)).toBeInTheDocument();
    expect(screen.getByText(/Aucun amendement Formateur enregistré/i)).toBeInTheDocument();

    // 3. Create draft amendment selecting canonical target from official v1
    await user.click(screen.getByRole("button", { name: /Nouvel amendement/i }));
    await user.type(screen.getByLabelText(/Titre de l'amendement/i), "Exemple diagnostic local");
    await user.type(
      screen.getByLabelText(/Contenu pédagogique/i),
      "Vérification des bips POST sur cartes ATX.",
    );
    await user.type(
      screen.getByLabelText(/Justification pédagogique/i),
      "Matériel spécifique de la salle 2.",
    );
    const seanceCheckbox = await screen.findByRole("checkbox", { name: /Séance 1 — BIOS/i });
    await user.click(seanceCheckbox);
    await user.click(screen.getByRole("button", { name: /Créer l'amendement \(brouillon\)/i }));

    expect(await screen.findByText("Exemple diagnostic local")).toBeInTheDocument();
    expect(screen.getByText("Définie par le Formateur (non officielle)")).toBeInTheDocument();
    expect(screen.getByText("Non éligible")).toBeInTheDocument();

    // 4. Submit draft -> in_review: Approve is locked because pinned official v1 is still draft!
    await user.click(screen.getByRole("button", { name: /Soumettre pour révision/i }));
    expect(
      await screen.findByText(/Approbation verrouillée tant que la version officielle v1/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Modifier le brouillon/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Approuver l'amendement/i }),
    ).not.toBeInTheDocument();

    // 5. Reject with mandatory reason -> rejected -> create explicit v2 draft
    await user.click(screen.getByRole("button", { name: /^Rejeter$/i }));
    await user.type(
      screen.getByLabelText(/Motif de rejet/i),
      "Manque la consigne de sécurité ESD.",
    );
    await user.click(screen.getByRole("button", { name: /Confirmer le rejet/i }));
    expect(await screen.findByText("Rejeté")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Créer une nouvelle version \(v2\)/i }));
    const titleInput = screen.getByLabelText(/Titre de l'amendement/i);
    await user.clear(titleInput);
    await user.type(titleInput, "Exemple diagnostic local v2");
    await user.click(screen.getByRole("button", { name: /Créer le brouillon v2/i }));
    expect(await screen.findByText("Exemple diagnostic local v2")).toBeInTheDocument();
  }, 15000);

  it("handles compatibility confirmation, revocation, reconfirmation, comparison diff, and strict structural vs amendment re-review separation", async () => {
    const user = userEvent.setup();
    const versions: CurriculumVersionSummaryDto[] = [
      {
        id: VERSION_2_ID,
        subjectId: SUBJECT_ID,
        versionNumber: 2,
        status: "approved",
        staleRevision: false,
        approvedBy: USER_ID,
        approvedAt: "2026-11-24T11:00:00.000Z",
      },
      {
        id: VERSION_1_ID,
        subjectId: SUBJECT_ID,
        versionNumber: 1,
        status: "superseded",
        staleRevision: false,
        approvedBy: USER_ID,
        approvedAt: "2026-11-23T11:00:00.000Z",
      },
    ];

    let compatList: AmendmentCompatibilityRecord[] = [];
    let amendmentState = makeAmendment({
      eligibility: "confirmation_required",
      enrichmentCompatibilityConfirmed: false,
      confirmedVersions: [],
    });
    let flags: CurriculumReReviewFlagDto[] = [
      {
        id: STRUCT_FLAG_ID,
        subjectId: SUBJECT_ID,
        fromVersionId: VERSION_1_ID,
        fromVersionNumber: 1,
        toVersionId: VERSION_2_ID,
        toVersionNumber: 2,
        scopePolicy: "future_sessions_only",
        targetType: "module",
        targetId: null,
        targetKey: "module:1",
        changeSummary: "Module modifié entre v1 et v2 : 01 — Maintenance matérielle avancée",
        diffDetails: {},
        status: "pending_re_review",
        resolutionTrigger: null,
        resolutionRefId: null,
        resolvedBy: null,
        resolvedAt: null,
        resolutionNote: null,
        createdAt: "2026-11-24T11:00:00.000Z",
      },
      {
        id: AMEND_FLAG_ID,
        subjectId: SUBJECT_ID,
        fromVersionId: VERSION_1_ID,
        fromVersionNumber: 1,
        toVersionId: VERSION_2_ID,
        toVersionNumber: 2,
        scopePolicy: "future_sessions_only",
        targetType: "amendment",
        targetId: AMENDMENT_1_ID,
        targetKey: `amendment:${AMENDMENT_1_ID}`,
        changeSummary: "Amendement « Exemple atelier BIOS » : confirmation requise pour v2.",
        diffDetails: {},
        status: "pending_re_review",
        resolutionTrigger: null,
        resolutionRefId: null,
        resolvedBy: null,
        resolvedAt: null,
        resolutionNote: null,
        createdAt: "2026-11-24T11:00:00.000Z",
      },
    ];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const pathname = new URL(url, "http://localhost").pathname;
      const method = init?.method ?? "GET";

      if (pathname === "/api/subjects") return jsonResponse({ subjects: [makeSubject()] });
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/sources`)
        return jsonResponse({ documents: [makeSource()] });
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/versions`)
        return jsonResponse({ versions });
      if (pathname === `/api/curriculum/versions/${VERSION_2_ID}`)
        return jsonResponse(makeExtraction(VERSION_2_ID, 2, "approved"));
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/compare`)
        return jsonResponse(makeCompareResponse());
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/re-review-flags`)
        return jsonResponse({ flags });
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/amendments` && method === "GET")
        return jsonResponse({
          targetCurriculumVersionId: VERSION_2_ID,
          amendments: [amendmentState],
        });
      if (pathname === `/api/curriculum/amendments/${AMENDMENT_1_ID}/compatibility`) {
        const isReconfirm = compatList.length > 0;
        const newCompat: AmendmentCompatibilityRecord = {
          id: isReconfirm ? COMPAT_2_ID : COMPAT_1_ID,
          amendmentId: AMENDMENT_1_ID,
          curriculumVersionId: VERSION_2_ID,
          curriculumVersionNumber: 2,
          confirmedBy: USER_ID,
          confirmedAt: "2026-11-24T12:00:00.000Z",
          note: isReconfirm ? "Reconfirmé" : "Confirmé sur v2",
          revokedBy: null,
          revokedAt: null,
          revocationReason: null,
          isActive: true,
        };
        compatList = [newCompat, ...compatList];
        amendmentState = {
          ...amendmentState,
          eligibility: "usable",
          enrichmentCompatibilityConfirmed: true,
          confirmedVersions: compatList,
        };
        // Only resolves amendment flag; structural flag stays pending_re_review!
        flags = flags.map((f) =>
          f.id === AMEND_FLAG_ID
            ? {
                ...f,
                status: "resolved",
                resolutionTrigger: "compatibility_confirmed",
                resolutionRefId: newCompat.id,
                resolvedBy: USER_ID,
                resolvedAt: "2026-11-24T12:00:00.000Z",
              }
            : f,
        );
        return jsonResponse({ compatibility: newCompat, amendment: amendmentState }, 201);
      }
      if (
        url.endsWith(
          `/api/curriculum/amendments/${AMENDMENT_1_ID}/compatibility/${COMPAT_1_ID}/revoke`,
        )
      ) {
        const body = JSON.parse(String(init?.body)) as { revocationReason: string };
        compatList = compatList.map((c) =>
          c.id === COMPAT_1_ID
            ? {
                ...c,
                isActive: false,
                revokedBy: USER_ID,
                revokedAt: "2026-11-24T12:15:00.000Z",
                revocationReason: body.revocationReason,
              }
            : c,
        );
        amendmentState = {
          ...amendmentState,
          eligibility: "confirmation_required",
          enrichmentCompatibilityConfirmed: false,
          confirmedVersions: compatList,
        };
        return jsonResponse({ compatibility: compatList[0], amendment: amendmentState });
      }
      if (url.endsWith(`/api/curriculum/re-review-flags/${STRUCT_FLAG_ID}/resolve`)) {
        const body = JSON.parse(String(init?.body)) as { resolutionNote: string };
        flags = flags.map((f) =>
          f.id === STRUCT_FLAG_ID
            ? {
                ...f,
                status: "resolved",
                resolutionTrigger: "structural_acknowledged",
                resolvedBy: USER_ID,
                resolvedAt: "2026-11-24T12:30:00.000Z",
                resolutionNote: body.resolutionNote,
              }
            : f,
        );
        return jsonResponse({ flag: flags.find((f) => f.id === STRUCT_FLAG_ID) });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    renderStudio(`/formateur/subjects/${SUBJECT_ID}/curriculum?tab=historique`);

    // 1. Workspace 3 renders timeline, read-only diff, and separated re-review flags
    expect(
      await screen.findByText(/Chronologie des versions officielles \(2\)/i),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/Comparaison côte à côte \(lecture seule\)/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Module modifié entre v1 et v2/i)).toBeInTheDocument();
    expect(screen.getByText(/Amendement « Exemple atelier BIOS »/i)).toBeInTheDocument();

    // 2. Navigate from amendment flag directly to Workspace 2 -> confirm compatibility -> revoke -> reconfirm
    await user.click(screen.getByRole("button", { name: /Examiner dans Enrichissement/i }));
    expect(await screen.findByText("Confirmation requise")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Confirmer la compatibilité avec v2/i }));
    await user.click(screen.getByRole("button", { name: /Valider la compatibilité pour v2/i }));
    expect(await screen.findByText("Utilisable sur v2")).toBeInTheDocument();

    // Revoke compatibility and verify historical revoked entry stays visible
    await user.click(screen.getByRole("button", { name: /Révoquer la compatibilité/i }));
    await user.type(screen.getByLabelText(/Motif de révocation/i), "Atelier modifié sur v2.");
    await user.click(screen.getByRole("button", { name: /Confirmer la révocation/i }));
    expect(await screen.findByText(/Révoquée \(historique conservé\)/i)).toBeInTheDocument();
    expect(screen.getByText("Confirmation requise")).toBeInTheDocument();

    // Reconfirm creates a second record while preserving the revoked one
    await user.click(screen.getByRole("button", { name: /Confirmer la compatibilité avec v2/i }));
    await user.click(screen.getByRole("button", { name: /Valider la compatibilité pour v2/i }));
    expect(await screen.findByText("Utilisable sur v2")).toBeInTheDocument();
    expect(screen.getByText(/Compatibilités confirmées ultérieurement \(2\)/i)).toBeInTheDocument();

    // 3. Return to Workspace 3: structural flag is STILL pending (never resolved by amendment confirmation!)
    await user.click(screen.getByRole("tab", { name: /Historique & Comparaison/i }));
    const resolveBtn = await screen.findByRole("button", { name: /Marquer comme révisé/i });
    await user.click(resolveBtn);
    await user.type(
      screen.getByLabelText(/Justification de prise en compte/i),
      "Changement 35h -> 40h pris en compte pour les prochaines séances.",
    );
    await user.click(screen.getByRole("button", { name: /Valider la révision structurelle/i }));
    await waitFor(() => {
      expect(screen.getByText(/Aucun signalement structurel en attente/i)).toBeInTheDocument();
    });
  });

  it("resolves /formateur/curriculum/:versionId deep link and renders safe access-denied UI on 403", async () => {
    // 1. Authorized deep link directly opens v1
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const pathname = new URL(url, "http://localhost").pathname;
      if (pathname === `/api/curriculum/versions/${VERSION_1_ID}`)
        return jsonResponse(makeExtraction(VERSION_1_ID, 1, "superseded"));
      if (pathname === "/api/subjects") return jsonResponse({ subjects: [makeSubject()] });
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/sources`)
        return jsonResponse({ documents: [makeSource()] });
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/versions`)
        return jsonResponse({
          versions: [
            {
              id: VERSION_1_ID,
              subjectId: SUBJECT_ID,
              versionNumber: 1,
              status: "superseded",
              staleRevision: false,
              approvedBy: USER_ID,
              approvedAt: "2026-11-23T11:00:00.000Z",
            },
          ],
        });
      throw new Error(`Unexpected request: ${url}`);
    });

    const firstRender = renderStudio(`/formateur/curriculum/${VERSION_1_ID}`);
    expect(
      await screen.findByText(/Curriculum Studio — Maintenance informatique/i),
    ).toBeInTheDocument();
    expect((await screen.findAllByText(/Remplacée · v1/i)).length).toBeGreaterThanOrEqual(1);
    firstRender.unmount();

    // 2. Unauthorized / cross-Formateur UUID -> 403 RESOURCE_NOT_ACCESSIBLE handled safely
    fetchMock.mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const pathname = new URL(url, "http://localhost").pathname;
      if (pathname.startsWith("/api/curriculum/versions/")) {
        return jsonResponse(
          {
            error: {
              code: "RESOURCE_NOT_ACCESSIBLE",
              message: "La ressource demandée n'est pas accessible.",
              request_id: "req-403",
              details: [],
            },
          },
          403,
        );
      }
      if (pathname === "/api/subjects") return jsonResponse({ subjects: [makeSubject()] });
      throw new Error(`Unexpected request: ${url}`);
    });

    renderStudio(`/formateur/curriculum/99999999-9999-4999-8999-999999999999`);
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(/Version inaccessible ou introuvable/i)).toBeInTheDocument();
    expect(
      within(alert).getByText(/La ressource demandée n'est pas accessible/i),
    ).toBeInTheDocument();
  });

  it("renders approval impact preview when approving draft v2 over approved v1 and handles workspace error state", async () => {
    const user = userEvent.setup({ delay: null });
    const versions: CurriculumVersionSummaryDto[] = [
      {
        id: VERSION_2_ID,
        subjectId: SUBJECT_ID,
        versionNumber: 2,
        status: "draft",
        staleRevision: false,
        approvedBy: null,
        approvedAt: null,
      },
      {
        id: VERSION_1_ID,
        subjectId: SUBJECT_ID,
        versionNumber: 1,
        status: "approved",
        staleRevision: false,
        approvedBy: USER_ID,
        approvedAt: "2026-11-23T11:00:00.000Z",
      },
    ];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const pathname = new URL(url, "http://localhost").pathname;
      if (pathname === "/api/subjects") return jsonResponse({ subjects: [makeSubject()] });
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/sources`)
        return jsonResponse({ documents: [makeSource()] });
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/versions`)
        return jsonResponse({ versions });
      if (pathname === `/api/curriculum/versions/${VERSION_2_ID}`)
        return jsonResponse(makeExtraction(VERSION_2_ID, 2, "draft"));
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/compare`)
        return jsonResponse(makeCompareResponse());
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/amendments`)
        return jsonResponse({
          targetCurriculumVersionId: VERSION_1_ID,
          amendments: [makeAmendment({ eligibility: "usable" })],
        });
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/re-review-flags`) {
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: "Erreur temporaire de lecture des signalements.",
              request_id: "req-err",
              details: [],
            },
          },
          500,
        );
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    renderStudio(`/formateur/subjects/${SUBJECT_ID}/curriculum?versionId=${VERSION_2_ID}`);

    // Step 4 shows real server-backed approval impact preview
    const approveStepButton = await screen.findByRole("button", { name: /4\. Approuver/i });
    await waitFor(() => expect(approveStepButton).toBeEnabled());
    await user.click(approveStepButton);
    expect(
      await screen.findByText(/Progression officielle : v2 remplacera v1/i),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/1 module\(s\) · 0 séquence\(s\) · 0 séance\(s\) modifiés\/retirés/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/1 amendement\(s\) approuvé\(s\) à reconfirmer sur v2/i),
    ).toBeInTheDocument();

    // Workspace 3 displays honest error alert when re-review flags fail to load
    await user.click(screen.getByRole("tab", { name: /Historique & Comparaison/i }));
    expect(
      await screen.findByText(/Erreur temporaire de lecture des signalements/i),
    ).toBeInTheDocument();
  });

  it("handles server mutation errors without unhandled rejections and filters obsolete targets on new version creation", async () => {
    const user = userEvent.setup({ delay: null });
    const versions: CurriculumVersionSummaryDto[] = [
      {
        id: VERSION_2_ID,
        subjectId: SUBJECT_ID,
        versionNumber: 2,
        status: "approved",
        staleRevision: false,
        approvedBy: USER_ID,
        approvedAt: "2026-11-24T11:00:00.000Z",
      },
      {
        id: VERSION_1_ID,
        subjectId: SUBJECT_ID,
        versionNumber: 1,
        status: "superseded",
        staleRevision: false,
        approvedBy: USER_ID,
        approvedAt: "2026-11-23T11:00:00.000Z",
      },
    ];

    const v2Extraction = makeExtraction(VERSION_2_ID, 2, "approved");
    // Rename séance in v2 so v1's affected session target no longer exists in v2.
    v2Extraction.proposal.sequences[0]!.seances[0]!.title.value = "Séance 1 — UEFI moderne";

    const v1Amendment = makeAmendment({
      id: AMENDMENT_1_ID,
      versionNumber: 1,
      pinnedCurriculumVersionId: VERSION_1_ID,
      pinnedCurriculumVersionNumber: 1,
      pinnedCurriculumVersionStatus: "superseded",
      lifecycleStatus: "approved",
      eligibility: "confirmation_required",
    });

    let compatAttempt = 0;
    let submittedTargets: unknown[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const pathname = new URL(url, "http://localhost").pathname;
      const method = init?.method ?? "GET";

      if (pathname === "/api/subjects") return jsonResponse({ subjects: [makeSubject()] });
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/sources`)
        return jsonResponse({ documents: [makeSource()] });
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/versions`)
        return jsonResponse({ versions });
      if (pathname === `/api/curriculum/versions/${VERSION_2_ID}`)
        return jsonResponse(v2Extraction);
      if (pathname === `/api/curriculum/subjects/${SUBJECT_ID}/amendments` && method === "GET")
        return jsonResponse({
          targetCurriculumVersionId: VERSION_2_ID,
          amendments: [v1Amendment],
        });
      if (pathname === `/api/curriculum/amendments/${AMENDMENT_1_ID}/compatibility`) {
        compatAttempt += 1;
        return jsonResponse(
          {
            error: {
              code: "CONFLICT",
              message: "Conflit simulé lors de la confirmation de compatibilité.",
              request_id: `req-compat-${compatAttempt}`,
              details: [],
            },
          },
          409,
        );
      }
      if (pathname === `/api/curriculum/amendments/${AMENDMENT_1_ID}/versions`) {
        const body = JSON.parse(String(init?.body)) as { affectedSessions?: unknown[] };
        submittedTargets = body.affectedSessions ?? [];
        const createdV2 = makeAmendment({
          id: AMENDMENT_2_ID,
          versionNumber: 2,
          pinnedCurriculumVersionId: VERSION_2_ID,
          pinnedCurriculumVersionNumber: 2,
          pinnedCurriculumVersionStatus: "approved",
          lifecycleStatus: "draft",
          isCurrentApproved: false,
          eligibility: "not_eligible",
        });
        return jsonResponse({ amendment: createdV2 }, 201);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    renderStudio(`/formateur/subjects/${SUBJECT_ID}/curriculum?tab=enrichissement`);

    // 1. Trigger a server 409 error on compatibility confirmation -> surfaces alert cleanly
    await user.click(
      await screen.findByRole("button", { name: /Confirmer la compatibilité avec v2/i }),
    );
    await user.click(screen.getByRole("button", { name: /Valider la compatibilité pour v2/i }));
    expect(
      await screen.findByText(/Conflit simulé lors de la confirmation de compatibilité/i),
    ).toBeInTheDocument();

    // 2. Open "Créer une nouvelle version (v2)" pinned to v2 -> obsolete v1 target is filtered with warning
    await user.click(screen.getByRole("button", { name: /Créer une nouvelle version \(v2\)/i }));
    expect(
      await screen.findByText(/1 cible\(s\) de la version précédente n'existent plus/i),
    ).toBeInTheDocument();

    // Submitting without picking a valid v2 target is blocked by @ipa/contracts Zod validation
    await user.click(screen.getByRole("button", { name: /Créer le brouillon v2/i }));
    expect(
      await screen.findByText(/Sélectionnez au moins un module, une séquence ou une séance/i),
    ).toBeInTheDocument();

    // Picking the valid v2 target succeeds cleanly
    await user.click(screen.getByRole("checkbox", { name: /Séance 1 — UEFI moderne/i }));
    await user.click(screen.getByRole("button", { name: /Créer le brouillon v2/i }));
    await waitFor(() => expect(submittedTargets).toHaveLength(1));
  }, 15000);
});
