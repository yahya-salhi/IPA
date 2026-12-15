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
| `Studio de Curriculum pour la maintenance informatique.png` | Curriculum Studio 4-step wizard (Importer → Analyser → Réviser → Approuver), plan tree, module detail tabs, résumé/état/actions rail, séances aperçu | **ticket 04–05** ✅ 2026-11-25 |
| `Tableau de bord Curriculum Studio audité.png` | Audited Curriculum Studio review workspace (module reconciliation status, source coverage pills PDM/GP/GE, provenance badges, dual-duration reconciliation rail) | **ticket 04** ✅ 2026-11-24 |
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

- **File:** `apps/web/src/layout/FormateurLayout.tsx` (updated 2026-11-17 to mockup styling, `Tableau de bord du formateur IA.png`)
- **Role:** fixed void-indigo sidebar (300px) + sleek sticky topbar + fluid main area capped at 1600px; identity block from session claims; logout button.
- **Sidebar:** `fixed inset-y-0 left-0 z-20 flex w-75 flex-col border-r border-border-void bg-void-indigo` — 300px, with a slight size increase for clearer navigation.
  - Brand block: centered stack — `logoipa-emblem.png` (`h-18 w-auto`), **"Pedagogical AI Assistant"** stacked wordmark (`text-xl font-bold`), baseline « Former · Accompagner · Évaluer » (`text-xs text-text-inverted-muted`).
  - Nav items: `rounded-lg px-3.5 py-3 text-sm font-medium` rows (`h-5.5` icons, `h-4.5` chevrons) — active `bg-primary-cobalt font-semibold text-primary-cobalt-fg shadow-sm` with the 07 §1 cyan leading highlight as a small inner bar (`absolute left-1 h-5 w-0.5 rounded-full bg-tutor-cyan`), inactive `text-text-inverted/85 hover:bg-void-surface hover:text-text-inverted`; grouped items show a right-aligned `ChevronDown` (`hasSubmenu` in nav-items.ts) — submenus themselves arrive with tickets 08–10.
  - Labels (**spec4 / 07 §1 approved wording**): Tableau de bord → dashboard · Matières → subjects · Studio Curriculum → curriculum · Planificateur de Séances → sessions · Cohortes & Apprenants → cohort · Progression & Preuves → cohort/board · Exécutions IA → ai-runs; **Paramètres** renders from `NAV_BOTTOM` in the bottom section. Chevrons (`hasSubmenu`) remain on the grouped items for mockup fidelity — submenus arrive with tickets 08–10.
  - Support & Aide tile: `rounded-xl border border-border-void bg-void-surface p-3` with `Headphones` icon tile and trailing `ArrowRight`, pinned near the bottom.
  - Module Actif tile: `rounded-lg border border-border-void bg-void-surface p-2.5` with `Cpu` icon and quick link (kept — real data, not in mockup).
  - User session bar: `avatar-formateur.png` avatar, display name from session claims, role line « Formateur » (`text-primary-cobalt-border`), and a full-width « Déconnexion » row below.
- **Topbar:** `sticky top-0 z-10 flex h-16 items-center justify-between gap-4 border-b border-border bg-surface px-6 shadow-xs`
  - Global Search: `h-10 rounded-full border border-border/80 bg-surface-secondary` with `Search` icon and `Ctrl + K` kbd badge (mockup pill search).
  - Actions: notification bell with red count badge (`bg-status-red text-text-inverted`, « 3 »), a hairline divider, theme toggle (`Sun` in bordered circle — placeholder, inert until dark theme ships), and `FR` language pill (`rounded-full bg-surface-secondary` + `ChevronDown`). The former topbar location badge and user chip were removed — identity lives only in the sidebar.
- **Main area:** `ml-75 flex min-h-screen flex-col` wrapping `mx-auto max-w-[1600px] p-6 md:p-8 min-w-0`
- **Nav source:** `nav-items.ts` — the approved 8 destinations (context/07 §1, derived from spec4 §5.1) with the spec's French labels: Tableau de bord, Matières, Studio Curriculum, Planificateur de Séances, Cohortes & Apprenants, Progression & Preuves, Exécutions IA; Paramètres exported separately as `NAV_BOTTOM`.

### LoginPage — split-screen sign-in with luminous curved frontier

- **File:** `apps/web/src/features/auth/LoginPage.tsx` (updated 2026-11-16 to mockup layout `Page de connexion d'un copilote pédagogique IA.png`)
- **Role:** left brand panel + organic curved SVG frontier + right floating login card (single form, username identity, claims-based roles).
- **Background scene:** full-bleed `url('/images/login-background.png')` with dark-contrast left gradient and radial accent glows (`primary-cobalt`, `tutor-cyan`).
- **Luminous Curved Frontier (SVG):** responsive cubic Bezier seam (`M 530 0 C 450 350, 400 750, 550 1000`) with ambient cyan glow filter (`#06b6d4`, stdDeviation=8) and crisp white/cyan rim light gradient stroke (2.5px), separating the dark hero space from the light card area.
- **Brand panel (left ~46%):** dark logo icon tile (`logo-icon-dark.jpg`), product title *"Pedagogical AI Copilot"*, subtitle *"Former · Accompagner · Évaluer"*, cyan accent bar, headline *"Ensemble pour une formation d'excellence"*, description, and 4 glassmorphic feature badges (2x2 grid) with cobalt icon tiles. The 3D graduation cap and neural brain from the background photo remain naturally framed.
- **Floating Login Card (right ~54%):** generous elevated card (`w-full max-w-[680px] xl:max-w-[720px] rounded-[32px] xl:rounded-[36px] bg-surface p-8 sm:p-12 xl:p-14 shadow-2xl border border-border/80`), language selector top-right (`🌐 Français ▾`), large centered logo (`logo-icon.jpg`, h-28 w-28 xl:h-32 xl:w-32), title (`text-3xl xl:text-4xl`) & subtitle (`text-base`), tall rounded-2xl inputs (`h-16 xl:h-17`) with 24px leading icons (`User`, `Lock`), password reveal toggle, remember me checkbox, forgotten password link, full-width cobalt CTA button (`h-16 xl:h-17`), `ou` divider, Microsoft SSO button (`h-15 xl:h-16`) with local LAN fallback message, and admin contact footer link.

### DashboardPage — Tableau de bord du Formateur

> ✅ **2026-11-18 — token remediation complete:** dashboard color treatments now use token utility classes or token CSS variables, including the KPI sparklines, module badges, hero badge, table, calendar, and formation donut.

- **File:** `apps/web/src/features/dashboard/DashboardPage.tsx` (updated 2026-11-17 to mockup styling, `Tableau de bord du formateur IA.png`)
- **Role:** instructor overview workspace with real session and subjects data.
- **Tone system:** shared `TONES` / `CHIP_TONES` maps translate the mockup's 4-colour accents to tokens: `cobalt` → `primary-cobalt*`, `green` → `status-green*`, `purple` → `synthesis-purple*`, `amber` → `status-yellow*`, `cyan` → `tutor-cyan*`. User decision 2026-11-17: the dashboard deliberately follows the mockup's multi-accent look (still token-only, no raw hex) — this relaxes §11 accent restraint for the KPI/chips/tiles on this page.
- **Hero banner:** `h-48 md:h-52 rounded-2xl bg-primary-cobalt` with `/images/hero-banner-composed.png` — an 876×145 recomposition of `hero-banner-clean-bg.png` (books kept whole at left, empty middle tightened, building + brain kept at right, 100px alpha crossfade at the splice) sized to the banner's ≈6:1 box so `object-cover object-left` crops nothing at the reference viewport; right-edge `w-24 md:w-32 from-primary-cobalt/0 to-primary-cobalt` fade so narrower screens melt instead of slicing. *"Bonjour {name} !"*, italic tagline with cyan swoosh SVG; right side: « Formateur » pill (`bg-void-indigo/90 border-border-void text-text-inverted`) and `MapPin` « CMFPG – Tunisie » caption. Greeting indents `pl-64 sm:pl-72 md:pl-96 lg:pl-112` to keep the text clear of the books.
- **KPI stat cards (4x):** `rounded-lg border border-border bg-surface p-5 shadow-xs`; tinted icon circle `h-11 w-11 rounded-full` (cobalt/green/purple/amber), value `text-2xl font-bold`, green trend badge (`border-status-green-border bg-status-green-light text-status-green-fg` + `ArrowUp`: +1, +12, +3 %, +8 h), per-card tinted sparkline via `stroke="var(--color-*)"`: Programmes actifs, Apprenants inscrits, Taux de réussite, Heures dispensées.
- **Middle grid:**
  - *Mes prochaines séances (6 cols):* table with columns Date & Heure, Formation, Module, Salle / Mode, Actions; module chips as soft tinted pills (`rounded-full` + `CHIP_TONES`: cobalt/green/purple); primary « Démarrer » / secondary « Détails » buttons.
  - *Actions rapides (3 cols):* 2x2 grid of tiles (Créer un cours, Créer un TP, Créer une évaluation, Planifier une séance) with tinted circle icons (cobalt/purple/green/amber) and hover fill.
  - *Mon calendrier (3 cols):* interactive mini month calendar with month switcher, weekdays header, and active day circle.
- **Bottom grid:**
  - *Activité récente (7 cols):* tinted timeline rows — time column (`w-24 text-right text-[11px]`), tinted icon circle (cobalt/green/purple/cyan), title; « Voir tout → ».
  - *Mes formations (5 cols):* multi-segment SVG donut on r=40 ring — 78 % cobalt / 14 % purple / 8 % amber arcs with gaps, center « 78 % Progression moyenne », matching 3-dot legend with bold percentages.
  - *Excellence pédagogique* — compact image card (`card-excellence-pedagogique.png`, 280×140) displayed in an `aspect-[2/1]` box with `object-contain` so the trophy and caption remain fully visible; **stacked under Mon calendrier** in the calendar's column per the mockup. The desktop layout gives that right rail two rows; the bottom row is a 7/5 split: Activité récente | Mes formations.

### CurriculumStudioPage — 3-workspace official curriculum, enrichment & comparison studio

- **Files:** `apps/web/src/features/curriculum/CurriculumStudioPage.tsx`, `SourceUploadStep.tsx`, `SourceVersionHistoryPanel.tsx`, `ExtractionStep.tsx`, `CurriculumReviewStep.tsx`, `ModuleDetailCard.tsx`, `UnassignedOccurrenceCard.tsx`, `ApprovalStep.tsx`, `ApprovalImpactPreview.tsx`, `HoursReconciliationCard.tsx`, `CurriculumIssuesPanel.tsx`, `InlineCorrectionField.tsx`, `ProvenanceBadge.tsx`, `EnrichmentWorkspace.tsx`, `AmendmentCard.tsx`, `AmendmentFormPanel.tsx`, `VersionHistoryCompareWorkspace.tsx`, `VersionDiffView.tsx`, `ReReviewFlagsPanel.tsx`, `curriculum-api.ts`, `curriculum-keys.ts`, `curriculum-view-model.ts` (updated 2026-11-25 for Ticket 05: 3 distinct workspaces, immutable source version history, approval superseding impact preview, Formateur enrichment lifecycle & compatibility confirm/revoke/reconfirm, read-only side-by-side version comparison, separated structural vs amendment re-review flags, and `/formateur/curriculum/:versionId` deep-link routing).
- **Role:** server-persisted Curriculum Studio hosting three physically/visually distinct workspaces via URL-backed tabs (`?tab=enrichissement` / `?tab=historique`, default `officiel`) without altering the 8 approved sidebar destinations; supports `/formateur/subjects/:subjectId/curriculum`, `/formateur/curriculum`, and `/formateur/curriculum/:versionId` deep links with server-enforced Formateur ownership checks (403/404 render a safe `status-red-*` alert without leaking existence).
- **Workspace switcher (`role="tablist"`):** `flex flex-wrap items-center gap-2 border-b border-border pb-3` with 3 tabs (`Référentiel officiel`, `Enrichissement pédagogique`, `Historique & Comparaison`) — active `border-primary-cobalt bg-primary-cobalt text-white shadow-xs`, inactive `border-border bg-surface text-text-secondary hover:bg-surface-secondary hover:text-text-primary`.
- **Header & version selector:** breadcrumb `Accueil › Matières › Studio Curriculum — {code}`, back link to `/formateur/subjects`, subject selector (when opened at `/formateur/curriculum`), version history `<select>` (`vN · Brouillon / Approuvée / Remplacée`), server `<VersionStatusBadge />` (`draft` neutral `border-border bg-surface-secondary text-text-secondary`, `staleRevision` yellow `border-status-yellow-border bg-status-yellow-light text-status-yellow-fg`, `approved` cobalt-light `border-primary-cobalt-border bg-primary-cobalt-light text-primary-cobalt`, `superseded` muted `border-border bg-surface-secondary text-text-muted`).
- **Badge & pill family (`ProvenanceBadge.tsx`):**
  - `ProvenanceBadges`: mono chips `rounded-sm border border-border bg-surface-secondary px-2 py-0.5 font-mono text-xs text-text-secondary` (or red `[Source manquante]` `border-status-red-border bg-status-red-light text-status-red-fg` when empty).
  - `OriginBadge`: `official` neutral pill (`border-border bg-surface-secondary text-text-secondary`); `instructor_defined` yellow pill (`border-status-yellow-border bg-status-yellow-light text-status-yellow-fg` — « Définie par le Formateur (non officielle) »).
  - `AiProposalTag`: `rounded-sm border border-synthesis-purple-border bg-synthesis-purple-light px-2 py-0.5 font-mono text-xs text-synthesis-purple-dark`.
  - `ReconciliationStatusBadge`: `rounded-full border px-2 py-0.5 text-[11px] font-medium` — `confirmed` (`primary-cobalt-light/border/primary-cobalt`), `missing_source` (`status-yellow-*`), conflict/duplicate/unidentified (`status-red-*`).
  - `SourceCoveragePills`: mono `PE` / `GP` / `GE` chips (mapping internal `pdm` → compact `PE` with full `Programme d'études` tooltip; `GP` and `GE` unchanged) `rounded-sm border px-1.5 py-0.5 font-mono text-[10px] font-medium` — present `border-primary-cobalt-border bg-primary-cobalt-light text-primary-cobalt`, absent `border-border-light bg-surface-secondary text-text-muted opacity-65`.
  - `FormateurCorrectedBadge`: `rounded-sm border border-synthesis-purple-border bg-synthesis-purple-light px-2 py-0.5 text-[11px] font-medium text-synthesis-purple-dark` (« Corrigé par le Formateur » with timestamp tooltip).
- **Workspace 1 (`Référentiel officiel`) — 4-step wizard:**
  - *Stepper:* 4 numbered steps (`bg-primary-cobalt text-white` active, `bg-primary-cobalt-light border-primary-cobalt-border text-primary-cobalt` passed, `bg-surface-secondary border-border text-text-muted` upcoming); steps 3–4 disabled until an extracted version exists.
  - *Step 1 (`SourceUploadStep` + `SourceVersionHistoryPanel`):* 3 category cards (`pdm`, `guide_pedagogique`, `guide_evaluation`), raw binary upload/replacement (`apiUpload`), file size + short SHA-256 + `vN (historique conservé)`, expandable immutable version history drawer (`rounded-md border border-border bg-surface-secondary/40 p-2.5 text-xs` with `Version actuelle` cobalt-light pill vs `Historique immuable` neutral pill + lock icon), draft-staleness notice and `status-red-*` API error banner.
  - *Step 2 (`ExtractionStep`):* synchronous `POST /extract` trigger with `role="status"` progress, `413 PAGE_COUNT_EXCEEDED` / `502` error banner, dashed Nebula Purple container (`border-dashed border-synthesis-purple-border bg-synthesis-purple-light/40` + `[Proposition extraite — À valider]` or `[Proposition extraite — Version obsolète]` when stale) settling to solid `border-border bg-surface` on approval.
  - *Step 3 (`CurriculumReviewStep`, 12-col grid 3 / 6 / 3):* neutral stale-revision alert banner (`status-yellow-*`), collapsible `Plan extrait` tree (`N° XX`, hours, `<SourceCoveragePills />`, `<ReconciliationStatusBadge />`, Case E unassigned & orphan groups), 4 center tabs (`Structure` with `ModuleDetailCard` / `UnassignedOccurrenceCard` + D-15 `approvedTotalsHours`, `Compétences`, `Signalements` via `CurriculumIssuesPanel`, `Sources` with `<SourceVersionHistoryPanel />`), and right rail (`HoursReconciliationCard`, version status card, and Spec4 §3.5 official-vs-enrichment boundary card pointing to the `Enrichissement pédagogique` tab).
  - *Step 4 (`ApprovalStep` + `ApprovalImpactPreview`):* neutral stale-version alert banner (`status-yellow-*`), server-backed superseding impact preview (`rounded-md border border-status-yellow-border bg-status-yellow-light/70 p-4 text-xs text-status-yellow-fg` when approving `vN` over an existing approved `v(N-1)`, showing modified/removed module·sequence·séance counts + active approved amendments requiring reconfirmation), pre-approval blocker/warning audit list, optional note textarea, cobalt approve CTA disabled whenever `!canApproveVersion(version, issues)`, and solid immutable confirmation card once approved.

### EnrichmentWorkspace, AmendmentCard & AmendmentFormPanel — Instructor Enrichment Layer (spec4 §3.5)

- **Files:** `apps/web/src/features/curriculum/EnrichmentWorkspace.tsx`, `AmendmentCard.tsx`, `AmendmentFormPanel.tsx` (added 2026-11-24, verified 2026-11-25)
- **Role:** Formateur-authored enrichment workspace strictly separated from the official curriculum wizard; enforces solid borders throughout per `07-ui-rules.md` §6 (never AI-draft dashed Nebula Purple).
- **Persistent Spec4 §3.5 invariant banner:** `rounded-lg border border-status-yellow-border bg-status-yellow-light/60 p-4 text-xs text-status-yellow-fg` with `ShieldAlert`, inline mono `instructor_defined` code tag, and cobalt `Nouvel amendement` CTA.
- **AmendmentCard:** `rounded-lg border bg-surface p-5 shadow-xs space-y-4` (`border-border` default; `border-primary-cobalt ring-2 ring-primary-cobalt/20` when highlighted via jump from `ReReviewFlagsPanel`).
  - Top badges: `<OriginBadge origin="instructor_defined" />`, mono `vN` chip (`rounded-sm border border-border bg-surface-secondary`), `LifecycleBadge` (`draft` neutral, `in_review` `status-yellow-*`, `approved` `primary-cobalt-light/border/primary-cobalt`, `rejected` `status-red-*`), and `EligibilityBadge` (`usable` cobalt-light « Utilisable sur vN », `confirmation_required` `status-yellow-*` « Confirmation requise », `not_eligible` neutral « Non éligible »).
  - Pinned-vs-compatible split grid (`grid-cols-1 gap-3 rounded-md border border-border bg-surface-secondary/30 p-3 text-xs md:grid-cols-2`): left shows immutable creation pin (`vN`), right shows append-only `confirmedVersions[]` history (`Active` cobalt-light pill vs `Révoquée (historique conservé)` `status-red-*` pill with inline mandatory-reason revocation form).
  - Valid-only lifecycle actions: draft edit / submit, `in_review` approve (locked with `status-yellow-*` badge whenever pinned official version is not `approved`) / reject with mandatory reason, explicit `vN+1` draft creation, compatibility confirmation form, and expandable group version history.
- **AmendmentFormPanel:** `rounded-lg border border-border bg-surface p-5 shadow-xs space-y-4`, keyed by mode/target id, validated directly against `@ipa/contracts` Zod schemas (`amendmentCreateRequestSchema` / `amendmentUpdateDraftRequestSchema` / `amendmentNewVersionRequestSchema`), canonical target checkboxes loaded from the pinned official version (filtering obsolete targets with a `status-yellow-*` warning when creating `vN+1` on a newer official version).

### VersionHistoryCompareWorkspace, VersionDiffView & ReReviewFlagsPanel — Version Progression & Read-Only Diff

- **Files:** `apps/web/src/features/curriculum/VersionHistoryCompareWorkspace.tsx`, `VersionDiffView.tsx`, `ReReviewFlagsPanel.tsx` (added 2026-11-24, verified 2026-11-25)
- **Role:** Workspace 3 (`Historique & Comparaison`) showing chronological official version history, separated structural vs amendment re-review flags, and read-only side-by-side comparison.
- **Version timeline:** `rounded-lg border border-border bg-surface p-5 shadow-xs space-y-4`; items `rounded-md border p-3.5 text-xs` (`border-primary-cobalt-border bg-primary-cobalt-light/30` for selected version, `border-border bg-surface` otherwise) with `<VersionStatusBadge />` and secondary `Ouvrir vN` link to `/formateur/curriculum/:versionId`.
- **ReReviewFlagsPanel:** `rounded-lg border border-border bg-surface p-5 shadow-xs space-y-4`; explicitly partitions open structural flags (`rounded-md border border-status-yellow-border bg-status-yellow-light/40 p-3 text-xs`, inline mandatory-note resolution form) from open amendment compatibility flags (`rounded-md border border-border bg-surface-secondary/40 p-3 text-xs`, cobalt `Examiner dans Enrichissement` jump button), plus immutable resolved history list (`bg-surface-secondary/30`).
- **VersionDiffView:** `rounded-lg border border-border bg-surface p-5 shadow-xs space-y-5` with `Lecture seule` neutral lock pill, A/B version `<select>` pickers, « Masquer les éléments inchangés » toggle, 4 summary counters (`Ajoutés` cobalt, `Retirés` `status-red-fg`, `Modifiés` `status-yellow-fg`, `Inchangés` `text-text-primary`), official total hours comparison block, and `DiffSection` / `SourceVersionsDiffSection` lists with `ChangeBadge` pills (`added` cobalt-light, `removed` `status-red-*`, `modified` `status-yellow-*`, `unchanged` neutral).

### SubjectListPage — Curriculum-Studio-aligned workspace table & safe empty-subject delete

- **File:** `apps/web/src/features/subjects/SubjectListPage.tsx` (upgraded 2026-11-25 to match Curriculum Studio layout, token hygiene, filter tabs, search, KPI summary, and safe empty-subject delete)
- **Role:** breadcrumb « Accueil › Matières » + structured header (`border-b border-border pb-4`) + 3 KPI summary cards (`Matières actives`, `Heures prévues (actives)` with D-15 `Prévision Formateur — non officielle` caption, `Matières archivées`) + workspace filter tabs (`Actives (N)` default, `Archivées (N)`, `Toutes (N)`) + leading-icon search input + surface table with `Studio Curriculum`, `Modifier`, `Archiver`/`Réactiver`, and safe inline-confirmed `Supprimer` shown **only** when `subject.canDelete === true` (0 sources, 0 versions, 0 amendments).
- **KPI cards:** `grid-cols-1 gap-3 sm:grid-cols-3` of `rounded-lg border border-border bg-surface p-4 shadow-xs` with icon tiles (`bg-primary-cobalt-light text-primary-cobalt` for active/hours, `bg-surface-secondary text-text-secondary` for archived) and `tabular-nums` values.
- **Filter tabs (`role="tablist"`):** exact Curriculum Studio tab vocabulary — active `border-primary-cobalt bg-primary-cobalt text-white shadow-xs`, inactive `border-border bg-surface text-text-secondary hover:bg-surface-secondary hover:text-text-primary`.
- **Table wrapper:** `overflow-x-auto rounded-lg border border-border bg-surface shadow-xs`; header `border-b border-border bg-surface-secondary/70` (`px-4 py-3 text-xs font-semibold text-text-secondary`, D-15 `(Formateur)` sublabel on `Durée prévue`); rows `border-b border-border-light transition-colors last:border-b-0 hover:bg-surface-secondary/40`; hours `font-mono text-xs font-medium text-text-primary tabular-nums`.
- **StatusBadge (accent-restrained — 07 §11):** `inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium` with `border-primary-cobalt-border bg-primary-cobalt-light text-primary-cobalt` (Active) / `border-border bg-surface-secondary text-text-muted` (Archivée). No `status-green*` — reserved for the support board.
- **Row actions (`bg-surface` tokens, zero `bg-white`):** soft cobalt `Studio Curriculum` link (`hover:bg-primary-cobalt hover:text-white`), neutral `Modifier` and `Archiver`/`Réactiver` buttons, and conditional `Supprimer` button (`border-status-red-border bg-surface text-status-red-fg hover:bg-status-red-light`) expanding an inline confirmation bar (`bg-status-red-light/60`) inside the row.
- **Empty & error states:** icon-circle empty cards for both global-empty and filtered-empty views; error alerts always carry `role="alert"` (`border-status-red-border bg-status-red-light text-status-red-fg`).

### SubjectFormPage — Curriculum-Studio 12-column create & edit workspace

- **File:** `apps/web/src/features/subjects/SubjectFormPage.tsx` (upgraded 2026-11-25 to full-width 12-column Curriculum Studio layout with 3 sectioned surface cards + live preview/governance right rail)
- **Role:** full-width workspace for create and edit (`/formateur/subjects/new` and `:subjectId/edit`), matching `CurriculumStudioPage`: breadcrumb (`Accueil › Matières › {title}`) + structured header (`border-b border-border pb-4`) with `ArrowLeft` « Matières » button and right-side mode pill (or `Ouvrir le Studio Curriculum` link when editing).
- **12-column layout (`grid-cols-1 gap-6 lg:grid-cols-12`):**
  - *Main column (`lg:col-span-8 space-y-5`):* 3 numbered surface cards (`rounded-lg border border-border bg-surface p-6 shadow-xs`) with cobalt icon tiles (`bg-primary-cobalt-light text-primary-cobalt`) — `1. Identification de la matière` (`BookOpen`), `2. Portée d'extraction et durée prévisionnelle` (`Layers`, plus edit-mode `status-yellow-*` draft-invalidation callout), `3. Public cible` (`Users`), followed by a surface footer action bar (`rounded-lg border border-border bg-surface p-4 shadow-xs`).
  - *Right rail (`lg:col-span-4 space-y-4`):* live `Aperçu dans le Studio Curriculum` card (driven by RHF `useWatch`), `Traçabilité & règle D-15` governance card, and compact 3-step `Parcours de préparation` card (`bg-surface-secondary/50`).
- **Inputs & tokens:** `bg-surface` throughout (zero `bg-white`), `tabular-nums` on hours, `role="alert"` on root/load error banners.
- **Validation:** contracts `subjectCreateInputSchema` client-side (`zodResolver`); server `VALIDATION_FAILED` details mapped back to fields (`body` and unknown fields → root alert banner).

### AiRunsPage, DiagnosticRunPanel, AiRunDetailDrawer & AiStatusBadges — Operational AI Runs & Provenance

- **Files:** `apps/web/src/features/ai-runs/AiRunsPage.tsx`, `DiagnosticRunPanel.tsx`, `AiRunDetailDrawer.tsx`, `AiStatusBadges.tsx`, `ai-runs-api.ts`, `ai-runs-keys.ts` (added 2026-11-25 for Ticket 06)
- **Role:** Formateur operational AI Runs / Review Queue workspace at `/formateur/ai-runs` with active-only TanStack Query v5 polling (`refetchInterval: hasActiveRuns ? 2000 : false`), status filtering & pagination, a clearly labelled `source_grounding_check` diagnostic trigger, and a full provenance/citation/checkpoint inspection drawer.
- **Header & separate status badges (`AiStatusBadges.tsx`):** breadcrumb `Accueil › Exécutions IA`, structured header (`border-b border-border pb-4`) separating `<KillSwitchBadge />` (`primary-cobalt-light` active / `status-red-*` disabled) from `<ProviderHealthBadge />` (neutral operational / `status-red-*` unavailable / muted stopped) and `<MockProvenanceBadge />` (`rounded-sm border border-status-yellow-border bg-status-yellow-light font-mono text-[11px]` — `[Simulation Mock — non issu d'un modèle réel]`), plus secondary link to `/formateur/settings`.
- **KPI cards & status tabs:** 4-column `rounded-lg border border-border bg-surface p-4 shadow-xs` KPI cards with `tabular-nums` counters + `role="tablist"` filter buttons matching Curriculum Studio / `SubjectListPage` active (`border-primary-cobalt bg-primary-cobalt text-white`) vs inactive (`border-border bg-surface text-text-secondary`) classes.
- **DiagnosticRunPanel:** `rounded-lg border border-border bg-surface p-5 shadow-xs`, cobalt `FlaskConical` icon tile, explicit copy identifying `source_grounding_check` as an operational infrastructure test (not lesson generation), Formateur-owned subject selector + persisted source-version checkboxes, cobalt submit CTA, `role="status"` HTTP 202 queued notice, and `role="alert"` error/disabled banners.
- **AiRunDetailDrawer:** `rounded-lg border border-border bg-surface p-5 shadow-xs space-y-5`; provenance grid (`bg-surface-secondary/40`), `status-red-light/70` failure box with cobalt `Réessayer (époque N+1)` CTA only on `failed` runs, split cards separating verified citations (`ai_run_sources`, explicitly labelled *identité & périmètre uniquement — sans preuve sémantique*) from audited rejected/unverified citations (`status-yellow-*`), plus durable checkpoint list and epoch-tagged event timeline.

### SettingsPage — Two-Layer AI Kill Switch & Provider Health

- **File:** `apps/web/src/features/settings/SettingsPage.tsx` (added 2026-11-25 for Ticket 06)
- **Role:** Operational Formateur settings workspace at `/formateur/settings` hosting the two-layer AI Kill Switch, a strictly separate read-only Provider Health card, and honest future-ticket placeholders (Equipment Inventory, Support Thresholds, Retention) with zero simulated controls.
- **12-column grid (`grid-cols-1 gap-6 lg:grid-cols-12`):**
  - *Activation IA card (`lg:col-span-7`):* `rounded-lg border border-border bg-surface p-5 shadow-xs`, cobalt `Power` icon tile, read-only env hard-gate box (`API serveur` + `Moteur IA Python`), active disablement reasons box (`status-yellow-*`), and PostgreSQL-persisted Formateur runtime toggle with optional audited reason input (`status-red-*` outline button to disable, cobalt CTA to re-enable) plus explicit notice that `/parse` remains unaffected.
  - *Santé du fournisseur IA card (`lg:col-span-5`):* read-only card with neutral `Server` icon tile, `<ProviderHealthBadge />`, conditional `<MockProvenanceBadge />`, key-value list (`bg-surface-secondary/40`) for provider, active model, Redis status, and pending outbox count.

### SessionPlannerPage, SessionTemplateList, CreateSessionTemplateDialog, EditSessionTemplateDialog & TemplateReReviewBanner — Formateur Séance Planner (`/formateur/sessions`)

- **Files:** `apps/web/src/features/sessions/SessionPlannerPage.tsx`, `SessionTemplateList.tsx`, `CreateSessionTemplateDialog.tsx`, `EditSessionTemplateDialog.tsx`, `TemplateReReviewBanner.tsx`, `plan-view-model.ts`, `plan-client-diff.ts`, `apps/web/src/api/session-templates.ts` (added 2026-12-14 for Ticket 08 Slice 5A)
- **Role:** Lazy-loaded Formateur Séance Planner at `/formateur/sessions` separating read-only official extracted `seances` (`GET /api/curriculum/versions/:versionId/hierarchy`) from independently created `session_templates` grouped by module and sequence, supporting on-demand creation, shared compact metadata editing (`PATCH /api/session-templates/:sessionId`), read-only inspection of `superseded` curriculum versions, AC6 draft-curriculum guidance, and `session_template` re-review acknowledgement (`POST /api/curriculum/re-review-flags/:flagId/resolve`).
- **Header & context bar:** breadcrumb `Accueil › Planificateur de Séances`, structured header (`border-b border-border pb-4`) with cobalt `Créer une séance` CTA (`bg-primary-cobalt text-primary-cobalt-fg hover:bg-primary-cobalt-hover`), context card (`rounded-lg border border-border bg-surface p-5 shadow-xs`) with subject & curriculum-version `<select>` inputs (`h-9 rounded-md border border-border bg-surface px-3 text-sm text-text-primary focus:ring-2 focus:ring-primary-cobalt`).
- **Sequence-grouped cards (`SessionTemplateList.tsx`):** module containers `rounded-lg border border-border bg-surface shadow-xs overflow-hidden` with `bg-surface-secondary/60` header; official baseline reference strip `rounded-md border border-border bg-surface-secondary/35 p-3`; template rows `rounded-md border border-border bg-surface p-4 hover:border-border-dark` with mono code chip, neutral lifecycle badges (cobalt-light for active approved, `surface-secondary` for drafts/history/active run, `status-yellow-*` only for pending re-review — respecting `07-ui-rules.md` §11 accent restraint), secondary `Modifier` button, and cobalt `Ouvrir le Studio` link.
- **Accessible modal overlays (`CreateSessionTemplateDialog.tsx`, `EditSessionTemplateDialog.tsx`):** `fixed inset-0 z-50 bg-void-indigo/60` backdrop + `rounded-lg border border-border bg-surface p-6 shadow-lg outline-none` panel (`role="dialog"`, `aria-modal="true"`, initial focus, Tab focus trap, Escape dismiss, focus restore, `aria-invalid`/`aria-describedby`); `EditSessionTemplateDialog` is shared between Planner and Studio, displays read-only immutable pinning context (`bg-surface-secondary/50`), and disables editing on `superseded` curriculum versions.
- **Re-review banner (`TemplateReReviewBanner.tsx`):** `rounded-lg border border-status-yellow-border bg-status-yellow-light/60 p-4` hosting `bg-surface` flag items with inline mandatory-note acknowledgement form.

### SessionPlanStudioPage, PedagogicalPlanEditor, PlanValidationPanel, PlanAiProvenanceDrawer, PlanVersionSidebar, PlanVersionCompareDialog, GeneratePlanDialog, ApprovePlanDialog, RejectPlanDialog, ArchivePlanDialog & PlanVersionHistoryPanel — Pedagogical Plan Studio (`/formateur/sessions/:sessionId`)

- **Files:** `apps/web/src/features/sessions/SessionPlanStudioPage.tsx`, `PedagogicalPlanEditor.tsx`, `PlanValidationPanel.tsx`, `PlanAiProvenanceDrawer.tsx`, `PlanVersionSidebar.tsx`, `PlanVersionCompareDialog.tsx`, `GeneratePlanDialog.tsx`, `ApprovePlanDialog.tsx`, `RejectPlanDialog.tsx`, `ArchivePlanDialog.tsx`, `PlanVersionHistoryPanel.tsx` (added 2026-12-14 for Ticket 08 Slice 5B)
- **Role:** Lazy-loaded Formateur Pedagogical Plan Studio at `/formateur/sessions/:sessionId` with URL `?versionId=` synchronization (supporting browser Back/Forward and deterministic fallback `approved → latest open → latest version`), 3-tab strip (`Plan pédagogique & Cours` active; `Atelier TP` & `Centre d'Évaluation` disabled with `aria-disabled="true"` and Tickets 10–11 notice, zero stub routes), responsive 12-column workspace (`xl:col-span-8` main editor + `xl:col-span-4` review rail), active-only async AI polling (`GET /api/ai/runs/:runId`), Kill Switch / unindexed degradation keeping manual workflows 100% operational, and pure client-side side-by-side comparison.
- **4-state AI-draft visual grammar (`PedagogicalPlanEditor.tsx` via `resolvePlanVisualState`):**
  - *Approved:* solid `rounded-lg border border-border bg-surface p-6 shadow-xs`, zero dashed border, zero AI tag, read-only inputs, cobalt-light approval snapshot banner (`border-primary-cobalt-border bg-primary-cobalt-light/50`).
  - *Rejected / Archived:* solid `rounded-lg border border-border bg-surface-secondary/40 p-6 shadow-xs`, read-only with rejection reason / archive note, never active AI proposal.
  - *Manual draft / `in_review`:* solid `rounded-lg border border-border bg-surface p-6 shadow-xs` from birth, zero AI tag; manual clones (`parentVersionId !== null`) display explicit lineage banner with source version link; client-side blank shell creates zero DB rows until valid `POST .../versions`.
  - *AI-assisted draft / `in_review`:* `rounded-lg border border-dashed border-synthesis-purple-border bg-synthesis-purple-light/40 p-6 shadow-xs` + mono badge `border-synthesis-purple-border bg-synthesis-purple-light text-synthesis-purple-dark` (`[Proposition IA — À valider]` or `[Proposition IA — Modifiée]`) + `sr-only` state announcement.
- **Canonical 8-section editor (`PedagogicalPlanEditor.tsx`):** RHF + `pedagogicalPlanContentSchema` covering framing/prerequisites, objectives + authoritative `baseline:objective:*` verbatim picker + server-owned classification badges (`official_requirement` cobalt-light, `officially_derived` neutral, `instructor_defined` `status-yellow-*`), official `[Programme d'études : code]` competencies, methods, timed activities (live duration sum badge), resources (`quantityOrSpec` / `constraintNote`), safety instructions, and assessment approach (`methods`, official criteria, `observableEvidence`, `requiresEvaluationGuideReview`); preserves unsaved local edits on `409 CONFLICT` with explicit server-reload recovery button.
- **Layer B vs. Layer A review rail:**
  - *Layer B (`PlanValidationPanel.tsx`):* `rounded-lg border border-border bg-surface p-5 shadow-xs`, 3-way duration reconciliation (`bg-surface-secondary/35`), distinct Tier 1 / Tier 2 (`status-red-*`) / Tier 3 (`status-yellow-*` warnings + `postEditDrift`) sections, and explicit `Réévaluer` action (`POST .../revalidate`).
  - *Layer A (`PlanAiProvenanceDrawer.tsx`):* rendered strictly when `aiRunProvenance !== null` (or explicit `status-red-*` fail-closed integrity alert), mandatory read-only initial-generation disclaimer, prominent Layer A-only `Aucune citation explicite fournie par le modèle.` banner for `NO_MODEL_CITATIONS_PROVIDED`, ADR-03 4-bucket retrieval statuses, separated `retrieved_chunk` vs. `structured_baseline` citations, unverified `uncertaintiesOrGaps`, and link to `/formateur/ai-runs`.
- **Version sidebar, comparison & action dialogs:** `PlanVersionSidebar` pins current `approved` first → open `DESC` → collapsible historical `DESC` + `>= 5` non-blocking housekeeping hint; `PlanVersionCompareDialog` runs pure client-side diff (`grid-cols-1 lg:grid-cols-2`, zero mutations); `ApprovePlanDialog` renders unchecked-by-default Layer B Tier 3 checkboxes (never including Layer A codes) and reloads without silent retry on `409 CONFLICT`; `GeneratePlanDialog` attaches `Idempotency-Key` and handles Kill Switch / unindexed recovery; `RejectPlanDialog`, `ArchivePlanDialog`, and `PlanVersionHistoryPanel` follow identical modal/card token patterns.

### StubPage — placeholder for later tickets

- **File:** `apps/web/src/layout/StubPage.tsx` (built in `c5f24cd`, re-laid out 2026-11-13 to the shared page grammar)
- **Role:** placeholder for Formateur workflow areas built by later tickets (cohorts, board) — breadcrumb + page header + an honest « Espace en préparation » card with an icon-tile empty state and a back link to the dashboard.
- **Classes:** header per the shared page pattern; card `rounded-lg border border-border bg-surface p-5 shadow-sm`; empty-state box `mt-4 flex items-start gap-3 rounded-md border border-border bg-surface-secondary p-4` with slate icon tile `flex h-10 w-10 … rounded-md bg-surface text-slate-grey` (`Construction` icon); back link `mt-4 inline-flex items-center gap-1 text-xs font-medium text-primary-cobalt hover:underline` + `ArrowLeft h-3.5 w-3.5`; footnote `mt-1 text-xs text-text-muted` (« Aucune donnée n'est simulée. »).
