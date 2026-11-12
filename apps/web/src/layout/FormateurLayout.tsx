import { GraduationCap, LogOut } from "lucide-react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useLogout, useSession } from "../features/auth/use-session";
import { NAV_BOTTOM, NAV_MAIN, type NavItem } from "./nav-items";

const activeNavClasses = "border-tutor-cyan bg-primary-cobalt font-medium text-text-inverted";
const inactiveNavClasses =
  "border-transparent text-text-inverted-muted hover:bg-void-surface hover:text-text-inverted";

function SidebarLink({ item }: { item: NavItem }) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.to}
      end={item.end}
      className={({ isActive }) =>
        `flex items-center gap-2.5 rounded-sm border-l-2 px-3 py-2 text-sm transition-colors ${
          isActive ? activeNavClasses : inactiveNavClasses
        }`
      }
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      {item.label}
    </NavLink>
  );
}

/**
 * Formateur shell (context/07 §1): fixed void-indigo sidebar, active item in
 * cobalt with a cyan leading highlight, fluid main area capped at 1600px.
 * Identity shown here comes from server session claims.
 */
export function FormateurLayout() {
  const session = useSession();
  const logoutMutation = useLogout();
  const navigate = useNavigate();

  const user = session.data?.user;

  function handleLogout(): void {
    logoutMutation.mutate(undefined, {
      onSuccess: () => navigate("/login", { replace: true }),
    });
  }

  return (
    <div className="min-h-screen bg-background">
      <aside className="fixed inset-y-0 left-0 z-10 flex w-[250px] flex-col border-r border-border-void bg-void-indigo">
        <div className="flex items-center gap-3 border-b border-border-void px-4 py-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-md bg-primary-cobalt text-text-inverted">
            <GraduationCap className="h-5 w-5" aria-hidden="true" />
          </span>
          <span>
            <span className="block text-sm font-semibold text-text-inverted">IPA</span>
            <span className="block text-xs text-text-inverted-muted">Assistant Pédagogique</span>
          </span>
        </div>

        <nav
          aria-label="Navigation principale"
          className="flex-1 space-y-1 overflow-y-auto px-2 py-4"
        >
          {NAV_MAIN.map((item) => (
            <SidebarLink key={item.to} item={item} />
          ))}
        </nav>

        <div className="space-y-1 border-t border-border-void px-2 py-4">
          {NAV_BOTTOM.map((item) => (
            <SidebarLink key={item.to} item={item} />
          ))}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border-void px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-text-inverted">
              {user?.displayName ?? "…"}
            </p>
            <p className="truncate text-xs text-text-inverted-muted">{user?.username ?? "…"}</p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            disabled={logoutMutation.isPending}
            title="Déconnexion"
            aria-label="Déconnexion"
            className="rounded-sm p-2 text-text-inverted-muted transition-colors hover:bg-void-surface hover:text-text-inverted disabled:cursor-not-allowed disabled:opacity-60"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </aside>

      <main className="ml-[250px] min-w-0">
        <div className="mx-auto max-w-[1600px] p-6 md:p-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
