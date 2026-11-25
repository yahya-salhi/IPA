import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Subject } from "@ipa/contracts";
import { SubjectListPage } from "../src/features/subjects/SubjectListPage";

const ACTIVE_WITH_HISTORY_ID = "11111111-1111-4111-8111-111111111111";
const ACTIVE_EMPTY_ID = "22222222-2222-4222-8222-222222222222";
const ARCHIVED_ID = "33333333-3333-4333-8333-333333333333";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeSubjects(): Subject[] {
  return [
    {
      id: ACTIVE_WITH_HISTORY_ID,
      code: "MAINT-17",
      name: "Maintenance informatique",
      moduleNumber: "17",
      description: "Module officiel avec sources déposées.",
      targetAudience: "BTP",
      plannedHours: 60,
      status: "active",
      canDelete: false,
      createdAt: "2026-11-20T10:00:00.000Z",
      updatedAt: "2026-11-24T10:00:00.000Z",
    },
    {
      id: ACTIVE_EMPTY_ID,
      code: "BROUILLON-VIDE",
      name: "Matière créée par erreur",
      moduleNumber: null,
      description: null,
      targetAudience: "CAP",
      plannedHours: 20,
      status: "active",
      canDelete: true,
      createdAt: "2026-11-24T11:00:00.000Z",
      updatedAt: "2026-11-24T11:00:00.000Z",
    },
    {
      id: ARCHIVED_ID,
      code: "OLD-TEST",
      name: "Ancien test archivé",
      moduleNumber: "01",
      description: "Archivé pour préserver l'historique.",
      targetAudience: "BTP",
      plannedHours: 35,
      status: "archived",
      canDelete: false,
      createdAt: "2026-11-18T10:00:00.000Z",
      updatedAt: "2026-11-23T10:00:00.000Z",
    },
  ];
}

function renderSubjectsPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(
    [
      { path: "/formateur/subjects", element: <SubjectListPage /> },
      { path: "/formateur/subjects/new", element: <div>Nouvelle matière</div> },
      { path: "/formateur/subjects/:subjectId/edit", element: <div>Modifier matière</div> },
      { path: "/formateur/subjects/:subjectId/curriculum", element: <div>Studio</div> },
      { path: "/formateur/dashboard", element: <div>Dashboard</div> },
    ],
    { initialEntries: ["/formateur/subjects"] },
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

describe("SubjectListPage — Curriculum-Studio UI & safe empty-subject delete", () => {
  it("defaults to Active tab hiding archived subjects, supports search & tab switching, and allows inline-confirmed delete only on empty subjects", async () => {
    const user = userEvent.setup({ delay: null });
    let subjects = makeSubjects();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const pathname = new URL(url, "http://localhost").pathname;
      const method = init?.method ?? "GET";

      if (pathname === "/api/subjects" && method === "GET") {
        return jsonResponse({ subjects });
      }
      if (pathname === `/api/subjects/${ACTIVE_EMPTY_ID}` && method === "DELETE") {
        subjects = subjects.filter((s) => s.id !== ACTIVE_EMPTY_ID);
        return jsonResponse({ deletedId: ACTIVE_EMPTY_ID });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    renderSubjectsPage();

    // 1. KPI strip and default Actives tab hide archived subject
    expect(await screen.findByText("Maintenance informatique")).toBeInTheDocument();
    expect(screen.getByText("Matière créée par erreur")).toBeInTheDocument();
    expect(screen.queryByText("Ancien test archivé")).not.toBeInTheDocument();
    expect(screen.getByText("80 h")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Actives \(2\)/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // 2. Delete button ONLY exists on the empty subject, NOT on the subject with curriculum history
    const historyRow = screen.getByText("Maintenance informatique").closest("tr")!;
    expect(
      within(historyRow).queryByRole("button", { name: /Supprimer/i }),
    ).not.toBeInTheDocument();
    expect(within(historyRow).getByRole("button", { name: /Archiver/i })).toBeInTheDocument();

    const emptyRow = screen.getByText("Matière créée par erreur").closest("tr")!;
    await user.click(within(emptyRow).getByRole("button", { name: /Supprimer/i }));
    expect(screen.getByText(/Supprimer cette matière vide/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Confirmer la suppression/i }));

    await waitFor(() => {
      expect(screen.queryByText("Matière créée par erreur")).not.toBeInTheDocument();
    });
    expect(screen.getByRole("tab", { name: /Actives \(1\)/i })).toBeInTheDocument();

    // 3. Switch to Archivées tab -> archived subject appears
    await user.click(screen.getByRole("tab", { name: /Archivées \(1\)/i }));
    expect(await screen.findByText("Ancien test archivé")).toBeInTheDocument();
    expect(screen.queryByText("Maintenance informatique")).not.toBeInTheDocument();

    // 4. Switch to Toutes + search filter
    await user.click(screen.getByRole("tab", { name: /Toutes \(2\)/i }));
    const searchInput = screen.getByLabelText(/Rechercher une matière/i);
    await user.type(searchInput, "MAINT-17");
    expect(screen.getByText("Maintenance informatique")).toBeInTheDocument();
    expect(screen.queryByText("Ancien test archivé")).not.toBeInTheDocument();
  });

  it("surfaces a 409 CONFLICT error in role=alert if a subject became non-empty before deletion", async () => {
    const user = userEvent.setup({ delay: null });
    const subjects = makeSubjects();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const pathname = new URL(url, "http://localhost").pathname;
      const method = init?.method ?? "GET";

      if (pathname === "/api/subjects" && method === "GET") {
        return jsonResponse({ subjects });
      }
      if (pathname === `/api/subjects/${ACTIVE_EMPTY_ID}` && method === "DELETE") {
        return jsonResponse(
          {
            error: {
              code: "CONFLICT",
              message:
                "Impossible de supprimer une matière contenant des documents sources, des versions de curriculum ou des amendements.",
              request_id: "req-del-409",
              details: [],
            },
          },
          409,
        );
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    renderSubjectsPage();

    const emptyRow = (await screen.findByText("Matière créée par erreur")).closest("tr")!;
    await user.click(within(emptyRow).getByRole("button", { name: /Supprimer/i }));
    await user.click(screen.getByRole("button", { name: /Confirmer la suppression/i }));

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(/Impossible de supprimer une matière/i)).toBeInTheDocument();
  });
});
