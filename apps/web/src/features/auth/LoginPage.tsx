import { useState } from "react";
import { Eye, EyeOff, GraduationCap, Lock, User } from "lucide-react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useNavigate } from "react-router-dom";
import type { LoginRequest } from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import { loginRequestSchema, useLogin } from "./use-session";

const BRAND = {
  name: "IPA · Assistant Pédagogique",
  title: "Assistant Pédagogique Intelligent",
  tagline: "Former · Accompagner · Évaluer",
  description:
    "Préparez vos cours, générez vos séances et suivez vos apprenants — une plateforme locale au service de la formation professionnelle.",
  note: "Déploiement local · Accès réservé aux comptes créés par l'établissement",
  footer: "© 2026 IPA · Assistant Pédagogique Intelligent — Plateforme locale de l'établissement",
};

const inputClasses =
  "h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary outline-none transition-shadow placeholder:text-text-muted focus:border-transparent focus:ring-2 focus:ring-primary-cobalt";

export function LoginPage() {
  const navigate = useNavigate();
  const loginMutation = useLogin();
  const [passwordVisible, setPasswordVisible] = useState(false);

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
    <div className="flex min-h-screen">
      {/* Brand panel — dark void-indigo per the approved visual direction, with
          soft cobalt/cyan glow accents (color-mix on the theme variables). */}
      <aside className="relative hidden w-[440px] flex-col justify-between overflow-hidden bg-void-indigo p-10 lg:flex">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(420px 300px at 80% 0%, color-mix(in srgb, var(--color-tutor-cyan) 14%, transparent), transparent 65%), radial-gradient(420px 320px at 0% 100%, color-mix(in srgb, var(--color-primary-cobalt) 45%, transparent), transparent 60%)",
          }}
        />
        <GraduationCap
          aria-hidden="true"
          className="pointer-events-none absolute -right-12 top-28 h-64 w-64 text-text-inverted opacity-5"
        />
        <div className="relative flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-md bg-primary-cobalt text-text-inverted">
            <GraduationCap className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="text-sm font-semibold text-text-inverted">{BRAND.name}</span>
        </div>
        <div className="relative">
          <h1 className="text-3xl font-semibold tracking-tight text-text-inverted">
            {BRAND.title}
          </h1>
          <p className="mt-3 text-sm text-text-inverted-muted">{BRAND.tagline}</p>
          <p className="mt-6 max-w-sm text-sm leading-relaxed text-text-inverted-muted">
            {BRAND.description}
          </p>
        </div>
        <p className="relative text-xs text-text-inverted-muted">{BRAND.note}</p>
      </aside>

      {/* Login form — single form, no role tabs: the role comes from server session claims */}
      <main className="flex flex-1 items-center justify-center bg-background p-6">
        <div className="w-full max-w-sm">
          <h2 className="text-2xl font-semibold tracking-tight text-text-primary">Connexion</h2>
          <p className="mt-1 text-sm text-text-secondary">Accédez à votre espace Formateur.</p>

          <form onSubmit={handleSubmit(onSubmit)} noValidate className="mt-8 space-y-5">
            {errors.root ? (
              <p className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-sm text-status-red-fg">
                {errors.root.message}
              </p>
            ) : null}

            <div>
              <label
                htmlFor="username"
                className="mb-1 block text-xs font-medium text-text-primary"
              >
                Identifiant
              </label>
              <div className="relative">
                <User
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
                />
                <input
                  id="username"
                  type="text"
                  autoComplete="username"
                  placeholder="Votre identifiant"
                  {...register("username")}
                  className={`${inputClasses} pl-9`}
                />
              </div>
              {errors.username ? (
                <p className="mt-1 text-xs text-status-red-fg">{errors.username.message}</p>
              ) : null}
            </div>

            <div>
              <label
                htmlFor="password"
                className="mb-1 block text-xs font-medium text-text-primary"
              >
                Mot de passe
              </label>
              <div className="relative">
                <Lock
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
                />
                <input
                  id="password"
                  type={passwordVisible ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="••••••••"
                  {...register("password")}
                  className={`${inputClasses} pl-9 pr-9`}
                />
                <button
                  type="button"
                  onClick={() => setPasswordVisible((visible) => !visible)}
                  title={passwordVisible ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                  aria-label={
                    passwordVisible ? "Masquer le mot de passe" : "Afficher le mot de passe"
                  }
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-sm p-1.5 text-text-muted transition-colors hover:bg-surface-secondary hover:text-text-primary"
                >
                  {passwordVisible ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              {errors.password ? (
                <p className="mt-1 text-xs text-status-red-fg">{errors.password.message}</p>
              ) : null}
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="h-9 w-full rounded-md bg-primary-cobalt text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting ? "Connexion en cours…" : "Se connecter"}
            </button>
          </form>
          <p className="mt-10 text-center text-xs text-text-muted">{BRAND.footer}</p>
        </div>
      </main>
    </div>
  );
}
