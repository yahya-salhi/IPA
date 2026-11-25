import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SubjectFormPage } from "../src/features/subjects/SubjectFormPage";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderSubjectForm(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(
    [
      { path: "/formateur/subjects/new", element: <SubjectFormPage /> },
      { path: "/formateur/subjects/:subjectId/edit", element: <SubjectFormPage /> },
      { path: "/formateur/subjects", element: <div>Liste des matières</div> },
      { path: "/formateur/subjects/:subjectId/curriculum", element: <div>Studio</div> },
      { path: "/formateur/dashboard", element: <div>Dashboard</div> },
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

describe("SubjectFormPage — Curriculum-Studio 12-column workspace", () => {
  it("updates live Studio preview while typing and submits a valid subject", async () => {
    const user = userEvent.setup({ delay: null });
    let capturedBody: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const pathname = new URL(url, "http://localhost").pathname;
      if (pathname === "/api/subjects" && init?.method === "POST") {
        capturedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return jsonResponse(
          {
            id: "11111111-1111-4111-8111-111111111111",
            code: "MAIN-17",
            name: "Maintenance matérielle",
            moduleNumber: "17",
            description: "Module pilote",
            targetAudience: "BTP",
            plannedHours: 60,
            status: "active",
            canDelete: true,
            createdAt: "2026-11-25T09:00:00.000Z",
            updatedAt: "2026-11-25T09:00:00.000Z",
          },
          201,
        );
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    renderSubjectForm("/formateur/subjects/new");

    await user.type(screen.getByLabelText(/^Code$/i), "main-17");
    await user.type(screen.getByLabelText(/^Nom$/i), "Maintenance matérielle");
    await user.type(screen.getByLabelText(/Numéro du module/i), "17");
    const hoursInput = screen.getByLabelText(/Durée prévue Formateur/i);
    await user.clear(hoursInput);
    await user.type(hoursInput, "60");
    await user.type(screen.getByRole("textbox", { name: /^Public cible$/i }), "BTP");
    await user.type(screen.getByLabelText(/Description/i), "Module pilote");

    // Live right-rail preview reflects typed values immediately
    expect(screen.getByText("MAIN-17")).toBeInTheDocument();
    expect(screen.getByText("Module N° 17")).toBeInTheDocument();
    expect(screen.getByText("60 h")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Créer la matière/i }));
    expect(await screen.findByText("Liste des matières")).toBeInTheDocument();
    await waitFor(() => expect(capturedBody).not.toBeNull());
    expect(capturedBody?.code).toBe("main-17");
    expect(capturedBody?.plannedHours).toBe(60);
  });
});
