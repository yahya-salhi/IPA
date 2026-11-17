import type { LucideIcon } from "lucide-react";
import {
  Bot,
  CalendarDays,
  FileText,
  FolderTree,
  Home,
  LayoutDashboard,
  LineChart,
  Settings,
  Users,
} from "lucide-react";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Exact matching for destinations that are a prefix of another (Cohortes → board). */
  end?: boolean;
  /** Shows the mockup's chevron for grouped destinations (submenus arrive with tickets 08–10). */
  hasSubmenu?: boolean;
}

/**
 * Approved 8-destination sidebar (context/07 §1, derived from spec4 §5.1) with
 * French-first labels — styled after the mockup
 * (context/designs/Tableau de bord du formateur IA.png).
 */
export const NAV_MAIN: NavItem[] = [
  { to: "/formateur/dashboard", label: "Tableau de bord", icon: Home },
  { to: "/formateur/subjects", label: "Matières", icon: FileText, hasSubmenu: true },
  { to: "/formateur/curriculum", label: "Studio Curriculum", icon: FolderTree, hasSubmenu: true },
  {
    to: "/formateur/sessions",
    label: "Planificateur de Séances",
    icon: CalendarDays,
    hasSubmenu: true,
  },
  {
    to: "/formateur/cohort",
    label: "Cohortes & Apprenants",
    icon: Users,
    hasSubmenu: true,
    end: true,
  },
  {
    to: "/formateur/cohort/board",
    label: "Progression & Preuves",
    icon: LineChart,
    hasSubmenu: true,
  },
  { to: "/formateur/ai-runs", label: "Exécutions IA", icon: Bot },
];

export const NAV_BOTTOM: NavItem[] = [
  { to: "/formateur/settings", label: "Paramètres", icon: Settings },
];
