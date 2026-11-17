import { useState } from "react";
import {
  BookOpen,
  BarChart3,
  ChevronDown,
  Cpu,
  Eye,
  EyeOff,
  Globe,
  Lock,
  LogIn,
  ShieldCheck,
  User,
} from "lucide-react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useNavigate } from "react-router-dom";
import type { LoginRequest } from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import { loginRequestSchema, useLogin } from "./use-session";

/* ─── Feature badges (left hero panel) ───────────────────────────────────── */
const FEATURES = [
  { icon: Cpu, label: "Assistant IA pédagogique" },
  { icon: BarChart3, label: "Suivi avancé des compétences" },
  { icon: BookOpen, label: "Contenus interactifs et personnalisés" },
  { icon: ShieldCheck, label: "Conforme ISO 21001" },
] as const;

export function LoginPage() {
  const navigate = useNavigate();
  const loginMutation = useLogin();
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginRequest>({
    resolver: zodResolver(loginRequestSchema),
    defaultValues: { username: "", password: "" },
  });

  async function onSubmit(values: LoginRequest): Promise<void> {
    try {
      await loginMutation.mutateAsync({
        username: values.username.trim(),
        password: values.password,
      });
      navigate("/formateur/dashboard", { replace: true });
    } catch (error) {
      if (error instanceof ApiError) {
        setError("root", { message: error.message });
      } else {
        setError("root", { message: "Connexion impossible. Réessayez." });
      }
    }
  }

  return (
    <div className="relative flex min-h-screen w-full flex-col overflow-hidden bg-void-indigo lg:flex-row">
      {/* ── 1. Full-bleed background with digital education imagery ──────── */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 bg-void-indigo"
        style={{
          backgroundImage: "url('/images/login-background.png')",
          backgroundPosition: "left center",
          backgroundSize: "cover",
          backgroundRepeat: "no-repeat",
        }}
      >
        {/* Soft contrast gradient on left side to ensure high readability */}
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(90deg, rgba(7, 11, 22, 0.88) 0%, rgba(7, 11, 22, 0.55) 45%, rgba(7, 11, 22, 0.15) 100%)",
          }}
        />

        {/* Ambient radial glows */}
        <div
          className="absolute inset-0"
          style={{
            background: [
              "radial-gradient(750px 500px at 10% 20%, color-mix(in srgb, var(--color-primary-cobalt) 40%, transparent), transparent 70%)",
              "radial-gradient(650px 450px at 45% 85%, color-mix(in srgb, var(--color-tutor-cyan) 25%, transparent), transparent 70%)",
            ].join(", "),
          }}
        />
      </div>

      {/* ── 2. Elegant Curved Seam / Frontier (SVG) ─────────────────────────
          Creates the smooth organic S-curve boundary between dark hero side
          and the luminous card side, featuring glowing cyan rim light.
      ──────────────────────────────────────────────────────────────────────── */}
      <svg
        className="pointer-events-none absolute inset-0 z-10 hidden h-full w-full lg:block"
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <filter id="seamGlow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="8" result="blur" />
            <feComposite in="SourceGraphic" in2="blur" operator="over" />
          </filter>

          <linearGradient id="rimGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.9" />
            <stop offset="25%" stopColor="#ffffff" stopOpacity="0.95" />
            <stop offset="65%" stopColor="#06b6d4" stopOpacity="0.85" />
            <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.9" />
          </linearGradient>

          <linearGradient id="panelBackdrop" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#eaf1fb" stopOpacity="0.96" />
            <stop offset="20%" stopColor="#f1f5fa" stopOpacity="0.98" />
            <stop offset="100%" stopColor="#f8fafc" stopOpacity="1" />
          </linearGradient>
        </defs>

        <path
          d="M 530 0 C 450 350, 400 750, 550 1000 L 1000 1000 L 1000 0 Z"
          fill="url(#panelBackdrop)"
        />

        <path
          d="M 530 0 C 450 350, 400 750, 550 1000"
          fill="none"
          stroke="#06b6d4"
          strokeWidth="14"
          opacity="0.35"
          filter="url(#seamGlow)"
        />

        <path
          d="M 530 0 C 450 350, 400 750, 550 1000"
          fill="none"
          stroke="url(#rimGradient)"
          strokeWidth="2.5"
        />
      </svg>

      {/* ── 3. Left Brand Panel ──────────────────────────────────────────── */}
      <aside className="relative z-20 hidden min-h-screen w-[46%] flex-col justify-between px-10 py-10 xl:px-16 xl:py-14 lg:flex">
        {/* Brand header */}
        <div className="flex items-center gap-4">
          <img
            src="/images/logo-icon-dark.jpg"
            alt="Logo Pedagogical AI"
            className="h-18 w-18 shrink-0 rounded-2xl border border-border-void bg-void-surface object-contain shadow-lg xl:h-20 xl:w-20"
          />
          <div>
            <span className="block text-2xl font-extrabold tracking-tight text-text-inverted leading-tight xl:text-3xl">
              Pedagogical AI Assistant
            </span>
            <span className="mt-0.5 block text-xs font-semibold tracking-wider text-text-inverted-muted uppercase xl:text-sm">
              Former · Accompagner · Évaluer
            </span>
            <div
              className="mt-2 h-0.5 w-24 rounded-full"
              style={{ background: "var(--color-tutor-cyan)" }}
            />
          </div>
        </div>

        {/* Hero Pitch */}
        <div className="my-auto py-8">
          <h1 className="text-4xl font-extrabold leading-tight tracking-tight text-text-inverted xl:text-6xl">
            Ensemble pour une
            <br />
            <span
              className="text-transparent bg-clip-text"
              style={{
                backgroundImage:
                  "linear-gradient(90deg, var(--color-tutor-cyan), var(--color-tutor-cyan-bright))",
              }}
            >
              formation d'excellence
            </span>
          </h1>

          <p className="mt-5 max-w-lg text-base leading-relaxed text-text-inverted-muted xl:text-lg">
            Une plateforme intelligente pour concevoir, organiser et suivre vos parcours de
            formation avec l'aide de l'IA.
          </p>

          {/* 2×2 Feature tiles */}
          <div className="mt-8 grid max-w-lg grid-cols-2 gap-4 xl:mt-10">
            {FEATURES.map(({ icon: Icon, label }) => (
              <div
                key={label}
                className="flex items-center gap-3.5 rounded-2xl border border-border-void bg-void-surface/85 px-4 py-3.5 shadow-xs backdrop-blur-sm"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-cobalt border border-primary-cobalt/60">
                  <Icon className="h-5 w-5 text-white" aria-hidden="true" />
                </span>
                <span className="text-xs font-medium text-text-inverted leading-snug xl:text-sm">
                  {label}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom space lets the 3D graduation cap and neural brain breathe */}
        <div className="h-28" aria-hidden="true" />
      </aside>

      {/* ── 4. Right Side — Floating Login Card (Generous Scale) ──────────── */}
      <main className="relative z-20 flex min-h-screen w-full flex-1 items-center justify-center p-4 sm:p-8 xl:p-12 lg:w-[54%] lg:ml-auto">
        <div
          className="relative w-full max-w-170 xl:max-w-180 rounded-4xl xl:rounded-[36px] border border-border/80 bg-surface p-8 sm:p-12 xl:p-14"
          style={{
            boxShadow:
              "0 25px 70px -15px rgba(15, 23, 42, 0.16), 0 0 0 1px rgba(255, 255, 255, 0.8) inset",
          }}
        >
          {/* Top row: Language selector */}
          <div className="flex justify-end">
            <button
              type="button"
              className="flex items-center gap-2 rounded-full border border-border bg-surface px-4 py-1.5 text-sm font-medium text-text-secondary shadow-2xs hover:bg-surface-secondary transition-colors"
            >
              <Globe className="h-4 w-4 text-text-muted" aria-hidden="true" />
              <span>Français</span>
              <ChevronDown className="h-3.5 w-3.5 text-text-muted" aria-hidden="true" />
            </button>
          </div>

          {/* Big logo icon */}
          <div className="mt-2 flex justify-center">
            <img
              src="/images/logo-icon.jpg"
              alt="Pedagogical AI Copilot"
              className="h-28 w-28 xl:h-32 xl:w-32 object-contain"
            />
          </div>

          {/* Heading */}
          <div className="mt-4 text-center">
            <h2 className="text-3xl font-extrabold tracking-tight text-text-primary xl:text-4xl">
              Pedagogical AI Assistant
            </h2>
            <p className="mt-2 text-sm text-text-secondary xl:text-base">
              Connectez-vous à votre espace
            </p>
          </div>

          {/* Form */}
          <form
            onSubmit={handleSubmit(onSubmit)}
            noValidate
            className="mt-8 space-y-4 xl:space-y-5"
          >
            {/* Error banner */}
            {errors.root && (
              <p className="rounded-2xl border border-status-red-border bg-status-red-light px-4 py-3 text-sm text-status-red-fg">
                {errors.root.message}
              </p>
            )}

            {/* Username — 68px tall input with 24px icon */}
            <div className="relative">
              <User
                aria-hidden="true"
                className="pointer-events-none absolute left-5 top-1/2 h-6 w-6 -translate-y-1/2 text-text-secondary"
              />
              <input
                id="username"
                type="text"
                autoComplete="username"
                placeholder="Adresse e-mail ou identifiant"
                {...register("username")}
                className="h-16 w-full xl:h-17 rounded-2xl border border-border/90 bg-surface-secondary/70 pl-14 pr-5 text-base text-text-primary outline-none transition-all placeholder:text-base placeholder:text-text-muted focus:border-primary-cobalt focus:bg-surface focus:ring-2 focus:ring-primary-cobalt/20"
              />
              {errors.username && (
                <p className="mt-1.5 pl-2 text-xs text-status-red-fg">{errors.username.message}</p>
              )}
            </div>

            {/* Password — 68px tall input with 24px icon + toggle */}
            <div className="relative">
              <Lock
                aria-hidden="true"
                className="pointer-events-none absolute left-5 top-1/2 h-6 w-6 -translate-y-1/2 text-text-secondary"
              />
              <input
                id="password"
                type={passwordVisible ? "text" : "password"}
                autoComplete="current-password"
                placeholder="Mot de passe"
                {...register("password")}
                className="h-16 w-full xl:h-17 rounded-2xl border border-border/90 bg-surface-secondary/70 pl-14 pr-14 text-base text-text-primary outline-none transition-all placeholder:text-base placeholder:text-text-muted focus:border-primary-cobalt focus:bg-surface focus:ring-2 focus:ring-primary-cobalt/20"
              />
              <button
                type="button"
                onClick={() => setPasswordVisible((v) => !v)}
                title={passwordVisible ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                className="absolute right-4 top-1/2 -translate-y-1/2 rounded-xl p-2 text-text-muted hover:bg-surface-tertiary hover:text-text-primary transition-colors"
              >
                {passwordVisible ? (
                  <EyeOff className="h-6 w-6" aria-hidden="true" />
                ) : (
                  <Eye className="h-6 w-6" aria-hidden="true" />
                )}
              </button>
              {errors.password && (
                <p className="mt-1.5 pl-2 text-xs text-status-red-fg">{errors.password.message}</p>
              )}
            </div>

            {/* Remember me & Forgot password */}
            <div className="flex items-center justify-between pt-1">
              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-text-secondary select-none xl:text-base">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-5 w-5 rounded-md border-border accent-primary-cobalt focus:ring-primary-cobalt"
                />
                <span>Se souvenir de moi</span>
              </label>
              <button
                type="button"
                className="text-sm font-semibold text-primary-cobalt hover:underline xl:text-base"
              >
                Mot de passe oublié ?
              </button>
            </div>

            {/* CTA — Se connecter (tall, bold) */}
            <button
              type="submit"
              disabled={isSubmitting || loginMutation.isPending}
              className="mt-2 flex h-16 w-full xl:h-17 items-center justify-center gap-2.5 rounded-2xl bg-primary-cobalt text-base xl:text-lg font-bold text-white shadow-md transition-all hover:bg-primary-cobalt-hover hover:shadow-xl disabled:cursor-not-allowed disabled:opacity-60"
            >
              <LogIn className="h-5 w-5" aria-hidden="true" />
              <span>{isSubmitting || loginMutation.isPending ? "Connexion…" : "Se connecter"}</span>
            </button>

            {/* Divider — 'ou' */}
            <div className="relative my-4 flex items-center justify-center">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-border" />
              </div>
              <span className="relative bg-surface px-4 text-sm text-text-muted">ou</span>
            </div>

            {/* Microsoft button */}
            <button
              type="button"
              onClick={() =>
                setError("root", {
                  message:
                    "L'authentification SSO Microsoft est désactivée en mode local (LAN). Utilisez vos identifiants du centre.",
                })
              }
              className="flex h-15 w-full xl:h-16 items-center justify-center gap-3 rounded-2xl border border-border bg-white text-sm font-semibold text-text-primary shadow-2xs hover:bg-surface-secondary transition-colors xl:text-base"
            >
              <div className="grid grid-cols-2 gap-0.5" aria-hidden="true">
                <div className="h-2.5 w-2.5 bg-[#f25022]" />
                <div className="h-2.5 w-2.5 bg-[#7fba00]" />
                <div className="h-2.5 w-2.5 bg-[#00a4ef]" />
                <div className="h-2.5 w-2.5 bg-[#ffb900]" />
              </div>
              <span>Connexion avec Microsoft</span>
            </button>
          </form>

          {/* Footer contact link */}
          <p className="mt-8 text-center text-sm text-text-muted xl:text-base">
            Vous n'avez pas de compte ?{" "}
            <span className="cursor-pointer font-semibold text-primary-cobalt hover:underline">
              Contacter l'administrateur
            </span>
          </p>
        </div>
      </main>
    </div>
  );
}
