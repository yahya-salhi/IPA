import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiRunsPage } from "../src/features/ai-runs/AiRunsPage";
import { SettingsPage } from "../src/features/settings/SettingsPage";

const SUBJECT_ID = "11111111-1111-4111-8111-111111111111";
const DOC_ID = "22222222-2222-4222-8222-222222222222";
const VER_ID = "33333333-3333-4333-8333-333333333333";
const RUN_ID = "44444444-4444-4444-8444-444444444444";
const USER_ID = "55555555-5555-4555-8555-555555555555";
const NOW = "2026-11-25T10:00:00.000Z";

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

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Ticket 06 — AiRunsPage & SettingsPage", () => {
  it("lists persisted runs, triggers real source_grounding_check diagnostic, inspects verified/rejected citations, and retries failed runs", async () => {
    let runStatus: "failed" | "needs_review" | "queued" = "failed";
    let retryEpoch = 1;

    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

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
            model: "mock-deterministic-v1",
            isMock: true,
            checkedAt: NOW,
            detail: "Fournisseur simulé déterministe.",
          },
          queueHealth: { redisStatus: "healthy", pendingOutboxCount: 0 },
        });
      }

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

      if (url.includes(`/api/curriculum/subjects/${SUBJECT_ID}/sources`)) {
        return jsonResponse({
          documents: [
            {
              id: DOC_ID,
              versionId: VER_ID,
              subjectId: SUBJECT_ID,
              category: "pdm",
              originalFilename: "pdm-m17.pdf",
              mimeType: "application/pdf",
              sizeBytes: 1024,
              sha256: "a".repeat(64),
              storageKey: "k.pdf",
              versionNumber: 1,
              parserVersion: "1.0.0",
              uploadedBy: USER_ID,
              uploadedAt: NOW,
            },
          ],
        });
      }

      if (url.startsWith("/api/ai/runs") && method === "GET" && !url.includes(RUN_ID)) {
        return jsonResponse({
          runs: [
            {
              id: RUN_ID,
              workflow: "source_grounding_check",
              subjectId: SUBJECT_ID,
              subjectCode: "M17",
              subjectName: "Maintenance informatique",
              curriculumVersionId: null,
              requestedBy: USER_ID,
              status: runStatus,
              retryEpoch,
              attemptNumber: 1,
              maxAttempts: 3,
              provider: "mock",
              model: "mock-deterministic-v1",
              runtimeVersion: "mock-1.0",
              isMock: true,
              promptVersion: "source_grounding_check.v1",
              schemaVersion: "1.0",
              warningsCount: 1,
              verifiedSourcesCount: 1,
              rejectedCitationsCount: 1,
              errorCode: runStatus === "failed" ? "SCHEMA_VALIDATION_FAILED" : null,
              errorMessage: runStatus === "failed" ? "Schéma invalide." : null,
              startedAt: NOW,
              completedAt: runStatus === "queued" ? null : NOW,
              createdAt: NOW,
              updatedAt: NOW,
            },
          ],
          total: 1,
          limit: 20,
          offset: 0,
          hasActiveRuns: runStatus === "queued",
        });
      }

      if (url.endsWith(`/api/ai/runs/${RUN_ID}`) && method === "GET") {
        return jsonResponse({
          id: RUN_ID,
          workflow: "source_grounding_check",
          subjectId: SUBJECT_ID,
          subjectCode: "M17",
          subjectName: "Maintenance informatique",
          curriculumVersionId: null,
          requestedBy: USER_ID,
          status: runStatus,
          retryEpoch,
          attemptNumber: 1,
          maxAttempts: 3,
          provider: "mock",
          model: "mock-deterministic-v1",
          runtimeVersion: "mock-1.0",
          isMock: true,
          promptVersion: "source_grounding_check.v1",
          schemaVersion: "1.0",
          warningsCount: 1,
          verifiedSourcesCount: 1,
          rejectedCitationsCount: 1,
          errorCode: runStatus === "failed" ? "SCHEMA_VALIDATION_FAILED" : null,
          errorMessage: runStatus === "failed" ? "Schéma invalide." : null,
          startedAt: NOW,
          completedAt: runStatus === "queued" ? null : NOW,
          createdAt: NOW,
          updatedAt: NOW,
          authorizedContext: { subjectId: SUBJECT_ID },
          inputRefs: { sourceDocumentVersionIds: [VER_ID] },
          warnings: [
            {
              code: "UNVERIFIED_SOURCE_REFERENCE_REJECTED",
              message: "1 citation rejetée.",
              requiresInstructorReview: true,
            },
          ],
          verifiedSources: [
            {
              id: "66666666-6666-4666-8666-666666666666",
              retryEpoch,
              documentVersionId: VER_ID,
              documentId: DOC_ID,
              originalFilename: "pdm-m17.pdf",
              versionNumber: 1,
              chunkId: null,
              pageNumber: 1,
              section: null,
              claim: "Observation vérifiée sur la page 1.",
              verificationScope: "identity_and_scope_only",
              createdAt: NOW,
            },
          ],
          historicalSources: [],
          rejectedCitations: [
            {
              retryEpoch,
              documentVersionId: "00000000-0000-4000-8000-000000000000",
              pageNumber: 1,
              section: null,
              claim: "Citation fabriquée.",
              reason: "SOURCE_NOT_FOUND",
              detail: "Version introuvable en base.",
            },
          ],
          outputs: [],
          historicalOutputs: [],
          checkpoints: [
            {
              id: "77777777-7777-4777-8777-777777777777",
              retryEpoch,
              attemptNumber: 1,
              checkpointKey: "context_validated",
              checkpointOrder: 1,
              frameSchemaVersion: "1.0",
              createdAt: NOW,
            },
          ],
          events: [
            {
              id: "88888888-8888-4888-8888-888888888888",
              retryEpoch,
              attemptNumber: 1,
              seq: 0,
              event: "run_queued",
              payload: {},
              occurredAt: NOW,
            },
          ],
        });
      }

      if (url.endsWith("/api/ai/runs") && method === "POST") {
        return jsonResponse(
          {
            runId: RUN_ID,
            status: "queued",
            retryEpoch: 1,
            workflow: "source_grounding_check",
            replayed: false,
          },
          202,
        );
      }

      if (url.endsWith(`/api/ai/runs/${RUN_ID}/retry`) && method === "POST") {
        runStatus = "queued";
        retryEpoch = 2;
        return jsonResponse(
          {
            runId: RUN_ID,
            status: "queued",
            retryEpoch: 2,
            workflow: "source_grounding_check",
            replayed: false,
          },
          202,
        );
      }

      return jsonResponse({}, 404);
    });

    const user = userEvent.setup();
    renderWithProviders(<AiRunsPage />);

    // Renders diagnostic trigger + mock provenance badge + run row
    expect(await screen.findByText(/Test opérationnel — Diagnostic d'ancrage documentaire/)).toBeInTheDocument();
    expect(await screen.findByText("pdm-m17.pdf")).toBeInTheDocument();

    // Select source version and launch diagnostic (returns 202 queued notice)
    await user.click(screen.getByLabelText(/pdm-m17\.pdf/));
    await user.click(screen.getByRole("button", { name: /Lancer le diagnostic d'ancrage/ }));
    expect(await screen.findByText(/HTTP 202 — traitement asynchrone en cours/)).toBeInTheDocument();

    // Detail drawer opens showing verified + rejected citations and manual retry button
    expect(await screen.findByText("Observation vérifiée sur la page 1.")).toBeInTheDocument();
    expect(await screen.findByText("Source introuvable en base")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Réessayer \(époque 2\)/ }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/ai/runs/${RUN_ID}/retry`,
        expect.objectContaining({ method: "POST" }),
      );
    });
  });

  it("renders SettingsPage with separate Kill Switch and Provider Health cards and toggles runtime AI state", async () => {
    let runtimeEnabled = true;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.endsWith("/api/ai/status") && method === "PATCH") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { enabled: boolean; reason?: string };
        runtimeEnabled = body.enabled;
      }

      if (url.endsWith("/api/ai/status")) {
        return jsonResponse({
          killSwitch: {
            effectiveEnabled: runtimeEnabled,
            envApiEnabled: true,
            envEngineEnabled: true,
            runtimeEnabled,
            disableReasons: runtimeEnabled ? [] : ["runtime_disabled"],
            canToggleRuntime: true,
            runtimeUpdatedBy: USER_ID,
            runtimeUpdatedAt: NOW,
            runtimeReason: runtimeEnabled ? null : "maintenance",
          },
          providerHealth: {
            status: "healthy",
            provider: "mock",
            model: "mock-deterministic-v1",
            isMock: true,
            checkedAt: NOW,
            detail: "Fournisseur simulé déterministe.",
          },
          queueHealth: { redisStatus: "healthy", pendingOutboxCount: 0 },
        });
      }

      return jsonResponse({}, 404);
    });

    const user = userEvent.setup();
    renderWithProviders(<SettingsPage />);

    expect(await screen.findByText("Activation IA (Kill Switch)")).toBeInTheDocument();
    expect(await screen.findByText("Santé du fournisseur IA")).toBeInTheDocument();
    expect(await screen.findByText(/Lecture seule — indépendant du Kill Switch/)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Motif de modification/), "maintenance");
    await user.click(screen.getByRole("button", { name: /Désactiver l'IA/ }));

    expect(
      await screen.findByText(/Interrupteur Formateur désactivé en base de données/),
    ).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /Réactiver l'IA/ })).toBeInTheDocument();
  });

  it("displays mixed-citation needs_review runs with 1 verified, 1 rejected citation + reason, and no retry button", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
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
            model: "mock-deterministic-v1",
            isMock: true,
            checkedAt: NOW,
            detail: "Mock",
          },
          queueHealth: { redisStatus: "healthy", pendingOutboxCount: 0 },
        });
      }
      if (url.startsWith("/api/subjects")) {
        return jsonResponse({ subjects: [], total: 0 });
      }
      if (url.startsWith("/api/ai/runs") && !url.includes(RUN_ID)) {
        return jsonResponse({
          runs: [
            {
              id: RUN_ID,
              workflow: "source_grounding_check",
              subjectId: SUBJECT_ID,
              subjectCode: "M17",
              subjectName: "Maintenance",
              curriculumVersionId: null,
              requestedBy: USER_ID,
              status: "needs_review",
              retryEpoch: 1,
              attemptNumber: 1,
              maxAttempts: 3,
              provider: "mock",
              model: "mock-deterministic-v1",
              runtimeVersion: "mock-1.0",
              isMock: true,
              promptVersion: "source_grounding_check.v1",
              schemaVersion: "1.0",
              warningsCount: 1,
              verifiedSourcesCount: 1,
              rejectedCitationsCount: 1,
              errorCode: null,
              errorMessage: null,
              startedAt: NOW,
              completedAt: NOW,
              createdAt: NOW,
              updatedAt: NOW,
            },
          ],
          total: 1,
          limit: 20,
          offset: 0,
          hasActiveRuns: false,
        });
      }
      if (url.endsWith(`/api/ai/runs/${RUN_ID}`)) {
        return jsonResponse({
          id: RUN_ID,
          workflow: "source_grounding_check",
          subjectId: SUBJECT_ID,
          subjectCode: "M17",
          subjectName: "Maintenance",
          curriculumVersionId: null,
          requestedBy: USER_ID,
          status: "needs_review",
          retryEpoch: 1,
          attemptNumber: 1,
          maxAttempts: 3,
          provider: "mock",
          model: "mock-deterministic-v1",
          runtimeVersion: "mock-1.0",
          isMock: true,
          promptVersion: "source_grounding_check.v1",
          schemaVersion: "1.0",
          warningsCount: 1,
          verifiedSourcesCount: 1,
          rejectedCitationsCount: 1,
          errorCode: null,
          errorMessage: null,
          startedAt: NOW,
          completedAt: NOW,
          createdAt: NOW,
          updatedAt: NOW,
          authorizedContext: { subjectId: SUBJECT_ID, authorizedSourceVersionIds: [VER_ID] },
          inputRefs: { sourceDocumentVersionIds: [VER_ID], mockScenario: "mixed_citations" },
          warnings: [
            {
              code: "UNVERIFIED_SOURCE_REFERENCE_REJECTED",
              message: "1 citation(s) proposée(s) rejetée(s).",
              requiresInstructorReview: true,
            },
          ],
          verifiedSources: [
            {
              id: "66666666-6666-4666-8666-666666666666",
              retryEpoch: 1,
              documentVersionId: VER_ID,
              documentId: DOC_ID,
              originalFilename: "pdm-m17.pdf",
              versionNumber: 1,
              chunkId: null,
              pageNumber: 1,
              section: null,
              claim: "Vérification d'ancrage diagnostique sur la source PDF sélectionnée.",
              verificationScope: "identity_and_scope_only",
              createdAt: NOW,
            },
          ],
          historicalSources: [],
          rejectedCitations: [
            {
              retryEpoch: 1,
              documentVersionId: "00000000-0000-4000-8000-000000000000",
              pageNumber: 1,
              section: null,
              claim: "Citation fabriquée vers une version de document inexistante.",
              reason: "SOURCE_NOT_FOUND",
              detail: "La version de document source référencée n'existe pas en base.",
            },
          ],
          outputs: [],
          historicalOutputs: [],
          checkpoints: [],
          events: [],
        });
      }
      return jsonResponse({}, 404);
    });

    const user = userEvent.setup();
    renderWithProviders(<AiRunsPage />);
    await user.click(await screen.findByRole("button", { name: "Inspecter" }));

    expect(await screen.findByText("Citations vérifiées (1)")).toBeInTheDocument();
    expect(await screen.findByText("Citations rejetées / non vérifiées (1)")).toBeInTheDocument();
    expect(await screen.findByText("Source introuvable en base")).toBeInTheDocument();
    expect(await screen.findByText(/UNVERIFIED_SOURCE_REFERENCE_REJECTED/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Réessayer/ })).not.toBeInTheDocument();
  });
});
