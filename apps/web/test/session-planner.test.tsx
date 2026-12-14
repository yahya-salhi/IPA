import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  CurriculumReReviewFlagDto,
  CurriculumVersionHierarchyResponse,
  SessionTemplateSummary,
} from "@ipa/contracts";
import { fetchAiRuns } from "../src/features/ai-runs/ai-runs-api";
import { AiRunsPage } from "../src/features/ai-runs/AiRunsPage";
import { ReReviewFlagsPanel } from "../src/features/curriculum/ReReviewFlagsPanel";
import { SessionPlannerPage } from "../src/features/sessions/SessionPlannerPage";

const SUBJECT_ID = "11111111-1111-4111-8111-111111111111";
const V1_ID = "22222222-2222-4222-8222-222222222221";
const V2_ID = "22222222-2222-4222-8222-222222222222";
const MODULE_ID = "33333333-3333-4333-8333-333333333331";
const SEQ_ID = "44444444-4444-4444-8444-444444444441";
const SEQ_2_ID = "44444444-4444-4444-8444-444444444442";
const SEANCE_ID = "55555555-5555-4555-8555-555555555551";
const SEANCE_2_ID = "55555555-5555-4555-8555-555555555552";
const TEMPLATE_ID = "66666666-6666-4666-8666-666666666661";
const V1_TEMPLATE_ID = "66666666-6666-4666-8666-666666666663";
const NEW_TEMPLATE_ID = "66666666-6666-4666-8666-666666666662";
const STANDALONE_TEMPLATE_ID = "66666666-6666-4666-8666-666666666664";
const FLAG_ID = "77777777-7777-4777-8777-777777777771";
const RUN_PLAN_ID = "88888888-8888-4888-8888-888888888881";
const RUN_DIAG_ID = "88888888-8888-4888-8888-888888888882";
const USER_ID = "99999999-9999-4999-8999-999999999991";
const NOW = "2026-12-14T10:00:00.000Z";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderWithProviders(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

function makeHierarchy(
  versionId: string,
  versionNumber: number,
  status: "approved" | "superseded",
): CurriculumVersionHierarchyResponse {
  return {
    curriculumVersionId: versionId,
    subjectId: SUBJECT_ID,
    versionNumber,
    status,
    modules: [
      {
        id: MODULE_ID,
        curriculumVersionId: versionId,
        moduleNumber: "17",
        normalizedModuleNumber: "17",
        code: "M17",
        title: "Maintenance informatique",
        plannedHours: 60,
        sortOrder: 0,
        sequences: [
          {
            id: SEQ_ID,
            moduleId: MODULE_ID,
            code: "SEQ-01",
            title: "Diagnostic matériel",
            plannedHours: 12,
            sortOrder: 0,
            seances: [
              {
                id: SEANCE_ID,
                sequenceId: SEQ_ID,
                title: "Séance officielle — Test d'alimentation",
                plannedMinutes: 90,
                sortOrder: 0,
              },
            ],
          },
          {
            id: SEQ_2_ID,
            moduleId: MODULE_ID,
            code: "SEQ-02",
            title: "Remplacement de composants",
            plannedHours: 10,
            sortOrder: 1,
            seances: [
              {
                id: SEANCE_2_ID,
                sequenceId: SEQ_2_ID,
                title: "Séance officielle — Montage mémoire et stockage",
                plannedMinutes: 120,
                sortOrder: 0,
              },
            ],
          },
        ],
      },
    ],
  };
}

function makeTemplate(overrides: Partial<SessionTemplateSummary> = {}): SessionTemplateSummary {
  return {
    id: TEMPLATE_ID,
    subjectId: SUBJECT_ID,
    curriculumVersionId: V2_ID,
    curriculumVersionNumber: 2,
    curriculumVersionStatus: "approved",
    sequenceId: SEQ_ID,
    sequenceCode: "SEQ-01",
    sequenceTitle: "Diagnostic matériel",
    sourceSeanceId: SEANCE_ID,
    code: "S01-DIAG",
    title: "Diagnostic poste de travail",
    description: "Approche pratique guidée.",
    plannedMinutes: 90,
    deliveryType: "mixed",
    currentApprovedVersionId: null,
    currentApprovedVersionNumber: null,
    openDraftsCount: 1,
    versionsCount: 1,
    activeRun: null,
    createdBy: USER_ID,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeTemplateReReviewFlag(
  overrides: Partial<CurriculumReReviewFlagDto> = {},
): CurriculumReReviewFlagDto {
  return {
    id: FLAG_ID,
    subjectId: SUBJECT_ID,
    fromVersionId: V1_ID,
    fromVersionNumber: 1,
    toVersionId: V2_ID,
    toVersionNumber: 2,
    scopePolicy: "future_sessions_only",
    targetType: "session_template",
    targetId: null,
    sessionTemplateId: TEMPLATE_ID,
    targetKey: "session_template:S01-DIAG",
    changeSummary: "La version officielle v1 a été remplacée par v2 ; vérifiez ce modèle.",
    diffDetails: {},
    status: "pending_re_review",
    resolutionTrigger: null,
    resolutionRefId: null,
    resolvedBy: null,
    resolvedAt: null,
    resolutionNote: null,
    createdAt: NOW,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Ticket 08 Slice 5A — SessionPlannerPage (/formateur/sessions)", () => {
  it("lists sequence-grouped official seances vs session templates, creates pre-linked (incl. 2nd sequence) & standalone, handles 409 CONFLICT & CURRICULUM_NOT_APPROVED, edits metadata, disables mutations on superseded, and acknowledges template re-review flags", async () => {
    const user = userEvent.setup();
    const templates: SessionTemplateSummary[] = [
      makeTemplate(),
      makeTemplate({
        id: V1_TEMPLATE_ID,
        curriculumVersionId: V1_ID,
        curriculumVersionNumber: 1,
        curriculumVersionStatus: "superseded",
        code: "S01-V1",
        title: "Modèle historique v1",
      }),
    ];
    let flags: CurriculumReReviewFlagDto[] = [makeTemplateReReviewFlag()];
    const createPayloads: unknown[] = [];
    let lastPatchPayload: unknown = null;
    let lastResolvePayload: unknown = null;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.startsWith("/api/subjects")) {
        return jsonResponse({
          subjects: [
            {
              id: SUBJECT_ID,
              code: "M17",
              name: "Maintenance informatique",
              moduleNumber: "17",
              description: null,
              targetAudience: "Stagiaires BTP",
              plannedHours: 60,
              status: "active",
              canDelete: false,
              createdAt: NOW,
              updatedAt: NOW,
            },
          ],
          total: 1,
        });
      }

      if (url.endsWith(`/api/curriculum/subjects/${SUBJECT_ID}/versions`)) {
        return jsonResponse({
          versions: [
            {
              id: V2_ID,
              subjectId: SUBJECT_ID,
              versionNumber: 2,
              status: "approved",
              staleRevision: false,
              supersedesVersionId: V1_ID,
              approvedBy: USER_ID,
              approvedAt: NOW,
              createdAt: NOW,
            },
            {
              id: V1_ID,
              subjectId: SUBJECT_ID,
              versionNumber: 1,
              status: "superseded",
              staleRevision: false,
              supersedesVersionId: null,
              approvedBy: USER_ID,
              approvedAt: NOW,
              createdAt: NOW,
            },
          ],
        });
      }

      if (url.endsWith(`/api/curriculum/versions/${V2_ID}/hierarchy`)) {
        return jsonResponse(makeHierarchy(V2_ID, 2, "approved"));
      }
      if (url.endsWith(`/api/curriculum/versions/${V1_ID}/hierarchy`)) {
        return jsonResponse(makeHierarchy(V1_ID, 1, "superseded"));
      }

      if (url.startsWith(`/api/curriculum/subjects/${SUBJECT_ID}/re-review-flags`)) {
        return jsonResponse({ flags });
      }

      if (url.endsWith(`/api/curriculum/re-review-flags/${FLAG_ID}/resolve`) && method === "POST") {
        lastResolvePayload = JSON.parse(String(init?.body ?? "{}"));
        const resolved: CurriculumReReviewFlagDto = {
          ...flags[0]!,
          status: "resolved",
          resolutionTrigger: "template_re_review_acknowledged",
          resolvedBy: USER_ID,
          resolvedAt: NOW,
          resolutionNote: (lastResolvePayload as { resolutionNote: string }).resolutionNote,
        };
        flags = [resolved];
        return jsonResponse({ flag: resolved });
      }

      if (url.startsWith("/api/session-templates") && method === "GET") {
        const parsedUrl = new URL(url, "http://localhost");
        const requestedVer = parsedUrl.searchParams.get("curriculumVersionId");
        return jsonResponse({
          templates: templates.filter(
            (t) => !requestedVer || t.curriculumVersionId === requestedVer,
          ),
        });
      }

      if (url === "/api/session-templates" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          sequenceId: string;
          sourceSeanceId?: string | null;
          code: string;
          title: string;
          description?: string | null;
          plannedMinutes: number;
          deliveryType: "theoretical" | "practical" | "mixed";
        };
        createPayloads.push(body);
        if (body.code === "S01-DIAG") {
          return jsonResponse(
            {
              error: {
                code: "CONFLICT",
                message: "Ce code de séance est déjà utilisé dans cette version du curriculum.",
                request_id: "req-dup",
                details: [],
              },
            },
            409,
          );
        }
        if (body.code === "S02-NOTAPPROVED") {
          return jsonResponse(
            {
              error: {
                code: "CURRICULUM_NOT_APPROVED",
                message: "Cette opération requiert une version de curriculum actuellement approuvée.",
                request_id: "req-unapproved",
                details: [],
              },
            },
            409,
          );
        }
        const created = makeTemplate({
          id: body.sourceSeanceId ? NEW_TEMPLATE_ID : STANDALONE_TEMPLATE_ID,
          sequenceId: body.sequenceId,
          sequenceCode: body.sequenceId === SEQ_2_ID ? "SEQ-02" : "SEQ-01",
          sequenceTitle:
            body.sequenceId === SEQ_2_ID ? "Remplacement de composants" : "Diagnostic matériel",
          code: body.code,
          title: body.title,
          description: body.description ?? null,
          plannedMinutes: body.plannedMinutes,
          deliveryType: body.deliveryType,
          sourceSeanceId: body.sourceSeanceId ?? null,
          openDraftsCount: 0,
          versionsCount: 0,
        });
        templates.push(created);
        return jsonResponse({ template: created }, 201);
      }

      if (url === `/api/session-templates/${TEMPLATE_ID}` && method === "PATCH") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        lastPatchPayload = body;
        const target = templates.find((t) => t.id === TEMPLATE_ID)!;
        Object.assign(target, body);
        return jsonResponse({ template: target });
      }

      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    renderWithProviders(<SessionPlannerPage />);

    // Separates official reference seances from persisted session templates across both sequences
    expect(
      await screen.findAllByText(/Séances extraites du référentiel officiel/i),
    ).toHaveLength(2);
    expect(screen.getByText("Séance officielle — Test d'alimentation")).toBeInTheDocument();
    expect(screen.getByText("Diagnostic poste de travail")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Ouvrir le Studio/i })).toHaveAttribute(
      "href",
      `/formateur/sessions/${TEMPLATE_ID}`,
    );

    // Template re-review banner resolves flag via POST /api/curriculum/re-review-flags/:flagId/resolve
    expect(
      screen.getByText(/Révision requise après remplacement de version du curriculum/i),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Confirmer la révision/i }));
    await user.type(
      screen.getByLabelText(/Justification de révision du modèle/i),
      "Vérifié pour v2.",
    );
    await user.click(screen.getByRole("button", { name: /Valider la révision du modèle/i }));
    await waitFor(() => {
      expect(
        screen.queryByText(/Révision requise après remplacement de version du curriculum/i),
      ).not.toBeInTheDocument();
    });
    expect(lastResolvePayload).toEqual({ resolutionNote: "Vérifié pour v2." });

    // Create template dialog on the SECOND sequence's official seance: verifies sourceSeanceId is preserved,
    // client-side ASCII code validation works, and 409 CONFLICT + 409 CURRICULUM_NOT_APPROVED surface alerts.
    const createFromSeanceButtons = screen.getAllByRole("button", {
      name: /Créer depuis cette séance/i,
    });
    await user.click(createFromSeanceButtons[1]!);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText(/Titre de la séance/i)).toHaveValue(
      "Séance officielle — Montage mémoire et stockage",
    );
    expect(within(dialog).getByLabelText(/Séance du référentiel associée/i)).toHaveValue(
      SEANCE_2_ID,
    );

    // Invalid non-ASCII / space code rejected client-side with aria-invalid
    const codeInput = within(dialog).getByLabelText(/Code de la séance/i);
    await user.type(codeInput, "S02 ÉTÉ");
    await user.click(within(dialog).getByRole("button", { name: /Créer la séance/i }));
    expect(await within(dialog).findByText(/lettres ASCII/i)).toBeInTheDocument();
    expect(codeInput).toHaveAttribute("aria-invalid", "true");

    // Duplicate code triggers server 409 CONFLICT alert
    await user.clear(codeInput);
    await user.type(codeInput, "S01-DIAG");
    await user.click(within(dialog).getByRole("button", { name: /Créer la séance/i }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      /déjà utilisé dans cette version/i,
    );

    // 409 CURRICULUM_NOT_APPROVED alert surfaced cleanly
    await user.clear(codeInput);
    await user.type(codeInput, "S02-NOTAPPROVED");
    await user.click(within(dialog).getByRole("button", { name: /Créer la séance/i }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      /version de curriculum actuellement approuvée/i,
    );

    // Valid unique code on sequence 2 preserves SEQ_2_ID and SEANCE_2_ID
    await user.clear(codeInput);
    await user.type(codeInput, "S02-RAM");
    await user.click(within(dialog).getByRole("button", { name: /Créer la séance/i }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(createPayloads.at(-1)).toMatchObject({
      sequenceId: SEQ_2_ID,
      sourceSeanceId: SEANCE_2_ID,
      code: "S02-RAM",
      plannedMinutes: 120,
      deliveryType: "mixed",
    });
    expect(await screen.findByText("S02-RAM")).toBeInTheDocument();

    // Standalone template creation (sourceSeanceId: null) via header CTA
    await user.click(screen.getByRole("button", { name: /Créer une séance/i }));
    const standaloneDialog = screen.getByRole("dialog");
    await user.type(within(standaloneDialog).getByLabelText(/Code de la séance/i), "S03-LIBRE");
    await user.type(
      within(standaloneDialog).getByLabelText(/Titre de la séance/i),
      "Révision transversale libre",
    );
    await user.click(within(standaloneDialog).getByRole("button", { name: /Créer la séance/i }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(createPayloads.at(-1)).toMatchObject({
      sequenceId: SEQ_ID,
      sourceSeanceId: null,
      code: "S03-LIBRE",
      title: "Révision transversale libre",
    });

    // Edit metadata modal displays read-only pinned context incl. sourceSeance note and sends strictly changed subset
    const editButtons = screen.getAllByRole("button", { name: /Modifier/i });
    await user.click(editButtons[0]!);
    const editDialog = screen.getByRole("dialog");
    expect(within(editDialog).getByText(/Lié à une séance du référentiel/i)).toBeInTheDocument();
    const editTitle = within(editDialog).getByLabelText(/Titre de la séance/i);
    await user.clear(editTitle);
    await user.type(editTitle, "Diagnostic poste de travail (révisé)");
    await user.click(within(editDialog).getByRole("button", { name: /Enregistrer/i }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(lastPatchPayload).toEqual({ title: "Diagnostic poste de travail (révisé)" });
    expect(await screen.findByText("Diagnostic poste de travail (révisé)")).toBeInTheDocument();

    // Switching to read-only superseded curriculum version disables BOTH creation AND template metadata editing
    await user.selectOptions(screen.getByLabelText(/Version du curriculum officiel/i), V1_ID);
    expect(
      await screen.findByText(/Vous consultez la version historique remplacée/i),
    ).toBeInTheDocument();
    expect(await screen.findByText("Modèle historique v1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Créer une séance/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Modifier/i })).toBeDisabled();
  }, 15_000);

  it("blocks planning with honest guidance when only draft curriculum versions exist (AC6)", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/subjects")) {
        return jsonResponse({
          subjects: [
            {
              id: SUBJECT_ID,
              code: "M17",
              name: "Maintenance informatique",
              moduleNumber: "17",
              description: null,
              targetAudience: "Stagiaires",
              plannedHours: 60,
              status: "active",
              canDelete: false,
              createdAt: NOW,
              updatedAt: NOW,
            },
          ],
          total: 1,
        });
      }
      if (url.endsWith(`/api/curriculum/subjects/${SUBJECT_ID}/versions`)) {
        return jsonResponse({
          versions: [
            {
              id: V1_ID,
              subjectId: SUBJECT_ID,
              versionNumber: 1,
              status: "draft",
              staleRevision: false,
              supersedesVersionId: null,
              approvedBy: null,
              approvedAt: null,
              createdAt: NOW,
            },
          ],
        });
      }
      if (url.startsWith(`/api/curriculum/subjects/${SUBJECT_ID}/re-review-flags`)) {
        return jsonResponse({ flags: [] });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderWithProviders(<SessionPlannerPage />);

    expect(
      await screen.findByText(/Curriculum officiel non encore approuvé/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Créer une séance/i })).toBeDisabled();
    expect(screen.getByRole("link", { name: /Ouvrir le Studio Curriculum/i })).toHaveAttribute(
      "href",
      `/formateur/subjects/${SUBJECT_ID}/curriculum`,
    );
  });

  it("renders a safe French error alert on 403 RESOURCE_NOT_ACCESSIBLE from hierarchy API", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/subjects")) {
        return jsonResponse({
          subjects: [
            {
              id: SUBJECT_ID,
              code: "M17",
              name: "Maintenance informatique",
              moduleNumber: "17",
              description: null,
              targetAudience: "Stagiaires",
              plannedHours: 60,
              status: "active",
              canDelete: false,
              createdAt: NOW,
              updatedAt: NOW,
            },
          ],
          total: 1,
        });
      }
      if (url.endsWith(`/api/curriculum/subjects/${SUBJECT_ID}/versions`)) {
        return jsonResponse({
          versions: [
            {
              id: V2_ID,
              subjectId: SUBJECT_ID,
              versionNumber: 2,
              status: "approved",
              staleRevision: false,
              supersedesVersionId: null,
              approvedBy: USER_ID,
              approvedAt: NOW,
              createdAt: NOW,
            },
          ],
        });
      }
      if (url.endsWith(`/api/curriculum/versions/${V2_ID}/hierarchy`)) {
        return jsonResponse(
          {
            error: {
              code: "RESOURCE_NOT_ACCESSIBLE",
              message: "Ressource non accessible.",
              request_id: "req-403",
              details: [],
            },
          },
          403,
        );
      }
      if (url.startsWith("/api/session-templates")) {
        return jsonResponse({ templates: [] });
      }
      if (url.startsWith(`/api/curriculum/subjects/${SUBJECT_ID}/re-review-flags`)) {
        return jsonResponse({ flags: [] });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderWithProviders(<SessionPlannerPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Ressource non accessible.");
  });
});

describe("Ticket 08 Slice 5A — S5-D1 surgical alignments", () => {
  it("separates session_template flags from official structural reviews in ReReviewFlagsPanel and links to the session", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith(`/api/curriculum/subjects/${SUBJECT_ID}/re-review-flags`)) {
        return jsonResponse({ flags: [makeTemplateReReviewFlag()] });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderWithProviders(
      <ReReviewFlagsPanel subjectId={SUBJECT_ID} onNavigateToAmendment={() => undefined} />,
    );

    // Structural section stays empty (template flag is NOT misclassified as structural)
    expect(
      await screen.findByText(/Aucun signalement structurel en attente/i),
    ).toBeInTheDocument();

    // Dedicated session_template section renders with direct link to the Formateur session
    expect(screen.getByText(/Modèles de séances en attente de révision \(1\)/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Ouvrir le modèle de séance/i })).toHaveAttribute(
      "href",
      `/formateur/sessions/${TEMPLATE_ID}`,
    );
  });

  it("forwards sessionTemplateId in fetchAiRuns and links pedagogical_plan_generation runs in AiRunsPage without altering source_grounding_check", async () => {
    let capturedRunsUrl = "";

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/ai/runs")) {
        capturedRunsUrl = url;
        return jsonResponse({
          runs: [
            {
              id: RUN_PLAN_ID,
              workflow: "pedagogical_plan_generation",
              subjectId: SUBJECT_ID,
              subjectCode: "M17",
              subjectName: "Maintenance informatique",
              curriculumVersionId: V2_ID,
              sessionTemplateId: TEMPLATE_ID,
              requestedBy: USER_ID,
              status: "succeeded",
              retryEpoch: 1,
              attemptNumber: 1,
              maxAttempts: 3,
              provider: "mock",
              model: "mock-v1",
              runtimeVersion: null,
              isMock: true,
              promptVersion: "plan.v1",
              schemaVersion: "1.0",
              warningsCount: 0,
              verifiedSourcesCount: 2,
              rejectedCitationsCount: 0,
              errorCode: null,
              errorMessage: null,
              startedAt: NOW,
              completedAt: NOW,
              createdAt: NOW,
              updatedAt: NOW,
            },
            {
              id: RUN_DIAG_ID,
              workflow: "source_grounding_check",
              subjectId: SUBJECT_ID,
              subjectCode: "M17",
              subjectName: "Maintenance informatique",
              curriculumVersionId: V2_ID,
              sessionTemplateId: null,
              requestedBy: USER_ID,
              status: "succeeded",
              retryEpoch: 1,
              attemptNumber: 1,
              maxAttempts: 3,
              provider: "mock",
              model: "mock-v1",
              runtimeVersion: null,
              isMock: true,
              promptVersion: "diag.v1",
              schemaVersion: "1.0",
              warningsCount: 0,
              verifiedSourcesCount: 1,
              rejectedCitationsCount: 0,
              errorCode: null,
              errorMessage: null,
              startedAt: NOW,
              completedAt: NOW,
              createdAt: NOW,
              updatedAt: NOW,
            },
          ],
          total: 2,
          limit: 20,
          offset: 0,
          hasActiveRuns: false,
        });
      }
      if (url.endsWith("/api/ai/status")) {
        return jsonResponse({
          killSwitch: {
            effectiveEnabled: true,
            envApiEnabled: true,
            envEngineEnabled: true,
            runtimeEnabled: true,
            disableReasons: [],
            canToggleRuntime: true,
            runtimeUpdatedBy: null,
            runtimeUpdatedAt: null,
            runtimeReason: null,
          },
          providerHealth: {
            status: "healthy",
            provider: "mock",
            model: "mock-v1",
            isMock: true,
            checkedAt: NOW,
            detail: null,
          },
          queueHealth: { redisStatus: "healthy", pendingOutboxCount: 0 },
        });
      }
      if (url.startsWith("/api/subjects")) {
        return jsonResponse({ subjects: [], total: 0 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    // Verify fetchAiRuns forwards optional sessionTemplateId query param
    await fetchAiRuns({ sessionTemplateId: TEMPLATE_ID });
    expect(capturedRunsUrl).toContain(`sessionTemplateId=${TEMPLATE_ID}`);

    // Verify AiRunsPage renders French label & link for plan run while keeping diagnostic run intact
    renderWithProviders(<AiRunsPage />);
    expect(await screen.findByText("Génération de plan pédagogique")).toBeInTheDocument();
    const runsTable = screen.getByRole("table");
    expect(within(runsTable).getByText("Diagnostic d'ancrage documentaire")).toBeInTheDocument();
    expect(within(runsTable).getByText("source_grounding_check")).toBeInTheDocument();
    expect(within(runsTable).getByText("pedagogical_plan_generation")).toBeInTheDocument();
    const sessionLinks = within(runsTable).getAllByRole("link", { name: /Ouvrir la séance/i });
    expect(sessionLinks).toHaveLength(1);
    expect(sessionLinks[0]).toHaveAttribute("href", `/formateur/sessions/${TEMPLATE_ID}`);
  });
});
