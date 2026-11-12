# UI Registry

Living document. Updated after every component is built. Read this before building any new component — match existing patterns exactly before inventing new ones.

---

## How to Use

Before building any component:

1. Check if a similar component already exists here
2. If yes — match its exact classes
3. If no — build it following ui-rules.md and ui-tokens.md, then add it here

After building any component — update this file with the component name, file path, and exact classes used.

---

## Audit Note — 2026-11-11

Documentation-sprint audit outcome: no Next.js-era entries exist; the registry is **empty by design** until the first component is built (ticket 03). From the first component onward, entries must follow `07-ui-rules.md` §6 (AI-Draft Visual Grammar), §11 (Accent Restraint) and `06-ui-tokens.md` (token classes only).

## Shared Vocabulary (established with the Formateur shell)

Match these exactly before inventing variants:

- **Page heading pattern:** `text-2xl font-semibold tracking-tight text-text-primary` + subtitle `mt-1 text-sm text-text-secondary`.
- **Primary action (cobalt):** `h-9 rounded-md bg-primary-cobalt text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60` (list CTA adds `inline-flex items-center gap-2 px-4`).
- **Secondary action:** `h-9 rounded-md border border-border bg-white px-4 text-sm font-medium text-text-primary transition-colors hover:bg-surface-secondary` (dense table variant: `h-8 … px-3 text-xs`).
- **Text input:** `h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary outline-none transition-shadow focus:border-transparent focus:ring-2 focus:ring-primary-cobalt`.
- **Error banner:** `rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-sm text-status-red-fg`; inline field error `mt-1 text-xs text-status-red-fg`.
- **Card/panel:** `rounded-lg border border-border bg-surface p-8 shadow-sm` (+ `text-text-secondary` body).
- **Void-indigo surfaces:** `bg-void-indigo` with `text-text-inverted` / `text-text-inverted-muted`, dividers `border-border-void`, hover surface `bg-void-surface`.
- **Accent restraint (07 §11):** status colors (`status-red*`) are for failures only — not decoration, not status chips; `tutor-cyan` appears only as the active sidebar border highlight.
- **Identity:** every identity display comes from server session claims (`/api/auth/me`), never from client state.
- **Copy:** French-first labels and validation messages (messages live in `packages/contracts` schemas).

## Components

### FormateurLayout — app shell

- **File:** `apps/web/src/layout/FormateurLayout.tsx` (built in `c5f24cd`)
- **Role:** fixed void-indigo sidebar (250px) + fluid main area capped at 1600px; identity block from session claims; logout button.
- **Sidebar:** `fixed inset-y-0 left-0 z-10 flex w-[250px] flex-col border-r border-border-void bg-void-indigo`
- **Nav link base:** `flex items-center gap-2.5 rounded-sm border-l-2 px-3 py-2 text-sm transition-colors`
  - Active: `border-tutor-cyan bg-primary-cobalt font-medium text-text-inverted`
  - Inactive: `border-transparent text-text-inverted-muted hover:bg-void-surface hover:text-text-inverted`
- **Main area:** `ml-[250px] min-w-0` wrapping `mx-auto max-w-[1600px] p-6 md:p-8`
- **Logout button:** `rounded-sm p-2 text-text-inverted-muted transition-colors hover:bg-void-surface hover:text-text-inverted disabled:cursor-not-allowed disabled:opacity-60`
- **Nav source:** `nav-items.ts` — approved 8 destinations (context/07 §1): Tableau de bord, Matières, Studio Curriculum, Planificateur de Séances, Cohortes & Apprenants, Progression & Preuves, Exécutions IA, Paramètres.

### LoginPage — split-screen sign-in

- **File:** `apps/web/src/features/auth/LoginPage.tsx` (built in `c5f24cd`)
- **Role:** brand panel + single form (no role tabs — the role comes from server session claims; brand/SSO/role-tab variants rejected per spec4).
- **Brand panel:** `hidden w-[440px] flex-col justify-between bg-void-indigo p-10 lg:flex` with logo tile `flex h-9 w-9 items-center justify-center rounded-md bg-primary-cobalt text-text-inverted`.
- **Form column:** `flex flex-1 items-center justify-center bg-background p-6` wrapping `w-full max-w-sm`.
- **Inputs & button:** shared vocabulary above (input, primary button at full width `w-full`).
- **Failure handling:** API `UNAUTHENTICATED` message surfaced in the error banner; field errors from the contracts `loginRequestSchema` via RHF + zodResolver.

### SubjectListPage — table + status badge

- **File:** `apps/web/src/features/subjects/SubjectListPage.tsx` (built in `c5f24cd`)
- **Role:** subjects table (code, name, audience, planned hours, status, updatedAt) with Modifier / Archiver–Réactiver actions, empty state, error card with retry.
- **Table wrapper:** `mt-6 overflow-x-auto rounded-lg border border-border bg-surface shadow-sm`; header row `border-b border-border bg-surface-secondary` with `px-4 py-3 text-xs font-medium text-text-secondary` cells; body rows `border-b border-border-light last:border-b-0`; code cell `px-4 py-3 font-mono text-xs text-text-primary`.
- **StatusBadge (neutral — 07 §11):** `inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium` with `border-border bg-surface-secondary text-text-secondary` (Active) / `border-border-light bg-surface-secondary text-text-muted` (Archivée). No status colors — reserved for the support board.
- **Empty state / loading:** card pattern above; **error card:** `rounded-lg border border-status-red-border bg-status-red-light p-8 shadow-sm` with Réessayer button (white on red-light, `border-status-red-border text-status-red`).

### SubjectFormPage — create & edit (shared)

- **File:** `apps/web/src/features/subjects/SubjectFormPage.tsx` (built in `c5f24cd`)
- **Role:** one form for both create and edit (`/formateur/subjects/new` and `:subjectId/edit`), max-w-2xl; fields code (uppercase mono), name, target audience, planned hours (number 1–999), optional description textarea.
- **Inputs:** shared text input; code adds `font-mono uppercase`; textarea adds `h-auto py-2` with `rows={3}`.
- **Validation:** contracts `subjectCreateInputSchema` client-side (zodResolver); server `VALIDATION_FAILED` details mapped back to fields (`body` and unknown fields → root banner).
- **Buttons:** primary submit + secondary Annuler (shared vocabulary).
- **No DELETE anywhere:** archive/reactivate happens from the list via a `status` patch (spec §12.2).

### StubPage — placeholder for later tickets

- **File:** `apps/web/src/layout/StubPage.tsx` (built in `c5f24cd`)
- **Role:** placeholder for Formateur workflow areas built by later tickets (dashboard, curriculum studio, session planner, cohorts, board, AI runs, settings).
- **Classes:** card pattern `rounded-lg border border-border bg-surface p-8 text-center shadow-sm` + footnote `mt-4 text-xs font-medium text-text-muted` (« Cet espace sera activé dans un ticket ultérieur. »).
