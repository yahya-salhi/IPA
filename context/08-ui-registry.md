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
- **Breadcrumb:** `mb-3 flex items-center gap-2 text-xs text-text-muted` above the heading — every crumb except the last is a `Link` (« Accueil » → `/formateur/dashboard`, hover `hover:text-text-secondary`), separators `›` carry `aria-hidden="true"`, the current segment is `text-text-secondary`.
- **Primary action (cobalt):** `h-9 rounded-md bg-primary-cobalt text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60` (list CTA adds `inline-flex items-center gap-2 px-4`).
- **Secondary action:** `h-9 rounded-md border border-border bg-white px-4 text-sm font-medium text-text-primary transition-colors hover:bg-surface-secondary` (dense table variant: `h-8 … px-3 text-xs`).
- **Text input:** `h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary outline-none transition-shadow focus:border-transparent focus:ring-2 focus:ring-primary-cobalt` — with `placeholder:text-text-muted` when a placeholder is shown; icon variant adds a relative wrapper, a `text-text-muted` leading icon and `pl-9` on the input.
- **Error banner:** `rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-sm text-status-red-fg`; inline field error `mt-1 text-xs text-status-red-fg`.
- **Card/panel:** `rounded-lg border border-border bg-surface p-8 shadow-sm` (+ `text-text-secondary` body).
- **Void-indigo surfaces:** `bg-void-indigo` with `text-text-inverted` / `text-text-inverted-muted`, dividers `border-border-void`, hover surface `bg-void-surface`.
- **Accent restraint (07 §11):** status colors (`status-red*`) are for failures only — not decoration, not status chips; `tutor-cyan` appears only as the active sidebar border highlight.
- **Identity:** every identity display comes from server session claims (`/api/auth/me`), never from client state.
- **Copy:** French-first labels and validation messages (messages live in `packages/contracts` schemas).

## Design References — context/designs/ mockups (transcribed to our schema)

The mockups are **layout & structure references only**. Colors, typography, status semantics and wording always come from `06-ui-tokens.md` + `07-ui-rules.md` + spec4. Where a mockup contradicts spec4, spec4 wins and the variant is rejected below. Per ticket, check this section before building — do not re-derive from the PNGs alone.

**Rejected mockup variants (spec4 conflicts — never build them):** Formateur/Apprenant role tabs on login (role comes from server session claims) · email-based login (username identity) · Google/Microsoft/« SSO » buttons (local-first, no cloud) · « IA Hybride (Local + Cloud) » indicators (privacy policy §9: local inference only) · fictional branding/user names (« Pedagogical AI Copilot », « Dr. Ahmed Benali » — real product name is IPA, real instructor name pending ticket-01 sign-off).

**Mockup → ticket map:**

| Mockup file | Screens it defines | Builds in |
|---|---|---|
| `Interface IA pédagogique en français-3.png` | login split-screen (built) · formateur dashboard · module detail (Informations/Séances/Ressources/Évaluations) · learner dashboard · tutor · résultats | login ✅ `c5f24cd` · dashboard 08+ · module detail 08–12 · learner 16–17 |
| `Tableau de bord pédagogique IA.png` | « Gestion du Programme » : structure tree, progression donut, actions rapides, échéancier, dernières activités | **ticket 04–05** — Vue Globale landing ✅ 2026-11-13 (disabled views, honest empty states); detail views 04–05 |
| `Studio de Curriculum pour la maintenance informatique.png` | Curriculum Studio 4-step wizard (Importer → Analyser → Réviser → Approuver), plan tree, module detail tabs, résumé/état/actions rail, séances aperçu | **ticket 04–05** |
| `Tableau de bord IA pédagogique en français-2.png` | import wizard with documents sources (PDM / Guide_Pédagogique / Guide_Évaluation), création de séance, pack généré **with provenance rows**, learner home, tutor chat, analytics | import 04 · séance 09 · pack+provenance 09–11 · learner 16 · tutor 17 · analytics 15 |
| `Tableau de bord pédagogique IA professionnel.png` | séquence detail editor : objectifs, durée prévue, méthode, contenu (rich text), compétences visées, ressources associées, évaluation (QCM/barème), footer actions (Aperçu · Générer le contenu IA · Enregistrer le brouillon · Soumettre pour validation) | 09–10 |
| `Tableau de bord pédagogique IA-1.png` | welcome-hero dashboard variant, KPI cards, séances récentes, alertes | 08+ (hero image optional — accent restraint) |

**Color translation table (mockup → our tokens):**

| Mockup uses | Our token | Note |
|---|---|---|
| Primary blue buttons | `bg-primary-cobalt hover:bg-primary-cobalt-hover` | already the approved primary |
| Dark navy panels/sidebar | `bg-void-indigo` + `text-text-inverted(-muted)` + `border-border-void` | already built |
| White cards / grey canvas | `bg-surface border-border` / `bg-background` | card pattern |
| Green « Validé / Publiée » chips | **neutral badge** `bg-surface-secondary border-border text-text-secondary` | `status-green*` is reserved for the support board (ticket 15) |
| Blue « En cours » chips | `bg-primary-cobalt-light border-primary-cobalt-border text-primary-cobalt` pill | soft cobalt, not solid |
| Orange « Brouillon » chips | neutral badge | `status-yellow*` reserved for ticket 15 |
| Purple « Voir le Détail » action card | neutral secondary button | `synthesis-purple*` reserved for AI-extraction/amendment semantics |
| Red alerts / « en difficulté » | `status-red*` only for genuine failure/support alerts | otherwise neutral |
| Green donut progress | `primary-cobalt` arc on `bg-surface-secondary` track | one accent color |
| 4-colour « Actions Rapides » | one cobalt primary + neutral secondary buttons | accent restraint §11 |

**Recurring patterns to build with our classes (ticket 04 first consumer):**

- **Wizard stepper** (Importer → Analyser → Réviser → Approuver): numbered circles — done/active `h-8 w-8 rounded-full bg-primary-cobalt text-white` (check icon), upcoming `bg-surface-secondary border border-border text-text-muted`; connectors `border-t border-border`; labels `text-sm text-text-secondary`, current step label `text-primary-cobalt font-medium`.
- **Structure tree** (modules → séquences, collapsible): rows `rounded-md px-3 py-2 text-sm`, selected `bg-primary-cobalt-light text-primary-cobalt`; status dots `h-2 w-2 rounded-full` — `bg-slate-grey-border` pending, `bg-primary-cobalt` active; state text via neutral badges, never traffic-light chips.
- **KPI stat cards**: card pattern + icon tile `h-10 w-10 rounded-md bg-primary-cobalt-light` (icon `text-primary-cobalt`), value `text-2xl font-semibold text-text-primary`, label `text-xs text-text-secondary`, delta caption `text-xs text-text-muted`.
- **Right rail** (Résumé / État / Actions): stacked cards; primary action cobalt, secondary actions white; « État du curriculum » uses neutral badge for Validé/Brouillon + `text-xs text-text-muted` for version/date.
- **Provenance rows** (pack généré): icon tile + `text-sm` label + [Voir] as the dense secondary button variant.
- **Échéancier / Dernières activités / Alertes**: card + list rows `border-b border-border-light last:border-b-0`, meta `text-xs text-text-muted`; alert icon tiles neutral unless genuine support/failure (then `status-red-light/border/fg`).
- **Topbar search + notifications**: NOT in the approved shell — add only when a ticket's flow needs it, styled with the card/input vocabulary; never re-introduce the mockup's role-labelled user chip (identity from session claims only).
- **« Module Actif » sidebar card**: `bg-void-surface border border-border-void rounded-lg` with `text-text-inverted` / `text-text-inverted-muted`.
- **Fonts/icons**: Inter (self-hosted), `lucide-react` icons `h-4 w-4`/`h-5 w-5` — the mockups' emoji/illustration flourishes are optional and defer to accent restraint.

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

- **File:** `apps/web/src/features/auth/LoginPage.tsx` (built in `c5f24cd`, mockup-styled polish)
- **Role:** brand panel + single form (no role tabs — the role comes from server session claims; brand/SSO/role-tab variants rejected per spec4).
- **Brand panel:** `relative hidden w-[440px] flex-col justify-between overflow-hidden bg-void-indigo p-10 lg:flex` with logo tile `flex h-9 w-9 items-center justify-center rounded-md bg-primary-cobalt text-text-inverted`; decorative layer `absolute inset-0` with `radial-gradient(… color-mix(in srgb, var(--color-tutor-cyan) 14%, transparent) …)` glows and a low-opacity `GraduationCap` watermark (`text-text-inverted opacity-5`) — CSS only, no image assets.
- **Form column:** `flex flex-1 items-center justify-center bg-background p-6` wrapping `w-full max-w-sm`; footer line `mt-10 text-center text-xs text-text-muted`.
- **Inputs with leading icons:** relative wrapper + `pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted` icon (`User` / `Lock`) and input `pl-9` (+ `pr-9` for the password); placeholders « Votre identifiant » / « •••••••• » (`placeholder:text-text-muted` in the shared input classes).
- **Password reveal:** absolute button `absolute right-1.5 top-1/2 -translate-y-1/2 rounded-sm p-1.5 text-text-muted transition-colors hover:bg-surface-secondary hover:text-text-primary` toggling Eye/EyeOff and the input type.
- **Failure handling:** API `UNAUTHENTICATED` message surfaced in the error banner; field errors from the contracts `loginRequestSchema` via RHF + zodResolver.

### DashboardPage — Gestion du Programme (transcribed, honest data)

- **File:** `apps/web/src/features/dashboard/DashboardPage.tsx` (re-transcribed 2026-11-13 from the « Gestion du Programme » mockup — `Tableau de bord pédagogique IA.png` — replacing the first post-Gate-1 landing)
- **Role:** program-management landing with **only real data** — subjects and planned hours from `/api/subjects`, a zero progression ring, and explicit empty states where the features land in later tickets (curriculum import → 04, séances → 08+, cohorts → 13). No simulated figures.
- **Header:** breadcrumb « Accueil › Tableau de bord » (studio pattern) + `text-2xl font-semibold tracking-tight` title + neutral badge « Curriculum à importer » + subject subtitle `«{name} – {plannedHours} heures»`; right actions: secondary « Importer les documents » (→ studio) + primary « Nouvelle matière ». The void-indigo welcome banner is retired from this screen (the hero variant stays documented under the -1 mockup for ticket 08+).
- **View strip:** « Vue Globale » active (`border-b-2 border-primary-cobalt text-primary-cobalt`, `aria-current="true"`) + disabled future views (Modules, Séquences, Séances, Compétences, Historique) with a muted caption — disabled buttons, never fake navigation.
- **Structure du Programme (lg:col-span-8):** registry list-row grammar — subject rows with chevron + `aria-expanded`, cobalt-light icon tile, neutral « À importer » badge, right-aligned planned hours; the expanded slot is a neutral `border-dashed border-border` panel (« curriculum non extrait ») linking to that subject's studio route — never dashed purple (§6 is AI-draft-only).
- **Progression Globale (lg:col-span-4):** local `ProgressRing` SVG — `stroke-primary-cobalt` arc on `stroke-surface-secondary` track (the donut translation), honest `0 %` / `0 / {total} h`; legend dots `bg-primary-cobalt` / cobalt-light pill / neutral `CheckCircle2` for modules validés.
- **Actions Rapides:** one cobalt primary (Studio) + white secondary buttons (matières) — the mockup's green/purple/blue action tiles stay rejected per §11; caption states that séance generation activates after curriculum approval.
- **Échéancier / Dernières Activités (lg:col-span-7/5):** card + empty-state pattern (`rounded-md border border-border bg-surface-secondary p-4` + slate icon tile); « Voir tout » only where a real destination exists (→ `/formateur/sessions`).
- **States:** loading card, `ApiError` error card with Réessayer, and the no-subjects empty state with « Créer une matière » — all shared vocabulary. The four-KPI-card row is gone from this screen; the KPI stat-card pattern stays available in Design References for the ticket 08+ dashboard variant.

### CurriculumStudioPage — curriculum review workspace

- **File:** `apps/web/src/features/curriculum/CurriculumStudioPage.tsx` (ticket 04 visual slice)
- **Role:** four-step curriculum workflow with a dense review workspace. The current surface follows the approved Studio de Curriculum mockup while keeping all status semantics from this registry and `07-ui-rules.md`.
- **Wizard:** four horizontal steps with numbered circles, cobalt for the active/completed path, neutral upcoming steps, and thin token-border connectors.
- **Review grid:** `lg:grid-cols-12` with structure tree `lg:col-span-3`, detail workspace `lg:col-span-6`, and right rail `lg:col-span-3`; session preview spans all columns below.
- **Structure tree:** selected module `bg-primary-cobalt-light text-primary-cobalt`; selected sequence uses a neutral surface; dots use `bg-primary-cobalt` for the active row and `bg-slate-grey-border` for pending rows.
- **Detail tabs:** Informations, Compétences, Séances, Ressources use a cobalt bottom border for the active tab and neutral text/surfaces otherwise.
- **Right rail:** summary, curriculum state, and actions use the standard `rounded-lg border border-border bg-surface` card; Validé/Brouillon remain neutral badges; only the authority action is cobalt.
- **AI draft grammar (07 §6 full states):** dashed `border-synthesis-purple-border` + `bg-synthesis-purple-light/40` container with the shared `AiDraftTag` component — `[Proposition IA — À valider]` for untouched drafts, `[Proposition IA — Modifiée]` after a Formateur retouch; a retouch or an empty blur never clears the tag by itself, only the explicit accept action (« Accepter sans retouche » / « Accepter la proposition ») moves a proposal to the settled solid look; no status colors for curriculum readiness.
- **Pre-approval audit grid:** items computed from page state (documents déposés, concordance horaire via the écart, séquences sans code/référence, propositions IA restantes) — never static pass rows; the formal approve button is disabled with a caption while an audit item is unresolved.
- **Example-data caption:** while document upload/extraction is not wired, the page header carries a muted « Données d'exemple » line — remove it when the ticket-04 backend items land.
- **Session preview:** compact neutral cards with cobalt sequence numbers and source-safe labels; do not invent readiness statuses or mock official totals.

### SubjectListPage — table + status badge

- **File:** `apps/web/src/features/subjects/SubjectListPage.tsx` (built in `c5f24cd`)
- **Role:** breadcrumb « Accueil › Matières » + subjects table (code, name, audience, planned hours, status, updatedAt) with Modifier / Archiver–Réactiver actions, empty state, error card with retry.
- **Table wrapper:** `mt-6 overflow-x-auto rounded-lg border border-border bg-surface shadow-sm`; header row `border-b border-border bg-surface-secondary` with `px-4 py-3 text-xs font-medium text-text-secondary` cells; body rows `border-b border-border-light last:border-b-0`; code cell `px-4 py-3 font-mono text-xs text-text-primary`.
- **StatusBadge (neutral — 07 §11):** `inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium` with `border-border bg-surface-secondary text-text-secondary` (Active) / `border-border-light bg-surface-secondary text-text-muted` (Archivée). No status colors — reserved for the support board.
- **Empty state:** icon-circle pattern (`mx-auto h-12 w-12 rounded-full bg-surface-secondary` + slate icon + cobalt CTA) matching the studio/dashboard; loading card as the shared pattern; **error card:** `rounded-lg border border-status-red-border bg-status-red-light p-8 shadow-sm` with Réessayer button (white on red-light, `border-status-red-border text-status-red`).

### SubjectFormPage — create & edit (shared)

- **File:** `apps/web/src/features/subjects/SubjectFormPage.tsx` (built in `c5f24cd`)
- **Role:** one form for both create and edit (`/formateur/subjects/new` and `:subjectId/edit`), max-w-2xl; fields code (uppercase mono), name, target audience, planned hours (number 1–999), optional description textarea.
- **Breadcrumb:** Accueil › Matières › {form title} — the middle crumb links back to the list.
- **Inputs:** shared text input; code adds `font-mono uppercase`; textarea adds `h-auto py-2` with `rows={3}`.
- **Validation:** contracts `subjectCreateInputSchema` client-side (zodResolver); server `VALIDATION_FAILED` details mapped back to fields (`body` and unknown fields → root banner).
- **Buttons:** primary submit + secondary Annuler (shared vocabulary).
- **No DELETE anywhere:** archive/reactivate happens from the list via a `status` patch (spec §12.2).

### StubPage — placeholder for later tickets

- **File:** `apps/web/src/layout/StubPage.tsx` (built in `c5f24cd`, re-laid out 2026-11-13 to the shared page grammar)
- **Role:** placeholder for Formateur workflow areas built by later tickets (session planner, cohorts, board, AI runs, settings) — breadcrumb + page header + an honest « Espace en préparation » card with an icon-tile empty state and a back link to the dashboard.
- **Classes:** header per the shared page pattern; card `rounded-lg border border-border bg-surface p-5 shadow-sm`; empty-state box `mt-4 flex items-start gap-3 rounded-md border border-border bg-surface-secondary p-4` with slate icon tile `flex h-10 w-10 … rounded-md bg-surface text-slate-grey` (`Construction` icon); back link `mt-4 inline-flex items-center gap-1 text-xs font-medium text-primary-cobalt hover:underline` + `ArrowLeft h-3.5 w-3.5`; footnote `mt-1 text-xs text-text-muted` (« Aucune donnée n'est simulée. »).
