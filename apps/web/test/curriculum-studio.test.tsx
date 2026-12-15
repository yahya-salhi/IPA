import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  CurriculumVersionSummaryDto,
  ExtractionResponse,
  SourceDocument,
  Subject,
} from "@ipa/contracts";
import { CurriculumStudioPage } from "../src/features/curriculum/CurriculumStudioPage";
import { SourceCoveragePills } from "../src/features/curriculum/ProvenanceBadge";

const SUBJECT_ID = "11111111-1111-4111-8111-111111111111";
const PDM_DOC_ID = "22222222-2222-4222-8222-222222222222";
const PDM_VER_ID = "33333333-3333-4333-8333-333333333333";
const GP_DOC_ID = "44444444-4444-4444-8444-444444444444";
const GP_VER_ID = "55555555-5555-4555-8555-555555555555";
const VERSION_1_ID = "66666666-6666-4666-8666-666666666666";
const VERSION_2_ID = "77777777-7777-4777-8777-777777777777";
const USER_ID = "88888888-8888-4888-8888-888888888888";
const ISSUE_CONFLICT_ID = "99999999-9999-4999-8999-999999999999";

const PDM_REF = { documentId: PDM_DOC_ID, documentVersionId: PDM_VER_ID, location: "page 1" };
const GP_REF = { documentId: GP_DOC_ID, documentVersionId: GP_VER_ID, location: "page 4" };

function makeSubject(plannedHours = 300, moduleNumber: string | null = null): Subject {
  return {
    id: SUBJECT_ID,
    code: "MAINT-INFO",
    name: "Maintenance informatique",
    moduleNumber,
    description: "Programme pilote",
    targetAudience: "Apprenants débutants",
    plannedHours,
    status: "active",
    createdAt: "2026-11-20T10:00:00.000Z",
    updatedAt: "2026-11-20T10:00:00.000Z",
  };
}

function makeSource(
  id: string,
  versionId: string,
  category: SourceDocument["category"],
  originalFilename: string,
  versionNumber = 1,
): SourceDocument {
  return {
    id,
    versionId,
    subjectId: SUBJECT_ID,
    category,
    originalFilename,
    mimeType: "application/pdf",
    sizeBytes: 2048,
    sha256: "a".repeat(64),
    storageKey: `sources/${versionId}.pdf`,
    versionNumber,
    parserVersion: "1.0.0",
    uploadedBy: USER_ID,
    uploadedAt: "2026-11-23T09:00:00.000Z",
  };
}

function makeVersionSummary(
  id: string,
  overrides: Partial<CurriculumVersionSummaryDto> = {},
): CurriculumVersionSummaryDto {
  return {
    id,
    subjectId: SUBJECT_ID,
    versionNumber: 1,
    status: "draft",
    staleRevision: false,
    approvedBy: null,
    approvedAt: null,
    ...overrides,
  };
}

function makeExtractionResponse(
  versionId: string,
  overrides: Partial<ExtractionResponse> = {},
): ExtractionResponse {
  return {
    versionId,
    proposal: {
      subjectId: SUBJECT_ID,
      approvedTotalsHours: { value: 120, references: [PDM_REF] },
      modules: [
        {
          code: { value: "M01", references: [PDM_REF] },
          title: { value: "Architecture ordinateur", references: [PDM_REF] },
          plannedHours: { value: 120, references: [PDM_REF] },
        },
      ],
      sequences: [
        {
          code: { value: "S1.1", references: [PDM_REF] },
          moduleCode: { value: "M01", references: [PDM_REF] },
          title: { value: "Composants matériels", references: [PDM_REF] },
          plannedHours: { value: 120, references: [PDM_REF] },
          objectives: [{ value: "Identifier les composants", references: [PDM_REF] }],
          competencyCodes: [{ value: "C01", references: [PDM_REF] }],
          seances: [
            {
              title: { value: "Séance 1", references: [PDM_REF] },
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
    },
    issues: [],
    version: {
      versionNumber: 1,
      status: "draft",
      staleRevision: false,
      approvedBy: null,
      approvedAt: null,
    },
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderStudio(initialEntry = `/formateur/subjects/${SUBJECT_ID}/curriculum`) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(
    [
      { path: "/formateur/subjects/:subjectId/curriculum", element: <CurriculumStudioPage /> },
      { path: "/formateur/curriculum", element: <CurriculumStudioPage /> },
      { path: "/formateur/subjects/new", element: <div>Nouvelle matière</div> },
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
  sessionStorage.clear();
});

describe("CurriculumStudioPage", () => {
  it("affiche le total officiel avec sa provenance distinct de planned_hours et sépare l'avertissement subject_hours_discrepancy sans bloquer l'approbation", async () => {
    const extraction = makeExtractionResponse(VERSION_1_ID, {
      issues: [
        {
          id: ISSUE_CONFLICT_ID,
          code: "subject_hours_discrepancy",
          severity: "warning",
          fieldPath: "approvedTotalsHours",
          message:
            "La durée totale officielle extraite diffère de la durée prévue saisie sur la matière.",
          references: [PDM_REF],
          competingReferences: [],
        },
      ],
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/subjects")) {
        return jsonResponse({ subjects: [makeSubject(300)] });
      }
      if (url.endsWith(`/subjects/${SUBJECT_ID}/sources`)) {
        return jsonResponse({
          documents: [makeSource(PDM_DOC_ID, PDM_VER_ID, "pdm", "PDM_Officiel.pdf")],
        });
      }
      if (url.endsWith(`/subjects/${SUBJECT_ID}/versions`)) {
        return jsonResponse({ versions: [makeVersionSummary(VERSION_1_ID)] });
      }
      if (url.endsWith(`/versions/${VERSION_1_ID}`)) {
        return jsonResponse(extraction);
      }
      return jsonResponse({}, 404);
    });

    const user = userEvent.setup();
    renderStudio();

    const ledger = await screen.findByLabelText("Relevé de concordance horaire");
    expect(
      within(ledger).getByText("120 h", { selector: "span.text-primary-cobalt" }),
    ).toBeInTheDocument();
    expect(within(ledger).getByText("[PDM_Officiel.pdf · page 1]")).toBeInTheDocument();
    expect(within(ledger).getByText("Prévision Formateur — non officielle")).toBeInTheDocument();
    expect(within(ledger).getByText("300 h")).toBeInTheDocument();
    expect(within(ledger).getByText("Avertissement non bloquant")).toBeInTheDocument();

    // Passage à l'approbation : l'avertissement reste visible mais n'empêche pas d'approuver.
    await user.click(screen.getByRole("button", { name: /Passer à l'approbation/i }));
    const approveBtn = await screen.findByRole("button", {
      name: /Approuver officiellement v1/i,
    });
    expect(approveBtn).toBeEnabled();
    expect(screen.getByText(/avertissement\(s\) non bloquant\(s\)/i)).toBeInTheDocument();
  });

  it("gère l'absence de total officiel sans copier planned_hours, interdit d'inventer un total et autorise l'approbation", async () => {
    const extraction = makeExtractionResponse(VERSION_1_ID);
    delete extraction.proposal.approvedTotalsHours;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/subjects")) {
        return jsonResponse({ subjects: [makeSubject(300)] });
      }
      if (url.endsWith(`/subjects/${SUBJECT_ID}/sources`)) {
        return jsonResponse({
          documents: [makeSource(PDM_DOC_ID, PDM_VER_ID, "pdm", "PDM_SansTotal.pdf")],
        });
      }
      if (url.endsWith(`/subjects/${SUBJECT_ID}/versions`)) {
        return jsonResponse({ versions: [makeVersionSummary(VERSION_1_ID)] });
      }
      if (url.endsWith(`/versions/${VERSION_1_ID}`)) {
        return jsonResponse(extraction);
      }
      return jsonResponse({}, 404);
    });

    const user = userEvent.setup();
    renderStudio();

    const ledger = await screen.findByLabelText("Relevé de concordance horaire");
    expect(within(ledger).getByText("Non précisé")).toBeInTheDocument();
    expect(
      within(ledger).getByText(/Aucun total officiel trouvé dans les sources/i),
    ).toBeInTheDocument();
    expect(within(ledger).getByText("300 h")).toBeInTheDocument();

    // Aucun champ libre permettant d'inventer approvedTotalsHours sans source.
    expect(screen.queryByLabelText(/Corriger : Total officiel/i)).not.toBeInTheDocument();
    expect(
      screen.getByText(/La création d'un total officiel sans source candidate est bloquée/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Passer à l'approbation/i }));
    const approveBtn = await screen.findByRole("button", {
      name: /Approuver officiellement v1/i,
    });
    expect(approveBtn).toBeEnabled();
  });

  it("affiche un conflit officiel, bloque total_hours_mismatch et exige résolution + réconciliation avant approbation", async () => {
    let extraction = makeExtractionResponse(VERSION_1_ID, {
      proposal: {
        ...makeExtractionResponse(VERSION_1_ID).proposal,
        approvedTotalsHours: undefined,
        conflicts: [
          {
            fieldPath: "approvedTotalsHours",
            values: [
              { value: "300", reference: PDM_REF },
              { value: "280", reference: GP_REF },
            ],
          },
        ],
      },
      issues: [
        {
          id: ISSUE_CONFLICT_ID,
          code: "unresolved_conflict",
          severity: "blocking",
          fieldPath: "approvedTotalsHours",
          message: "Des sources contradictoires donnent des valeurs différentes pour ce champ.",
          references: [],
          competingReferences: [PDM_REF, GP_REF],
        },
      ],
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.startsWith("/api/subjects")) {
        return jsonResponse({ subjects: [makeSubject(300)] });
      }
      if (url.endsWith(`/subjects/${SUBJECT_ID}/sources`)) {
        return jsonResponse({
          documents: [
            makeSource(PDM_DOC_ID, PDM_VER_ID, "pdm", "PDM.pdf"),
            makeSource(GP_DOC_ID, GP_VER_ID, "guide_pedagogique", "Guide.pdf"),
          ],
        });
      }
      if (url.endsWith(`/subjects/${SUBJECT_ID}/versions`)) {
        return jsonResponse({ versions: [makeVersionSummary(VERSION_1_ID)] });
      }
      if (url.endsWith(`/versions/${VERSION_1_ID}`) && method === "GET") {
        return jsonResponse(extraction);
      }
      if (url.endsWith(`/issues/${ISSUE_CONFLICT_ID}/resolve`) && method === "POST") {
        const body = JSON.parse(String(init?.body)) as { decision: string };
        extraction = {
          ...extraction,
          issues: extraction.issues.map((issue) =>
            issue.id === ISSUE_CONFLICT_ID
              ? {
                  ...issue,
                  resolution: {
                    decision: body.decision,
                    decidedBy: USER_ID,
                    decidedAt: "2026-11-23T10:15:00.000Z",
                  },
                }
              : issue,
          ),
        };
        return jsonResponse({ issueId: ISSUE_CONFLICT_ID, decision: body.decision });
      }
      if (url.endsWith(`/versions/${VERSION_1_ID}/corrections`) && method === "PATCH") {
        const body = JSON.parse(String(init?.body)) as { fieldPath: string; value: number };
        if (body.fieldPath === "approvedTotalsHours") {
          extraction = {
            ...extraction,
            proposal: {
              ...extraction.proposal,
              approvedTotalsHours: { value: body.value, references: [PDM_REF] },
            },
            issues: [
              ...extraction.issues,
              {
                id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                code: "total_hours_mismatch",
                severity: "blocking",
                fieldPath: "approvedTotalsHours",
                message:
                  "La somme des durées des modules ne correspond pas au total officiel approuvé.",
                references: [PDM_REF],
                competingReferences: [],
              },
            ],
          };
          return jsonResponse(extraction);
        }
        if (body.fieldPath === "modules[0].plannedHours") {
          extraction = {
            ...extraction,
            proposal: {
              ...extraction.proposal,
              modules: [
                {
                  ...extraction.proposal.modules[0]!,
                  plannedHours: { value: body.value, references: [PDM_REF] },
                },
              ],
            },
            issues: extraction.issues.filter((issue) => issue.code !== "total_hours_mismatch"),
          };
          return jsonResponse(extraction);
        }
      }
      return jsonResponse({}, 404);
    });

    const user = userEvent.setup();
    renderStudio();

    const ledger = await screen.findByLabelText("Relevé de concordance horaire");
    expect(within(ledger).getByText("Conflit officiel")).toBeInTheDocument();
    expect(within(ledger).getAllByText("300 h").length).toBeGreaterThanOrEqual(2);
    expect(within(ledger).getByText("280 h")).toBeInTheDocument();

    // Choix d'une valeur candidate officielle (300 h du PDM) -> déclenche total_hours_mismatch bloquant (120h != 300h).
    await user.click(screen.getByRole("button", { name: /Adopter 300 h/i }));
    await waitFor(() => {
      expect(
        screen.getByText(/Blocage déterministe : écart avec le total officiel/i),
      ).toBeInTheDocument();
    });

    // Sans résolution documentée + correction des modules, l'approbation est strictement bloquée.
    await user.click(screen.getByRole("button", { name: /Passer à l'approbation/i }));
    expect(screen.getByRole("button", { name: /Approuver officiellement v1/i })).toBeDisabled();

    // Résolution du conflit officiel + réconciliation du module -> approbation débloquée.
    await user.click(screen.getByRole("button", { name: /Revenir à la révision/i }));
    await user.click(screen.getByRole("tab", { name: /Signalements/i }));
    await user.type(
      screen.getByLabelText("Décision documentée du Formateur"),
      "Le PDM fait foi sur 300 heures.",
    );
    await user.click(screen.getByRole("button", { name: /Enregistrer la résolution/i }));

    await user.click(screen.getByRole("tab", { name: /^Structure$/i }));
    await user.click(screen.getByRole("button", { name: /Corriger durée module/i }));
    const moduleHoursInput = screen.getByLabelText("Corriger : Durée module");
    await user.clear(moduleHoursInput);
    await user.type(moduleHoursInput, "300");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));

    await user.click(screen.getByRole("button", { name: /Passer à l'approbation/i }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Approuver officiellement v1/i })).toBeEnabled();
    });
  });

  it("exécute le parcours complet dépôt → remplacement (obsolète) → extraction → correction → approbation", async () => {
    let sources: SourceDocument[] = [];
    let versions: CurriculumVersionSummaryDto[] = [];
    const details = new Map<string, ExtractionResponse>();
    let extractCount = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.startsWith("/api/subjects")) {
        return jsonResponse({ subjects: [makeSubject(120)] });
      }
      if (url.endsWith(`/subjects/${SUBJECT_ID}/sources`) && method === "GET") {
        return jsonResponse({ documents: sources });
      }
      if (url.includes(`/subjects/${SUBJECT_ID}/sources?`) && method === "POST") {
        const pdm = makeSource(PDM_DOC_ID, PDM_VER_ID, "pdm", "PDM_v1.pdf", 1);
        sources = [pdm];
        return jsonResponse(pdm, 201);
      }
      if (url.includes(`/sources/${PDM_DOC_ID}/replace?`) && method === "POST") {
        const pdmV2 = makeSource(
          PDM_DOC_ID,
          "aaaaaaaa-1111-4111-8111-111111111111",
          "pdm",
          "PDM_v2.pdf",
          2,
        );
        sources = [pdmV2];
        // Le serveur invalide les brouillons existants dès le remplacement de source.
        versions = versions.map((v) => (v.status === "draft" ? { ...v, staleRevision: true } : v));
        const existingV1 = details.get(VERSION_1_ID);
        if (existingV1?.version) {
          details.set(VERSION_1_ID, {
            ...existingV1,
            version: { ...existingV1.version, staleRevision: true },
          });
        }
        return jsonResponse(pdmV2, 201);
      }
      if (url.endsWith(`/subjects/${SUBJECT_ID}/versions`) && method === "GET") {
        return jsonResponse({ versions });
      }
      if (url.endsWith(`/subjects/${SUBJECT_ID}/extract`) && method === "POST") {
        extractCount += 1;
        const vid = extractCount === 1 ? VERSION_1_ID : VERSION_2_ID;
        const created = makeExtractionResponse(vid, {
          version: {
            versionNumber: extractCount,
            status: "draft",
            staleRevision: false,
            approvedBy: null,
            approvedAt: null,
          },
          proposal: {
            ...makeExtractionResponse(vid).proposal,
            competencies: [
              {
                code: { value: "C01", references: [PDM_REF] },
                description: { value: "Diagnostiquer un poste", references: [PDM_REF] },
                origin: "official",
              },
              {
                code: { value: "C-FORM", references: [] },
                description: { value: "Atelier complémentaire", references: [] },
                origin: "instructor_defined",
              },
            ],
          },
        });
        details.set(vid, created);
        versions = [
          makeVersionSummary(vid, {
            versionNumber: extractCount,
            status: "draft",
            staleRevision: false,
          }),
          ...versions,
        ];
        return jsonResponse(created, 201);
      }
      if (url.includes("/api/curriculum/versions/") && method === "GET") {
        const vid = url.split("/").pop() ?? "";
        const found = details.get(vid);
        return found ? jsonResponse(found) : jsonResponse({}, 404);
      }
      if (url.endsWith(`/versions/${VERSION_2_ID}/corrections`) && method === "PATCH") {
        const body = JSON.parse(String(init?.body)) as { fieldPath: string; value: string };
        const current = details.get(VERSION_2_ID)!;
        const updated: ExtractionResponse = {
          ...current,
          proposal: {
            ...current.proposal,
            modules: [
              {
                ...current.proposal.modules[0]!,
                title: {
                  value: body.value,
                  references: current.proposal.modules[0]!.title.references,
                },
              },
            ],
          },
        };
        details.set(VERSION_2_ID, updated);
        return jsonResponse(updated);
      }
      if (url.endsWith(`/versions/${VERSION_2_ID}/approve`) && method === "POST") {
        const approvedAt = "2026-11-23T10:30:00.000Z";
        const current = details.get(VERSION_2_ID)!;
        details.set(VERSION_2_ID, {
          ...current,
          version: {
            ...current.version!,
            status: "approved",
            approvedBy: USER_ID,
            approvedAt,
          },
        });
        versions = versions.map((v) =>
          v.id === VERSION_2_ID ? { ...v, status: "approved", approvedBy: USER_ID, approvedAt } : v,
        );
        return jsonResponse({
          versionId: VERSION_2_ID,
          status: "approved",
          approvedBy: USER_ID,
          approvedAt,
        });
      }
      return jsonResponse({}, 404);
    });

    const user = userEvent.setup();
    renderStudio();

    // 1. Dépôt du PDM sur l'étape Importer
    const pdmInput = await screen.findByLabelText(/Sélectionner un document pour Programme/i);
    await user.upload(pdmInput, new File(["%PDF-1.4"], "PDM_v1.pdf", { type: "application/pdf" }));
    expect(await screen.findByText("PDM_v1.pdf")).toBeInTheDocument();

    // 2. Analyse & extraction v1
    await user.click(screen.getByRole("button", { name: /Passer à l'analyse/i }));
    await user.click(screen.getByRole("button", { name: /Lancer l'analyse d'extraction/i }));
    expect(await screen.findAllByText(/Brouillon · v1/i)).not.toHaveLength(0);

    // Distinction officielle vs défini par le Formateur & encart séparation
    expect(screen.getByText(/Couche officielle vs enrichissement/i)).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /Compétences/i }));
    expect(screen.getByText("Officielle")).toBeInTheDocument();
    expect(screen.getByText("Définie par le Formateur (non officielle)")).toBeInTheDocument();

    // 3. Remplacement de source -> v1 immédiatement marquée obsolète depuis le serveur
    await user.click(screen.getByRole("tab", { name: /Sources/i }));
    await user.click(screen.getByRole("button", { name: /Déposer ou remplacer une source/i }));
    const replaceInput = await screen.findByLabelText(/Remplacer le document pour Programme/i);
    await user.upload(
      replaceInput,
      new File(["%PDF-1.4 v2"], "PDM_v2.pdf", { type: "application/pdf" }),
    );
    expect(await screen.findByText("v2 (historique conservé)")).toBeInTheDocument();
    expect(await screen.findAllByText(/Brouillon obsolète · v1/i)).not.toHaveLength(0);

    // 4. Réextraction v2 -> correction en conservant la provenance -> approbation
    await user.click(screen.getByRole("button", { name: /Passer à l'analyse/i }));
    await user.click(screen.getByRole("button", { name: /Relancer une nouvelle extraction/i }));
    expect(await screen.findAllByText(/Brouillon · v2/i)).not.toHaveLength(0);

    await user.click(screen.getByRole("button", { name: /Corriger titre module/i }));
    const titleInput = screen.getByLabelText("Corriger : Titre module");
    await user.clear(titleInput);
    await user.type(titleInput, "Architecture corrigée");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findAllByText("Architecture corrigée")).not.toHaveLength(0);

    await user.click(screen.getByRole("button", { name: /Passer à l'approbation/i }));
    await user.click(screen.getByRole("button", { name: /Approuver officiellement v2/i }));
    expect(await screen.findByText(/Version v2 officiellement approuvée/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Approuvée · v2/i)).not.toHaveLength(0);
  });

  it("recharge fidèlement l'historique et l'état obsolète ou approuvé depuis le serveur après rechargement", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/subjects")) {
        return jsonResponse({ subjects: [makeSubject(300)] });
      }
      if (url.endsWith(`/subjects/${SUBJECT_ID}/sources`)) {
        return jsonResponse({
          documents: [makeSource(PDM_DOC_ID, PDM_VER_ID, "pdm", "PDM_Final.pdf", 2)],
        });
      }
      if (url.endsWith(`/subjects/${SUBJECT_ID}/versions`)) {
        return jsonResponse({
          versions: [
            makeVersionSummary(VERSION_2_ID, {
              versionNumber: 2,
              status: "approved",
              approvedBy: USER_ID,
              approvedAt: "2026-11-23T09:30:00.000Z",
            }),
            makeVersionSummary(VERSION_1_ID, {
              versionNumber: 1,
              status: "superseded",
              staleRevision: true,
            }),
          ],
        });
      }
      if (url.endsWith(`/versions/${VERSION_2_ID}`)) {
        return jsonResponse(
          makeExtractionResponse(VERSION_2_ID, {
            version: {
              versionNumber: 2,
              status: "approved",
              staleRevision: false,
              approvedBy: USER_ID,
              approvedAt: "2026-11-23T09:30:00.000Z",
            },
          }),
        );
      }
      return jsonResponse({}, 404);
    });

    renderStudio();
    expect(await screen.findByText(/Version v2 officiellement approuvée/i)).toBeInTheDocument();
    const historySelect = screen.getByLabelText("Historique :") as HTMLSelectElement;
    expect(historySelect.options).toHaveLength(2);
    expect(historySelect.options[0]?.textContent).toContain("v2 · Approuvée");
    expect(historySelect.options[1]?.textContent).toContain("v1 · Remplacée");
  });

  it("affiche la couverture Programme d'études / GP / GE, les statuts de réconciliation, la provenance par champ, les occurrences et le Cas E non rattaché", async () => {
    const GE_DOC_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
    const GE_VER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
    const GE_REF = { documentId: GE_DOC_ID, documentVersionId: GE_VER_ID, location: "page 13" };
    const UNASSIGNED_REF = {
      documentId: PDM_DOC_ID,
      documentVersionId: PDM_VER_ID,
      location: "page 32",
    };

    let extraction = makeExtractionResponse(VERSION_1_ID, {
      proposal: {
        subjectId: SUBJECT_ID,
        modules: [
          {
            moduleNumber: { value: "01", references: [PDM_REF, GP_REF, GE_REF] },
            normalizedModuleNumber: "1",
            code: { value: "01", references: [PDM_REF, GP_REF, GE_REF] },
            title: { value: "ANALYSER LA FONCTION DE TRAVAIL", references: [PDM_REF] },
            competencyStatement: {
              value: "Analyser la fonction de travail.",
              references: [PDM_REF, GP_REF],
            },
            plannedHours: { value: 30, references: [PDM_REF, GP_REF] },
            evaluationDurationHours: { value: 2, references: [GE_REF] },
            objectives: [
              { value: "1. Caractériser la fonction de travail.", references: [PDM_REF] },
            ],
            competencyCodes: [],
            evaluationCriteriaCodes: [{ value: "M01-1.1", references: [GE_REF] }],
            sourceCoverage: ["pdm", "guide_pedagogique", "guide_evaluation"],
            occurrenceIds: ["occ-pdm-1", "occ-gp-1", "occ-ge-1"],
            reconciliationStatus: "confirmed",
          },
          {
            moduleNumber: { value: "15", references: [PDM_REF, GP_REF] },
            normalizedModuleNumber: "15",
            code: { value: "15", references: [PDM_REF, GP_REF] },
            title: { value: "Mini projet", references: [GP_REF] },
            plannedHours: undefined,
            objectives: [],
            competencyCodes: [],
            evaluationCriteriaCodes: [],
            sourceCoverage: ["pdm", "guide_pedagogique"],
            occurrenceIds: [],
            reconciliationStatus: "conflict",
          },
        ],
        sequences: [],
        competencies: [],
        evaluationCriteria: [
          {
            code: { value: "M01-1.1", references: [GE_REF] },
            description: { value: "Caractérisation juste de la fonction.", references: [GE_REF] },
            moduleNumber: "01",
          },
        ],
        conflicts: [
          {
            fieldPath: "modules[1].plannedHours",
            values: [
              { value: "75", reference: PDM_REF },
              { value: "90", reference: GP_REF },
            ],
          },
        ],
        unmappedLocations: [],
        moduleOccurrences: [
          {
            id: "occ-pdm-1",
            sourceCategory: "pdm",
            kind: "pdm_definition",
            rawModuleNumber: "01",
            normalizedModuleNumber: "1",
            rawTitle: "ANALYSER LA FONCTION DE TRAVAIL",
            plannedHours: 30,
            reference: PDM_REF,
          },
          {
            id: "occ-gp-1",
            sourceCategory: "guide_pedagogique",
            kind: "gp_presentation",
            rawModuleNumber: "01",
            normalizedModuleNumber: "1",
            rawTitle: "Métier et formation",
            plannedHours: 30,
            reference: GP_REF,
          },
          {
            id: "occ-ge-1",
            sourceCategory: "guide_evaluation",
            kind: "ge_analysis",
            rawModuleNumber: "01",
            normalizedModuleNumber: "1",
            rawTitle: "Métier et formation",
            evaluationHours: 2,
            reference: GE_REF,
          },
        ],
        unassignedOccurrences: [
          {
            id: "occ-unassigned-1",
            sourceCategory: "pdm",
            kind: "pdm_definition",
            rawTitle: "Maintenance imprimantes laser",
            plannedHours: 20,
            reference: UNASSIGNED_REF,
            ambiguityReason: "Numéro de module absent ou illisible dans l'en-tête officiel.",
          },
        ],
      },
      issues: [
        {
          id: ISSUE_CONFLICT_ID,
          code: "unresolved_conflict",
          severity: "blocking",
          fieldPath: "modules[1].plannedHours",
          message: "Des sources contradictoires donnent des valeurs différentes pour ce champ.",
          references: [],
          competingReferences: [PDM_REF, GP_REF],
        },
        {
          id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          code: "unidentified_module_number",
          severity: "blocking",
          fieldPath: "unassignedOccurrences[0]",
          message:
            "Un contenu de module a été extrait sans numéro de module officiel identifiable : attribuez un numéro documenté sans modifier la source.",
          references: [UNASSIGNED_REF],
          competingReferences: [],
        },
      ],
      appliedCorrections: [
        {
          fieldPath: "modules[0].title",
          value: "ANALYSER LA FONCTION DE TRAVAIL",
          decidedBy: USER_ID,
          decidedAt: "2026-11-23T11:00:00.000Z",
        },
      ],
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.startsWith("/api/subjects")) {
        return jsonResponse({ subjects: [makeSubject(300)] });
      }
      if (url.endsWith(`/subjects/${SUBJECT_ID}/sources`)) {
        return jsonResponse({
          documents: [
            makeSource(PDM_DOC_ID, PDM_VER_ID, "pdm", "0702304 PE.pdf"),
            makeSource(GP_DOC_ID, GP_VER_ID, "guide_pedagogique", "0702304 GP.pdf"),
            makeSource(GE_DOC_ID, GE_VER_ID, "guide_evaluation", "GE-MSI-VF Aout 03.pdf"),
          ],
        });
      }
      if (url.endsWith(`/subjects/${SUBJECT_ID}/versions`)) {
        return jsonResponse({ versions: [makeVersionSummary(VERSION_1_ID)] });
      }
      if (url.endsWith(`/versions/${VERSION_1_ID}`) && method === "GET") {
        return jsonResponse(extraction);
      }
      if (url.endsWith(`/versions/${VERSION_1_ID}/corrections`) && method === "PATCH") {
        const body = JSON.parse(String(init?.body)) as { fieldPath: string; value: string };
        if (body.fieldPath === "unassignedOccurrences[0].assignedModuleNumber") {
          extraction = {
            ...extraction,
            proposal: {
              ...extraction.proposal,
              unassignedOccurrences: [
                {
                  ...extraction.proposal.unassignedOccurrences[0]!,
                  assignedModuleNumber: body.value,
                },
              ],
            },
            issues: extraction.issues.filter((i) => i.code !== "unidentified_module_number"),
          };
          return jsonResponse(extraction);
        }
      }
      return jsonResponse({}, 404);
    });

    const user = userEvent.setup();
    renderStudio();

    const sidebar = await screen.findByLabelText("Plan du curriculum extrait");
    expect(within(sidebar).getByText("N° 01")).toBeInTheDocument();
    expect(within(sidebar).getByText("Correspondance confirmée")).toBeInTheDocument();
    expect(within(sidebar).getByText("Conflit à résoudre")).toBeInTheDocument();
    expect(within(sidebar).getByText("Numéros non identifiés (1)")).toBeInTheDocument();

    const detail = screen.getByLabelText("Détail du module sélectionné");
    const coverageGroup = within(detail).getByRole("group", {
      name: "Couverture des sources officielles",
    });
    expect(within(coverageGroup).getByText("PE")).toHaveAttribute("aria-hidden", "true");
    expect(within(coverageGroup).getByText("GP")).toHaveAttribute("aria-hidden", "true");
    expect(within(coverageGroup).getByText("GE")).toHaveAttribute("aria-hidden", "true");
    expect(within(coverageGroup).getByText("Programme d'études : présent")).toBeInTheDocument();
    expect(within(coverageGroup).getByText("Guide Pédagogique : présent")).toBeInTheDocument();
    expect(within(coverageGroup).getByText("Guide d'Évaluation : présent")).toBeInTheDocument();
    expect(within(coverageGroup).getByTitle("Programme d'études : présent")).not.toHaveAttribute(
      "tabindex",
    );
    expect(within(sidebar).getByText("Guide d'Évaluation : absent")).toBeInTheDocument();

    expect(within(detail).getByText("Corrigé par le Formateur")).toBeInTheDocument();
    expect(within(detail).getByText("1. Caractériser la fonction de travail.")).toBeInTheDocument();
    expect(within(detail).getByText("2 h")).toBeInTheDocument();
    expect(
      within(detail).getAllByText("[GE-MSI-VF Aout 03.pdf · page 13]").length,
    ).toBeGreaterThanOrEqual(2);

    // Déplier les occurrences par source du module 01
    await user.click(
      within(detail).getByRole("button", { name: /Inspecter les occurrences par source \(3\)/i }),
    );
    expect(within(detail).getByText("Définition officielle (Programme d'études)")).toBeInTheDocument();
    expect(within(detail).getByText("Fiche de présentation (GP)")).toBeInTheDocument();
    expect(within(detail).getByText("Analyse du programme (GE)")).toBeInTheDocument();

    // Ouvrir l'occurrence non rattachée (Cas E) et lui attribuer un numéro documenté
    await user.click(
      within(sidebar).getByRole("button", { name: /Maintenance imprimantes laser/i }),
    );
    const unassignedCard = await screen.findByLabelText(
      "Élément extrait sans numéro de module identifié",
    );
    expect(within(unassignedCard).getByText("Absent / illisible")).toBeInTheDocument();
    await user.type(within(unassignedCard).getByLabelText(/Attribuer un numéro de module/i), "22");
    await user.click(
      within(unassignedCard).getByRole("button", { name: /Enregistrer l'attribution/i }),
    );
    await waitFor(() => {
      expect(
        within(unassignedCard).getByText(/Numéro attribué par le Formateur/i),
      ).toBeInTheDocument();
    });
  });

  it("affiche un message neutre pour une version obsolète sans attribuer une cause unique (sources ou numéro de module)", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/subjects")) {
        return jsonResponse({ subjects: [{ ...makeSubject(150), moduleNumber: "18" }] });
      }
      if (url.endsWith(`/subjects/${SUBJECT_ID}/sources`)) {
        return jsonResponse({
          documents: [makeSource(PDM_DOC_ID, PDM_VER_ID, "pdm", "PDM.pdf")],
        });
      }
      if (url.endsWith(`/subjects/${SUBJECT_ID}/versions`)) {
        return jsonResponse({
          versions: [
            makeVersionSummary(VERSION_1_ID, {
              versionNumber: 1,
              status: "draft",
              staleRevision: true,
            }),
          ],
        });
      }
      if (url.endsWith(`/versions/${VERSION_1_ID}`)) {
        return jsonResponse(
          makeExtractionResponse(VERSION_1_ID, {
            version: {
              versionNumber: 1,
              status: "draft",
              staleRevision: true,
              approvedBy: null,
              approvedAt: null,
            },
          }),
        );
      }
      return jsonResponse({}, 404);
    });

    const user = userEvent.setup();
    renderStudio();

    // Étape 3 (Réviser) : message neutre sans attribuer la cause aux seules sources
    expect(
      await screen.findByText(/Cette version est obsolète et ne peut pas être approuvée/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/modification des sources/i)).not.toBeInTheDocument();

    // Étape 2 (Analyser) : étiquette neutre
    await user.click(screen.getByRole("button", { name: /2\. Analyser/i }));
    expect(screen.getByText(/\[Proposition extraite — Version obsolète\]/i)).toBeInTheDocument();
    expect(screen.queryByText(/modification des sources/i)).not.toBeInTheDocument();

    // Étape 4 (Approuver) : bandeau neutre et bouton d'approbation désactivé
    await user.click(screen.getByRole("button", { name: /4\. Approuver/i }));
    expect(
      screen.getByText(
        /Cette version est obsolète et ne peut pas être approuvée\. Relancez l'extraction pour créer une nouvelle version\./i,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/remplacement de source/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Approuver officiellement v1/i })).toBeDisabled();
  });

  it("M1/L1: SourceCoveragePills expose PE/GP/GE visuellement et les libellés complets présent/absent sans survol ni focus", () => {
    render(<SourceCoveragePills coverage={["guide_pedagogique"]} />);

    const group = screen.getByRole("group", { name: "Couverture des sources officielles" });
    expect(within(group).getByText("PE")).toHaveAttribute("aria-hidden", "true");
    expect(within(group).getByText("GP")).toHaveAttribute("aria-hidden", "true");
    expect(within(group).getByText("GE")).toHaveAttribute("aria-hidden", "true");
    expect(within(group).getByText("Programme d'études : absent")).toBeInTheDocument();
    expect(within(group).getByText("Guide Pédagogique : présent")).toBeInTheDocument();
    expect(within(group).getByText("Guide d'Évaluation : absent")).toBeInTheDocument();
    expect(within(group).getByTitle("Programme d'études : absent")).not.toHaveAttribute("tabindex");
    expect(within(group).queryByText(/\bPDM\b/)).not.toBeInTheDocument();
  });
});
