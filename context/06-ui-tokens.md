# UI Tokens

Design tokens for the Intelligent Pedagogical Assistant (IPA). The visual identity is built around a distinct, high-performance technical palette: **Electric Cyan, Deep Cobalt, Nebula Purple, Slate Grey, and Void Indigo**.

All colors, typography, spacing, and component tokens must be referenced via Tailwind CSS utility classes or CSS variables — never hardcode raw hex values in components.

---

## How to Use

This project uses **Tailwind CSS v4**. All design tokens are defined using the `@theme` directive in `apps/web/src/globals.css` (loaded via `@tailwindcss/vite`).

Tailwind v4 automatically generates utility classes from `@theme` variables:

- `--color-primary-cobalt` → `bg-primary-cobalt`, `text-primary-cobalt`, `border-primary-cobalt`
- `--color-tutor-cyan` → `bg-tutor-cyan`, `text-tutor-cyan`, `border-tutor-cyan`
- `--color-synthesis-purple` → `bg-synthesis-purple`, `text-synthesis-purple`
- `--color-void-indigo` → `bg-void-indigo`, `text-void-indigo`

```tsx
// Correct — uses generated Tailwind v4 utility classes
className="bg-surface text-text-primary border-border"

// Also correct — references CSS variable directly when needed
style={{ borderColor: 'var(--color-border)' }}

// Never — hardcoded hex values or raw arbitrary classes
className="bg-[#0B0F19] text-[#2563EB]"
```

---

## globals.css — Complete Token Definition

```css
@import "tailwindcss";

@theme {
  /* Typography */
  --font-sans: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --font-mono: "JetBrains Mono", "Geist Mono", monospace;

  /* Surfaces & Backgrounds */
  --color-background: #f8fafc;           /* Crisp slate-neutral canvas */
  --color-surface: #ffffff;              /* Pure white cards & panels */
  --color-surface-secondary: #f1f5f9;    /* Secondary muted containers */
  --color-surface-tertiary: #e2e8f0;     /* Elevated subtle dividers */
  --color-void-indigo: #0b0f19;          /* Deep structural anchor: sidebar & code terminal */
  --color-void-surface: #111625;         /* Elevated card on void background */

  /* Borders */
  --color-border: #e2e8f0;               /* Standard crisp 1px border */
  --color-border-light: #f1f5f9;         /* Subtle card divider */
  --color-border-dark: #cbd5e1;          /* High-emphasis border */
  --color-border-void: #1e293b;          /* Border inside void/dark surfaces */

  /* Typography Colors */
  --color-text-primary: #0f172a;         /* Deep slate-black ink */
  --color-text-secondary: #475569;       /* Readable body & label neutral */
  --color-text-muted: #64748b;           /* Timestamps, secondary captions */
  --color-text-inverted: #f8fafc;        /* High-contrast text on void indigo */
  --color-text-inverted-muted: #94a3b8;  /* Subdued text on void indigo */

  /* 1. Deep Cobalt — The Authority Accent */
  --color-primary-cobalt: #1d4ed8;       /* Primary actions (Publier, Valider, Confirmer) */
  --color-primary-cobalt-hover: #1e40af; /* Active/hover state */
  --color-primary-cobalt-light: #eff6ff; /* Soft badge background */
  --color-primary-cobalt-border: #bfdbfe;/* Pill badge border */
  --color-primary-cobalt-fg: #ffffff;

  /* 2. Electric Cyan — The Socratic Tutor & Live Focus */
  --color-tutor-cyan: #06b6d4;           /* Socratic tutor spark & focus rings */
  --color-tutor-cyan-bright: #22d3ee;    /* Active streaming cursor */
  --color-tutor-cyan-light: #ecfeff;     /* Tutor bubble highlight background */
  --color-tutor-cyan-border: #a5f3fc;    /* Tutor quote border */
  --color-tutor-cyan-dark: #0e7490;      /* Accessible text on light backgrounds */

  /* 3. Nebula Purple — Pedagogical Synthesis & Extraction */
  --color-synthesis-purple: #7c3aed;       /* AI extraction proposals & amendment badges */
  --color-synthesis-purple-light: #f5f3ff; /* Proposal highlight background */
  --color-synthesis-purple-border: #ddd6fe;/* Proposal pill border */
  --color-synthesis-purple-dark: #5b21b6;  /* High-contrast purple text */

  /* 4. Slate Grey — Structural & Muted Evidence */
  --color-slate-grey: #64748b;
  --color-slate-grey-light: #f1f5f9;
  --color-slate-grey-border: #cbd5e1;

  /* Cohort Support Board Statuses (ticket 15) — computed from configurable rules; thresholds are never hard-coded */
  --color-status-green: #16a34a;          /* Progressing */
  --color-status-green-light: #dcfce7;
  --color-status-green-border: #86efac;
  --color-status-green-fg: #15803d;

  --color-status-yellow: #d97706;         /* Needs review */
  --color-status-yellow-light: #fef3c7;
  --color-status-yellow-border: #fde68a;
  --color-status-yellow-fg: #b45309;

  --color-status-red: #dc2626;            /* Support recommended */
  --color-status-red-light: #fee2e2;
  --color-status-red-border: #fca5a5;
  --color-status-red-fg: #b91c1c;

  --color-status-none: #94a3b8;           /* Not enough evidence */
  --color-status-none-light: #f8fafc;
  --color-status-none-border: #e2e8f0;
  --color-status-none-fg: #64748b;

  --color-status-ready: #0284c7;          /* Provisional readiness — sky, never auto-unlocks */
  --color-status-ready-light: #e0f2fe;
  --color-status-ready-border: #7dd3fc;
  --color-status-ready-fg: #0369a1;

  /* Espace Confidentiel Formateur (Instructor-Only Security Card) */
  --color-confidential-surface: #fffbeb;  /* Amber-tinted warning card */
  --color-confidential-border: #fcd34d;
  --color-confidential-badge: #d97706;
  --color-confidential-text: #78350f;

  /* Border Radii */
  --radius-sm: 4px;
  --radius-md: 6px;
  --radius-lg: 10px;
  --radius-xl: 14px;
  --radius-full: 9999px;
}
```

---

## Color Usage Guide

### 1. Structural Architecture

| Element | Background Token | Text Token | Border Token |
|---|---|---|---|
| **App Canvas** | `bg-background` (`#F8FAFC`) | `text-text-primary` (`#0F172A`) | — |
| **Card / Surface** | `bg-surface` (`#FFFFFF`) | `text-text-primary` (`#0F172A`) | `border-border` (`#E2E8F0`) |
| **Formateur Sidebar** | `bg-void-indigo` (`#0B0F19`) | `text-text-inverted` (`#F8FAFC`) | `border-border-void` (`#1E293B`) |
| **Terminal / Code Block**| `bg-void-indigo` (`#0B0F19`) | `text-text-inverted` (`#F8FAFC`) | `border-border-void` (`#1E293B`) |

---

### 2. Formateur vs. Apprenant Action Hierarchy

| Action Type | Styling Classes | Purpose |
|---|---|---|
| **Primary Action (Authority)** | `bg-primary-cobalt hover:bg-primary-cobalt-hover text-white shadow-sm` | "Valider le plan", "Publier le pack", "Déverrouiller" |
| **Socratic AI Interaction** | `bg-tutor-cyan-light text-tutor-cyan-dark border border-tutor-cyan-border` | Live tutor prompt, hint buttons, active stream indicator |
| **Curriculum Proposal Tag** | `bg-synthesis-purple-light text-synthesis-purple-dark border border-synthesis-purple-border font-mono` | Indicates AI-extracted drafts needing Formateur validation |
| **Confidential Banner** | `bg-confidential-surface border-l-4 border-confidential-badge text-confidential-text` | Visible wrapper around instructor-only solutions and rubrics |

---

### 3. Cohort Support Board Status Indicators (ticket 15)

| Status | Badge Background | Badge Text | Border | Meaning |
|---|---|---|---|---|
| 🟢 **Progression** | `bg-status-green-light` | `text-status-green-fg` | `border-status-green-border` | Criteria met per the configured rules |
| 🟡 **À surveiller** | `bg-status-yellow-light` | `text-status-yellow-fg` | `border-status-yellow-border` | Watch thresholds per the configured rules, or recurring difficulty |
| 🔴 **Soutien requis** | `bg-status-red-light` | `text-status-red-fg` | `border-status-red-border` | Support criteria triggered per the configured rules, or required TP criterion failed |
| ⚪ **Données insuffisantes** | `bg-status-none-light` | `text-status-none-fg` | `border-status-none-border` | Insufficient evidence (distinct from failure) |
| 🔵 **Prêt pour la séance suivante** | `bg-status-ready-light` | `text-status-ready-fg` | `border-status-ready-border` | Provisional recommendation — never auto-unlocks a séance |

Statuses are computed from versioned, configurable rules against the Guide d'Évaluation criteria (ticket 15); the 80/50 bands are temporary defaults only and never appear in component code.

---

### 4. Curriculum Anchor Badges (`font-mono`)

Official Programme d'études (internal code `pdm`, compact UI code `PE`) and Guide (`GP` / `GE`) references rendered beside objectives, exercises, and slides:

```tsx
<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-surface-secondary border border-border text-xs font-mono text-text-secondary">
  [Programme d'études : Compétence 03.1]
</span>
```

---

## Typography Scale & Hierarchy

| Role | Font Family | Size | Weight | Tracking | Usage |
|---|---|---|---|---|---|
| **Page Title** | `font-sans` | `24px` (`text-2xl`) | `600` (SemiBold) | `-0.025em` | Top of page workspace headers |
| **Section Title** | `font-sans` | `18px` (`text-lg`) | `600` (SemiBold) | `-0.015em` | Card & pack section headings |
| **Subheading** | `font-sans` | `15px` (`text-base`)| `500` (Medium) | `normal` | Sub-blocks & exercise labels |
| **Body / Lessons** | `font-sans` | `14px` (`text-sm`) | `400` (Regular) | `normal` | Lesson descriptions, objectives, slides |
| **Captions / Meta** | `font-sans` | `12px` (`text-xs`) | `500` (Medium) | `normal` | Timestamps, durations, helper text |
| **Code & Citations** | `font-mono` | `13px` (`text-xs`) | `400` / `500` | `normal` | Starter code, demo scripts, Programme d'études codes |

---

## Spacing & Component Tokens

### Cards
```css
background: var(--color-surface);
border: 1px solid var(--color-border);
border-radius: var(--radius-lg); /* 10px */
padding: 20px; /* p-5 */
box-shadow: 0px 1px 2px rgba(15, 23, 42, 0.04);
```

### Confidential Instructor Card
```css
background: var(--color-confidential-surface);
border: 1px solid var(--color-confidential-border);
border-left: 4px solid var(--color-confidential-badge);
border-radius: var(--radius-md);
padding: 16px;
```

### Buttons
- **Primary:** `h-9 px-4 rounded-md bg-primary-cobalt text-white font-medium text-sm hover:bg-primary-cobalt-hover transition-colors shadow-sm`
- **Secondary:** `h-9 px-4 rounded-md bg-white border border-border text-text-primary font-medium text-sm hover:bg-surface-secondary transition-colors`
- **Tutor Hint:** `h-8 px-3 rounded-md bg-tutor-cyan-light border border-tutor-cyan-border text-tutor-cyan-dark font-medium text-xs hover:bg-cyan-100 transition-colors`
