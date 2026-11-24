import { useMemo } from "react";
import { useForm } from "react-hook-form";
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
  plannedHours: 0,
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
  "h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary outline-none transition-shadow focus:border-transparent focus:ring-2 focus:ring-primary-cobalt";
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
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: subjectKeys.all });
      navigate("/formateur/subjects");
    },
  });

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<SubjectCreateInput>({
    resolver: zodResolver(subjectCreateInputSchema),
    defaultValues: EMPTY_VALUES,
    values: formValues,
  });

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
      <section className="rounded-lg border border-border bg-surface p-8 text-sm text-text-secondary shadow-sm">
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
      <section className="rounded-lg border border-status-red-border bg-status-red-light p-8 shadow-sm">
        <h1 className="text-2xl font-semibold tracking-tight text-status-red-fg">
          Erreur de chargement
        </h1>
        <p className="mt-2 text-sm text-status-red-fg">{message}</p>
        <button
          type="button"
          onClick={() => subjectQuery.refetch()}
          className="mt-4 h-9 rounded-md border border-status-red-border bg-white px-4 text-sm font-medium text-status-red transition-colors hover:bg-status-red-light"
        >
          Réessayer
        </button>
      </section>
    );
  }

  return (
    <div className="max-w-2xl">
      <nav
        aria-label="Fil d’Ariane"
        className="mb-3 flex items-center gap-2 text-xs text-text-muted"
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
      <h1 className="text-2xl font-semibold tracking-tight text-text-primary">
        {isEdit ? "Modifier la matière" : "Nouvelle matière"}
      </h1>
      <p className="mt-1 text-sm text-text-secondary">
        {isEdit
          ? "Mettez à jour les informations de la matière."
          : "Définissez le code, le public cible et la durée prévue de la matière."}
      </p>

      <form onSubmit={handleSubmit(onSubmit)} noValidate className="mt-8 space-y-5">
        {errors.root ? (
          <p className="rounded-md border border-status-red-border bg-status-red-light px-3 py-2 text-sm text-status-red-fg">
            {errors.root.message}
          </p>
        ) : null}

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <div>
            <label htmlFor="code" className="mb-1 block text-xs font-medium text-text-primary">
              Code
            </label>
            <input
              id="code"
              type="text"
              {...register("code")}
              className={`${inputClasses} font-mono uppercase`}
            />
            <p className="mt-1 text-xs text-text-muted">
              Les lettres sont converties en majuscules automatiquement.
            </p>
            {errors.code ? <p className={errorTextClasses}>{errors.code.message}</p> : null}
          </div>

          <div>
            <label
              htmlFor="plannedHours"
              className="mb-1 block text-xs font-medium text-text-primary"
            >
              Durée prévue (heures)
            </label>
            <input
              id="plannedHours"
              type="number"
              min={1}
              max={999}
              step={1}
              {...register("plannedHours", { valueAsNumber: true })}
              className={inputClasses}
            />
            <p className="mt-1 text-xs text-text-muted">
              Durée prévisionnelle saisie par le Formateur — distincte du total officiel extrait du
              PDM.
            </p>
            {errors.plannedHours ? (
              <p className={errorTextClasses}>{errors.plannedHours.message}</p>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <div>
            <label htmlFor="name" className="mb-1 block text-xs font-medium text-text-primary">
              Nom
            </label>
            <input id="name" type="text" {...register("name")} className={inputClasses} />
            {errors.name ? <p className={errorTextClasses}>{errors.name.message}</p> : null}
          </div>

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
              Renseignez le numéro officiel (ex. 17) pour cibler uniquement ce module lors de
              l'extraction ; laissez vide pour extraire tout le programme.
            </p>
            {errors.moduleNumber ? (
              <p className={errorTextClasses}>{errors.moduleNumber.message}</p>
            ) : null}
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

        <div>
          <label htmlFor="description" className="mb-1 block text-xs font-medium text-text-primary">
            Description <span className="font-normal text-text-muted">(optionnelle)</span>
          </label>
          <textarea
            id="description"
            rows={3}
            {...register("description")}
            className={`${inputClasses} h-auto py-2`}
          />
          {errors.description ? (
            <p className={errorTextClasses}>{errors.description.message}</p>
          ) : null}
        </div>

        <div className="flex items-center gap-3 pt-2">
          <button
            type="submit"
            disabled={isSubmitting || saveMutation.isPending}
            className="h-9 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isEdit ? "Enregistrer les modifications" : "Créer la matière"}
          </button>
          <button
            type="button"
            onClick={() => navigate("/formateur/subjects")}
            className="h-9 rounded-md border border-border bg-white px-4 text-sm font-medium text-text-primary transition-colors hover:bg-surface-secondary"
          >
            Annuler
          </button>
        </div>
      </form>
    </div>
  );
}
