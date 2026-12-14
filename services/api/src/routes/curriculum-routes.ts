import { readFile } from "node:fs/promises";
import path from "node:path";
import express, { Router } from "express";
import { z } from "zod";
import {
  amendmentApproveRequestSchema,
  amendmentCompatibilityResponseSchema,
  amendmentConfirmCompatibilityRequestSchema,
  amendmentCreateRequestSchema,
  amendmentListResponseSchema,
  amendmentNewVersionRequestSchema,
  amendmentRejectRequestSchema,
  amendmentResponseSchema,
  amendmentRevokeCompatibilityRequestSchema,
  amendmentUpdateDraftRequestSchema,
  curriculumApprovalRequestSchema,
  curriculumApprovalResponseSchema,
  curriculumCompareResponseSchema,
  curriculumCorrectionSchema,
  curriculumVersionHierarchyResponseSchema,
  curriculumVersionListResponseSchema,
  extractionResponseSchema,
  issueResolutionRequestSchema,
  issueResolutionResponseSchema,
  reReviewFlagListResponseSchema,
  reReviewFlagStatusSchema,
  resolveReReviewFlagRequestSchema,
  resolveReReviewFlagResponseSchema,
  sourceCategorySchema,
  sourceDocumentListResponseSchema,
  sourceDocumentSchema,
  sourceDocumentVersionHistoryResponseSchema,
} from "@ipa/contracts";
import type { AppDeps } from "../app-deps.js";
import { buildCurriculumProposal, type ParsedSource } from "../domain/curriculum-extraction.js";
import { validateSourceUpload } from "../domain/source-upload.js";
import { AppError } from "../http/errors.js";
import { requireAuth, requireRole, requireSession } from "../http/session.js";
import { validate } from "../http/validation.js";
import {
  approveAmendment,
  confirmAmendmentCompatibility,
  createAmendmentDraft,
  createNewAmendmentVersion,
  listSubjectAmendments,
  rejectAmendment,
  revokeAmendmentCompatibility,
  submitAmendmentForReview,
  updateAmendmentDraft,
} from "../services/amendment-service.js";
import { getCurriculumVersionHierarchy } from "../services/curriculum-hierarchy-service.js";
import {
  approveCurriculumVersion,
  compareCurriculumVersions,
  computeSourceSetHashFromRecords,
  createCurriculumDraft,
  CurriculumApprovalBlockedError,
  CurriculumApprovalStaleError,
  getCurriculumProposal,
  getCurriculumVersion,
  listCurriculumCorrections,
  listCurriculumIssues,
  listCurriculumVersions,
  listReReviewFlags,
  listSourceDocumentVersions,
  listSourceDocuments,
  recordCurriculumCorrection,
  resolveCurriculumIssue,
  resolveStructuralReReviewFlag,
  type CurriculumVersionSummary,
  type ExtractedDocumentVersionUpdate,
} from "../services/curriculum-service.js";
import {
  assertIssueAccess,
  assertSourceAccess,
  assertSubjectAccess,
  assertVersionAccess,
} from "../services/subject-access.js";
import { resolveStorageRoot } from "../services/storage-paths.js";
import { storeSourceReplacement, storeUploadedSource } from "../services/source-upload-service.js";
import { getSubject } from "../services/subjects-service.js";

const subjectParamsSchema = z.object({ subjectId: z.uuid() });
const versionParamsSchema = z.object({ versionId: z.uuid() });
const issueParamsSchema = z.object({ issueId: z.uuid() });
const sourceParamsSchema = z.object({ sourceId: z.uuid() });
const amendmentParamsSchema = z.object({ amendmentId: z.uuid() });
const compatibilityParamsSchema = z.object({
  amendmentId: z.uuid(),
  compatibilityId: z.uuid(),
});
const flagParamsSchema = z.object({ flagId: z.uuid() });
const uploadQuerySchema = z.object({
  filename: z.string().min(1).max(255),
  category: sourceCategorySchema,
});
const compareQuerySchema = z.object({
  fromVersionId: z.uuid(),
  toVersionId: z.uuid(),
});
const reReviewFlagsQuerySchema = z.object({
  toVersionId: z.uuid().optional(),
  status: reReviewFlagStatusSchema.optional(),
});
const amendmentListQuerySchema = z.object({
  curriculumVersionId: z.uuid().optional(),
});

function toVersionMetadata(version: CurriculumVersionSummary) {
  return {
    versionNumber: version.versionNumber,
    status: version.status,
    staleRevision: version.staleRevision,
    approvedBy: version.approvedBy,
    approvedAt: version.approvedAt,
  };
}

function toVersionSummary(version: CurriculumVersionSummary) {
  return {
    id: version.id,
    subjectId: version.subjectId,
    ...toVersionMetadata(version),
  };
}

export function makeCurriculumRouter(deps: AppDeps): Router {
  const router = Router();

  router.use(requireAuth(deps.env));
  router.use(requireRole("formateur"));

  // Route-local JSON parser (D4 Option A): mounted strictly after requireAuth +
  // requireRole on JSON mutation routes only, keeping binary upload/replace
  // routes completely isolated on express.raw({ type: () => true }).
  const jsonBody = express.json({ limit: "100kb" });

  router.get(
    "/subjects/:subjectId/versions",
    validate({ params: subjectParamsSchema }),
    async (req, res, next) => {
      try {
        const { subjectId } = req.validated?.params as { subjectId: string };
        await assertSubjectAccess(deps.db, requireSession(req).sub, subjectId);
        const versions = await listCurriculumVersions(deps.db, subjectId);
        res
          .status(200)
          .json(
            curriculumVersionListResponseSchema.parse({ versions: versions.map(toVersionSummary) }),
          );
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/subjects/:subjectId/sources",
    validate({ params: subjectParamsSchema }),
    async (req, res, next) => {
      try {
        const { subjectId } = req.validated?.params as { subjectId: string };
        await assertSubjectAccess(deps.db, requireSession(req).sub, subjectId);
        const documents = await listSourceDocuments(deps.db, subjectId);
        res.status(200).json(sourceDocumentListResponseSchema.parse({ documents }));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/subjects/:subjectId/sources",
    validate({ params: subjectParamsSchema }),
    async (req, _res, next) => {
      try {
        const { subjectId } = req.validated?.params as { subjectId: string };
        await assertSubjectAccess(deps.db, requireSession(req).sub, subjectId);
        next();
      } catch (error) {
        next(error);
      }
    },
    express.raw({ type: () => true, limit: deps.env.MAX_UPLOAD_BYTES }),
    validate({ params: subjectParamsSchema, query: uploadQuerySchema }),
    async (req, res, next) => {
      try {
        const { subjectId } = req.validated?.params as { subjectId: string };
        const { filename, category } = req.validated?.query as {
          filename: string;
          category: string;
        };
        if (!Buffer.isBuffer(req.body)) {
          throw new AppError(400, "VALIDATION_FAILED", "Fichier manquant.", []);
        }
        const mimeType = req.header("content-type")?.split(";")[0]?.trim() ?? "";
        const checked = validateSourceUpload({
          category,
          filename,
          mimeType,
          size: req.body.length,
          maxBytes: deps.env.MAX_UPLOAD_BYTES,
          firstBytes: req.body.subarray(0, 8),
        });
        if (!checked.ok) {
          throw new AppError(checked.status, checked.code, checked.message, checked.details);
        }
        const document = await storeUploadedSource(deps.db, {
          subjectId,
          category: checked.category,
          originalFilename: filename,
          mimeType,
          buffer: req.body,
          extension: checked.extension,
          storageRoot: resolveStorageRoot(deps.env.STORAGE_ROOT),
          uploadedBy: requireSession(req).sub,
        });
        res.status(201).json(sourceDocumentSchema.parse(document));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/subjects/:subjectId/extract",
    jsonBody,
    validate({ params: subjectParamsSchema }),
    async (req, res, next) => {
      try {
        const { subjectId } = req.validated?.params as { subjectId: string };
        const actorId = requireSession(req).sub;
        await assertSubjectAccess(deps.db, actorId, subjectId);
        const subject = await getSubject(deps.db, actorId, subjectId);
        const documents = await listSourceDocuments(deps.db, subjectId);
        if (documents.length === 0) {
          throw new AppError(
            400,
            "VALIDATION_FAILED",
            "Aucun document source n'a été téléversé pour cette matière.",
            [],
          );
        }
        const storageRoot = resolveStorageRoot(deps.env.STORAGE_ROOT);
        const parsedSources: ParsedSource[] = [];
        const extractedDocumentVersions: ExtractedDocumentVersionUpdate[] = [];
        for (const document of documents) {
          const bytes = await readFile(path.join(storageRoot, "sources", document.storageKey));
          try {
            const parsed = await deps.parser.parse({
              filename: document.originalFilename,
              bytes,
              maxPages: deps.env.MAX_PAGES,
            });
            if (parsed.kind === "pdf" && parsed.page_count > deps.env.MAX_PAGES) {
              throw new AppError(
                413,
                "PAGE_COUNT_EXCEEDED",
                `Le document dépasse la limite de ${deps.env.MAX_PAGES} pages.`,
                [],
              );
            }
            parsedSources.push({
              documentId: document.id,
              documentVersionId: document.versionId,
              filename: document.originalFilename,
              category: document.category,
              document: parsed,
            });
            extractedDocumentVersions.push({
              versionId: document.versionId,
              parserVersion: parsed.parser_version,
              pageCount:
                parsed.kind === "pdf" && parsed.page_count > 0 ? parsed.page_count : null,
              hasBlockingWarnings: parsed.warnings.some(
                (warning) => warning.severity === "blocking",
              ),
            });
          } catch (error) {
            if (error instanceof AppError) {
              if (error.logContext) {
                throw new AppError(error.status, error.code, error.message, error.details, {
                  cause: error.cause,
                  logContext: { ...error.logContext, documentId: document.id },
                });
              }
              throw error;
            }
            throw new AppError(
              502,
              "INTERNAL_ERROR",
              "Le moteur d'extraction est indisponible.",
              [],
              {
                cause: error,
                logContext: {
                  parserErrorCategory: "connection_error",
                  documentId: document.id,
                  filename: document.originalFilename,
                },
              },
            );
          }
        }

        const { proposal, warnings } = buildCurriculumProposal({
          subjectId,
          sources: parsedSources,
          targetModuleNumber: subject.moduleNumber,
        });
        const sourceSetHash = computeSourceSetHashFromRecords(documents);
        const draft = await createCurriculumDraft(deps.db, {
          proposal,
          sourceSetHash,
          extraIssues: warnings,
          actorId,
          extractedDocumentVersions,
          sourceDocumentVersionIds: documents.map((doc) => doc.versionId),
        });
        const issues = await listCurriculumIssues(deps.db, draft.id);
        const version = await getCurriculumVersion(deps.db, draft.id);
        res.status(201).json(
          extractionResponseSchema.parse({
            versionId: draft.id,
            proposal,
            issues,
            ...(version ? { version: toVersionMetadata(version) } : {}),
            appliedCorrections: [],
          }),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/versions/:versionId",
    validate({ params: versionParamsSchema }),
    async (req, res, next) => {
      try {
        const { versionId } = req.validated?.params as { versionId: string };
        await assertVersionAccess(deps.db, requireSession(req).sub, versionId);
        const proposal = await getCurriculumProposal(deps.db, versionId);
        const version = await getCurriculumVersion(deps.db, versionId);
        if (!proposal || !version) {
          throw new AppError(404, "NOT_FOUND", "Version de curriculum introuvable.", []);
        }
        const issues = await listCurriculumIssues(deps.db, versionId);
        const appliedCorrections = await listCurriculumCorrections(deps.db, versionId);
        res.status(200).json(
          extractionResponseSchema.parse({
            versionId,
            proposal,
            issues,
            version: toVersionMetadata(version),
            appliedCorrections,
          }),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/versions/:versionId/hierarchy",
    validate({ params: versionParamsSchema }),
    async (req, res, next) => {
      try {
        const { versionId } = versionParamsSchema.parse(req.validated?.params);
        const hierarchy = await getCurriculumVersionHierarchy(
          deps.db,
          requireSession(req).sub,
          versionId,
        );
        res.status(200).json(curriculumVersionHierarchyResponseSchema.parse(hierarchy));
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/versions/:versionId/corrections",
    jsonBody,
    validate({ params: versionParamsSchema, body: curriculumCorrectionSchema }),
    async (req, res, next) => {
      try {
        const { versionId } = req.validated?.params as { versionId: string };
        const actorId = requireSession(req).sub;
        await assertVersionAccess(deps.db, actorId, versionId);
        const input = req.validated?.body as { fieldPath: string; value: string | number };
        await recordCurriculumCorrection(deps.db, {
          versionId,
          fieldPath: input.fieldPath,
          value: input.value,
          decidedBy: actorId,
        });
        const proposal = await getCurriculumProposal(deps.db, versionId);
        const version = await getCurriculumVersion(deps.db, versionId);
        if (!proposal || !version) {
          throw new AppError(404, "NOT_FOUND", "Version de curriculum introuvable.", []);
        }
        const issues = await listCurriculumIssues(deps.db, versionId);
        const appliedCorrections = await listCurriculumCorrections(deps.db, versionId);
        res.status(200).json(
          extractionResponseSchema.parse({
            versionId,
            proposal,
            issues,
            version: toVersionMetadata(version),
            appliedCorrections,
          }),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/issues/:issueId/resolve",
    jsonBody,
    validate({ params: issueParamsSchema, body: issueResolutionRequestSchema }),
    async (req, res, next) => {
      try {
        const { issueId } = req.validated?.params as { issueId: string };
        const actorId = requireSession(req).sub;
        await assertIssueAccess(deps.db, actorId, issueId);
        const { decision } = req.validated?.body as { decision: string };
        await resolveCurriculumIssue(deps.db, {
          issueId,
          decision,
          decidedBy: actorId,
        });
        res.status(200).json(issueResolutionResponseSchema.parse({ issueId, decision }));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/versions/:versionId/approve",
    jsonBody,
    validate({ params: versionParamsSchema, body: curriculumApprovalRequestSchema }),
    async (req, res, next) => {
      try {
        const { versionId } = req.validated?.params as { versionId: string };
        const actorId = requireSession(req).sub;
        await assertVersionAccess(deps.db, actorId, versionId);
        const { note } = req.validated?.body as { note?: string };
        const approved = await approveCurriculumVersion(deps.db, {
          versionId,
          actorId,
          note,
          reReviewMarkers: deps.reReviewMarkers,
        });
        res.status(200).json(
          curriculumApprovalResponseSchema.parse({
            versionId: approved.id,
            status: "approved",
            approvedBy: approved.approvedBy,
            approvedAt: approved.approvedAt,
          }),
        );
      } catch (error) {
        if (error instanceof CurriculumApprovalStaleError) {
          next(new AppError(409, "CONFLICT", error.message, []));
          return;
        }
        if (error instanceof CurriculumApprovalBlockedError) {
          next(
            new AppError(
              409,
              "CONFLICT",
              error.message,
              error.issues.map((issue) => ({ field: issue.fieldPath, message: issue.message })),
            ),
          );
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    "/sources/:sourceId/replace",
    validate({ params: sourceParamsSchema }),
    async (req, _res, next) => {
      try {
        const { sourceId } = req.validated?.params as { sourceId: string };
        await assertSourceAccess(deps.db, requireSession(req).sub, sourceId);
        next();
      } catch (error) {
        next(error);
      }
    },
    express.raw({ type: () => true, limit: deps.env.MAX_UPLOAD_BYTES }),
    validate({ params: sourceParamsSchema, query: uploadQuerySchema }),
    async (req, res, next) => {
      try {
        const { sourceId } = req.validated?.params as { sourceId: string };
        const { filename, category } = req.validated?.query as {
          filename: string;
          category: string;
        };
        if (!Buffer.isBuffer(req.body)) {
          throw new AppError(400, "VALIDATION_FAILED", "Fichier manquant.", []);
        }
        const mimeType = req.header("content-type")?.split(";")[0]?.trim() ?? "";
        const checked = validateSourceUpload({
          category,
          filename,
          mimeType,
          size: req.body.length,
          maxBytes: deps.env.MAX_UPLOAD_BYTES,
          firstBytes: req.body.subarray(0, 8),
        });
        if (!checked.ok) {
          throw new AppError(checked.status, checked.code, checked.message, checked.details);
        }
        const record = await storeSourceReplacement(deps.db, {
          documentId: sourceId,
          category: checked.category,
          originalFilename: filename,
          mimeType,
          buffer: req.body,
          extension: checked.extension,
          storageRoot: resolveStorageRoot(deps.env.STORAGE_ROOT),
          uploadedBy: requireSession(req).sub,
        });
        res.status(201).json(sourceDocumentSchema.parse(record));
      } catch (error) {
        next(error);
      }
    },
  );

  // ===========================================================================
  // Ticket 05: Source version history, version comparison, re-review flags &
  //            Formateur amendments (Instructor Enrichment layer)
  // ===========================================================================

  router.get(
    "/sources/:sourceId/versions",
    validate({ params: sourceParamsSchema }),
    async (req, res, next) => {
      try {
        const { sourceId } = req.validated?.params as { sourceId: string };
        const history = await listSourceDocumentVersions(
          deps.db,
          requireSession(req).sub,
          sourceId,
        );
        res.status(200).json(sourceDocumentVersionHistoryResponseSchema.parse(history));
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/subjects/:subjectId/compare",
    validate({ params: subjectParamsSchema, query: compareQuerySchema }),
    async (req, res, next) => {
      try {
        const { subjectId } = req.validated?.params as { subjectId: string };
        const { fromVersionId, toVersionId } = req.validated?.query as {
          fromVersionId: string;
          toVersionId: string;
        };
        const compared = await compareCurriculumVersions(deps.db, requireSession(req).sub, {
          subjectId,
          fromVersionId,
          toVersionId,
        });
        res.status(200).json(curriculumCompareResponseSchema.parse(compared));
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/subjects/:subjectId/re-review-flags",
    validate({ params: subjectParamsSchema, query: reReviewFlagsQuerySchema }),
    async (req, res, next) => {
      try {
        const { subjectId } = req.validated?.params as { subjectId: string };
        const { toVersionId, status } = req.validated?.query as {
          toVersionId?: string;
          status?: "pending_re_review" | "resolved";
        };
        const flags = await listReReviewFlags(deps.db, requireSession(req).sub, {
          subjectId,
          toVersionId,
          status,
        });
        res.status(200).json(reReviewFlagListResponseSchema.parse({ flags }));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/re-review-flags/:flagId/resolve",
    jsonBody,
    validate({ params: flagParamsSchema, body: resolveReReviewFlagRequestSchema }),
    async (req, res, next) => {
      try {
        const { flagId } = req.validated?.params as { flagId: string };
        const { resolutionNote } = req.validated?.body as { resolutionNote: string };
        const flag = await resolveStructuralReReviewFlag(deps.db, {
          flagId,
          actorId: requireSession(req).sub,
          resolutionNote,
        });
        res.status(200).json(resolveReReviewFlagResponseSchema.parse({ flag }));
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/subjects/:subjectId/amendments",
    validate({ params: subjectParamsSchema, query: amendmentListQuerySchema }),
    async (req, res, next) => {
      try {
        const { subjectId } = req.validated?.params as { subjectId: string };
        const { curriculumVersionId } = req.validated?.query as {
          curriculumVersionId?: string;
        };
        const list = await listSubjectAmendments(deps.db, requireSession(req).sub, {
          subjectId,
          curriculumVersionId,
        });
        res.status(200).json(amendmentListResponseSchema.parse(list));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/subjects/:subjectId/amendments",
    jsonBody,
    validate({ params: subjectParamsSchema, body: amendmentCreateRequestSchema }),
    async (req, res, next) => {
      try {
        const { subjectId } = req.validated?.params as { subjectId: string };
        const body = amendmentCreateRequestSchema.parse(req.validated?.body);
        const amendment = await createAmendmentDraft(
          deps.db,
          requireSession(req).sub,
          subjectId,
          body,
        );
        res.status(201).json(amendmentResponseSchema.parse({ amendment }));
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/amendments/:amendmentId",
    jsonBody,
    validate({ params: amendmentParamsSchema, body: amendmentUpdateDraftRequestSchema }),
    async (req, res, next) => {
      try {
        const { amendmentId } = req.validated?.params as { amendmentId: string };
        const body = amendmentUpdateDraftRequestSchema.parse(req.validated?.body);
        const amendment = await updateAmendmentDraft(
          deps.db,
          requireSession(req).sub,
          amendmentId,
          body,
        );
        res.status(200).json(amendmentResponseSchema.parse({ amendment }));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/amendments/:amendmentId/versions",
    jsonBody,
    validate({ params: amendmentParamsSchema, body: amendmentNewVersionRequestSchema }),
    async (req, res, next) => {
      try {
        const { amendmentId } = req.validated?.params as { amendmentId: string };
        const body = amendmentNewVersionRequestSchema.parse(req.validated?.body);
        const amendment = await createNewAmendmentVersion(
          deps.db,
          requireSession(req).sub,
          amendmentId,
          body,
        );
        res.status(201).json(amendmentResponseSchema.parse({ amendment }));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/amendments/:amendmentId/submit",
    jsonBody,
    validate({ params: amendmentParamsSchema }),
    async (req, res, next) => {
      try {
        const { amendmentId } = req.validated?.params as { amendmentId: string };
        const amendment = await submitAmendmentForReview(
          deps.db,
          requireSession(req).sub,
          amendmentId,
        );
        res.status(200).json(amendmentResponseSchema.parse({ amendment }));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/amendments/:amendmentId/approve",
    jsonBody,
    validate({ params: amendmentParamsSchema, body: amendmentApproveRequestSchema }),
    async (req, res, next) => {
      try {
        const { amendmentId } = req.validated?.params as { amendmentId: string };
        const body = amendmentApproveRequestSchema.parse(req.validated?.body);
        const amendment = await approveAmendment(
          deps.db,
          requireSession(req).sub,
          amendmentId,
          body,
        );
        res.status(200).json(amendmentResponseSchema.parse({ amendment }));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/amendments/:amendmentId/reject",
    jsonBody,
    validate({ params: amendmentParamsSchema, body: amendmentRejectRequestSchema }),
    async (req, res, next) => {
      try {
        const { amendmentId } = req.validated?.params as { amendmentId: string };
        const body = amendmentRejectRequestSchema.parse(req.validated?.body);
        const amendment = await rejectAmendment(
          deps.db,
          requireSession(req).sub,
          amendmentId,
          body,
        );
        res.status(200).json(amendmentResponseSchema.parse({ amendment }));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/amendments/:amendmentId/compatibility",
    jsonBody,
    validate({ params: amendmentParamsSchema, body: amendmentConfirmCompatibilityRequestSchema }),
    async (req, res, next) => {
      try {
        const { amendmentId } = req.validated?.params as { amendmentId: string };
        const body = amendmentConfirmCompatibilityRequestSchema.parse(req.validated?.body);
        const result = await confirmAmendmentCompatibility(
          deps.db,
          requireSession(req).sub,
          amendmentId,
          body,
        );
        res.status(201).json(amendmentCompatibilityResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/amendments/:amendmentId/compatibility/:compatibilityId/revoke",
    jsonBody,
    validate({
      params: compatibilityParamsSchema,
      body: amendmentRevokeCompatibilityRequestSchema,
    }),
    async (req, res, next) => {
      try {
        const { amendmentId, compatibilityId } = req.validated?.params as {
          amendmentId: string;
          compatibilityId: string;
        };
        const body = amendmentRevokeCompatibilityRequestSchema.parse(req.validated?.body);
        const result = await revokeAmendmentCompatibility(
          deps.db,
          requireSession(req).sub,
          amendmentId,
          compatibilityId,
          body,
        );
        res.status(200).json(amendmentCompatibilityResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
