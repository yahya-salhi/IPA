import { Navigate, createBrowserRouter, redirect } from "react-router-dom";
import { ApiError } from "./api/api-client";
import { fetchSession } from "./features/auth/use-session";
import { LoginPage } from "./features/auth/LoginPage";
import { SubjectFormPage } from "./features/subjects/SubjectFormPage";
import { SubjectListPage } from "./features/subjects/SubjectListPage";
import { FormateurLayout } from "./layout/FormateurLayout";
import { StubPage } from "./layout/StubPage";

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
      {
        path: "dashboard",
        element: (
          <StubPage
            title="Tableau de bord"
            description="Vue d'ensemble de votre activité pédagogique."
          />
        ),
      },
      { path: "subjects", element: <SubjectListPage /> },
      { path: "subjects/new", element: <SubjectFormPage /> },
      { path: "subjects/:subjectId/edit", element: <SubjectFormPage /> },
      {
        path: "curriculum",
        element: (
          <StubPage
            title="Studio Curriculum"
            description="Importez le PDM, le Guide Pédagogique et le Guide d'Évaluation, puis révisez la proposition d'extraction."
          />
        ),
      },
      {
        path: "sessions",
        element: (
          <StubPage
            title="Planificateur de Séances"
            description="Modèles de séances par séquence, avec leur statut de version et de pack."
          />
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
      {
        path: "ai-runs",
        element: (
          <StubPage
            title="Exécutions IA"
            description="Historique des exécutions IA : statut, avertissements, échecs et liens de régénération."
          />
        ),
      },
      {
        path: "settings",
        element: (
          <StubPage
            title="Paramètres"
            description="Seuils de soutien, inventaire d'équipement, activation IA et configuration de rétention."
          />
        ),
      },
    ],
  },
  { path: "*", element: <Navigate to="/" replace /> },
]);
