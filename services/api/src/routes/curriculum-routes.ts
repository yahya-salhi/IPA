import express, { Router } from "express";
import { z } from "zod";
import { sourceCategorySchema, sourceDocumentSchema } from "@ipa/contracts";
import type { AppDeps } from "../app-deps.js";
import { validateSourceUpload } from "../domain/source-upload.js";
import { AppError } from "../http/errors.js";
import { requireAuth, requireRole, requireSession } from "../http/session.js";
import { validate } from "../http/validation.js";
import { listSourceDocuments } from "../services/curriculum-service.js";
import { resolveStorageRoot } from "../services/storage-paths.js";
import { storeUploadedSource } from "../services/source-upload-service.js";

const subjectParamsSchema = z.object({ subjectId: z.uuid() });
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
        res
          .status(200)
          .json({ documents: documents.map((document) => sourceDocumentSchema.parse(document)) });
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

  return router;
}
