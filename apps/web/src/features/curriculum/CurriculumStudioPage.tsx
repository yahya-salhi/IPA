import { useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bold,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Code,
  Cpu,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  FileUp,
  FolderTree,
  History,
  Image as ImageIcon,
  Italic,
  Layers,
  LayoutGrid,
  Link2,
  List,
  ListOrdered,
  PenLine,
  Play,
  Plus,
  Redo,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Table,
  Underline,
  Undo,
  Video,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ApiError } from "../../api/api-client";
import { fetchSubjects } from "../subjects/subject-api";
import { subjectKeys } from "../subjects/subject-keys";

type StudioStep = "importer" | "analyser" | "reviser" | "approuver";
type CurriculumTab = "edition" | "vue" | "competences" | "seances" | "ressources" | "validation";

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
  /** Formateur-authored working fields (never AI-drafted from birth). */
  method?: string;
  content?: string;
  evaluations?: string;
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
    title: "Architecture ordinateur",
    hours: 60,
    pdmReference: "PDM §3.1 — p. 14-22",
    description:
      "Ce module présente les composants d'un ordinateur, leur rôle et leur fonctionnement, ainsi que les opérations de maintenance courantes.",
    sequences: [
      {
        id: "seq-01",
        code: "S1.1",
        title: "Composants matériels",
        hours: 20,
        pdmReference: "PDM p. 15",
        competencyCode: "C1.1",
        seancesCount: 5,
        method: "demonstration",
        content:
          "1. Formats de cartes mères (ATX, micro-ATX, mini-ITX)\n2. Sockets processeur et chipsets associés\n3. Bus de communication et lignes PCIe",
        objectives: [
          "Comprendre l'architecture globale d'un ordinateur moderne",
          "Reconnaître les formats de cartes mères et liaisons de bus",
          "Identifier les composants matériels internes et périphériques",
        ],
      },
      {
        id: "seq-02",
        code: "S1.2",
        title: "Fonctionnement des composants",
        hours: 20,
        pdmReference: "PDM p. 18",
        competencyCode: "C1.2",
        seancesCount: 5,
        method: "mixte",
        content:
          "1. Le processeur (CPU)\nLe processeur est le cerveau de l'ordinateur. Il exécute les instructions et effectue les calculs : fréquence d'horloge, cœurs physiques et logiques, mémoire cache L1/L2/L3.\n\n2. Mémoires vives et stockage de masse\nTechnologies DDR4/DDR5, interfaces NVMe M.2 et débit PCIe Gen4/Gen5.",
        objectives: [
          "Comprendre le rôle de chaque composant et son interaction système",
          "Identifier les interactions entre processeur, mémoire vive et stockage",
          "Diagnostiquer les dysfonctionnements courants et goulots d'étranglement",
        ],
      },
      {
        id: "seq-03",
        code: "S1.3",
        title: "Maintenance de base",
        hours: 20,
        pdmReference: "PDM p. 21",
        competencyCode: "C1.3",
        seancesCount: 4,
        aiState: "draft",
        method: "travaux_pratiques",
        content:
          "1. Précautions de démontage et décharge électrostatique (ESD)\n2. Remplacement de pâte thermique et nettoyage radiateurs\n3. Diagnostic des tensions d'alimentation par multimètre",
        objectives: [
          "Assurer une maintenance préventive et curative de base",
          "Dimensionner un bloc d'alimentation selon la charge système",
          "Appliquer les consignes de sécurité électrostatique en atelier",
        ],
      },
    ],
  },
  {
    id: "mod-02",
    code: "M02",
    title: "Réseaux informatiques",
    hours: 60,
    pdmReference: "PDM §3.2 — p. 23-31",
    description:
      "Architecture réseau local, câblage structuré, adressage IPv4/IPv6 et diagnostic de connectivité.",
    sequences: [
      {
        id: "seq-04",
        code: "S2.1",
        title: "Câblage structuré et confection RJ45",
        hours: 20,
        pdmReference: "PDM p. 24",
        competencyCode: "C2.1",
        seancesCount: 5,
        objectives: [
          "Appliquer les normes de câblage EIA/TIA 568B",
          "Sertir et certifier des cordons RJ45 au testeur de câble",
        ],
      },
      {
        id: "seq-05",
        code: "S2.2",
        title: "Configuration d'adressage IPv4 et passerelle",
        hours: 20,
        pdmReference: "PDM p. 27",
        competencyCode: "C2.2",
        seancesCount: 5,
        objectives: [
          "Calculer masques de sous-réseaux et plages d'hôtes",
          "Configurer les paramètres TCP/IP fixes et automatiques",
        ],
      },
      {
        id: "seq-06",
        code: "S2.3",
        title: "Diagnostic de connectivité réseau",
        hours: 20,
        pdmReference: "PDM p. 30",
        competencyCode: "C2.3",
        seancesCount: 4,
        objectives: [
          "Utiliser les utilitaires ping, traceroute, netstat, arp",
          "Résoudre les conflits d'adresses et pannes DNS",
        ],
      },
    ],
  },
  {
    id: "mod-03",
    code: "M03",
    title: "Systèmes d'exploitation",
    hours: 60,
    pdmReference: "PDM §3.3 — p. 32-38",
    description:
      "Installation, configuration, gestion des droits utilisateurs et maintenance sous Windows et Linux.",
    sequences: [
      {
        id: "seq-07",
        code: "S3.1",
        title: "Installation et partitionnement disque",
        hours: 30,
        pdmReference: "PDM p. 33",
        competencyCode: "C3.1",
        seancesCount: 7,
        objectives: [
          "Créer des supports d'installation amorçables UEFI/GPT",
          "Déployer des images systèmes et gérer les partitions",
        ],
      },
      {
        id: "seq-08",
        code: "S3.2",
        title: "Gestion des utilisateurs et services",
        hours: 30,
        pdmReference: "PDM p. 36",
        competencyCode: "C3.2",
        seancesCount: 7,
        objectives: [
          "Administrer les comptes et stratégies de sécurité locales",
          "Surveiller les journaux d'événements et planifier des tâches",
        ],
      },
    ],
  },
  {
    id: "mod-04",
    code: "M04",
    title: "Sécurité informatique",
    hours: 60,
    pdmReference: "PDM §3.4 — p. 39-44",
    description:
      "Protection contre les malwares, pare-feu local, sauvegardes redondantes et hygiène informatique.",
    sequences: [
      {
        id: "seq-09",
        code: "S4.1",
        title: "Sécurisation du poste de travail",
        hours: 30,
        pdmReference: "PDM p. 40",
        competencyCode: "C4.1",
        seancesCount: 7,
        objectives: [
          "Configurer les antivirus et filtrage pare-feu",
          "Sensibiliser aux risques d'ingénierie sociale et phishing",
        ],
      },
      {
        id: "seq-10",
        code: "S4.2",
        title: "Stratégies de sauvegarde et restauration",
        hours: 30,
        pdmReference: "PDM p. 42",
        competencyCode: "C4.2",
        seancesCount: 7,
        objectives: [
          "Mettre en œuvre la règle de sauvegarde 3-2-1",
          "Tester des scénarios de reprise après sinistre",
        ],
      },
    ],
  },
  {
    id: "mod-05",
    code: "M05",
    title: "Support utilisateur",
    hours: 60,
    pdmReference: "PDM §3.5 — p. 45-50",
    description:
      "Accueil d'incident, télé-assistance, ticketing et communication avec l'utilisateur.",
    sequences: [
      {
        id: "seq-11",
        code: "S5.1",
        title: "Gestion des tickets d'assistance Helpdesk",
        hours: 30,
        pdmReference: "PDM p. 46",
        competencyCode: "C5.1",
        seancesCount: 7,
        objectives: [
          "Qualifier et catégoriser les demandes d'intervention",
          "Renseigner un outil de gestion d'incidents technique",
        ],
      },
      {
        id: "seq-12",
        code: "S5.2",
        title: "Télémaintenance et relation utilisateur",
        hours: 30,
        pdmReference: "PDM p. 48",
        competencyCode: "C5.2",
        seancesCount: 7,
        objectives: [
          "Prendre la main à distance avec accord de l'utilisateur",
          "Rédiger une fiche de résolution claire et pédagogique",
        ],
      },
    ],
  },
];

export function CurriculumStudioPage() {
  const navigate = useNavigate();
  const { subjectId } = useParams();

  const subjectsQuery = useQuery({
    queryKey: subjectKeys.list(),
    queryFn: () => fetchSubjects(),
  });

  const subjects = subjectsQuery.data ?? [];
  const activeSubject = subjects.find((s) => s.id === subjectId) ?? subjects[0];

  const [currentStep, setCurrentStep] = useState<StudioStep>("reviser");
  const [sources] = useState<SourceDoc[]>(DEFAULT_SOURCES);
  const [modules, setModules] = useState<ModuleItem[]>(INITIAL_MODULES);
  const [selectedModuleId, setSelectedModuleId] = useState<string>("mod-01");
  const [selectedSequenceId, setSelectedSequenceId] = useState<string>("seq-02");
  const [activeCurriculumTab, setActiveCurriculumTab] = useState<CurriculumTab>("edition");
  const [isApproved, setIsApproved] = useState<boolean>(true);
  const [approvedTimestamp, setApprovedTimestamp] = useState<string>("10/11/2026");
  const [draftSaved, setDraftSaved] = useState<boolean>(false);
  const [expandedModules, setExpandedModules] = useState<Record<string, boolean>>({
    "mod-01": true,
    "mod-02": false,
    "mod-03": false,
    "mod-04": false,
    "mod-05": false,
  });

  const amendmentInputRef = useRef<HTMLInputElement>(null);

  // Reconciled hours calculation
  const totalAllocatedHours = modules.reduce((sum, m) => sum + m.hours, 0);
  const subjectPlannedHours = activeSubject?.plannedHours ?? 300;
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

  // Pre-approval audit items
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
          : `Concordance horaire à résoudre : ${totalAllocatedHours} h réparties pour ${subjectPlannedHours} h prévues`,
    },
    {
      pass: untraceableCount === 0,
      text:
        untraceableCount === 0
          ? "Traçabilité intégrale des compétences cibles vers les paragraphes du PDM"
          : `${untraceableCount} séquence(s) sans code de compétence vérifiable`,
    },
    {
      pass: pendingAiCount === 0,
      text:
        pendingAiCount === 0
          ? "Propositions d'extraction examinées et approuvées par le Formateur"
          : `${pendingAiCount} proposition(s) IA restent à valider`,
    },
  ];

  const selectedModule = modules.find((m) => m.id === selectedModuleId) ?? modules[0]!;
  const selectedSequence =
    selectedModule.sequences.find((s) => s.id === selectedSequenceId) ??
    selectedModule.sequences[0]!;
  const moduleSeancesCount = selectedModule.sequences.reduce(
    (sum, seq) => sum + seq.seancesCount,
    0,
  );

  function toggleModule(modId: string) {
    setExpandedModules((prev) => ({
      ...prev,
      [modId]: !prev[modId],
    }));
  }

  function handleApprove() {
    setIsApproved(true);
    setApprovedTimestamp(
      new Date().toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" }),
    );
  }

  function updateSequence(sequenceId: string, patch: Partial<SequenceItem>) {
    setModules((prev) =>
      prev.map((mod) => ({
        ...mod,
        sequences: mod.sequences.map((seq) => (seq.id === sequenceId ? { ...seq, ...patch } : seq)),
      })),
    );
  }

  function handleSaveDraft() {
    setDraftSaved(true);
    window.setTimeout(() => setDraftSaved(false), 2000);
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
      <section className="rounded-lg border border-border bg-surface p-8 text-sm text-text-secondary shadow-xs">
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
      <section className="rounded-lg border border-status-red-border bg-status-red-light p-8 shadow-xs">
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

  const stepsList: Array<{ id: StudioStep; label: string; number: number; desc: string }> = [
    { id: "importer", number: 1, label: "Importer", desc: "les documents" },
    { id: "analyser", number: 2, label: "Analyser", desc: "le programme" },
    { id: "reviser", number: 3, label: "Réviser", desc: "le plan" },
    { id: "approuver", number: 4, label: "Approuver", desc: "le curriculum" },
  ];

  return (
    <div className="space-y-6">
      {/* Subheader Bar (Transcribed from mockup) */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between border-b border-border pb-4">
        <div className="flex items-center gap-3">
          <Link
            to="/formateur/dashboard"
            className="flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-secondary shadow-2xs"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Retour</span>
          </Link>
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary-cobalt text-white shadow-xs">
              <BookOpen className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-text-primary">
                Curriculum Studio — {activeSubject?.name ?? "Maintenance informatique"}
              </h1>
              <p className="text-xs text-text-muted">
                Concevez et validez le programme de votre module en toute confiance
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Official Source Reference Tag */}
          <div className="flex items-center gap-2 rounded-md border border-border bg-surface-secondary px-3 py-1.5 text-xs text-text-secondary">
            <FileText className="h-3.5 w-3.5 text-primary-cobalt" />
            <span className="font-medium text-text-primary">Source officielle : PDM</span>
            <span>•</span>
            <span>Version : 2026</span>
            <span>•</span>
            <span className="font-semibold text-primary-cobalt">300 heures</span>
          </div>

          {/* Status Badge */}
          {isApproved ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-secondary px-3 py-1 text-xs font-medium text-text-secondary">
              <CheckCircle2 className="h-3.5 w-3.5 text-primary-cobalt" />
              Programme validé et prêt pour génération
            </span>
          ) : (
            <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-3 py-1 text-xs font-medium text-text-secondary">
              Brouillon en cours
            </span>
          )}

          {/* History Button */}
          <button
            type="button"
            className="flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-text-secondary hover:bg-surface-secondary shadow-2xs"
          >
            <History className="h-3.5 w-3.5" />
            <span>Historique</span>
          </button>
        </div>
      </div>

      {/* 4-Step Wizard Stepper (Transcribed from mockup) */}
      <section
        aria-label="Étapes du Studio Curriculum"
        className="rounded-lg border border-border bg-surface p-4 shadow-xs"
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
                      isPassed ? "border-primary-cobalt" : "border-border"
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
                        ? "bg-primary-cobalt text-white shadow-xs"
                        : isPassed
                          ? "bg-primary-cobalt-light text-primary-cobalt border border-primary-cobalt-border"
                          : "bg-surface-secondary border border-border text-text-muted"
                    }`}
                  >
                    {isPassed ? <Check className="h-4 w-4" aria-hidden="true" /> : step.number}
                  </span>
                  <span className="min-w-0">
                    <span
                      className={`block truncate text-xs font-semibold ${
                        isCurrent ? "text-primary-cobalt" : "text-text-primary"
                      }`}
                    >
                      {step.number}. {step.label}
                    </span>
                    <span className="block truncate text-[11px] text-text-muted">{step.desc}</span>
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* STEP 1: IMPORTER */}
      {currentStep === "importer" && (
        <div className="rounded-lg border border-border bg-surface p-6 shadow-xs">
          <h2 className="text-base font-bold tracking-tight text-text-primary">
            1. Dépôt des documents sources officiels
          </h2>
          <p className="mt-1 text-xs text-text-secondary">
            Les documents du référentiel sont enregistrés, hachés (SHA-256) et conservés hors racine web.
          </p>

          <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-3">
            {sources.map((doc) => (
              <div
                key={doc.id}
                className="flex flex-col justify-between rounded-lg border border-border bg-surface-secondary/40 p-4"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="flex h-9 w-9 items-center justify-center rounded-md bg-primary-cobalt-light text-primary-cobalt">
                      {doc.type === "pdm" ? (
                        <FileText className="h-4 w-4" />
                      ) : doc.type === "guide_pedagogique" ? (
                        <BookOpen className="h-4 w-4" />
                      ) : (
                        <FileSpreadsheet className="h-4 w-4" />
                      )}
                    </span>
                    <span className="inline-flex items-center rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] font-medium text-text-secondary">
                      {doc.filename ? "Déposé" : "Requis"}
                    </span>
                  </div>

                  <h3 className="mt-3 text-xs font-bold text-text-primary">{doc.label}</h3>
                  <p className="mt-1 text-[11px] text-text-secondary leading-relaxed">{doc.description}</p>

                  {doc.filename && (
                    <div className="mt-3 rounded border border-border bg-surface p-2.5 text-[11px]">
                      <p className="font-medium text-text-primary truncate">{doc.filename}</p>
                      <p className="text-text-muted mt-0.5">
                        {doc.size} · {doc.pageCount} pages analysées
                      </p>
                    </div>
                  )}
                </div>

                <div className="mt-4">
                  <button
                    type="button"
                    className="inline-flex w-full h-8 items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-secondary"
                  >
                    <FileUp className="h-3.5 w-3.5 text-text-muted" />
                    <span>{doc.filename ? "Remplacer le document" : "Sélectionner un fichier"}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-border pt-4">
            <span className="text-xs text-text-muted">
              {uploadedCount}/{sources.length} documents déposés
            </span>
            <button
              type="button"
              onClick={() => setCurrentStep("analyser")}
              className="inline-flex h-9 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-xs font-semibold text-white shadow-xs hover:bg-primary-cobalt-hover"
            >
              Lancer l'analyse d'extraction
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: ANALYSER */}
      {currentStep === "analyser" && (
        <div className="rounded-lg border border-border bg-surface p-6 shadow-xs space-y-5">
          <h2 className="text-base font-bold tracking-tight text-text-primary">
            2. Analyse d'intégrité et proposition d'extraction
          </h2>
          <div className="rounded-lg border border-dashed border-synthesis-purple-border bg-synthesis-purple-light/40 p-4">
            <AiDraftTag label="[Proposition IA — À valider]" />
            <h3 className="mt-2 text-sm font-bold text-text-primary">
              Découpage curriculaire extrait du PDM
            </h3>
            <p className="mt-1 text-xs text-text-secondary leading-relaxed">
              L'extraction a identifié {modules.length} modules d'enseignement pour {totalAllocatedHours} heures,
              répartis en {sequenceCount} séquences et {seancesCount} séances.
            </p>
          </div>
          <div className="flex justify-between border-t border-border pt-4">
            <button
              type="button"
              onClick={() => setCurrentStep("importer")}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-secondary"
            >
              ← Retour aux documents
            </button>
            <button
              type="button"
              onClick={() => setCurrentStep("reviser")}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary-cobalt px-4 text-xs font-semibold text-white shadow-xs hover:bg-primary-cobalt-hover"
            >
              Passer à la révision détaillée
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* STEP 3: RÉVISER (The Centerpiece Workspace from both mockups) */}
      {currentStep === "reviser" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Left Column: Plan du curriculum / Structure du Module (3 cols) */}
            <section className="rounded-lg border border-border bg-surface shadow-xs lg:col-span-3 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between border-b border-border px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Layers className="h-4 w-4 text-primary-cobalt" aria-hidden="true" />
                    <h2 className="text-xs font-bold text-text-primary">Plan du curriculum</h2>
                  </div>
                  <span className="text-[11px] font-medium text-text-muted">300 h</span>
                </div>

                <div className="p-3 space-y-1.5 overflow-y-auto max-h-[580px]">
                  {modules.map((mod) => {
                    const isExpanded = !!expandedModules[mod.id];
                    const isSelected = mod.id === selectedModuleId;

                    return (
                      <div key={mod.id} className="rounded-md border border-border-light bg-surface">
                        {/* Module row */}
                        <div
                          className={`flex items-center justify-between p-2 rounded-t-md transition-colors ${
                            isSelected ? "bg-primary-cobalt-light/60" : "hover:bg-surface-secondary/70"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedModuleId(mod.id);
                              toggleModule(mod.id);
                            }}
                            className="flex flex-1 items-center gap-2 text-left"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5 text-text-muted" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 text-text-muted" />
                            )}
                            <Cpu className="h-4 w-4 text-primary-cobalt" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-semibold text-text-primary">
                                {mod.code} : {mod.title}
                              </p>
                              <p className="text-[10px] text-text-muted">{mod.hours} h</p>
                            </div>
                          </button>
                        </div>

                        {/* Sequences Subtree */}
                        {isExpanded && (
                          <div className="border-t border-border-light bg-surface-secondary/30 p-1.5 space-y-1">
                            {mod.sequences.map((seq) => {
                              const isSeqActive = seq.id === selectedSequenceId;
                              return (
                                <button
                                  key={seq.id}
                                  type="button"
                                  onClick={() => {
                                    setSelectedModuleId(mod.id);
                                    setSelectedSequenceId(seq.id);
                                  }}
                                  className={`flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs transition-colors ${
                                    isSeqActive
                                      ? "bg-primary-cobalt text-white font-medium shadow-2xs"
                                      : "text-text-secondary hover:bg-surface hover:text-text-primary"
                                  }`}
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span
                                      className={`h-2 w-2 rounded-full ${
                                        isSeqActive
                                          ? "bg-white"
                                          : isAiPending(seq)
                                            ? "bg-synthesis-purple"
                                            : "bg-primary-cobalt"
                                      }`}
                                    />
                                    <span className="truncate">{seq.code} : {seq.title}</span>
                                  </div>
                                  <span className={`text-[10px] shrink-0 ml-1 ${isSeqActive ? "text-white/80" : "text-text-muted"}`}>
                                    {seq.hours} h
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
              </div>

              {/* Add Module CTA */}
              <div className="p-3 border-t border-border">
                <button
                  type="button"
                  className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-primary-cobalt text-xs font-semibold text-white shadow-2xs hover:bg-primary-cobalt-hover"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Ajouter un module</span>
                </button>
              </div>
            </section>

            {/* Center Column: Detail Workspace / Editor Tabs (6 cols) */}
            <section className="overflow-hidden rounded-lg border border-border bg-surface shadow-xs lg:col-span-6 flex flex-col justify-between">
              <div>
                {/* Workspace Tabs (from mockup) */}
                <div
                  role="tablist"
                  className="grid grid-cols-3 border-b border-border bg-surface-secondary/40 sm:grid-cols-6 text-xs font-medium"
                >
                  {(
                    [
                      ["edition", "Édition", PenLine],
                      ["vue", "Informations", LayoutGrid],
                      ["competences", "Compétences", CheckCircle2],
                      ["seances", "Séances", Clock],
                      ["ressources", "Ressources", FileText],
                      ["validation", "Validation", ShieldCheck],
                    ] as const
                  ).map(([tab, label, Icon]) => (
                    <button
                      key={tab}
                      type="button"
                      role="tab"
                      aria-selected={activeCurriculumTab === tab}
                      onClick={() => setActiveCurriculumTab(tab as CurriculumTab)}
                      className={`flex items-center justify-center gap-1.5 py-3 border-b-2 text-xs transition-colors ${
                        activeCurriculumTab === tab
                          ? "border-primary-cobalt bg-surface text-primary-cobalt font-semibold"
                          : "border-transparent text-text-secondary hover:bg-surface/80"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span className="truncate">{label}</span>
                    </button>
                  ))}
                </div>

                {/* Tab: Informations (Module Overview from 'Studio de Curriculum...') */}
                {activeCurriculumTab === "vue" && (
                  <div className="p-5 space-y-5">
                    {/* Module Title Banner */}
                    <div className="flex items-center justify-between border-b border-border pb-3.5">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-9 w-9 items-center justify-center rounded-md bg-primary-cobalt text-white">
                          <Cpu className="h-5 w-5" />
                        </span>
                        <div>
                          <h2 className="text-base font-bold text-text-primary">
                            {selectedModule.code} : {selectedModule.title}
                          </h2>
                          <p className="text-[11px] text-text-muted">{selectedModule.pdmReference}</p>
                        </div>
                      </div>
                      <span className="rounded-full bg-primary-cobalt px-3 py-1 text-xs font-semibold text-white">
                        {selectedModule.hours} heures
                      </span>
                    </div>

                    {/* Objectifs & Compétences Row */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Objectifs */}
                      <div className="rounded-md border border-border bg-surface-secondary/20 p-3.5">
                        <h3 className="flex items-center gap-2 text-xs font-bold text-text-primary">
                          <CheckCircle2 className="h-4 w-4 text-primary-cobalt" />
                          Objectifs pédagogiques
                        </h3>
                        <ul className="mt-2.5 space-y-2 text-xs text-text-secondary">
                          <li className="flex items-start gap-2">
                            <Check className="h-3.5 w-3.5 text-primary-cobalt shrink-0 mt-0.5" />
                            <span>Comprendre l'architecture globale d'un ordinateur</span>
                          </li>
                          <li className="flex items-start gap-2">
                            <Check className="h-3.5 w-3.5 text-primary-cobalt shrink-0 mt-0.5" />
                            <span>Identifier les composants matériels internes et bus</span>
                          </li>
                          <li className="flex items-start gap-2">
                            <Check className="h-3.5 w-3.5 text-primary-cobalt shrink-0 mt-0.5" />
                            <span>Assurer une maintenance et un diagnostic de base</span>
                          </li>
                        </ul>
                      </div>

                      {/* Compétences visées */}
                      <div className="rounded-md border border-border bg-surface-secondary/20 p-3.5">
                        <h3 className="flex items-center gap-2 text-xs font-bold text-text-primary">
                          <Sparkles className="h-4 w-4 text-primary-cobalt" />
                          Compétences visées
                        </h3>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <span className="rounded-md border border-primary-cobalt-border bg-primary-cobalt-light px-2.5 py-1 text-xs font-mono font-semibold text-primary-cobalt">
                            C1.1
                          </span>
                          <span className="rounded-md border border-primary-cobalt-border bg-primary-cobalt-light px-2.5 py-1 text-xs font-mono font-semibold text-primary-cobalt">
                            C1.2
                          </span>
                          <span className="rounded-md border border-primary-cobalt-border bg-primary-cobalt-light px-2.5 py-1 text-xs font-mono font-semibold text-primary-cobalt">
                            C1.3
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Description */}
                    <div>
                      <h3 className="text-xs font-bold text-text-primary">Description</h3>
                      <p className="mt-1.5 text-xs text-text-secondary leading-relaxed">
                        {selectedModule.description}
                      </p>
                    </div>

                    {/* Méthodes Pédagogiques */}
                    <div>
                      <h3 className="text-xs font-bold text-text-primary">Méthodes pédagogiques</h3>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <span className="rounded-md border border-border bg-surface px-2.5 py-1 text-xs text-text-secondary">
                          Démonstration
                        </span>
                        <span className="rounded-md border border-border bg-surface px-2.5 py-1 text-xs text-text-secondary">
                          Travaux pratiques
                        </span>
                        <span className="rounded-md border border-border bg-surface px-2.5 py-1 text-xs text-text-secondary">
                          Apprentissage par projet
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Tab: Édition (Sequence Detail Editor from 'Tableau de bord professionnel') */}
                {activeCurriculumTab === "edition" && (
                  <div className="p-5 space-y-4">
                    {/* Sequence Title Row */}
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <Cpu className="h-4 w-4 text-primary-cobalt" />
                          <h2 className="text-sm font-bold text-text-primary">
                            Séquence {selectedSequence.code} : {selectedSequence.title}
                          </h2>
                        </div>
                        <p className="mt-0.5 text-[11px] text-text-muted">
                          [{selectedSequence.pdmReference}] · Compétence {selectedSequence.competencyCode}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        {isAiPending(selectedSequence) ? (
                          <AiDraftTag label={aiTagLabel(selectedSequence)} />
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
                            <Check className="h-3 w-3 text-primary-cobalt" />
                            Validée
                          </span>
                        )}
                        <button
                          type="button"
                          className="flex h-7 items-center gap-1 rounded-md border border-border bg-surface px-2 text-xs font-medium text-text-secondary hover:bg-surface-secondary"
                        >
                          <span>Actions</span>
                          <ChevronDown className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    {/* Objectifs & Durée Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {/* Objectifs */}
                      <div className="md:col-span-2 rounded-md border border-border bg-surface-secondary/20 p-3">
                        <h3 className="flex items-center gap-1.5 text-xs font-bold text-text-primary">
                          <CheckCircle2 className="h-3.5 w-3.5 text-primary-cobalt" />
                          Objectifs d'apprentissage
                        </h3>
                        <ul className="mt-2 space-y-1.5 text-xs text-text-secondary">
                          {selectedSequence.objectives.map((obj) => (
                            <li key={obj} className="flex items-start gap-1.5">
                              <Check className="h-3.5 w-3.5 text-primary-cobalt shrink-0 mt-0.5" />
                              <span>{obj}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Durée Prévue Card */}
                      <div className="rounded-md border border-border bg-surface-secondary/40 p-3 text-center flex flex-col justify-center">
                        <p className="text-[11px] font-medium text-text-muted flex items-center justify-center gap-1">
                          <Clock className="h-3 w-3 text-primary-cobalt" />
                          Durée prévue
                        </p>
                        <p className="mt-1 text-2xl font-bold tracking-tight text-text-primary">
                          {selectedSequence.hours} h
                        </p>
                        <p className="text-[11px] text-text-muted">
                          ({selectedSequence.seancesCount} séances × 120 min)
                        </p>
                      </div>
                    </div>

                    {/* Méthode pédagogique selector */}
                    <div>
                      <label
                        htmlFor="seq-method"
                        className="block text-xs font-bold text-text-primary"
                      >
                        Méthode pédagogique
                      </label>
                      <select
                        id="seq-method"
                        value={selectedSequence.method ?? "mixte"}
                        onChange={(e) => updateSequence(selectedSequence.id, { method: e.target.value })}
                        className="mt-1.5 h-8 w-full rounded-md border border-border bg-surface px-2.5 text-xs text-text-primary outline-none focus:border-primary-cobalt"
                      >
                        <option value="demonstration">Démonstration</option>
                        <option value="travaux_pratiques">Travaux pratiques guidés</option>
                        <option value="projet">Apprentissage par projet</option>
                        <option value="mixte">Démonstration + Pratique guidée</option>
                      </select>
                    </div>

                    {/* Contenu de la séquence & Rich Text Editor */}
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-bold text-text-primary">
                          Contenu de la séquence
                        </label>
                        <span className="text-[10px] text-text-muted">Éditeur enrichi</span>
                      </div>

                      {/* Toolbar */}
                      <div className="rounded-md border border-border bg-surface overflow-hidden">
                        <div className="flex flex-wrap items-center gap-1 border-b border-border bg-surface-secondary/50 px-2 py-1.5 text-text-muted">
                          <button type="button" className="p-1 hover:text-text-primary"><Bold className="h-3.5 w-3.5" /></button>
                          <button type="button" className="p-1 hover:text-text-primary"><Italic className="h-3.5 w-3.5" /></button>
                          <button type="button" className="p-1 hover:text-text-primary"><Underline className="h-3.5 w-3.5" /></button>
                          <span className="h-3 w-px bg-border" />
                          <button type="button" className="p-1 hover:text-text-primary"><List className="h-3.5 w-3.5" /></button>
                          <button type="button" className="p-1 hover:text-text-primary"><ListOrdered className="h-3.5 w-3.5" /></button>
                          <span className="h-3 w-px bg-border" />
                          <button type="button" className="p-1 hover:text-text-primary"><Link2 className="h-3.5 w-3.5" /></button>
                          <button type="button" className="p-1 hover:text-text-primary"><ImageIcon className="h-3.5 w-3.5" /></button>
                          <button type="button" className="p-1 hover:text-text-primary"><Video className="h-3.5 w-3.5" /></button>
                          <button type="button" className="p-1 hover:text-text-primary"><Code className="h-3.5 w-3.5" /></button>
                          <button type="button" className="p-1 hover:text-text-primary"><Table className="h-3.5 w-3.5" /></button>
                          <span className="h-3 w-px bg-border" />
                          <button type="button" className="p-1 hover:text-text-primary"><Undo className="h-3.5 w-3.5" /></button>
                          <button type="button" className="p-1 hover:text-text-primary"><Redo className="h-3.5 w-3.5" /></button>
                        </div>
                        <textarea
                          rows={5}
                          value={selectedSequence.content ?? ""}
                          onChange={(e) => updateSequence(selectedSequence.id, { content: e.target.value })}
                          className="w-full p-3 text-xs text-text-primary leading-relaxed outline-none"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Tab: Compétences */}
                {activeCurriculumTab === "competences" && (
                  <div className="p-5 space-y-4">
                    <h3 className="text-xs font-bold text-text-primary">
                      Compétences & Traçabilité Référentiel
                    </h3>
                    <p className="text-xs text-text-secondary">
                      Chaque compétence est reliée à son paragraphe source officiel dans le PDM.
                    </p>
                    <div className="rounded-md border border-border bg-surface-secondary/30 p-4 space-y-3">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-primary-cobalt">
                          {selectedSequence.competencyCode}
                        </span>
                        <span className="text-xs font-semibold text-text-primary">
                          {selectedSequence.title}
                        </span>
                      </div>
                      <p className="text-xs text-text-muted">{selectedSequence.pdmReference}</p>
                    </div>
                  </div>
                )}

                {/* Tab: Séances */}
                {activeCurriculumTab === "seances" && (
                  <div className="p-5 space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold text-text-primary">
                        Modèles de séances associées ({selectedSequence.seancesCount} prévues)
                      </h3>
                      <button
                        type="button"
                        className="inline-flex h-7 items-center gap-1 rounded bg-primary-cobalt px-2 text-xs font-semibold text-white"
                      >
                        <Plus className="h-3 w-3" />
                        Ajouter
                      </button>
                    </div>
                    <div className="space-y-2">
                      {Array.from({ length: selectedSequence.seancesCount }, (_, i) => (
                        <div
                          key={i}
                          className="flex items-center justify-between rounded-md border border-border bg-surface p-2.5 text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary-cobalt-light text-[10px] font-bold text-primary-cobalt">
                              {i + 1}
                            </span>
                            <span className="font-medium text-text-primary">
                              Séance {selectedSequence.code}.{i + 1}
                            </span>
                          </div>
                          <span className="text-text-muted">2h (120 min)</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Tab: Ressources */}
                {activeCurriculumTab === "ressources" && (
                  <div className="p-5 space-y-3">
                    <h3 className="text-xs font-bold text-text-primary">Ressources associées</h3>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between rounded-md border border-border p-2.5 text-xs">
                        <span className="flex items-center gap-2 font-medium">
                          <FileText className="h-4 w-4 text-primary-cobalt" />
                          Cours : Architecture matérielle.pdf
                        </span>
                        <span className="text-[11px] text-text-muted">2.4 Mo</span>
                      </div>
                      <div className="flex items-center justify-between rounded-md border border-border p-2.5 text-xs">
                        <span className="flex items-center gap-2 font-medium">
                          <Video className="h-4 w-4 text-primary-cobalt" />
                          Vidéo : Le CPU en 5 minutes
                        </span>
                        <span className="text-[11px] text-text-muted">1080p</span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Tab: Validation */}
                {activeCurriculumTab === "validation" && (
                  <div className="p-5 space-y-4">
                    <h3 className="text-xs font-bold text-text-primary">Grille d'audit pré-approbation</h3>
                    <ul className="space-y-2 text-xs text-text-secondary">
                      {auditItems.map((item) => (
                        <li key={item.text} className="flex items-start gap-2">
                          <CheckCircle2 className="h-4 w-4 text-primary-cobalt shrink-0 mt-0.5" />
                          <span>{item.text}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </section>

            {/* Right Column: Résumé & Rail (3 cols) */}
            <aside className="space-y-3 lg:col-span-3">
              {/* Résumé du programme card */}
              <section className="rounded-lg border border-border bg-surface p-4 shadow-xs">
                <h2 className="text-xs font-bold text-text-primary">Résumé du programme</h2>
                <div className="mt-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between border-b border-border-light pb-1.5">
                    <span className="text-text-secondary">Total des heures</span>
                    <span className="font-bold text-text-primary">300 h</span>
                  </div>
                  <div className="flex items-center justify-between border-b border-border-light pb-1.5">
                    <span className="text-text-secondary">Modules</span>
                    <span className="font-semibold text-text-primary">5</span>
                  </div>
                  <div className="flex items-center justify-between border-b border-border-light pb-1.5">
                    <span className="text-text-secondary">Séquences</span>
                    <span className="font-semibold text-text-primary">15</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-text-secondary">Séances estimées</span>
                    <span className="font-semibold text-text-primary">45</span>
                  </div>
                </div>
              </section>

              {/* État du curriculum card */}
              <section className="rounded-lg border border-border bg-surface p-4 shadow-xs">
                <h2 className="text-xs font-bold text-text-primary">État du curriculum</h2>
                <div className="mt-3 flex items-center justify-between">
                  <span className="rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-xs font-semibold text-text-primary">
                    {isApproved ? "Validé" : "Brouillon"}
                  </span>
                  <span className="text-xs text-text-muted">Version : 1.0</span>
                </div>
                <p className="mt-2 text-[11px] text-text-muted">
                  Approuvé le : {approvedTimestamp}
                </p>
              </section>

              {/* Actions card */}
              <section className="rounded-lg border border-border bg-surface p-4 shadow-xs space-y-2">
                <h2 className="text-xs font-bold text-text-primary mb-2">Actions</h2>
                <button
                  type="button"
                  onClick={() => navigate("/formateur/sessions")}
                  className="flex h-8.5 w-full items-center justify-center gap-1.5 rounded-md bg-primary-cobalt text-xs font-semibold text-white shadow-xs hover:bg-primary-cobalt-hover"
                >
                  <span>Générer les séances</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-border bg-surface text-xs font-medium text-text-secondary hover:bg-surface-secondary"
                >
                  <Download className="h-3.5 w-3.5 text-text-muted" />
                  <span>Exporter en PDF</span>
                </button>
                <button
                  type="button"
                  className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-border bg-surface text-xs font-medium text-text-secondary hover:bg-surface-secondary"
                >
                  <History className="h-3.5 w-3.5 text-text-muted" />
                  <span>Voir l'historique</span>
                </button>
              </section>
            </aside>
          </div>

          {/* Bottom Section: Aperçu des séances du module (Transcribed from mockup) */}
          <section className="rounded-lg border border-border bg-surface p-5 shadow-xs">
            <div className="flex items-center justify-between border-b border-border-light pb-3">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-primary-cobalt" />
                <h2 className="text-xs font-bold text-text-primary">
                  Aperçu des séances du module ({selectedModule.title})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => navigate("/formateur/sessions")}
                className="text-xs font-medium text-primary-cobalt hover:underline flex items-center gap-1"
              >
                <span>Voir tout</span>
                <span>→</span>
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-4">
              <div className="rounded-md border border-border bg-surface p-3 text-xs space-y-2 shadow-2xs">
                <div className="flex items-center justify-between">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-cobalt text-white text-[11px] font-bold">
                    1
                  </span>
                  <span className="rounded-full border border-border bg-surface-secondary px-2 py-0.5 text-[10px] font-medium text-text-secondary">
                    Prête
                  </span>
                </div>
                <p className="font-semibold text-text-primary">Séance 1.1</p>
                <p className="text-[11px] text-text-muted">Composants matériels</p>
                <p className="text-[11px] font-medium text-text-secondary">⏱ 2 h</p>
              </div>

              <div className="rounded-md border border-border bg-surface p-3 text-xs space-y-2 shadow-2xs">
                <div className="flex items-center justify-between">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-cobalt text-white text-[11px] font-bold">
                    2
                  </span>
                  <span className="rounded-full border border-border bg-surface-secondary px-2 py-0.5 text-[10px] font-medium text-text-secondary">
                    Prête
                  </span>
                </div>
                <p className="font-semibold text-text-primary">Séance 1.2</p>
                <p className="text-[11px] text-text-muted">Fonctionnement</p>
                <p className="text-[11px] font-medium text-text-secondary">⏱ 2 h</p>
              </div>

              <div className="rounded-md border border-border bg-surface p-3 text-xs space-y-2 shadow-2xs">
                <div className="flex items-center justify-between">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-cobalt text-white text-[11px] font-bold">
                    3
                  </span>
                  <span className="rounded-full border border-border bg-surface-secondary px-2 py-0.5 text-[10px] font-medium text-text-muted">
                    En attente
                  </span>
                </div>
                <p className="font-semibold text-text-primary">Séance 1.3</p>
                <p className="text-[11px] text-text-muted">Maintenance</p>
                <p className="text-[11px] font-medium text-text-secondary">⏱ 2 h</p>
              </div>

              <button
                type="button"
                className="flex flex-col items-center justify-center gap-1 rounded-md border border-dashed border-border bg-surface p-3 text-xs text-text-muted hover:border-primary-cobalt hover:text-primary-cobalt transition-colors"
              >
                <Plus className="h-5 w-5" />
                <span className="font-medium text-xs">Ajouter une séance</span>
              </button>
            </div>
          </section>

          {/* Sticky / Footer Action Bar (from mockup) */}
          <section className="sticky bottom-4 z-10 rounded-lg border border-border bg-surface/95 p-3.5 shadow-md backdrop-blur-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                className="flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-secondary hover:bg-surface-secondary"
              >
                <Eye className="h-3.5 w-3.5 text-text-muted" />
                <span>Aperçu</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-secondary hover:bg-surface-secondary"
                >
                  <Bot className="h-3.5 w-3.5 text-primary-cobalt" />
                  <span>Générer le contenu IA</span>
                </button>
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  className="flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-secondary hover:bg-surface-secondary"
                >
                  <Save className="h-3.5 w-3.5 text-text-muted" />
                  <span>{draftSaved ? "Enregistré !" : "Enregistrer le brouillon"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentStep("approuver")}
                  className="flex h-8 items-center gap-1.5 rounded-md bg-primary-cobalt px-4 text-xs font-semibold text-white shadow-xs hover:bg-primary-cobalt-hover"
                >
                  <span>Soumettre pour validation</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* STEP 4: APPROUVER */}
      {currentStep === "approuver" && (
        <div className="rounded-lg border border-border bg-surface p-6 shadow-xs space-y-5">
          <h2 className="text-base font-bold tracking-tight text-text-primary">
            4. Approbation et figeage du curriculum
          </h2>
          <p className="text-xs text-text-secondary">
            L'approbation formelle fige la version 1.0 de référence pour les cohortes associées.
          </p>
          <div className="rounded-lg border border-border bg-surface-secondary/40 p-4">
            <h3 className="text-xs font-bold text-text-primary">Grille d'audit pré-approbation :</h3>
            <ul className="mt-2.5 space-y-2 text-xs text-text-secondary">
              {auditItems.map((item) => (
                <li key={item.text} className="flex items-start gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-primary-cobalt shrink-0 mt-0.5" />
                  <span>{item.text}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex justify-between border-t border-border pt-4">
            <button
              type="button"
              onClick={() => setCurrentStep("reviser")}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-secondary"
            >
              ← Revenir à la révision
            </button>
            <button
              type="button"
              onClick={handleApprove}
              className="inline-flex h-8.5 items-center gap-2 rounded-md bg-primary-cobalt px-4 text-xs font-semibold text-white shadow-xs hover:bg-primary-cobalt-hover"
            >
              <ShieldCheck className="h-4 w-4" />
              Approuver formellement le curriculum v1.0
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
