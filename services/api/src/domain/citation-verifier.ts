import { createHash } from "node:crypto";
import type {
  AiRunWarning,
  CitationRejectionReason,
  NdjsonSourceCitation,
  RejectedAiCitation,
} from "@ipa/contracts";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface AuthorizedSourceMetadata {
  documentId: string;
  documentVersionId: string;
  subjectId: string;
  mimeType: string;
  originalFilename: string;
  versionNumber: number;
  pageCount: number | null;
  knownLocations: ReadonlySet<string>;
}

export interface KnownSourceVersionOwner {
  documentVersionId: string;
  subjectId: string;
}

export interface VerifiedCitationToPersist {
  documentVersionId: string;
  chunkId: string | null;
  chunkKey: string;
  pageNumber: number | null;
  section: string | null;
  locationKey: string;
  claim: string;
  claimHash: string;
  verificationScope: "identity_and_scope_only";
}

export interface CitationVerificationResult {
  verified: VerifiedCitationToPersist[];
  rejected: RejectedAiCitation[];
  warnings: AiRunWarning[];
}

function normalizeClaim(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function normalizeLocation(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

function rejectCitation(
  citation: NdjsonSourceCitation,
  retryEpoch: number,
  reason: CitationRejectionReason,
  detail: string,
): RejectedAiCitation {
  return {
    retryEpoch,
    documentVersionId: citation.document_version_id,
    chunkId: citation.chunk_id ?? null,
    pageNumber: citation.page_number ?? null,
    section: citation.section ?? null,
    claim: citation.claim,
    reason,
    detail,
  };
}

/**
 * Pure server-side verification of model-returned citations (spec4 D-16).
 *
 * Treats every model citation as untrusted input and validates:
 * - source version existence (SOURCE_NOT_FOUND)
 * - subject ownership (OUT_OF_SUBJECT_SCOPE)
 * - authorized version selection scope (OUT_OF_AUTHORIZED_VERSION_SCOPE)
 * - format-appropriate reference validity:
 *     - PDF: 1-based positive page_number bounded by trusted /parse page_count when known
 *     - DOCX/XLSX: verifiable document-location references only (PDF page semantics forbidden)
 *
 * IMPORTANT: This verifies source identity, scope, and reference validity ONLY —
 * it never claims semantic proof that the source text supports the claim.
 */
export function verifyModelCitations(input: {
  retryEpoch: number;
  subjectId: string;
  proposedCitations: readonly NdjsonSourceCitation[];
  authorizedSources: ReadonlyMap<string, AuthorizedSourceMetadata>;
  knownVersionOwners: ReadonlyMap<string, KnownSourceVersionOwner>;
}): CitationVerificationResult {
  const verified: VerifiedCitationToPersist[] = [];
  const rejected: RejectedAiCitation[] = [];
  const seenVerifiedKeys = new Set<string>();

  for (const citation of input.proposedCitations) {
    const versionId = citation.document_version_id.trim();
    const normalizedClaim = normalizeClaim(citation.claim);

    if (!UUID_REGEX.test(versionId)) {
      rejected.push(
        rejectCitation(
          citation,
          input.retryEpoch,
          "SOURCE_NOT_FOUND",
          "L'identifiant de version de document source n'est pas un UUID valide.",
        ),
      );
      continue;
    }

    const owner = input.knownVersionOwners.get(versionId);
    if (!owner) {
      rejected.push(
        rejectCitation(
          citation,
          input.retryEpoch,
          "SOURCE_NOT_FOUND",
          "La version de document source référencée n'existe pas en base.",
        ),
      );
      continue;
    }

    if (owner.subjectId !== input.subjectId) {
      rejected.push(
        rejectCitation(
          citation,
          input.retryEpoch,
          "OUT_OF_SUBJECT_SCOPE",
          "La source référencée appartient à une autre matière (hors périmètre autorisé).",
        ),
      );
      continue;
    }

    const authorized = input.authorizedSources.get(versionId);
    if (!authorized) {
      rejected.push(
        rejectCitation(
          citation,
          input.retryEpoch,
          "OUT_OF_AUTHORIZED_VERSION_SCOPE",
          "La version de document source ne fait pas partie des sources sélectionnées pour cette exécution.",
        ),
      );
      continue;
    }

    const rawChunkId = citation.chunk_id?.trim() || null;
    const chunkId = rawChunkId && UUID_REGEX.test(rawChunkId) ? rawChunkId : null;
    const section = citation.section?.trim() || null;
    const pageNumber = citation.page_number ?? null;
    const isPdf = authorized.mimeType === "application/pdf";

    if (isPdf) {
      if (pageNumber !== null) {
        if (!Number.isInteger(pageNumber) || pageNumber < 1) {
          rejected.push(
            rejectCitation(
              citation,
              input.retryEpoch,
              "INVALID_PAGE_NUMBER",
              "Un document PDF exige un numéro de page entier supérieur ou égal à 1.",
            ),
          );
          continue;
        }
        if (authorized.pageCount !== null && pageNumber > authorized.pageCount) {
          rejected.push(
            rejectCitation(
              citation,
              input.retryEpoch,
              "PAGE_OUT_OF_BOUNDS",
              `La page ${pageNumber} dépasse le nombre de pages vérifié (${authorized.pageCount}).`,
            ),
          );
          continue;
        }
      } else if (!section) {
        rejected.push(
          rejectCitation(
            citation,
            input.retryEpoch,
            "INVALID_LOCATION_REFERENCE",
            "Une citation PDF doit préciser un numéro de page ou une section identifiable.",
          ),
        );
        continue;
      }
    } else {
      // DOCX / XLSX: PDF page semantics are forbidden; require verifiable location reference.
      if (pageNumber !== null) {
        rejected.push(
          rejectCitation(
            citation,
            input.retryEpoch,
            "PDF_PAGE_SEMANTICS_ON_NON_PDF",
            "Les numéros de page PDF ne s'appliquent pas aux documents DOCX/XLSX.",
          ),
        );
        continue;
      }
      if (!section) {
        rejected.push(
          rejectCitation(
            citation,
            input.retryEpoch,
            "INVALID_LOCATION_REFERENCE",
            "Un document DOCX/XLSX requiert une référence de section ou de feuille/cellule vérifiable.",
          ),
        );
        continue;
      }
      if (authorized.knownLocations.size > 0) {
        const normalizedSection = normalizeLocation(section);
        const matched = Array.from(authorized.knownLocations).some(
          (loc) => normalizeLocation(loc) === normalizedSection,
        );
        if (!matched) {
          rejected.push(
            rejectCitation(
              citation,
              input.retryEpoch,
              "INVALID_LOCATION_REFERENCE",
              `La référence « ${section} » ne correspond à aucun repère extrait vérifiable pour ce document.`,
            ),
          );
          continue;
        }
      }
    }

    if (!normalizedClaim) {
      rejected.push(
        rejectCitation(
          citation,
          input.retryEpoch,
          "INVALID_LOCATION_REFERENCE",
          "L'affirmation associée à la citation est vide.",
        ),
      );
      continue;
    }

    const chunkKey = chunkId ?? "";
    const locationKey = isPdf
      ? `p:${pageNumber ?? ""}|s:${section ? normalizeLocation(section) : ""}`
      : `s:${section ? normalizeLocation(section) : ""}`;
    const claimHash = sha256(normalizedClaim.toLowerCase());
    const dedupeKey = `${versionId}|${chunkKey}|${locationKey}|${claimHash}`;

    if (seenVerifiedKeys.has(dedupeKey)) {
      continue;
    }
    seenVerifiedKeys.add(dedupeKey);

    verified.push({
      documentVersionId: versionId,
      chunkId,
      chunkKey,
      pageNumber: isPdf ? pageNumber : null,
      section,
      locationKey,
      claim: normalizedClaim,
      claimHash,
      verificationScope: "identity_and_scope_only",
    });
  }

  const warnings: AiRunWarning[] = [];
  if (rejected.length > 0) {
    warnings.push({
      code: "UNVERIFIED_SOURCE_REFERENCE_REJECTED",
      message: `${rejected.length} citation(s) proposée(s) par le modèle ont été rejetées lors de la vérification serveur (identité/périmètre/repère). Révision Formateur requise.`,
      requiresInstructorReview: true,
    });
  }

  return { verified, rejected, warnings };
}
