import { Suspense, lazy } from "react";
import { Navigate, createBrowserRouter, redirect } from "react-router-dom";
import { ApiError } from "./api/api-client";
import { fetchSession } from "./features/auth/use-session";
import { LoginPage } from "./features/auth/LoginPage";
import { AiRunsPage } from "./features/ai-runs/AiRunsPage";
import { CurriculumStudioPage } from "./features/curriculum/CurriculumStudioPage";
import { DashboardPage } from "./features/dashboard/DashboardPage";
import { SettingsPage } from "./features/settings/SettingsPage";
import { SubjectFormPage } from "./features/subjects/SubjectFormPage";
import { SubjectListPage } from "./features/subjects/SubjectListPage";
import { FormateurLayout } from "./layout/FormateurLayout";
import { StubPage } from "./layout/StubPage";

const SessionPlannerPage = lazy(() =>
  import("./features/sessions/SessionPlannerPage").then((mod) => ({
    default: mod.SessionPlannerPage,
  })),
);
const SessionPlanStudioPage = lazy(() =>
  import("./features/sessions/SessionPlanStudioPage").then((mod) => ({
    default: mod.SessionPlanStudioPage,
  })),
);

/**
 * Route guards derive access from server-side session claims only (spec §13.1):
 * a loader calls the real API, and a missing or non-formateur session redirects
 * to /login. No client-side role flag ever grants access.
 */
async function requireFormateurSession(): Promise<ReturnType<typeof redirect> | null> {
  try {
    const session = await fetchSession();
    if (!session.user.roles.includes("formateur")) {
      return redirect("/login");
    }
    return null;
  } catch (error) {
    if (error instanceof ApiError) {
      return redirect("/login");
    }
    throw error;
  }
}

async function redirectIfAuthenticated(): Promise<ReturnType<typeof redirect> | null> {
  try {
    const session = await fetchSession();
    if (session.user.roles.includes("formateur")) {
      return redirect("/formateur/dashboard");
    }
    return null;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      return null;
    }
    throw error;
  }
}

export const router = createBrowserRouter([
  { path: "/", element: <Navigate to="/login" replace /> },
  { path: "/login", element: <LoginPage />, loader: redirectIfAuthenticated },
  {
    path: "/formateur",
    element: <FormateurLayout />,
    loader: requireFormateurSession,
    children: [
      { index: true, element: <Navigate to="/formateur/dashboard" replace /> },
      { path: "dashboard", element: <DashboardPage /> },
      { path: "subjects", element: <SubjectListPage /> },
      { path: "subjects/new", element: <SubjectFormPage /> },
      { path: "subjects/:subjectId/edit", element: <SubjectFormPage /> },
      { path: "subjects/:subjectId/curriculum", element: <CurriculumStudioPage /> },
      { path: "curriculum", element: <CurriculumStudioPage /> },
      { path: "curriculum/:versionId", element: <CurriculumStudioPage /> },
      {
        path: "sessions",
        element: (
          <Suspense
            fallback={
              <div className="rounded-lg border border-border bg-surface p-8 text-center text-sm text-text-secondary">
                Chargement du Planificateur de Séances…
              </div>
            }
          >
            <SessionPlannerPage />
          </Suspense>
        ),
      },
      {
        path: "sessions/:sessionId",
        element: (
          <Suspense
            fallback={
              <div className="rounded-lg border border-border bg-surface p-8 text-center text-sm text-text-secondary">
                Chargement du Studio de plan pédagogique…
              </div>
            }
          >
            <SessionPlanStudioPage />
          </Suspense>
        ),
      },
      {
        path: "cohort",
        element: (
          <StubPage
            title="Cohortes & Apprenants"
            description="Effectifs, inscriptions, livraisons de séances et observations."
          />
        ),
      },
      {
        path: "cohort/board",
        element: (
          <StubPage
            title="Progression & Preuves"
            description="Tableau de soutien par apprenant et par compétence, fondé sur les preuves enregistrées."
          />
        ),
      },
      { path: "ai-runs", element: <AiRunsPage /> },
      { path: "settings", element: <SettingsPage /> },
    ],
  },
  { path: "*", element: <Navigate to="/" replace /> },
]);
