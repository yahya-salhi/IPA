import { useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  FileUp,
  FolderTree,
  Hash,
  Layers,
  Plus,
  ShieldCheck,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { ApiError } from "../../api/api-client";
import { fetchSubjects } from "../subjects/subject-api";
import { subjectKeys } from "../subjects/subject-keys";

type StudioStep = "importer" | "analyser" | "reviser" | "approuver";
type CurriculumTab = "informations" | "competences" | "seances" | "ressources";

/** AI-draft visual grammar states (context/07 §6): draft → edited → accepted. */
type AiDraftState = "draft" | "edited" | "accepted";

interface SourceDoc {
  id: string;
  type: "pdm" | "guide_pedagogique" | "guide_evaluation";
  label: string;
  description: string;
  filename?: string;
  size?: string;
  hash?: string;
  pageCount?: number;
}

interface SequenceItem {
  id: string;
  code: string;
  title: string;
  hours: number;
  objectives: string[];
  competencyCode: string;
  pdmReference: string;
  aiState?: AiDraftState;
  seancesCount: number;
  formateurNote?: string;
}

function isAiPending(sequence: SequenceItem): boolean {
  return sequence.aiState === "draft" || sequence.aiState === "edited";
}

function aiTagLabel(sequence: SequenceItem): string {
  return sequence.aiState === "edited"
    ? "[Proposition IA — Modifiée]"
    : "[Proposition IA — À valider]";
}

function AiDraftTag({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center rounded-sm border border-synthesis-purple-border bg-synthesis-purple-light px-2 py-0.5 font-mono text-xs text-synthesis-purple-dark">
      {label}
    </span>
  );
}

interface ModuleItem {
  id: string;
  code: string;
  title: string;
  hours: number;
  pdmReference: string;
  description: string;
  sequences: SequenceItem[];
}

const DEFAULT_SOURCES: SourceDoc[] = [
  {
    id: "doc-pdm",
    type: "pdm",
    label: "Programme d'Études / PDM",
    description:
      "Plan de Développement du Module officiel — structure modulaire, volumes horaires et compétences cibles.",
    filename: "PDM_Maintenance_Informatique_2026.pdf",
    size: "2.4 Mo",
    hash: "sha256-e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    pageCount: 38,
  },
  {
    id: "doc-gp",
    type: "guide_pedagogique",
    label: "Guide Pédagogique",
    description:
      "Recommandations méthodologiques, démarches didactiques, équipements requis et articulation des séances.",
    filename: "Guide_Pedagogique_Maintenance_Informatique.docx",
    size: "1.1 Mo",
    hash: "sha256-4b227777d4dd1fc61c6f884f48641d02b4d121d3fd328cb08b5531fcacdabf8a",
    pageCount: 52,
  },
  {
    id: "doc-ge",
    type: "guide_evaluation",
    label: "Guide d'Évaluation",
    description:
      "Critères d'évaluation certificative, grilles d'observation formative, épreuves pratiques et barèmes.",
    filename: "Guide_Evaluation_Criteres_MI.xlsx",
    size: "640 Ko",
    hash: "sha256-ef2d127de37b942baad06145e54b0c619a1f22327b2ebbcfbec78f5564afe39d",
    pageCount: 8,
  },
];

const INITIAL_MODULES: ModuleItem[] = [
  {
    id: "mod-01",
    code: "M01",
    title: "Architecture matérielle & composants PC",
    hours: 60,
    pdmReference: "PDM §3.1 — p. 14-22",
    description:
      "Identification, caractéristiques techniques, connectique et compatibilité des composants internes et périphériques.",
    sequences: [
      {
        id: "seq-01",
        code: "S01",
        title: "Identification des cartes mères, processeurs et chipsets",
        hours: 20,
        pdmReference: "PDM p. 15",
        competencyCode: "COMP-MI-01.1",
        seancesCount: 5,
        objectives: [
          "Reconnaître les formats de cartes mères (ATX, micro-ATX, mini-ITX)",
          "Identifier les sockets CPU et les compatibilités thermiques/électriques",
          "Distinguer les bus de communication et lignes PCIe",
        ],
      },
      {
        id: "seq-02",
        code: "S02",
        title: "Mémoires vives, stockage de masse et bus de données",
        hours: 20,
        pdmReference: "PDM p. 18",
        competencyCode: "COMP-MI-01.2",
        seancesCount: 5,
        objectives: [
          "Distinguer les technologies DDR4, DDR5 et architectures multicanaux",
          "Comparer les interfaces SATA III, NVMe M.2 et débits effectifs",
          "Paramétrer un contrôleur de stockage dans l'interface UEFI",
        ],
      },
      {
        id: "seq-03",
        code: "S03",
        title: "Alimentation électrique, refroidissement et protection ESD",
        hours: 20,
        pdmReference: "PDM p. 21",
        competencyCode: "COMP-MI-01.3",
        seancesCount: 4,
        aiState: "draft",
        objectives: [
          "Dimensionner un bloc d'alimentation selon la charge crête du système",
          "Appliquer les consignes de sécurité électrostatique (ESD) en atelier",
          "Installer un système de dissipation thermique à air ou liquide",
        ],
      },
    ],
  },
  {
    id: "mod-02",
    code: "M02",
    title: "Diagnostic, dépannage & maintenance préventive",
    hours: 80,
    pdmReference: "PDM §3.2 — p. 23-31",
    description:
      "Méthodologie d'investigation séquentielle, outils de test matériel/logiciel, maintenance curative et hygiène d'atelier.",
    sequences: [
      {
        id: "seq-04",
        code: "S04",
        title: "Investigation méthodique des pannes matérielles au démarrage (POST)",
        hours: 25,
        pdmReference: "PDM p. 24",
        competencyCode: "COMP-MI-02.1",
        seancesCount: 6,
        objectives: [
          "Interpréter les codes bips de la carte mère et afficheurs 7 segments",
          "Isoler un composant défaillant par méthode dichotomique",
          "Diagnostiquer les instabilités d'alimentation et pannes thermiques",
        ],
      },
      {
        id: "seq-05",
        code: "S05",
        title: "Outils de diagnostic logiciel, benchmarks et intégrité de stockage",
        hours: 30,
        pdmReference: "PDM p. 27",
        competencyCode: "COMP-MI-02.2",
        seancesCount: 7,
        objectives: [
          "Créer et exécuter une clé de démarrage de diagnostic (MemTest86, live Linux)",
          "Analyser l'état de santé S.M.A.R.T. d'un disque ou SSD",
          "Consigner un rapport d'intervention technique conforme",
        ],
      },
      {
        id: "seq-06",
        code: "S06",
        title: "Maintenance préventive, dépoussiérage et sauvegarde pré-intervention",
        hours: 25,
        pdmReference: "PDM p. 30",
        competencyCode: "COMP-MI-02.3",
        seancesCount: 5,
        aiState: "draft",
        objectives: [
          "Établir un plan de maintenance préventive pour parc informatique",
          "Réaliser un clonage d'image système pré-dépannage",
          "Nettoyer et reconditionner les surfaces thermiques",
        ],
      },
    ],
  },
  {
    id: "mod-03",
    code: "M03",
    title: "Réseaux locaux, câblage et interconnexion",
    hours: 60,
    pdmReference: "PDM §3.3 — p. 32-38",
    description:
      "Topologies Ethernet, sertissage de câbles cuivre RJ45, configuration d'adressage IPv4 et validation de connectivité.",
    sequences: [
      {
        id: "seq-07",
        code: "S07",
        title: "Câblage structuré, normes EIA/TIA 568 et confection de cordons RJ45",
        hours: 20,
        pdmReference: "PDM p. 33",
        competencyCode: "COMP-MI-03.1",
        seancesCount: 5,
        objectives: [
          "Appliquer le code couleur EIA/TIA 568B pour câble à paires torsadées",
          "Sertir et certifier un cordon RJ45 à l'aide d'un testeur de continuité",
          "Raccorder une prise murale RJ45 et un panneau de brassage",
        ],
      },
      {
        id: "seq-08",
        code: "S08",
        title: "Configuration d'interface réseau, adressage IPv4 et passerelle",
        hours: 20,
        pdmReference: "PDM p. 35",
        competencyCode: "COMP-MI-03.2",
        seancesCount: 5,
        objectives: [
          "Calculer un masque de sous-réseau et une plage d'adresses d'hôtes",
          "Configurer une adresse IP fixe et un serveur DNS sous Windows et Linux",
          "Diagnostiquer la résolution de nom et la passerelle par défaut",
        ],
      },
      {
        id: "seq-09",
        code: "S09",
        title: "Diagnostic de connectivité locale et utilitaires réseau",
        hours: 20,
        pdmReference: "PDM p. 37",
        competencyCode: "COMP-MI-03.3",
        seancesCount: 4,
        objectives: [
          "Utiliser les commandes ping, tracert/traceroute, netstat, arp",
          "Analyser une négociation de liaison sur commutateur manageable",
          "Rédiger une fiche d'incident réseau de niveau 1",
        ],
      },
    ],
  },
];

export function CurriculumStudioPage() {
  const { subjectId } = useParams();

  const subjectsQuery = useQuery({
    queryKey: subjectKeys.list(),
    queryFn: () => fetchSubjects(),
  });

  const subjects = subjectsQuery.data ?? [];
  const activeSubject = subjects.find((s) => s.id === subjectId) ?? subjects[0];

  const [currentStep, setCurrentStep] = useState<StudioStep>("reviser");
  // Static transcription of the mockup's source list for now — the setter
  // returns with the functional upload work (ticket 04 remaining criteria).
  const [sources] = useState<SourceDoc[]>(DEFAULT_SOURCES);
  const [modules, setModules] = useState<ModuleItem[]>(INITIAL_MODULES);
  const [selectedModuleId, setSelectedModuleId] = useState<string>("mod-01");
  const [selectedSequenceId, setSelectedSequenceId] = useState<string>("seq-01");
  const [activeCurriculumTab, setActiveCurriculumTab] = useState<CurriculumTab>("informations");
  const [isApproved, setIsApproved] = useState<boolean>(false);
  const [approvedTimestamp, setApprovedTimestamp] = useState<string | null>(null);
  const amendmentInputRef = useRef<HTMLInputElement>(null);

  // Calculate hour totals for deterministic reconciliation (spec4 §2.1 & §4.1)
  const totalAllocatedHours = modules.reduce((sum, m) => sum + m.hours, 0);
  const subjectPlannedHours = activeSubject?.plannedHours ?? 200;
  const hourDelta = totalAllocatedHours - subjectPlannedHours;
  const allSequences = modules.flatMap((mod) => mod.sequences);
  const sequenceCount = allSequences.length;
  const seancesCount = allSequences.reduce((sum, seq) => sum + seq.seancesCount, 0);
  const competencyCodeCount = new Set(allSequences.map((seq) => seq.competencyCode).filter(Boolean))
    .size;
  const untraceableCount = allSequences.filter(
    (seq) => !seq.competencyCode || !seq.pdmReference,
  ).length;
  const pendingAiCount = allSequences.filter(isAiPending).length;
  const uploadedCount = sources.filter((doc) => doc.filename).length;
  const canApprove =
    uploadedCount === sources.length &&
    hourDelta === 0 &&
    untraceableCount === 0 &&
    pendingAiCount === 0;

  // Pre-approval audit grid — computed from the current state, never static rows
  const auditItems: Array<{ pass: boolean; text: string }> = [
    {
      pass: uploadedCount === sources.length,
      text: `${uploadedCount}/${sources.length} documents sources officiels enregistrés et certifiés par empreinte SHA-256`,
    },
    {
      pass: hourDelta === 0,
      text:
        hourDelta === 0
          ? `Concordance horaire déterministe validée (${totalAllocatedHours} h réparties = ${subjectPlannedHours} h prévues)`
          : `Concordance horaire à résoudre : ${totalAllocatedHours} h réparties pour ${subjectPlannedHours} h prévues (écart de ${hourDelta > 0 ? `+${hourDelta}` : hourDelta} h)`,
    },
    {
      pass: untraceableCount === 0,
      text:
        untraceableCount === 0
          ? "Traçabilité intégrale des compétences cibles vers les paragraphes du PDM"
          : `${untraceableCount} séquence(s) sans code de compétence ou référence source vérifiable`,
    },
    {
      pass: pendingAiCount === 0,
      text:
        pendingAiCount === 0
          ? "Propositions d'extraction examinées et avenants Formateur enregistrés"
          : `${pendingAiCount} proposition(s) IA restent à valider par le Formateur`,
    },
  ];

  const fallbackModule = INITIAL_MODULES[0];
  if (!fallbackModule) {
    throw new Error("CurriculumStudioPage requires an initial module");
  }

  const fallbackSequence = fallbackModule.sequences[0];
  if (!fallbackSequence) {
    throw new Error("The initial curriculum module requires an initial sequence");
  }

  const selectedModule = modules.find((m) => m.id === selectedModuleId) ?? fallbackModule;
  const selectedSequence =
    selectedModule.sequences.find((s) => s.id === selectedSequenceId) ??
    selectedModule.sequences[0] ??
    fallbackSequence;

  function handleApprove() {
    setIsApproved(true);
    setApprovedTimestamp(
      new Date().toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" }),
    );
  }

  function handleAcceptProposal(sequenceId: string) {
    setModules((prev) =>
      prev.map((mod) => ({
        ...mod,
        sequences: mod.sequences.map((seq) =>
          seq.id === sequenceId ? { ...seq, aiState: "accepted" as const } : seq,
        ),
      })),
    );
  }

  // Saving an amendment never clears the AI-draft grammar on its own (context/07 §6):
  // a retouch on a pending proposal marks it « Modifiée », an empty blur changes nothing.
  function handleSaveAmendment(sequenceId: string, rawValue: string) {
    const note = rawValue.trim();
    setModules((prev) =>
      prev.map((mod) => ({
        ...mod,
        sequences: mod.sequences.map((seq) => {
          if (seq.id !== sequenceId || (seq.formateurNote ?? "") === note) {
            return seq;
          }
          const next: SequenceItem = { ...seq, formateurNote: note || undefined };
          if (note && (seq.aiState === "draft" || seq.aiState === "edited")) {
            next.aiState = "edited";
          }
          return next;
        }),
      })),
    );
  }

  if (subjectsQuery.isPending) {
    return (
      <section className="rounded-lg border border-border bg-surface p-8 text-sm text-text-secondary shadow-sm">
        Chargement des matières…
      </section>
    );
  }

  if (subjectsQuery.error) {
    const message =
      subjectsQuery.error instanceof ApiError
        ? subjectsQuery.error.message
        : "Impossible de charger les matières. Réessayez.";

    return (
      <section className="rounded-lg border border-status-red-border bg-status-red-light p-8 shadow-sm">
        <h1 className="text-2xl font-semibold tracking-tight text-status-red-fg">
          Erreur de chargement
        </h1>
        <p className="mt-2 text-sm text-status-red-fg">{message}</p>
        <button
          type="button"
          onClick={() => subjectsQuery.refetch()}
          className="mt-4 h-9 rounded-md border border-status-red-border bg-white px-4 text-sm font-medium text-status-red transition-colors hover:bg-status-red-light"
        >
          Réessayer
        </button>
      </section>
    );
  }

  // Fallback state if no subjects exist yet in the database
  if (subjects.length === 0) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-text-primary">
            Curriculum Studio
          </h1>
          <p className="mt-1 text-sm text-text-secondary">
            Importez le programme officiel (PDM, Guides), inspectez la proposition d'extraction et
            approuvez le référentiel de formation.
          </p>
        </div>

        <div className="rounded-lg border border-border bg-surface p-12 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface-secondary text-text-muted">
            <FolderTree className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-lg font-semibold tracking-tight text-text-primary">
            Aucune matière active
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-text-secondary">
            Le Curriculum Studio s'exécute dans le contexte d'une matière officielle. Créez d'abord
            une matière pour y déposer son PDM et ses guides pédagogiques.
          </p>
          <div className="mt-6">
            <Link
              to="/formateur/subjects/new"
              className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Créer une matière
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const stepsList: Array<{ id: StudioStep; label: string; number: number; desc: string }> = [
    { id: "importer", number: 1, label: "Importer", desc: "Sources PDM & Guides" },
    { id: "analyser", number: 2, label: "Analyser", desc: "Extraction & intégrité" },
    { id: "reviser", number: 3, label: "Réviser", desc: "Modules, heures & compétences" },
    { id: "approuver", number: 4, label: "Approuver", desc: "Validation de version" },
  ];

  return (
    <div className="space-y-6">
      {/* Page Header with Subject Context */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <nav
            aria-label="Fil d’Ariane"
            className="mb-3 flex items-center gap-2 text-xs text-text-muted"
          >
            <Link to="/formateur/dashboard" className="transition-colors hover:text-text-secondary">
              Accueil
            </Link>
            <span aria-hidden="true">›</span>
            <span className="text-text-secondary">Curriculum Studio</span>
          </nav>
          <div className="flex flex-wrap items-center gap-3">
            <BookOpen className="h-7 w-7 shrink-0 text-primary-cobalt" aria-hidden="true" />
            <h1 className="text-2xl font-semibold tracking-tight text-text-primary">
              Curriculum Studio — {activeSubject?.name}
            </h1>
            {isApproved ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
                <CheckCircle2 className="h-3.5 w-3.5 text-primary-cobalt" aria-hidden="true" />
                Version v1.0 approuvée
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
                Brouillon v1.0 — En cours
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-text-secondary">
            Concevez et validez le programme de votre module en toute confiance.
          </p>
          <p className="mt-2 text-xs text-text-muted">
            Données d'exemple — l'import réel des documents officiels n'est pas encore connecté.
          </p>
        </div>

        {/* Subject Context Selector */}
        {subjects.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-text-muted">Matière :</span>
            <div className="rounded-md border border-border bg-surface px-3 py-1.5 text-sm font-medium text-text-primary shadow-sm">
              <span className="font-mono text-xs text-primary-cobalt">{activeSubject?.code}</span> —{" "}
              {activeSubject?.name}
            </div>
          </div>
        )}
      </div>

      {/* 4-Step Wizard Stepper (Transcribed from mockup) */}
      <section
        aria-label="Étapes du Studio Curriculum"
        className="rounded-lg border border-border bg-surface p-4 shadow-sm"
      >
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
          {stepsList.map((step, index) => {
            const isCurrent = currentStep === step.id;
            const isPassed = stepsList.findIndex((s) => s.id === currentStep) > index || isApproved;

            return (
              <div key={step.id} className="flex min-w-0 items-center">
                {index > 0 && (
                  <span
                    aria-hidden="true"
                    className={`mr-2 hidden h-px flex-1 border-t sm:block ${
                      isPassed ? "border-primary-cobalt-border" : "border-border"
                    }`}
                  />
                )}
                <button
                  type="button"
                  onClick={() => setCurrentStep(step.id)}
                  aria-current={isCurrent ? "step" : undefined}
                  className={`flex min-w-0 flex-1 items-center gap-2 rounded-md p-2 text-left transition-colors ${
                    isCurrent ? "bg-primary-cobalt-light" : "hover:bg-surface-secondary"
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                      isCurrent
                        ? "bg-primary-cobalt text-white shadow-sm"
                        : isPassed
                          ? "bg-primary-cobalt-light text-primary-cobalt border border-primary-cobalt-border"
                          : "bg-surface-secondary border border-border text-text-muted"
                    }`}
                  >
                    {isPassed ? <Check className="h-4 w-4" aria-hidden="true" /> : step.number}
                  </span>
                  <span className="min-w-0">
                    <span
                      className={`block truncate text-sm font-medium ${
                        isCurrent ? "text-primary-cobalt" : "text-text-primary"
                      }`}
                    >
                      {step.number}. {step.label}
                    </span>
                    <span className="block truncate text-xs text-text-muted">{step.desc}</span>
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* STEP 1: IMPORTER (Official Sources) */}
      {currentStep === "importer" && (
        <div className="space-y-6">
          <div className="rounded-lg border border-border bg-surface p-6 shadow-sm">
            <h2 className="text-lg font-semibold tracking-tight text-text-primary">
              1. Dépôt des documents sources officiels
            </h2>
            <p className="mt-1 text-sm text-text-secondary">
              Les trois documents du référentiel sont enregistrés, hachés (SHA-256) et conservés
              hors racine web. Aucune page scannée ou illisible n'est ignorée silencieusement.
            </p>

            <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
              {sources.map((doc) => (
                <div
                  key={doc.id}
                  className="flex flex-col justify-between rounded-lg border border-border bg-background p-5"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="flex h-10 w-10 items-center justify-center rounded-md bg-primary-cobalt-light text-primary-cobalt">
                        {doc.type === "pdm" ? (
                          <FileText className="h-5 w-5" aria-hidden="true" />
                        ) : doc.type === "guide_pedagogique" ? (
                          <BookOpen className="h-5 w-5" aria-hidden="true" />
                        ) : (
                          <FileSpreadsheet className="h-5 w-5" aria-hidden="true" />
                        )}
                      </span>
                      <span className="inline-flex items-center rounded-full border border-border bg-surface px-2 py-0.5 text-xs font-medium text-text-secondary">
                        {doc.filename ? "Déposé" : "Requis"}
                      </span>
                    </div>

                    <h3 className="mt-4 text-sm font-semibold text-text-primary">{doc.label}</h3>
                    <p className="mt-1 text-xs text-text-secondary">{doc.description}</p>

                    {doc.filename ? (
                      <div className="mt-4 rounded-md border border-border bg-surface p-3 text-xs">
                        <p className="font-medium text-text-primary truncate">{doc.filename}</p>
                        <p className="text-text-muted mt-0.5">
                          {doc.size} · {doc.pageCount} pages analysées
                        </p>
                        <p className="text-text-muted mt-1 font-mono text-xs truncate">
                          {doc.hash}
                        </p>
                      </div>
                    ) : (
                      <div className="mt-4 rounded-md border border-dashed border-border bg-surface p-6 text-center text-xs text-text-muted">
                        Glissez le fichier ici (.pdf, .docx, .xlsx max 25 Mo)
                      </div>
                    )}
                  </div>

                  <div className="mt-5">
                    <button
                      type="button"
                      className="inline-flex w-full h-9 items-center justify-center gap-2 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
                    >
                      <FileUp className="h-3.5 w-3.5 text-text-muted" aria-hidden="true" />
                      {doc.filename ? "Remplacer le document" : "Sélectionner un fichier"}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-6 flex items-center justify-between border-t border-border pt-4">
              <span className="text-xs text-text-muted">
                {uploadedCount}/{sources.length} documents requis déposés · Traçabilité garantie par
                hash cryptographique
              </span>
              <button
                type="button"
                onClick={() => setCurrentStep("analyser")}
                disabled={uploadedCount !== sources.length}
                className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                Lancer l'analyse d'extraction
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STEP 2: ANALYSER (Extraction Proposal & Integrity) */}
      {currentStep === "analyser" && (
        <div className="space-y-6">
          <div className="rounded-lg border border-border bg-surface p-6 shadow-sm">
            <h2 className="text-lg font-semibold tracking-tight text-text-primary">
              2. Analyse d'intégrité et proposition d'extraction
            </h2>
            <p className="mt-1 text-sm text-text-secondary">
              Les documents officiels ont été segmentés. L'extraction identifie les modules,
              séquences, séances et correspondances de compétences avec leurs ancres de page.
            </p>

            {/* AI Proposal Banner following Section 6 AI-Draft Visual Grammar */}
            <div className="mt-6 rounded-lg border border-dashed border-synthesis-purple-border bg-synthesis-purple-light/40 p-5">
              <div className="flex items-start justify-between">
                <div>
                  <AiDraftTag label="[Proposition IA — À valider]" />
                  <h3 className="mt-2 text-sm font-semibold text-text-primary">
                    Découpage curriculaire extrait du PDM
                  </h3>
                  <p className="mt-1 text-sm text-text-secondary">
                    L'extraction a repéré {modules.length} modules d'enseignement pour un volume
                    total proposé de {totalAllocatedHours} heures, répartis en {sequenceCount}{" "}
                    séquences pédagogiques et {seancesCount} séances associées. Chaque compétence
                    est directement reliée à son paragraphe officiel.
                  </p>
                </div>
              </div>
            </div>

            {/* Integrity verification table */}
            <div className="mt-6 overflow-hidden rounded-lg border border-border">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-surface-secondary font-medium text-text-secondary">
                  <tr>
                    <th className="px-4 py-3">Source officielle</th>
                    <th className="px-4 py-3">Contrôle d'intégrité</th>
                    <th className="px-4 py-3">Éléments détectés</th>
                    <th className="px-4 py-3">Statut</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-light bg-surface text-text-primary">
                  <tr>
                    <td className="px-4 py-3 font-medium">PDM_Maintenance_Informatique_2026.pdf</td>
                    <td className="px-4 py-3 text-text-secondary">
                      Texte natif · 0 page scannée bloquante
                    </td>
                    <td className="px-4 py-3">
                      {modules.length} modules · {sequenceCount} séquences · {competencyCodeCount}{" "}
                      compétences
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2 py-0.5 text-xs font-medium text-text-secondary">
                        Conforme
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3 font-medium">
                      Guide_Pedagogique_Maintenance_Informatique.docx
                    </td>
                    <td className="px-4 py-3 text-text-secondary">
                      Structure XML valide · Recommandations extraites
                    </td>
                    <td className="px-4 py-3">
                      24 démarches didactiques · Inventaire matériel requis
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2 py-0.5 text-xs font-medium text-text-secondary">
                        Conforme
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3 font-medium">Guide_Evaluation_Criteres_MI.xlsx</td>
                    <td className="px-4 py-3 text-text-secondary">
                      Feuilles de barèmes tabulaires normalisées
                    </td>
                    <td className="px-4 py-3">9 grilles d'évaluation · Critères de réussite</td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2 py-0.5 text-xs font-medium text-text-secondary">
                        Conforme
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="mt-6 flex items-center justify-between border-t border-border pt-4">
              <button
                type="button"
                onClick={() => setCurrentStep("importer")}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-4 text-sm font-medium text-text-primary transition-colors hover:bg-surface-secondary"
              >
                ← Retour aux documents
              </button>
              <button
                type="button"
                onClick={() => setCurrentStep("reviser")}
                className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover"
              >
                Passer à la révision détaillée
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STEP 3: RÉVISER (The Main Working Studio Workspace) */}
      {currentStep === "reviser" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <section className="rounded-lg border border-border bg-surface shadow-sm lg:col-span-3">
            <div className="flex items-center gap-2 border-b border-border px-4 py-3">
              <Layers className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-text-primary">Plan du curriculum</h2>
            </div>
            <div className="p-3">
              <div className="flex items-start gap-2 rounded-md px-2 py-2 text-sm font-medium text-text-primary">
                <BookOpen
                  className="mt-0.5 h-4 w-4 shrink-0 text-primary-cobalt"
                  aria-hidden="true"
                />
                <span>
                  {activeSubject?.name ?? "Maintenance informatique"}
                  <span className="block text-xs font-normal text-text-muted">
                    ({subjectPlannedHours} h prévues)
                  </span>
                </span>
              </div>

              <div className="mt-1 space-y-1">
                {modules.map((mod) => {
                  const isSelected = mod.id === selectedModuleId;
                  return (
                    <div key={mod.id}>
                      <button
                        type="button"
                        aria-current={isSelected ? "true" : undefined}
                        onClick={() => {
                          setSelectedModuleId(mod.id);
                          const firstSequence = mod.sequences[0];
                          if (firstSequence) setSelectedSequenceId(firstSequence.id);
                        }}
                        className={`flex w-full items-start gap-2 rounded-md px-2 py-2 text-left text-sm transition-colors ${
                          isSelected
                            ? "bg-primary-cobalt-light text-primary-cobalt"
                            : "text-text-secondary hover:bg-surface-secondary"
                        }`}
                      >
                        <Layers className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium">
                            {mod.code} : {mod.title}
                          </span>
                          <span className="block text-xs text-text-muted">{mod.hours} h</span>
                        </span>
                      </button>
                      {isSelected && (
                        <div className="ml-4 space-y-1 border-l border-border pl-2">
                          {mod.sequences.map((seq) => {
                            const isSequenceSelected = seq.id === selectedSequenceId;
                            return (
                              <button
                                key={seq.id}
                                type="button"
                                onClick={() => setSelectedSequenceId(seq.id)}
                                className={`flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                                  isAiPending(seq)
                                    ? "border border-dashed border-synthesis-purple-border bg-synthesis-purple-light/40 text-text-primary"
                                    : isSequenceSelected
                                      ? "bg-surface-secondary text-text-primary"
                                      : "text-text-secondary hover:bg-surface-secondary"
                                }`}
                              >
                                <span
                                  className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                                    isAiPending(seq)
                                      ? "bg-synthesis-purple"
                                      : isSequenceSelected
                                        ? "bg-primary-cobalt"
                                        : "bg-slate-grey-border"
                                  }`}
                                />
                                <span className="min-w-0 flex-1">
                                  <span className="block">
                                    {seq.code} · {seq.title}
                                  </span>
                                  <span className="block text-text-muted">{seq.hours} h</span>
                                  {isAiPending(seq) && (
                                    <span className="mt-1 block">
                                      <AiDraftTag label={aiTagLabel(seq)} />
                                    </span>
                                  )}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <button
                type="button"
                disabled
                className="mt-3 inline-flex h-9 w-full items-center justify-center gap-2 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-muted disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Ajouter un module
              </button>
            </div>
          </section>

          <section className="overflow-hidden rounded-lg border border-border bg-surface shadow-sm lg:col-span-6">
            <div
              role="tablist"
              aria-label="Sections du module"
              className="grid grid-cols-2 border-b border-border sm:grid-cols-4"
            >
              {(
                [
                  ["informations", "Informations", FileCheck2],
                  ["competences", "Compétences", CheckCircle2],
                  ["seances", "Séances", Clock],
                  ["ressources", "Ressources", FileText],
                ] as const
              ).map(([tab, label, Icon]) => (
                <button
                  key={tab}
                  type="button"
                  id={`tab-${tab}`}
                  role="tab"
                  aria-selected={activeCurriculumTab === tab}
                  aria-controls="module-detail-panel"
                  onClick={() => setActiveCurriculumTab(tab)}
                  className={`flex items-center justify-center gap-2 border-b-2 px-2 py-3 text-xs font-medium transition-colors sm:text-sm ${
                    activeCurriculumTab === tab
                      ? "border-primary-cobalt text-primary-cobalt"
                      : "border-transparent text-text-secondary hover:bg-surface-secondary"
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>

            <div className="border-b border-border p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-primary-cobalt">
                      {selectedModule.code}
                    </span>
                    <span className="inline-flex items-center rounded-sm border border-border bg-surface-secondary px-2 py-0.5 font-mono text-xs text-text-secondary">
                      {selectedModule.pdmReference}
                    </span>
                  </div>
                  <h2 className="mt-2 text-lg font-semibold tracking-tight text-text-primary">
                    {selectedModule.title}
                  </h2>
                </div>
                <span className="shrink-0 rounded-full bg-primary-cobalt-light px-3 py-1 text-xs font-medium text-primary-cobalt">
                  {selectedModule.hours} heures
                </span>
              </div>
            </div>

            <div
              id="module-detail-panel"
              role="tabpanel"
              aria-labelledby={`tab-${activeCurriculumTab}`}
              className="min-h-64 p-4 sm:p-5"
            >
              {activeCurriculumTab === "informations" && (
                <div className="space-y-5">
                  {isAiPending(selectedSequence) && (
                    <div className="rounded-lg border border-dashed border-synthesis-purple-border bg-synthesis-purple-light/40 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <AiDraftTag label={aiTagLabel(selectedSequence)} />
                        <button
                          type="button"
                          onClick={() => handleAcceptProposal(selectedSequence.id)}
                          className="text-xs font-medium text-primary-cobalt hover:underline"
                        >
                          {selectedSequence.aiState === "edited"
                            ? "Accepter la proposition"
                            : "Accepter sans retouche"}
                        </button>
                      </div>
                      <p className="mt-2 text-xs text-text-secondary">
                        Cette séquence a été proposée à partir des sources affichées. Vérifiez les
                        objectifs et leurs références avant validation.
                      </p>
                    </div>
                  )}

                  <div className="grid gap-5 sm:grid-cols-2">
                    <section>
                      <h3 className="flex items-center gap-2 text-sm font-semibold text-text-primary">
                        <CheckCircle2 className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
                        Objectifs pédagogiques
                      </h3>
                      <ul className="mt-3 space-y-2">
                        {selectedSequence.objectives.map((objective) => (
                          <li
                            key={objective}
                            className="flex items-start gap-2 text-sm text-text-secondary"
                          >
                            <Check
                              className="mt-0.5 h-4 w-4 shrink-0 text-primary-cobalt"
                              aria-hidden="true"
                            />
                            <span>
                              {objective}
                              <span className="mt-1 inline-flex items-center rounded-sm border border-border bg-surface-secondary px-2 py-0.5 font-mono text-xs text-text-secondary">
                                [{selectedSequence.pdmReference}]
                              </span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </section>
                    <section>
                      <h3 className="flex items-center gap-2 text-sm font-semibold text-text-primary">
                        <Hash className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
                        Compétences visées
                      </h3>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <span className="inline-flex items-center rounded-sm border border-border bg-surface-secondary px-2 py-0.5 font-mono text-xs text-text-secondary">
                          {selectedSequence.competencyCode}
                        </span>
                      </div>
                    </section>
                  </div>

                  <section className="border-t border-border-light pt-4">
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-text-primary">
                      <FileText className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
                      Description
                    </h3>
                    <p className="mt-2 text-sm text-text-secondary">{selectedModule.description}</p>
                    <p className="mt-2 font-mono text-xs text-text-muted">
                      Référence de la séquence : {selectedSequence.pdmReference}
                    </p>
                  </section>

                  <section className="border-t border-border-light pt-4">
                    <label
                      htmlFor="formateur-amendment"
                      className="text-sm font-semibold text-text-primary"
                    >
                      Avenant Formateur
                    </label>
                    <p className="mt-1 text-xs text-text-muted">
                      Les ajouts locaux restent distincts du référentiel officiel.
                    </p>
                    <div className="mt-3 flex gap-2">
                      <input
                        key={selectedSequence.id}
                        id="formateur-amendment"
                        ref={amendmentInputRef}
                        type="text"
                        defaultValue={selectedSequence.formateurNote ?? ""}
                        placeholder="Ajouter une adaptation pour ce centre"
                        onBlur={(event) =>
                          handleSaveAmendment(selectedSequence.id, event.target.value)
                        }
                        className="h-9 min-w-0 flex-1 rounded-md border border-border bg-surface px-3 text-sm text-text-primary outline-none focus:border-transparent focus:ring-2 focus:ring-primary-cobalt"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          handleSaveAmendment(
                            selectedSequence.id,
                            amendmentInputRef.current?.value ?? "",
                          )
                        }
                        className="h-9 rounded-md border border-border bg-white px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
                      >
                        Enregistrer
                      </button>
                    </div>
                  </section>
                </div>
              )}

              {activeCurriculumTab === "competences" && (
                <div>
                  <h3 className="text-sm font-semibold text-text-primary">
                    Compétences et traçabilité
                  </h3>
                  <p className="mt-1 text-xs text-text-secondary">
                    Chaque compétence doit rester liée à une référence source vérifiable.
                  </p>
                  <div className="mt-4 rounded-md border border-border bg-surface-secondary p-4">
                    <span className="font-mono text-sm font-medium text-text-primary">
                      {selectedSequence.competencyCode}
                    </span>
                    <p className="mt-2 text-sm text-text-secondary">
                      {selectedSequence.pdmReference}
                    </p>
                    <ul className="mt-3 space-y-2">
                      {selectedSequence.objectives.map((objective) => (
                        <li
                          key={objective}
                          className="flex items-start gap-2 text-sm text-text-secondary"
                        >
                          <Check
                            className="mt-0.5 h-4 w-4 shrink-0 text-primary-cobalt"
                            aria-hidden="true"
                          />
                          <span>
                            {objective}
                            <span className="mt-1 inline-flex items-center rounded-sm border border-border bg-surface-secondary px-2 py-0.5 font-mono text-xs text-text-secondary">
                              [{selectedSequence.pdmReference}]
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              {activeCurriculumTab === "seances" && (
                <div>
                  <h3 className="text-sm font-semibold text-text-primary">
                    Séquences pédagogiques
                  </h3>
                  <div className="mt-3 divide-y divide-border-light">
                    {selectedModule.sequences.map((seq) => (
                      <button
                        key={seq.id}
                        type="button"
                        onClick={() => setSelectedSequenceId(seq.id)}
                        className="flex w-full items-center justify-between gap-3 py-3 text-left hover:bg-surface-secondary"
                      >
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-text-primary">
                            {seq.code} · {seq.title}
                          </span>
                          <span className="mt-1 block font-mono text-xs text-text-muted">
                            {seq.pdmReference}
                          </span>
                        </span>
                        <span className="shrink-0 text-xs font-medium text-text-secondary">
                          {seq.hours} h
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {activeCurriculumTab === "ressources" && (
                <div>
                  <h3 className="text-sm font-semibold text-text-primary">
                    Sources du référentiel
                  </h3>
                  <p className="mt-1 text-xs text-text-secondary">
                    Documents consultés pour le module sélectionné.
                  </p>
                  <div className="mt-3 divide-y divide-border-light">
                    {sources.map((doc) => (
                      <div key={doc.id} className="flex items-start gap-3 py-3">
                        <FileText
                          className="mt-0.5 h-4 w-4 shrink-0 text-primary-cobalt"
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-text-primary">{doc.label}</p>
                          <p className="mt-1 text-xs text-text-muted">
                            {doc.filename ?? doc.description}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>

          <aside className="space-y-4 lg:col-span-3">
            <section className="rounded-lg border border-border bg-surface p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-text-primary">Résumé du programme</h2>
              <dl className="mt-3 space-y-2">
                {[
                  ["Total des heures", `${totalAllocatedHours} h`],
                  ["Modules", String(modules.length)],
                  ["Séquences", String(sequenceCount)],
                  ["Séances estimées", String(seancesCount)],
                ].map(([label, value]) => (
                  <div
                    key={label}
                    className="flex items-center justify-between border-b border-border-light pb-2 last:border-b-0 last:pb-0"
                  >
                    <dt className="text-xs text-text-secondary">{label}</dt>
                    <dd className="text-sm font-semibold text-text-primary">{value}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-surface-secondary">
                <div
                  className="h-full bg-primary-cobalt transition-all"
                  style={{
                    width: `${Math.min(100, (totalAllocatedHours / (subjectPlannedHours || 1)) * 100)}%`,
                  }}
                />
              </div>
              <p className="mt-2 text-xs text-text-muted">
                Volume prévu : {subjectPlannedHours} h · Écart :{" "}
                {hourDelta > 0 ? `+${hourDelta}` : hourDelta} h
              </p>
            </section>

            <section className="rounded-lg border border-border bg-surface p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-text-primary">État du curriculum</h2>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-3 py-1 text-xs font-medium text-text-secondary">
                  {isApproved ? "Validé" : "Brouillon en révision"}
                </span>
                <span className="text-xs text-text-muted">
                  Version : {isApproved ? "1.0" : "brouillon"}
                </span>
              </div>
              <p className="mt-2 text-xs text-text-muted">
                {isApproved && approvedTimestamp
                  ? `Approuvé le ${approvedTimestamp}`
                  : "En attente de validation Formateur"}
              </p>
              <p className="mt-2 text-xs text-text-secondary">
                {sources.length} documents sources enregistrés
              </p>
            </section>

            <section className="rounded-lg border border-border bg-surface p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-text-primary">Actions</h2>
              <div className="mt-3 space-y-2">
                <button
                  type="button"
                  onClick={() => setCurrentStep("approuver")}
                  className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md bg-primary-cobalt px-3 text-xs font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover"
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  Valider le curriculum
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentStep("importer")}
                  className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md border border-border bg-white px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
                >
                  <FileUp className="h-4 w-4 text-text-muted" aria-hidden="true" />
                  Déposer un avenant
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const dataStr =
                      "data:text/json;charset=utf-8," +
                      encodeURIComponent(JSON.stringify(modules, null, 2));
                    const dlAnchor = document.createElement("a");
                    dlAnchor.setAttribute("href", dataStr);
                    dlAnchor.setAttribute(
                      "download",
                      `curriculum_${activeSubject?.code ?? "MI"}_v1.json`,
                    );
                    dlAnchor.click();
                  }}
                  className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md border border-border bg-white px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-secondary"
                >
                  <Download className="h-4 w-4 text-text-muted" aria-hidden="true" />
                  Exporter la synthèse
                </button>
              </div>
            </section>
          </aside>

          <section className="rounded-lg border border-border bg-surface p-4 shadow-sm lg:col-span-12">
            <div className="flex items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-text-primary">
                <Clock className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
                Séances estimées par séquence
              </h2>
              <button
                type="button"
                onClick={() => setActiveCurriculumTab("seances")}
                className="text-xs font-medium text-primary-cobalt hover:underline"
              >
                Voir tout
              </button>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {selectedModule.sequences.slice(0, 3).map((seq, index) => (
                <button
                  key={seq.id}
                  type="button"
                  onClick={() => {
                    setSelectedSequenceId(seq.id);
                    setActiveCurriculumTab("informations");
                  }}
                  className={`flex items-center justify-between gap-3 rounded-md border p-3 text-left transition-colors ${
                    isAiPending(seq)
                      ? "border-dashed border-synthesis-purple-border bg-synthesis-purple-light/40"
                      : "border-border bg-surface hover:bg-surface-secondary"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary-cobalt-light text-xs font-semibold text-primary-cobalt">
                      {index + 1}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium text-text-primary">
                        {seq.code} · {seq.title}
                      </span>
                      <span className="mt-1 block text-xs text-text-muted">
                        {seq.seancesCount} séances estimées
                      </span>
                      {isAiPending(seq) && (
                        <span className="mt-1 block">
                          <AiDraftTag label={aiTagLabel(seq)} />
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs font-medium text-text-secondary">
                    {seq.hours} h
                  </span>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* STEP 4: APPROUVER (Approval & Finalization) */}
      {currentStep === "approuver" && (
        <div className="space-y-6">
          <div className="rounded-lg border border-border bg-surface p-6 shadow-sm">
            <h2 className="text-lg font-semibold tracking-tight text-text-primary">
              4. Approbation et figeage du curriculum
            </h2>
            <p className="mt-1 text-sm text-text-secondary">
              L'approbation formelle fige la version de référence pour les cohortes associées. Seul
              un référentiel approuvé autorise la planification des séances et le déverrouillage
              pour les apprenants (spec4 §2.1).
            </p>

            <div className="mt-6 rounded-lg border border-border bg-background p-5">
              <h3 className="text-sm font-semibold text-text-primary">
                Grille d'audit pré-approbation :
              </h3>
              <ul className="mt-3 space-y-2.5 text-xs text-text-secondary">
                {auditItems.map((item) => (
                  <li key={item.text} className="flex items-start gap-2">
                    {item.pass ? (
                      <CheckCircle2
                        className="mt-0.5 h-4 w-4 shrink-0 text-primary-cobalt"
                        aria-hidden="true"
                      />
                    ) : (
                      <Clock
                        className="mt-0.5 h-4 w-4 shrink-0 text-text-muted"
                        aria-hidden="true"
                      />
                    )}
                    <span>{item.text}</span>
                  </li>
                ))}
              </ul>
            </div>

            {isApproved ? (
              <div className="mt-6 rounded-lg border border-border bg-surface-secondary p-6 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary-cobalt-light text-primary-cobalt">
                  <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
                </div>
                <h3 className="mt-3 text-base font-semibold text-text-primary">
                  Curriculum officiel v1.0 approuvé
                </h3>
                <p className="mt-1 text-xs text-text-muted">
                  Validé avec succès le {approvedTimestamp} par le Formateur responsable.
                </p>
                <div className="mt-6 flex flex-wrap justify-center gap-3">
                  <Link
                    to="/formateur/sessions"
                    className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover"
                  >
                    Ouvrir le Planificateur de Séances
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => setCurrentStep("reviser")}
                    className="inline-flex h-9 items-center gap-2 rounded-md border border-border bg-white px-4 text-sm font-medium text-text-primary hover:bg-surface-secondary"
                  >
                    Consulter le référentiel figé
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-t border-border pt-4">
                  <button
                    type="button"
                    onClick={() => setCurrentStep("reviser")}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-4 text-sm font-medium text-text-primary transition-colors hover:bg-surface-secondary"
                  >
                    ← Revenir à la révision
                  </button>
                  <button
                    type="button"
                    onClick={handleApprove}
                    disabled={!canApprove}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-md bg-primary-cobalt px-6 text-sm font-medium text-white shadow-sm transition-colors hover:bg-primary-cobalt-hover disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                    Approuver formellement le curriculum v1.0
                  </button>
                </div>
                {!canApprove && (
                  <p className="mt-3 text-xs text-text-muted">
                    Résolvez les points restants de la grille d'audit avant l'approbation.
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
