import { useMemo } from "react";
import { ArrowLeft, ArrowRight, BookOpen, Layers, ShieldCheck, Users } from "lucide-react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, Link } from "react-router-dom";
import { subjectCreateInputSchema, type SubjectCreateInput } from "@ipa/contracts";
import { ApiError } from "../../api/api-client";
import { createSubject, fetchSubject, updateSubject } from "./subject-api";
import { subjectKeys } from "./subject-keys";

const EMPTY_VALUES: SubjectCreateInput = {
  code: "",
  name: "",
  moduleNumber: "",
  description: "",
  targetAudience: "",
  plannedHours: 40,
};

const FIELD_NAMES = [
  "code",
  "name",
  "moduleNumber",
  "description",
  "targetAudience",
  "plannedHours",
] as const;
type FormFieldName = (typeof FIELD_NAMES)[number];

function isFormFieldName(value: string): value is FormFieldName {
  return FIELD_NAMES.some((name) => name === value);
}

const inputClasses =
  "h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary placeholder:text-text-muted outline-none transition-shadow focus:border-transparent focus:ring-2 focus:ring-primary-cobalt";
const errorTextClasses = "mt-1 text-xs text-status-red-fg";

export function SubjectFormPage() {
  const params = useParams<{ subjectId?: string }>();
  const subjectId = params.subjectId;
  const isEdit = subjectId !== undefined;
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const subjectQuery = useQuery({
    queryKey: subjectKeys.detail(subjectId ?? ""),
    queryFn: () => fetchSubject(subjectId ?? ""),
    enabled: isEdit,
  });

  const subjectData = isEdit ? subjectQuery.data : undefined;
  const formValues = useMemo<SubjectCreateInput>(
    () =>
      subjectData
        ? {
            code: subjectData.code,
            name: subjectData.name,
            moduleNumber: subjectData.moduleNumber ?? "",
            description: subjectData.description ?? "",
            targetAudience: subjectData.targetAudience,
            plannedHours: subjectData.plannedHours,
          }
        : EMPTY_VALUES,
    [subjectData],
  );

  const saveMutation = useMutation({
    mutationFn: (values: SubjectCreateInput) =>
      isEdit && subjectId ? updateSubject(subjectId, values) : createSubject(values),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: subjectKeys.all });
      void navigate("/formateur/subjects");
    },
  });

  const {
    control,
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<SubjectCreateInput>({
    resolver: zodResolver(subjectCreateInputSchema),
    defaultValues: EMPTY_VALUES,
    values: formValues,
  });

  const watched = useWatch({ control });
  const previewCode = (watched.code ?? "").trim().toUpperCase() || "CODE-MATIÈRE";
  const previewName = (watched.name ?? "").trim() || "Nom de la matière";
  const previewModule = (watched.moduleNumber ?? "").trim();
  const previewAudience = (watched.targetAudience ?? "").trim() || "Public cible non renseigné";
  const previewHours =
    typeof watched.plannedHours === "number" && Number.isFinite(watched.plannedHours)
      ? watched.plannedHours
      : null;

  async function onSubmit(values: SubjectCreateInput): Promise<void> {
    try {
      await saveMutation.mutateAsync(values);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === "VALIDATION_FAILED") {
          for (const detail of error.details) {
            if (detail.field === "body") {
              setError("root", { message: detail.message });
              continue;
            }
            if (isFormFieldName(detail.field)) {
              setError(detail.field, { message: detail.message });
              continue;
            }
            setError("root", { message: detail.message });
          }
        } else {
          setError("root", { message: error.message });
        }
      } else {
        setError("root", { message: "Enregistrement impossible. Réessayez." });
      }
    }
  }

  if (isEdit && subjectQuery.isPending) {
    return (
      <section className="rounded-lg border border-border bg-surface p-8 text-sm text-text-secondary shadow-xs">
        Chargement de la matière…
      </section>
    );
  }

  if (isEdit && subjectQuery.error) {
    const message =
      subjectQuery.error instanceof ApiError
        ? subjectQuery.error.message
        : "Impossible de charger la matière. Réessayez.";
    return (
      <section
        role="alert"
        className="rounded-lg border border-status-red-border bg-status-red-light p-8 shadow-xs"
      >
        <h1 className="text-2xl font-semibold tracking-tight text-status-red-fg">
          Erreur de chargement
        </h1>
        <p className="mt-2 text-sm text-status-red-fg">{message}</p>
        <button
          type="button"
          onClick={() => {
            void subjectQuery.refetch();
          }}
          className="mt-4 h-9 rounded-md border border-status-red-border bg-surface px-4 text-sm font-medium text-status-red-fg transition-colors hover:bg-surface-secondary"
        >
          Réessayer
        </button>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <nav
        aria-label="Fil d’Ariane"
        className="flex flex-wrap items-center gap-2 text-xs text-text-muted"
      >
        <Link to="/formateur/dashboard" className="transition-colors hover:text-text-secondary">
          Accueil
        </Link>
        <span aria-hidden="true">›</span>
        <Link to="/formateur/subjects" className="transition-colors hover:text-text-secondary">
          Matières
        </Link>
        <span aria-hidden="true">›</span>
        <span className="text-text-secondary">
          {isEdit ? "Modifier la matière" : "Nouvelle matière"}
        </span>
      </nav>

      {/* Structured Full-Width Workspace Header matching Curriculum Studio */}
      <header className="flex flex-col gap-4 border-b border-border pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <Link
            to="/formateur/subjects"
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-secondary"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Matières</span>
          </Link>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-text-primary">
              {isEdit
                ? `Modifier la matière${subjectData ? ` — ${subjectData.code}` : ""}`
                : "Nouvelle matière"}
            </h1>
            <p className="mt-1 text-sm text-text-secondary">
              {isEdit
                ? "Mettez à jour l'identification, la portée d'extraction et le public cible de cette matière."
                : "Configurez l'identification et la portée d'extraction avant d'importer les documents officiels dans le Studio Curriculum."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isEdit && subjectId ? (
            <Link
              to={`/formateur/subjects/${subjectId}/curriculum`}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-primary-cobalt-border bg-primary-cobalt-light px-3.5 text-xs font-medium text-primary-cobalt transition-colors hover:bg-primary-cobalt hover:text-white"
            >
              <span>Ouvrir le Studio Curriculum</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          ) : (
            <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
              Création · Étape préalable au Studio
            </span>
          )}
        </div>
      </header>

      {/* 12-Column Curriculum-Studio Workspace Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-5 lg:col-span-8">
          {errors.root ? (
            <div
              role="alert"
              className="rounded-md border border-status-red-border bg-status-red-light px-4 py-3 text-sm text-status-red-fg"
            >
              {errors.root.message}
            </div>
          ) : null}

          {/* Section 1: Identification */}
          <section
            aria-label="Identification de la matière"
            className="rounded-lg border border-border bg-surface p-6 shadow-xs space-y-5"
          >
            <div className="flex items-start gap-3 border-b border-border pb-3.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary-cobalt-light text-primary-cobalt">
                <BookOpen className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-base font-semibold tracking-tight text-text-primary">
                  1. Identification de la matière
                </h2>
                <p className="mt-0.5 text-xs text-text-secondary">
                  Nommez la matière telle qu'elle apparaîtra dans le Studio Curriculum et vos
                  préparations de séances.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <div>
                <label htmlFor="code" className="mb-1 block text-xs font-medium text-text-primary">
                  Code
                </label>
                <input
                  id="code"
                  type="text"
                  placeholder="Ex. : MAIN-INFO"
                  {...register("code")}
                  className={`${inputClasses} font-mono uppercase`}
                />
                <p className="mt-1 text-xs text-text-muted">
                  Identifiant unique converti en majuscules automatiquement.
                </p>
                {errors.code ? <p className={errorTextClasses}>{errors.code.message}</p> : null}
              </div>

              <div>
                <label htmlFor="name" className="mb-1 block text-xs font-medium text-text-primary">
                  Nom
                </label>
                <input
                  id="name"
                  type="text"
                  placeholder="Ex. : Maintenance informatique"
                  {...register("name")}
                  className={inputClasses}
                />
                {errors.name ? <p className={errorTextClasses}>{errors.name.message}</p> : null}
              </div>
            </div>

            <div>
              <label
                htmlFor="description"
                className="mb-1 block text-xs font-medium text-text-primary"
              >
                Description <span className="font-normal text-text-muted">(optionnelle)</span>
              </label>
              <textarea
                id="description"
                rows={3}
                placeholder="Ex. : Diagnostic matériel, assemblage et maintenance préventive des postes de travail."
                {...register("description")}
                className={`${inputClasses} h-auto py-2`}
              />
              {errors.description ? (
                <p className={errorTextClasses}>{errors.description.message}</p>
              ) : null}
            </div>
          </section>

          {/* Section 2: Portée d'extraction & Durée */}
          <section
            aria-label="Portée d'extraction officielle et durée prévisionnelle"
            className="rounded-lg border border-border bg-surface p-6 shadow-xs space-y-5"
          >
            <div className="flex items-start gap-3 border-b border-border pb-3.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary-cobalt-light text-primary-cobalt">
                <Layers className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-base font-semibold tracking-tight text-text-primary">
                  2. Portée d'extraction et durée prévisionnelle
                </h2>
                <p className="mt-0.5 text-xs text-text-secondary">
                  Définissez si l'extraction cible un module officiel précis ou l'intégralité du
                  programme déposé.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <div>
                <label
                  htmlFor="moduleNumber"
                  className="mb-1 block text-xs font-medium text-text-primary"
                >
                  Numéro du module <span className="font-normal text-text-muted">(optionnel)</span>
                </label>
                <input
                  id="moduleNumber"
                  type="text"
                  placeholder="Ex. : 17 ou M01"
                  {...register("moduleNumber")}
                  className={`${inputClasses} font-mono`}
                />
                <p className="mt-1 text-xs text-text-muted">
                  Renseignez le numéro officiel (ex. 17) pour isoler ce module lors de l'extraction
                  ; laissez vide pour tout le programme.
                </p>
                {errors.moduleNumber ? (
                  <p className={errorTextClasses}>{errors.moduleNumber.message}</p>
                ) : null}
              </div>

              <div>
                <label
                  htmlFor="plannedHours"
                  className="mb-1 block text-xs font-medium text-text-primary"
                >
                  Durée prévue Formateur (heures)
                </label>
                <input
                  id="plannedHours"
                  type="number"
                  min={1}
                  max={999}
                  step={1}
                  {...register("plannedHours", { valueAsNumber: true })}
                  className={`${inputClasses} tabular-nums`}
                />
                <p className="mt-1 text-xs text-text-muted">
                  Prévision Formateur (1 à 999 h) — distincte du total officiel extrait du Programme
                  d&apos;études (D-15).
                </p>
                {errors.plannedHours ? (
                  <p className={errorTextClasses}>{errors.plannedHours.message}</p>
                ) : null}
              </div>
            </div>

            {isEdit ? (
              <div className="rounded-md border border-status-yellow-border bg-status-yellow-light/60 px-3.5 py-2.5 text-xs text-status-yellow-fg">
                Modifier le <strong>Numéro du module</strong> rend les brouillons d'extraction
                existants obsolètes afin d'imposer une nouvelle extraction cohérente. Les versions
                officielles déjà approuvées restent immuables.
              </div>
            ) : null}
          </section>

          {/* Section 3: Public cible */}
          <section
            aria-label="Section public cible"
            className="rounded-lg border border-border bg-surface p-6 shadow-xs space-y-4"
          >
            <div className="flex items-start gap-3 border-b border-border pb-3.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary-cobalt-light text-primary-cobalt">
                <Users className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-base font-semibold tracking-tight text-text-primary">
                  3. Public cible
                </h2>
                <p className="mt-0.5 text-xs text-text-secondary">
                  Précisez la filière et le niveau des apprenants concernés par cette formation.
                </p>
              </div>
            </div>

            <div>
              <label
                htmlFor="targetAudience"
                className="mb-1 block text-xs font-medium text-text-primary"
              >
                Public cible
              </label>
              <input
                id="targetAudience"
                type="text"
                placeholder="Ex. : Apprentis Maintenance informatique (BTP)"
                {...register("targetAudience")}
                className={inputClasses}
              />
              <p className="mt-1 text-xs text-text-muted">
                Exemple : apprentis Maintenance informatique, niveau débutant.
              </p>
              {errors.targetAudience ? (
                <p className={errorTextClasses}>{errors.targetAudience.message}</p>
              ) : null}
            </div>
          </section>

          {/* Footer Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-4 shadow-xs">
            <p className="text-xs text-text-muted">
              {isEdit
                ? "Les modifications sont journalisées dans l'historique d'audit."
                : "Après création, ouvrez le Studio Curriculum pour déposer le Programme d'études, le Guide Pédagogique et le Guide d'Évaluation."}
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  void navigate("/formateur/subjects");
                }}
                className="h-9 rounded-md border border-border bg-surface px-4 text-sm font-medium text-text-primary transition-colors hover:bg-surface-secondary"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={isSubmitting || saveMutation.isPending}
                className="h-9 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSubmitting || saveMutation.isPending
                  ? "Enregistrement…"
                  : isEdit
                    ? "Enregistrer les modifications"
                    : "Créer la matière"}
              </button>
            </div>
          </div>
        </form>

        {/* Right Rail (4 cols): Live Preview + Governance Rules + Journey A Steps */}
        <aside className="space-y-4 lg:col-span-4">
          <section
            aria-label="Aperçu dans le Studio Curriculum"
            className="rounded-lg border border-border bg-surface p-5 shadow-xs space-y-3"
          >
            <h2 className="text-sm font-semibold text-text-primary">
              Aperçu dans le Studio Curriculum
            </h2>
            <div className="rounded-md border border-border bg-surface-secondary/40 p-3.5 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-semibold text-text-primary">
                  {previewCode}
                </span>
                {previewModule ? (
                  <span className="inline-flex items-center rounded-sm border border-primary-cobalt-border bg-primary-cobalt-light px-1.5 py-0.5 font-mono text-[11px] font-medium text-primary-cobalt">
                    Module N° {previewModule}
                  </span>
                ) : (
                  <span className="inline-flex items-center rounded-sm border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px] text-text-muted">
                    Programme complet
                  </span>
                )}
              </div>
              <p className="text-sm font-semibold text-text-primary">{previewName}</p>
              <dl className="space-y-1 border-t border-border-light pt-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-text-muted">Public cible</dt>
                  <dd className="truncate text-right text-text-secondary">{previewAudience}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-text-muted">Prévision Formateur</dt>
                  <dd className="font-mono font-semibold text-text-primary tabular-nums">
                    {previewHours !== null ? `${previewHours} h` : "—"}
                  </dd>
                </div>
              </dl>
            </div>
          </section>

          <section
            aria-label="Règles de traçabilité officielle"
            className="rounded-lg border border-border bg-surface p-5 shadow-xs space-y-3"
          >
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-text-primary">Traçabilité & règle D-15</h2>
            </div>
            <ul className="space-y-2 text-xs leading-relaxed text-text-secondary">
              <li>
                <strong className="text-text-primary">Durée prévisionnelle :</strong> la durée
                saisie ici reste une prévision Formateur et n'est jamais copiée comme total officiel
                du programme.
              </li>
              <li>
                <strong className="text-text-primary">Ciblage de module :</strong> si un numéro de
                module est indiqué, l'extraction ignore les autres modules du PDF officiel.
              </li>
            </ul>
          </section>

          <section
            aria-label="Parcours de préparation"
            className="rounded-lg border border-border bg-surface-secondary/50 p-5 space-y-3"
          >
            <h2 className="text-sm font-semibold text-text-primary">Parcours de préparation</h2>
            <ol className="space-y-2 text-xs text-text-secondary">
              <li className="flex items-center gap-2.5 font-medium text-primary-cobalt">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary-cobalt text-[11px] font-semibold text-white">
                  1
                </span>
                <span>Configurer la matière</span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-[11px] font-semibold text-text-muted">
                  2
                </span>
                <span>Déposer Programme d&apos;études, Guide Pédagogique &amp; Guide d&apos;Évaluation</span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-[11px] font-semibold text-text-muted">
                  3
                </span>
                <span>Réviser, corriger et approuver le référentiel</span>
              </li>
            </ol>
          </section>
        </aside>
      </div>
    </div>
  );
}
