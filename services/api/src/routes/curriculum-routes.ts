import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import express, { Router } from "express";
import { z } from "zod";
import {
  curriculumApprovalRequestSchema,
  curriculumApprovalResponseSchema,
  curriculumCorrectionSchema,
  extractionResponseSchema,
  issueResolutionRequestSchema,
  sourceCategorySchema,
  sourceDocumentSchema,
} from "@ipa/contracts";
import type { AppDeps } from "../app-deps.js";
import { buildCurriculumProposal, type ParsedSource } from "../domain/curriculum-extraction.js";
import { validateSourceUpload } from "../domain/source-upload.js";
import { AppError } from "../http/errors.js";
import { requireAuth, requireRole, requireSession } from "../http/session.js";
import { validate } from "../http/validation.js";
import {
  approveCurriculumVersion,
  createCurriculumDraft,
  CurriculumApprovalBlockedError,
  getCurriculumProposal,
  listCurriculumIssues,
  listSourceDocuments,
  recordCurriculumCorrection,
  resolveCurriculumIssue,
} from "../services/curriculum-service.js";
import { resolveStorageRoot } from "../services/storage-paths.js";
import { storeSourceReplacement, storeUploadedSource } from "../services/source-upload-service.js";

const subjectParamsSchema = z.object({ subjectId: z.uuid() });
const versionParamsSchema = z.object({ versionId: z.uuid() });
const issueParamsSchema = z.object({ issueId: z.uuid() });
const sourceParamsSchema = z.object({ sourceId: z.uuid() });
const uploadQuerySchema = z.object({
  filename: z.string().min(1).max(255),
  category: sourceCategorySchema,
});

export function makeCurriculumRouter(deps: AppDeps): Router {
  const router = Router();

  router.use(requireAuth(deps.env));
  router.use(requireRole("formateur"));

  router.get(
    "/subjects/:subjectId/sources",
    validate({ params: subjectParamsSchema }),
    async (req, res, next) => {
      try {
        const { subjectId } = req.validated?.params as { subjectId: string };
        const documents = await listSourceDocuments(deps.db, subjectId);
        res.status(200).json({
          documents: documents.map((document) => sourceDocumentSchema.parse(document)),
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/subjects/:subjectId/sources",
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
    validate({ params: subjectParamsSchema }),
    async (req, res, next) => {
      try {
        const { subjectId } = req.validated?.params as { subjectId: string };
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
        for (const document of documents) {
          const bytes = await readFile(path.join(storageRoot, "sources", document.storageKey));
          try {
            const parsed = await deps.parser.parse({ filename: document.originalFilename, bytes });
            parsedSources.push({
              documentId: document.id,
              documentVersionId: document.versionId,
              document: parsed,
            });
          } catch (error) {
            if (error instanceof AppError) throw error;
            throw new AppError(502, "INTERNAL_ERROR", "Le moteur d'extraction est indisponible.");
          }
        }

        const { proposal, warnings } = buildCurriculumProposal({
          subjectId,
          sources: parsedSources,
        });
        const sourceSetHash = createHash("sha256")
          .update(documents.map((document) => document.sha256).join(""))
          .digest("hex");
        const draft = await createCurriculumDraft(deps.db, {
          proposal,
          sourceSetHash,
          extraIssues: warnings,
        });
        const issues = await listCurriculumIssues(deps.db, draft.id);
        res
          .status(201)
          .json(extractionResponseSchema.parse({ versionId: draft.id, proposal, issues }));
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
        const proposal = await getCurriculumProposal(deps.db, versionId);
        if (!proposal)
          throw new AppError(404, "NOT_FOUND", "Version de curriculum introuvable.", []);
        const issues = await listCurriculumIssues(deps.db, versionId);
        res.status(200).json(extractionResponseSchema.parse({ versionId, proposal, issues }));
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/versions/:versionId/corrections",
    validate({ params: versionParamsSchema, body: curriculumCorrectionSchema }),
    async (req, res, next) => {
      try {
        const { versionId } = req.validated?.params as { versionId: string };
        const input = req.validated?.body as { fieldPath: string; value: string | number };
        await recordCurriculumCorrection(deps.db, {
          versionId,
          fieldPath: input.fieldPath,
          value: input.value,
          decidedBy: requireSession(req).sub,
        });
        const proposal = await getCurriculumProposal(deps.db, versionId);
        if (!proposal)
          throw new AppError(404, "NOT_FOUND", "Version de curriculum introuvable.", []);
        const issues = await listCurriculumIssues(deps.db, versionId);
        res.status(200).json(extractionResponseSchema.parse({ versionId, proposal, issues }));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/issues/:issueId/resolve",
    validate({ params: issueParamsSchema, body: issueResolutionRequestSchema }),
    async (req, res, next) => {
      try {
        const { issueId } = req.validated?.params as { issueId: string };
        const { decision } = req.validated?.body as { decision: string };
        await resolveCurriculumIssue(deps.db, {
          issueId,
          decision,
          decidedBy: requireSession(req).sub,
        });
        res.status(200).json({ issueId, decision });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/versions/:versionId/approve",
    validate({ params: versionParamsSchema, body: curriculumApprovalRequestSchema }),
    async (req, res, next) => {
      try {
        const { versionId } = req.validated?.params as { versionId: string };
        const { note } = req.validated?.body as { note?: string };
        const approved = await approveCurriculumVersion(deps.db, {
          versionId,
          actorId: requireSession(req).sub,
          note,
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

  return router;
}
