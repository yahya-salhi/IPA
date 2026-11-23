import { useState } from "react";
import { ArrowRight, Bell, ChevronDown, Cpu, Headphones, LogOut, Search, Sun } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { useLogout, useSession } from "../features/auth/use-session";
import { fetchSubjects } from "../features/subjects/subject-api";
import { subjectKeys } from "../features/subjects/subject-keys";
import { NAV_BOTTOM, NAV_MAIN, type NavItem } from "./nav-items";

function SidebarLink({ item }: { item: NavItem }) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.to}
      end={item.end}
      className={({ isActive }) =>
        `group relative flex items-center gap-3 rounded-lg px-3.5 py-3 text-sm font-medium transition-colors ${
          isActive
            ? "bg-primary-cobalt font-semibold text-primary-cobalt-fg shadow-sm"
            : "text-text-inverted/85 hover:bg-void-surface hover:text-text-inverted"
        }`
      }
    >
      {({ isActive }) => (
        <>
          {/* 07 §1 — the active item carries the cyan leading highlight, inside the pill */}
          {isActive && (
            <span
              className="absolute left-1 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-tutor-cyan"
              aria-hidden="true"
            />
          )}
          <Icon className="h-5.5 w-5.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {item.hasSubmenu && (
            <ChevronDown
              className={`h-4.5 w-4.5 shrink-0 transition-transform ${
                isActive
                  ? "text-primary-cobalt-fg"
                  : "text-text-inverted-muted/70 group-hover:text-text-inverted"
              }`}
              aria-hidden="true"
            />
          )}
        </>
      )}
    </NavLink>
  );
}

/**
 * Formateur shell (context/07 §1): fixed void-indigo sidebar transcribed from the
 * approved mockup (Tableau de bord du formateur IA.png) — brand block, tall nav
 * rows with grouped chevrons, Support & Aide card, identity block from server
 * session claims and a separate Déconnexion row.
 */
export function FormateurLayout() {
  const session = useSession();
  const logoutMutation = useLogout();
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState("");

  const user = session.data?.user;

  // The « Module Actif » card shows the first active subject from the shared
  // subjects cache — real data only, hidden while loading, empty or errored.
  const subjectsQuery = useQuery({
    queryKey: subjectKeys.list(),
    queryFn: () => fetchSubjects(),
  });
  const activeSubject = subjectsQuery.data?.find((subject) => subject.status === "active");

  function handleLogout(): void {
    logoutMutation.mutate(undefined, {
      onSuccess: () => navigate("/login", { replace: true }),
    });
  }

  return (
    <div className="min-h-screen bg-background">
      {/* Fixed Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-20 flex w-75 flex-col border-r border-border-void bg-void-indigo">
        {/* Brand block — emblem image + HTML wordmark (the baked wordmark is
            illegible on the dark sidebar; emblem-only crop + token text is crisp) */}
        <div className="flex flex-col items-center gap-1.5 border-b border-border-void/70 px-4 pt-6 pb-5 text-center">
          <img
            src="/images/logoipa-emblem.png"
            alt="Pedagogical AI Assistant"
            className="h-18 w-auto shrink-0 object-contain"
          />
          <p className="text-xl font-bold leading-tight tracking-tight text-text-inverted">
            Pedagogical AI Assistant
          </p>
          <p className="text-xs text-white">Former · Accompagner · Évaluer</p>
        </div>

        {/* Main Navigation */}
        <nav
          aria-label="Navigation principale"
          className="flex-1 space-y-1 overflow-y-auto px-3 py-3"
        >
          {NAV_MAIN.map((item) => (
            <SidebarLink key={item.to} item={item} />
          ))}
        </nav>

        {/* Module Actif Box (real data, when available) */}
        {activeSubject && (
          <div className="px-3 pb-2">
            <div className="rounded-lg border border-border-void bg-void-surface p-2.5">
              <div className="flex items-start gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary-cobalt text-text-inverted">
                  <Cpu className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-medium uppercase tracking-wider text-text-inverted-muted">
                    Module actif
                  </p>
                  <p
                    className="truncate text-xs font-semibold text-text-inverted"
                    title={activeSubject.name}
                  >
                    {activeSubject.name}
                  </p>
                </div>
              </div>
              <Link
                to={`/formateur/subjects/${activeSubject.id}/curriculum`}
                className="mt-2 flex h-6.5 w-full items-center justify-center rounded-md border border-border-void bg-void-indigo text-[11px] font-medium text-text-inverted transition-colors hover:bg-void-surface"
              >
                Ouvrir dans le Studio
              </Link>
            </div>
          </div>
        )}

        {/* Support & Aide Card — as in the mockup */}
        <div className="px-3 pb-2">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-border-void bg-void-surface p-3 text-xs">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-void-indigo text-tutor-cyan">
                <Headphones className="h-4.5 w-4.5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="truncate font-semibold text-text-inverted">Support &amp; Aide</p>
                <p className="truncate text-[11px] text-text-inverted-muted">Besoin d'aide ?</p>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-text-inverted-muted" aria-hidden="true" />
          </div>
        </div>

        {/* Bottom Navigation — Paramètres lives in the bottom section (07 §1) */}
        <div className="space-y-1 border-t border-border-void px-2.5 py-2">
          {NAV_BOTTOM.map((item) => (
            <SidebarLink key={item.to} item={item} />
          ))}
        </div>

        {/* User Identity & Déconnexion — identity from session claims */}
        <div className="border-t border-border-void/70 px-3.5 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <img
                src="/images/avatar-formateur.png"
                alt={user?.displayName ?? "Formateur"}
                className="h-9 w-9 shrink-0 rounded-full border border-border-void object-cover"
              />
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-text-inverted">
                  {user?.displayName ?? "Formateur"}
                </p>
                <p className="truncate text-[11px] font-medium text-primary-cobalt-border">
                  Formateur
                </p>
              </div>
            </div>
            <ChevronDown
              className="h-3.5 w-3.5 shrink-0 text-text-inverted-muted"
              aria-hidden="true"
            />
          </div>

          <button
            type="button"
            onClick={handleLogout}
            disabled={logoutMutation.isPending}
            className="mt-2 flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-xs font-semibold text-text-inverted-muted transition-colors hover:text-text-inverted disabled:cursor-not-allowed disabled:opacity-60"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>Déconnexion</span>
          </button>
        </div>
      </aside>

      {/* Main Container */}
      <div className="ml-75 flex min-h-screen flex-col">
        {/* Topbar Header (mockup: search pill · notifications · theme · langue) */}
        <header className="sticky top-0 z-10 flex h-16 items-center justify-between gap-4 border-b border-border bg-surface px-6 shadow-xs">
          {/* Global Search Bar */}
          <div className="relative w-full max-w-md">
            <Search
              className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Rechercher une formation, un apprenant..."
              className="h-10 w-full rounded-full border border-border/80 bg-surface-secondary pl-11 pr-20 text-xs font-medium text-text-primary outline-none transition-colors placeholder:text-text-muted focus:border-primary-cobalt focus:bg-surface focus:ring-1 focus:ring-primary-cobalt"
            />
            <kbd className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded-full border border-border bg-surface px-2 py-0.5 font-mono text-[10px] font-semibold text-text-muted shadow-xs">
              Ctrl + K
            </kbd>
          </div>

          {/* Right Status Actions */}
          <div className="flex shrink-0 items-center gap-2.5">
            {/* Notification Bell with unread count badge */}
            <button
              type="button"
              title="3 notifications non lues"
              aria-label="Notifications"
              className="relative rounded-full p-2 text-text-secondary transition-colors hover:bg-surface-secondary hover:text-text-primary"
            >
              <Bell className="h-5 w-5" aria-hidden="true" />
              <span className="absolute -right-0.5 -top-0.5 flex h-4.5 w-4.5 items-center justify-center rounded-full bg-status-red text-[10px] font-bold text-text-inverted shadow-xs">
                3
              </span>
            </button>

            {/* Subtle vertical divider */}
            <span className="h-5 w-px bg-border" aria-hidden="true" />

            {/* Theme toggle */}
            <button
              type="button"
              aria-label="Changer de thème"
              title="Thème clair/sombre"
              className="rounded-full bg-surface-secondary p-2 text-text-secondary transition-colors hover:bg-surface-tertiary hover:text-text-primary"
            >
              <Sun className="h-4.5 w-4.5" aria-hidden="true" />
            </button>

            {/* Language selector */}
            <button
              type="button"
              aria-label="Choisir la langue"
              title="Langue — Français"
              className="flex h-8 items-center gap-1.5 rounded-full bg-surface-secondary px-3 text-xs font-bold text-text-primary transition-colors hover:bg-surface-tertiary"
            >
              <span>FR</span>
              <ChevronDown className="h-3 w-3 text-text-muted" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Page Content Viewport */}
        <main className="flex-1 p-6 md:p-8">
          <div className="mx-auto max-w-[1600px] min-w-0">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
