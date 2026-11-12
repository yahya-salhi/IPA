import type { LucideIcon } from "lucide-react";
import {
  Bot,
  CalendarDays,
  FileText,
  FolderTree,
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
}

/** Approved 8-destination sidebar (context/07 §1) with French-first labels. */
export const NAV_MAIN: NavItem[] = [
  { to: "/formateur/dashboard", label: "Tableau de bord", icon: LayoutDashboard },
  { to: "/formateur/subjects", label: "Matières", icon: FileText },
  { to: "/formateur/curriculum", label: "Studio Curriculum", icon: FolderTree },
  { to: "/formateur/sessions", label: "Planificateur de Séances", icon: CalendarDays },
  { to: "/formateur/cohort", label: "Cohortes & Apprenants", icon: Users, end: true },
  { to: "/formateur/cohort/board", label: "Progression & Preuves", icon: LineChart },
  { to: "/formateur/ai-runs", label: "Exécutions IA", icon: Bot },
];

export const NAV_BOTTOM: NavItem[] = [
  { to: "/formateur/settings", label: "Paramètres", icon: Settings },
];
