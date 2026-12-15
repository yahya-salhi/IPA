# UI Rules

Implementation rules and layout constraints for the Intelligent Pedagogical Assistant (IPA). These rules govern component layout, typography, interaction behavior, and security boundaries to keep the interface consistent across all sessions.

---

## 1. Dual Shell Layout

Two distinct shells by authenticated role. Route patterns use `[param]` brackets as in the approved overview — translate to your router's syntax (e.g. `:param` in React Router).

### Formateur Shell (sidebar layout)

- **Left Sidebar:** fixed `250px`, full viewport height, `bg-void-indigo`, `border-border-void`.
- **Navigation (8 destinations, per the approved overview):**

```
🏠 Dashboard           /formateur/dashboard
📄 Subjects            /formateur/subjects
🗂 Curriculum Studio   /formateur/subjects/[subjectId]/curriculum
📚 Séance Planner      /formateur/sessions
👥 Cohorts & Learners  /formateur/cohort
📈 Progress & Evidence /formateur/cohort/board
🤖 AI Runs             /formateur/ai-runs
── bottom ──
⚙️ Settings            /formateur/settings
Formateur name · Logout
```

- **Active Navigation Style:** `bg-primary-cobalt text-white font-medium` with a leading `2px` border highlight in `bg-tutor-cyan`.
- **Inactive Navigation Style:** `text-text-inverted-muted hover:text-text-inverted hover:bg-void-surface`.
- **Main Content Area:** fluid width, `max-w-[1600px]`, `p-6 md:p-8` — full-width content is essential for the curriculum studio, pack editor and cohort board (dense work surfaces).

**Studios-as-tabs rule (approved):** the three session studios are **tabs inside the séance workspace** `/formateur/sessions/[sessionId]` — never separate top-level destinations:

| Tab | Route | Content |
|---|---|---|
| **Course Studio** | `/formateur/sessions/[sessionId]` | Séance context, plan review, lesson sections, demo script |
| **TP Workshop** | `/formateur/sessions/[sessionId]/tp` | Equipment/feasibility, safety review, task sheet, instructor correction |
| **Assessment Center** | `/formateur/sessions/[sessionId]/assessment` | Item authoring, key/rubric separation, grade confirmation |

### Apprenant Shell (top bar — gated, ticket 16)

- **Top Bar:** fixed `60px`, full width, `bg-surface`, `border-b border-border`; platform title left; learner name badge + logout right.
- **Main Content Area:** focused learning width `max-w-4xl mx-auto`, `p-6` — distraction-free for reading and exercises.

---

## 2. Language & Phrasing Standards (spec4 §6.3)

- **Default Language:** French for all UI headings, button labels, notifications, and tutor messages.
- **Vocational Terminology:** always use official vocational terms:
  - `Formateur` (never teacher/instructor)
  - `Apprenant` (never student/pupil)
  - `Séance` (never class/lesson)
  - `Travaux Pratiques / TP` (never homework/assignment)
  - `Programme d'études` (internal enum code `pdm`, compact UI code `PE` with full tooltip; never expose `PDM` in French UI labels per spec4 §3.1), `Guide Pédagogique` (`GP`), `Guide d'Évaluation` (`GE`), `EFM`
- **Technical Programming Terms:** common IT terms (`router`, `middleware`, `loop`, `props`, `commit`, `endpoint`) remain in English with a brief French explanation on first appearance.
- **No full-English mode switch:** the interface and tutor stay French-first even when a learner requests English — the adaptation is explaining terms in French, never abandoning French delivery.
- **Action Verbs:** clear, active imperative verbs on buttons: *"Valider le plan"*, *"Publier le pack"*, *"Déverrouiller"*, *"Soumettre le TP"*.

---

## 3. Cards & Surfaces

### Standard Surface Card
```css
background: var(--color-surface);
border: 1px solid var(--color-border);
border-radius: var(--radius-lg); /* 10px */
padding: 20px; /* p-5 */
box-shadow: 0px 1px 2px rgba(15, 23, 42, 0.04);
```

### Confidential Instructor Card (`instructor_only`)
Used exclusively on Formateur views to contain TP solutions, evaluation notes, and answer rubrics:
```css
background: var(--color-confidential-surface);
border: 1px solid var(--color-confidential-border);
border-left: 4px solid var(--color-confidential-badge);
border-radius: var(--radius-md);
padding: 16px;
```
- Must always display the padlock icon and heading: *"Espace Confidentiel Formateur — Non accessible aux apprenants"*.
- **Hard Security Rule:** This component must never be imported, referenced, or rendered in Apprenant pages.

---

## 4. Typography Hierarchy

| Level | Styling Classes | Usage |
|---|---|---|
| **H1 (Workspace Title)** | `text-2xl font-semibold text-text-primary tracking-tight` | Top of page workspace headers |
| **H2 (Card / Section)** | `text-lg font-semibold text-text-primary tracking-tight` | Pack sections, cohort table headers |
| **H3 (Sub-block)** | `text-sm font-semibold text-text-primary` | Sub-sections, exercise labels |
| **Body (Lessons / Descriptions)** | `text-sm font-normal text-text-secondary leading-relaxed` | Objectives, slide notes, instructions |
| **Captions / Meta** | `text-xs font-medium text-text-muted` | Timestamps, durations, helper text |
| **Code & Competency Tags** | `font-mono text-xs text-text-primary` | Code blocks, terminal steps, Programme d'études tags |

---

## 5. Curriculum Anchor Badges (`font-mono`)

Every learning objective, TP criteria, and formative question must display an anchor badge:

```tsx
<span className="inline-flex items-center px-2 py-0.5 rounded-sm bg-surface-secondary border border-border text-xs font-mono text-text-secondary">
  [Programme d'études : Compétence 03.1]
</span>
```

For AI-drafted proposals awaiting Formateur sign-off:
```tsx
<span className="inline-flex items-center px-2 py-0.5 rounded-sm bg-synthesis-purple-light border border-synthesis-purple-border text-xs font-mono text-synthesis-purple-dark">
  [Proposition IA — À valider]
</span>
```

---

## 6. AI-Draft Visual Grammar (universal)

One unmistakable treatment for every AI-generated artefact, applied identically across the plan, lesson, demo, TP and formative modules — approval state is legible at a glance.

### States

| State | Treatment | Meaning |
|---|---|---|
| **AI draft (unapproved)** | `border-dashed border-synthesis-purple-border` + tag `[Proposition IA — À valider]` | Model output awaiting Formateur review |
| **Formateur edited (still unapproved)** | Dashed border + tag becomes `[Proposition IA — Modifiée]` | Touched by the Formateur, not yet accepted |
| **Approved / published** | Solid `border-border`, no AI tag, settled look | Formal content; provenance available on demand |

```tsx
// AI draft — dashed purple boundary + tag
<section className="border border-dashed border-synthesis-purple-border rounded-lg p-5 bg-synthesis-purple-light/40">
  <span className="inline-flex items-center px-2 py-0.5 rounded-sm bg-synthesis-purple-light border border-synthesis-purple-border text-xs font-mono text-synthesis-purple-dark">
    [Proposition IA — À valider]
  </span>
</section>
```

### Rules

- **Every regenerated section reverts to draft treatment** — a section the model regenerates is unapproved again, even if its parent artefact was approved.
- **Provenance, not decoration:** each draft shows its source run (workflow, model, prompt version) on demand — never as visual clutter on the working surface.
- **The grammar never appears on instructor-authored content.** Content the Formateur wrote from scratch gets standard solid treatment from birth.
- **Published/locked material is visually final** — solid borders, no dashed lines; a dashed border on published content would falsely signal mutability.

---

## 7. Socratic Tutor Side Panel (gated, ticket 17)

- **Placement:** docked right-hand sidebar (`w-[380px]` to `w-[420px]`) on desktop; collapsible drawer on mobile viewports. Appears on `/apprenant/sessions/[sessionId]` only after the tutor gate.
- **Visibility Banner:** sticky notice at top of panel:

```tsx
<div className="bg-surface-secondary border-b border-border p-2 text-xs text-text-muted text-center">
  Votre Formateur a accès à cet historique d'échanges pour vous accompagner.
</div>
```

- **Tutor Messages:** rendered with the subtle cyan tutor treatment (`bg-tutor-cyan-light border-tutor-cyan-border text-text-primary`).
- **Code Highlighting:** syntax blocks inside chat use `bg-void-indigo text-text-inverted rounded-md p-3 font-mono text-xs`.
- **Escalation Notification:** rendered if 3 unproductive hint cycles are exceeded — tutor access stays available:

```tsx
<div className="rounded-md bg-status-yellow-light border border-status-yellow-border p-3 text-xs text-status-yellow-fg">
  Besoin d'un coup de pouce supplémentaire ? N'hésitez pas à solliciter directement votre Formateur.
</div>
```

---

## 8. Cohort Support Board (ticket 15)

- **Layout:** board table at `/formateur/cohort/board` — fixed first column (learner names), horizontal scrolling for competencies/séances.
- **Indicators (threshold-free — statuses come from versioned configurable rules; the 80/50 bands are temporary defaults only):**
  - 🟢 **Progression** — `bg-status-green-light text-status-green-fg border border-status-green-border`
  - 🟡 **À surveiller** — `bg-status-yellow-light text-status-yellow-fg border border-status-yellow-border`
  - 🔴 **Soutien requis** — `bg-status-red-light text-status-red-fg border border-status-red-border`
  - ⚪ **Données insuffisantes** — `bg-status-none-light text-status-none-fg border border-status-none-border` — always distinct from failure
  - 🔵 **Prêt pour la séance suivante** — `bg-status-ready-light text-status-ready-fg border border-status-ready-border` — provisional, never auto-unlocks
- **Evidence Drawer:** clicking any cell slides open the contributing evidence — exact formative submissions, TP criterion results, dates, configured thresholds, uncertainty, last update.
- **Override:** from the drawer, the Formateur can override status with a required reason; overridden cells show *"Modifié par le Formateur le [date]"* with audit history visible.
- **AI explanations** render inside the drawer as plain-language pattern notes, visually separated from the deterministic status — they never change a status and never appear as the status itself.
- Tutor message volume is never displayed as evidence of (non-)mastery.

---

## 9. Buttons & Interactive Controls

- **Primary Action (Authority):** `bg-primary-cobalt hover:bg-primary-cobalt-hover text-white h-9 px-4 rounded-md text-sm font-medium shadow-sm transition-colors`
- **Secondary Action:** `bg-white border border-border hover:bg-surface-secondary text-text-primary h-9 px-4 rounded-md text-sm font-medium transition-colors`
- **Tutor Prompt Hint:** `bg-tutor-cyan-light border border-tutor-cyan-border text-tutor-cyan-dark hover:bg-cyan-100 h-8 px-3 rounded-md text-xs font-medium transition-colors`
- **Destructive Action:** `bg-white border border-status-red-border text-status-red hover:bg-status-red-light h-9 px-4 rounded-md text-sm font-medium transition-colors`

## 10. Form Inputs

- Standard input height `36px` (`h-9`), padding `px-3`, border `border-border`, border-radius `rounded-md`.
- Focus ring: `focus:ring-2 focus:ring-primary-cobalt focus:border-transparent outline-none`.
- Labels always appear above the field (`text-xs font-medium text-text-primary mb-1`).

---

## 11. Accent Restraint Rules

- **One accent per surface:** a card or panel carries at most one semantic accent color. Never cyan + purple + cobalt on the same component.
- **Accents only in their semantic role:** cobalt = Formateur authority actions · cyan = tutor presence · purple = AI-draft state · amber = instructor-only confidentiality · status colors = support board only.
- **Status colors never become action colors:** the board is status-only; its buttons use neutral/cobalt treatments, never green/red.
- **No decorative color:** color never fills space or draws attention without a semantic reason — whitespace and typography do that job.
- **Neutrals dominate:** the overwhelming majority of any surface is neutral (canvas, surfaces, borders, text); accents are highlights, not environment.

---

## 12. Strict UI Invariants (Do Nots)

1. **Never use hardcoded hex values or raw Tailwind colors** (`bg-blue-600`, `text-purple-500`, `#1D4ED8`). Always use token classes (`bg-primary-cobalt`, `text-synthesis-purple`).
2. **Never render instructor solutions or keys in Apprenant-facing views.**
3. **Never auto-unlock sessions based on AI readiness recommendations.** Unlocking is an intentional action reserved for the Formateur.
4. **Never expose peer data to Apprenants.** An Apprenant should only ever see their own profile, scores, submissions, and tutor logs.
5. **Never show "Échec" for missing evidence.** Use the distinct "Données insuffisantes" neutral badge.
6. **Never use AI marketing effects** (no sparkling star icons, no rainbow gradients, no neon glow borders).
7. **Never present AI output without the draft grammar.** No AI-generated content appears approved — or appears without its dashed purple treatment — until the Formateur accepts it (Section 6).
8. **Never violate the semantic color roles** — accents outside their assigned meaning are a defect, not a style choice (Section 11).
