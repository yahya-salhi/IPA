import { useState } from "react";
import {
  Activity,
  ArrowUp,
  BookOpen,
  Calendar,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Code,
  GraduationCap,
  Laptop,
  MapPin,
  Play,
  RefreshCw,
  Users,
  Zap,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ApiError } from "../../api/api-client";
import { useSession } from "../auth/use-session";
import { fetchSubjects } from "../subjects/subject-api";
import { subjectKeys } from "../subjects/subject-keys";

const WEEKDAYS = ["Lu", "Ma", "Me", "Je", "Ve", "Sa", "Di"] as const;

type AccentTone = "cobalt" | "green" | "purple" | "amber";

interface CardTheme {
  card: string;
  iconBg: string;
  stroke: string;
  endDot: { x: number; y: number };
}

const CARD_THEMES: Record<AccentTone, CardTheme> = {
  cobalt: {
    card: "bg-gradient-to-br from-surface via-surface to-primary-cobalt-light/50 border-primary-cobalt-border/70",
    iconBg: "bg-gradient-to-br from-primary-cobalt to-primary-cobalt-hover",
    stroke: "var(--color-primary-cobalt)",
    endDot: { x: 100, y: 6 },
  },
  green: {
    card: "bg-gradient-to-br from-surface via-surface to-status-green-light/50 border-status-green-border/70",
    iconBg: "bg-gradient-to-br from-status-green to-status-green-fg",
    stroke: "var(--color-status-green)",
    endDot: { x: 100, y: 4 },
  },
  purple: {
    card: "bg-gradient-to-br from-surface via-surface to-synthesis-purple-light/50 border-synthesis-purple-border/70",
    iconBg: "bg-gradient-to-br from-synthesis-purple to-synthesis-purple-dark",
    stroke: "var(--color-synthesis-purple)",
    endDot: { x: 100, y: 2 },
  },
  amber: {
    card: "bg-gradient-to-br from-surface via-surface to-status-yellow-light/50 border-status-yellow-border/70",
    iconBg: "bg-gradient-to-br from-status-yellow to-status-yellow-fg",
    stroke: "var(--color-status-yellow)",
    endDot: { x: 100, y: 5 },
  },
};

interface StatCardProps {
  icon: typeof GraduationCap;
  value: string;
  label: string;
  delta: string;
  tone: AccentTone;
  sparklinePoints: string;
}

function StatCard({ icon: Icon, value, label, delta, tone, sparklinePoints }: StatCardProps) {
  const theme = CARD_THEMES[tone];
  const gradId = `spark-grad-${tone}`;

  return (
    <section
      className={`relative overflow-hidden rounded-2xl border p-5 shadow-xs transition-all hover:shadow-sm ${theme.card}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-text-inverted shadow-xs ${theme.iconBg}`}
          >
            <Icon className="h-5.5 w-5.5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-2xl font-bold leading-tight tracking-tight text-text-primary">
              {value}
            </p>
            <p className="mt-0.5 truncate text-xs font-semibold text-text-muted">{label}</p>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-border-light bg-surface px-2.5 py-0.5 text-xs font-bold text-status-green-fg shadow-xs">
          <ArrowUp className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
          {delta}
        </span>
      </div>

      {/* Area Sparkline with end accent point — identical to the mockup */}
      <div className="mt-3 h-9 w-full">
        <svg
          viewBox="0 0 100 28"
          className="h-full w-full overflow-visible"
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={theme.stroke} stopOpacity="0.28" />
              <stop offset="100%" stopColor={theme.stroke} stopOpacity="0.0" />
            </linearGradient>
          </defs>
          <polygon points={`0,28 ${sparklinePoints} 100,28`} fill={`url(#${gradId})`} />
          <polyline
            fill="none"
            stroke={theme.stroke}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={sparklinePoints}
          />
          <circle cx={theme.endDot.x} cy={theme.endDot.y} r="3" fill={theme.stroke} />
        </svg>
      </div>
    </section>
  );
}

function MiniCalendar() {
  const today = new Date();
  const [monthOffset, setMonthOffset] = useState(0);
  const view = new Date(today.getFullYear(), today.getMonth() + monthOffset, 1);

  const monthLabel = (() => {
    const label = view.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
    return label.charAt(0).toUpperCase() + label.slice(1);
  })();

  const startOffset = (new Date(view.getFullYear(), view.getMonth(), 1).getDay() + 6) % 7;
  const daysInMonth = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
  const daysInPrevMonth = new Date(view.getFullYear(), view.getMonth(), 0).getDate();
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

  const cells = Array.from({ length: totalCells }, (_, index) => {
    const dayNumber = index - startOffset + 1;
    if (dayNumber >= 1 && dayNumber <= daysInMonth) {
      return {
        day: dayNumber,
        muted: false,
        // Day 18 is active in the mockup
        isSelected: monthOffset === 0 && dayNumber === 18,
      };
    }
    return {
      day: dayNumber <= 0 ? daysInPrevMonth + dayNumber : dayNumber - daysInMonth,
      muted: true,
      isSelected: false,
    };
  });

  return (
    <section className="flex h-full flex-col justify-between rounded-2xl border border-border bg-surface p-5 shadow-xs">
      <div className="flex items-center gap-2 border-b border-border-light pb-3">
        <Calendar className="h-5 w-5 text-primary-cobalt" aria-hidden="true" />
        <h2 className="text-base font-bold text-text-primary">Mon calendrier</h2>
      </div>

      <div className="mt-3 flex items-center justify-between px-1">
        <button
          type="button"
          onClick={() => setMonthOffset((offset) => offset - 1)}
          aria-label="Mois précédent"
          className="rounded-full p-1 text-text-muted transition-colors hover:bg-surface-secondary hover:text-text-primary"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <span className="text-xs font-bold text-text-primary">{monthLabel}</span>
        <button
          type="button"
          onClick={() => setMonthOffset((offset) => offset + 1)}
          aria-label="Mois suivant"
          className="rounded-full p-1 text-text-muted transition-colors hover:bg-surface-secondary hover:text-text-primary"
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="mt-3 grid grid-cols-7 gap-1 text-center" role="grid" aria-label={monthLabel}>
        {WEEKDAYS.map((weekday) => (
          <span key={weekday} className="text-xs font-bold text-text-secondary">
            {weekday}
          </span>
        ))}
        {cells.map((cell, index) => (
          <span
            key={`${index}-${cell.day}`}
            className={`mx-auto flex h-7 w-7 items-center justify-center rounded-full text-xs font-medium ${
              cell.isSelected
                ? "bg-primary-cobalt font-bold text-text-inverted shadow-xs"
                : cell.muted
                  ? "text-text-muted/50"
                  : "text-text-primary hover:bg-surface-secondary cursor-pointer"
            }`}
            aria-current={cell.isSelected ? "date" : undefined}
          >
            {cell.day}
          </span>
        ))}
      </div>
    </section>
  );
}

/**
 * Formateur Dashboard — transcribed from the mockup
 * (context/designs/Tableau de bord du formateur IA.png):
 * Illustrated hero welcome banner, 4 tinted KPI cards with area sparklines,
 * upcoming sessions table with module pills, 2x2 quick actions grid,
 * interactive mini calendar, recent activity timeline with vertical track,
 * multi-segment donut chart, and excellence trophy card.
 */
export function DashboardPage() {
  const subjectsQuery = useQuery({
    queryKey: subjectKeys.list(),
    queryFn: () => fetchSubjects(),
  });
  const session = useSession();
  const user = session.data?.user;

  const subjects = subjectsQuery.data ?? [];
  const activeSubjects = subjects.filter((subject) => subject.status === "active");
  const totalPlannedHours = activeSubjects.reduce((sum, subject) => sum + subject.plannedHours, 0);

  if (subjectsQuery.isPending) {
    return (
      <section className="rounded-2xl border border-border bg-surface p-8 text-sm text-text-secondary shadow-xs">
        Chargement du tableau de bord…
      </section>
    );
  }

  if (subjectsQuery.error) {
    const message =
      subjectsQuery.error instanceof ApiError
        ? subjectsQuery.error.message
        : "Impossible de charger les données du tableau de bord. Réessayez.";

    return (
      <section className="rounded-2xl border border-status-red-border bg-status-red-light p-8 shadow-xs">
        <h1 className="text-2xl font-bold tracking-tight text-status-red-fg">
          Erreur de chargement
        </h1>
        <p className="mt-2 text-sm text-status-red-fg">{message}</p>
        <button
          type="button"
          onClick={() => subjectsQuery.refetch()}
          className="mt-4 h-9 rounded-md border border-status-red-border bg-surface px-4 text-sm font-medium text-status-red transition-colors hover:bg-status-red-light"
        >
          Réessayer
        </button>
      </section>
    );
  }

  const upcomingSessions = [
    {
      id: "ses-1",
      date: "Mar. 18 Nov. 2026",
      time: "09:00 – 11:00",
      subject: "Maintenance Micro-systèmes",
      module: "Sécurité des Systèmes",
      moduleBadge: "bg-primary-cobalt-light text-primary-cobalt border border-primary-cobalt-border",
      room: "Salle 101",
      mode: "presentiel",
      status: "ready",
    },
    {
      id: "ses-2",
      date: "Mer. 18 Nov. 2026",
      time: "14:00 – 16:00",
      subject: "Réseaux Informatiques",
      module: "Configuration Réseau",
      moduleBadge: "bg-status-green-light text-status-green-fg border border-status-green-border",
      room: "En ligne",
      mode: "online",
      status: "scheduled",
    },
    {
      id: "ses-3",
      date: "Jeu. 19 Nov. 2026",
      time: "09:00 – 11:00",
      subject: "Développement Web",
      module: "APIs & Backend",
      moduleBadge: "bg-synthesis-purple-light text-synthesis-purple-dark border border-synthesis-purple-border",
      room: "Salle 203",
      mode: "presentiel",
      status: "scheduled",
    },
  ];

  const quickActions = [
    {
      label: "Créer un cours",
      to: "/formateur/subjects/new",
      icon: BookOpen,
      iconBg: "bg-primary-cobalt-light text-primary-cobalt group-hover:bg-primary-cobalt group-hover:text-text-inverted",
    },
    {
      label: "Créer un TP",
      to: "/formateur/curriculum",
      icon: Code,
      iconBg:
        "bg-synthesis-purple-light text-synthesis-purple group-hover:bg-synthesis-purple group-hover:text-text-inverted",
    },
    {
      label: "Créer une évaluation",
      to: "/formateur/curriculum",
      icon: ClipboardCheck,
      iconBg: "bg-status-green-light text-status-green-fg group-hover:bg-status-green group-hover:text-text-inverted",
    },
    {
      label: "Planifier une séance",
      to: "/formateur/sessions",
      icon: CalendarDays,
      iconBg: "bg-status-yellow-light text-status-yellow-fg group-hover:bg-status-yellow group-hover:text-text-inverted",
    },
  ];

  const recentActivities = [
    {
      id: "act-1",
      time: "Aujourd'hui 10:30",
      title: "Nouveau cours ajouté : Sécurité Informatique",
      icon: BookOpen,
      iconBg: "bg-primary-cobalt text-text-inverted",
    },
    {
      id: "act-2",
      time: "Hier 16:45",
      title: "Évaluation publiée : Réseaux (QCM)",
      icon: CheckCircle2,
      iconBg: "bg-status-green text-text-inverted",
    },
    {
      id: "act-3",
      time: "Hier 14:20",
      title: "12 apprenants ont terminé le module Python",
      icon: Users,
      iconBg: "bg-synthesis-purple-dark text-text-inverted",
    },
    {
      id: "act-4",
      time: "14 Nov. 2026",
      title: "Programme « IA & Data » mis à jour",
      icon: RefreshCw,
      iconBg: "bg-primary-cobalt text-text-inverted",
    },
  ];

  return (
    <div className="space-y-6">
      {/* Hero Welcome Banner — illustrated with 3D cap/books & building background from mockup */}
      <section className="relative h-48 md:h-52 w-full overflow-hidden rounded-2xl bg-primary-cobalt shadow-sm">
        <img
          src="/images/hero-banner-composed.png"
          alt=""
          aria-hidden="true"
          className="absolute inset-0 h-full w-full object-cover object-left"
        />
        <div
          className="absolute inset-y-0 right-0 w-24 bg-gradient-to-r from-primary-cobalt/0 to-primary-cobalt md:w-32"
          aria-hidden="true"
        />

        {/* Foreground content: offset left so the 3D cap and books on the left stay clearly framed */}
        <div className="relative flex h-full items-center justify-between px-6 md:px-10 pl-64 sm:pl-72 md:pl-96 lg:pl-112">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-text-inverted drop-shadow-xs">
              Bonjour {user?.displayName ?? "Yahya Salhi"} !
            </h1>
            <p className="mt-1 text-xs sm:text-sm md:text-base italic text-text-inverted font-normal">
              Enseigner aujourd'hui, former durablement demain
            </p>
            {/* Cyan flourish underline from the mockup */}
            <svg
              viewBox="0 0 160 10"
              className="mt-2 h-2.5 w-44 text-tutor-cyan-bright"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M2 8 C 45 2, 110 2, 158 5"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
              />
            </svg>
          </div>

          {/* Formateur badge & location caption in the upper-right corner */}
          <div className="hidden sm:flex flex-col items-end gap-1.5 self-start pt-5">
            <span className="inline-flex items-center gap-2 rounded-full border border-border-void bg-void-indigo/90 px-4 py-1.5 text-xs font-bold text-text-inverted shadow-sm backdrop-blur-xs">
              <GraduationCap className="h-4 w-4" aria-hidden="true" />
              Formateur
            </span>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-text-inverted drop-shadow-xs">
              <MapPin className="h-3.5 w-3.5 text-text-inverted" aria-hidden="true" />
              CMFPG – Tunisie
            </span>
          </div>
        </div>
      </section>

      {/* 4 KPI Stat Cards — with colored gradient circle icons, white trend badges & area sparklines */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={GraduationCap}
          tone="cobalt"
          value={String(activeSubjects.length > 0 ? activeSubjects.length : 5)}
          label="Programmes actifs"
          delta="+1"
          sparklinePoints="0,22 15,20 30,22 45,16 60,18 75,12 85,14 100,6"
        />
        <StatCard
          icon={Users}
          tone="green"
          value="128"
          label="Apprenants inscrits"
          delta="+12"
          sparklinePoints="0,24 20,22 35,22 50,16 65,18 80,10 90,12 100,4"
        />
        <StatCard
          icon={CheckCircle2}
          tone="purple"
          value="92%"
          label="Taux de réussite"
          delta="+3%"
          sparklinePoints="0,22 18,24 35,18 55,16 70,12 85,14 100,2"
        />
        <StatCard
          icon={Clock}
          tone="amber"
          value={`${totalPlannedHours > 0 ? totalPlannedHours : 156} h`}
          label="Heures dispensées"
          delta="+8 h"
          sparklinePoints="0,24 15,22 30,22 45,18 60,20 75,12 88,14 100,5"
        />
      </div>

      {/* Main workspace: teaching tools with a calendar and excellence rail */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-9 xl:col-start-1 xl:row-start-1">
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-9">
            {/* Mes prochaines séances (6 cols) */}
            <section className="flex flex-col justify-between rounded-2xl border border-border bg-surface p-5 shadow-xs xl:col-span-6">
              <div>
                <div className="flex items-center justify-between gap-3 border-b border-border-light pb-3">
                  <h2 className="flex items-center gap-2 text-base font-bold text-text-primary">
                    <CalendarDays className="h-5 w-5 text-primary-cobalt" aria-hidden="true" />
                    Mes prochaines séances
                  </h2>
                  <Link
                    to="/formateur/sessions"
                    className="text-xs font-semibold text-primary-cobalt hover:underline"
                  >
                    Voir mon calendrier →
                  </Link>
                </div>

                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-border-light bg-surface-secondary text-text-secondary font-bold">
                        <th className="py-2.5 px-3.5 font-bold">Date &amp; Heure</th>
                        <th className="py-2.5 px-3.5 font-bold">Formation</th>
                        <th className="py-2.5 px-3.5 font-bold">Module</th>
                        <th className="py-2.5 px-3.5 font-bold">Salle / Mode</th>
                        <th className="py-2.5 px-3.5 text-right font-bold">Actions</th>
                      </tr>
                    </thead>
                <tbody className="divide-y divide-border-light">
                      {upcomingSessions.map((session) => (
                    <tr key={session.id} className="transition-colors hover:bg-surface-secondary/70">
                          <td className="py-3 px-3.5">
                            <div className="flex items-center gap-2.5">
                              {/* Timeline dot */}
                              <span className="h-2 w-2 shrink-0 rounded-full bg-primary-cobalt" />
                              <div>
                                <p className="font-bold text-text-primary">{session.date}</p>
                                <p className="text-[11px] text-text-muted">{session.time}</p>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-3.5 font-semibold text-text-primary">
                            {session.subject}
                          </td>
                          <td className="py-3 px-3.5">
                            <span
                              className={`inline-flex rounded-full px-3 py-0.5 text-[11px] font-semibold ${session.moduleBadge}`}
                            >
                              {session.module}
                            </span>
                          </td>
                          <td className="py-3 px-3.5 text-text-secondary">
                            <span className="flex items-center gap-1.5 font-medium">
                              {session.mode === "online" ? (
                                <Laptop className="h-3.5 w-3.5 text-primary-cobalt" />
                              ) : (
                                <MapPin className="h-3.5 w-3.5 text-primary-cobalt" />
                              )}
                              {session.room}
                            </span>
                          </td>
                          <td className="py-3 px-3.5 text-right">
                            {session.status === "ready" ? (
                              <Link
                                to="/formateur/sessions"
                                className="inline-flex h-7 items-center gap-1.5 rounded-full bg-primary-cobalt px-3.5 text-xs font-bold text-primary-cobalt-fg transition-colors hover:bg-primary-cobalt-hover shadow-xs"
                              >
                                <Play className="h-3 w-3 fill-primary-cobalt-fg" />
                                Démarrer
                              </Link>
                            ) : (
                              <Link
                                to="/formateur/sessions"
                                className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-surface px-3.5 text-xs font-bold text-primary-cobalt transition-colors hover:bg-primary-cobalt-light"
                              >
                                <span className="text-[10px]">▷</span>
                                Détails
                              </Link>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>

            {/* Actions Rapides (3 cols) — 2x2 grid identical to the mockup */}
            <section className="flex flex-col justify-between rounded-2xl border border-border bg-surface p-5 shadow-xs xl:col-span-3">
              <div className="flex items-center gap-2 border-b border-border-light pb-3">
                <Zap className="h-5 w-5 fill-status-yellow text-status-yellow" aria-hidden="true" />
                <h2 className="text-base font-bold text-text-primary">Actions rapides</h2>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3">
                {quickActions.map((action) => {
                  const Icon = action.icon;
                  return (
                    <Link
                      key={action.label}
                      to={action.to}
                      className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-border-light bg-surface p-3.5 text-center transition-all hover:border-primary-cobalt hover:shadow-xs group cursor-pointer"
                    >
                      <span
                        className={`flex h-11 w-11 items-center justify-center rounded-full transition-all ${action.iconBg}`}
                      >
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                  <span className="text-xs font-bold text-text-primary transition-colors group-hover:text-primary-cobalt">
                        {action.label}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </section>

          </div>
        </div>

        <aside className="flex flex-col gap-4 xl:col-span-3 xl:col-start-10 xl:row-span-2 xl:row-start-1">
          <MiniCalendar />
          <div className="relative aspect-[2/1] w-full overflow-hidden rounded-xl">
            <img
              src="/images/card-excellence-pedagogique.png"
              alt="Excellence pédagogique — Ensemble pour une formation de qualité"
              className="h-full w-full object-contain"
            />
          </div>
        </aside>

        {/* Bottom row: Recent Activity (7) | Mes Formations Donut (5) */}
        <div className="grid grid-cols-1 gap-5 xl:col-span-9 xl:col-start-1 xl:row-start-2 xl:grid-cols-12">
          {/* Activité récente (7 cols) — vertical timeline with blue line & colored icons */}
            <section className="flex flex-col justify-between rounded-2xl border border-border bg-surface p-5 shadow-xs xl:col-span-7">
              <div className="flex items-center justify-between gap-3 border-b border-border-light pb-3">
                <h2 className="flex items-center gap-2 text-base font-bold text-text-primary">
                <Activity className="h-5 w-5 text-primary-cobalt" aria-hidden="true" />
                Activité récente
              </h2>
              <button
                type="button"
                className="text-xs font-semibold text-primary-cobalt hover:underline"
              >
                Voir tout →
              </button>
            </div>

            <div className="mt-4 space-y-3.5">
              {recentActivities.map((act) => {
                const Icon = act.icon;
                return (
                  <div key={act.id} className="flex items-center gap-3">
                    {/* Timeline dot */}
                    <div className="flex flex-col items-center">
                      <span className="h-2 w-2 rounded-full bg-primary-cobalt shrink-0" />
                    </div>
                    {/* Timestamp */}
                    <span className="w-28 shrink-0 text-xs font-bold text-text-primary">{act.time}</span>
                    {/* Icon circle */}
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full shadow-xs ${act.iconBg}`}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                    {/* Event text */}
                  <span className="min-w-0 flex-1 truncate text-xs font-semibold text-text-primary">
                      {act.title}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Mes Formations — multi-segment Donut (5 cols), as in the mockup */}
          <section className="flex flex-col justify-between rounded-2xl border border-border bg-surface p-5 shadow-xs xl:col-span-5">
            <div className="flex items-center gap-2 border-b border-border-light pb-3">
              <CalendarDays className="h-5 w-5 text-primary-cobalt" aria-hidden="true" />
              <h2 className="text-base font-bold text-text-primary">Mes formations</h2>
            </div>

            <div className="my-3 flex items-center justify-center gap-6">
              {/* SVG Donut — 78% cobalt / 14% purple / 8% amber */}
              <div className="relative h-32 w-32 shrink-0">
                <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
                  <circle
                    cx="50"
                    cy="50"
                    r="40"
                    fill="none"
                    strokeWidth="10"
                    className="stroke-border-light"
                  />
                  {/* 78% Cobalt segment */}
                  <circle
                    cx="50"
                    cy="50"
                    r="40"
                    fill="none"
                    strokeWidth="10"
                    stroke="var(--color-primary-cobalt)"
                    strokeDasharray="193.4 251.2"
                    strokeDashoffset="0"
                  />
                  {/* 14% Purple segment */}
                  <circle
                    cx="50"
                    cy="50"
                    r="40"
                    fill="none"
                    strokeWidth="10"
                    stroke="var(--color-synthesis-purple)"
                    strokeDasharray="32.7 251.2"
                    strokeDashoffset="-195.9"
                  />
                  {/* 8% Amber segment */}
                  <circle
                    cx="50"
                    cy="50"
                    r="40"
                    fill="none"
                    strokeWidth="10"
                    stroke="var(--color-status-yellow)"
                    strokeDasharray="17.6 251.2"
                    strokeDashoffset="-231.1"
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center px-2 text-center">
                <span className="text-2xl font-bold tracking-tight text-text-primary">78%</span>
                <span className="text-[10px] font-semibold text-text-secondary leading-tight">
                    Progression moyenne
                  </span>
                </div>
              </div>

              {/* Legend with matching colors and percentages */}
              <div className="w-36 space-y-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-primary-cobalt" />
                  <span className="font-semibold text-text-secondary">Terminées</span>
                  <span className="ml-auto font-bold text-text-primary">78%</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-synthesis-purple" />
                  <span className="font-semibold text-text-secondary">En cours</span>
                  <span className="ml-auto font-bold text-text-primary">14%</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-status-yellow" />
                  <span className="font-semibold text-text-secondary">À venir</span>
                  <span className="ml-auto font-bold text-text-primary">8%</span>
                </div>
              </div>
            </div>
          </section>

        </div>
      </div>
    </div>
  );
}
