import express, { Router } from "express";
import { z } from "zod";
import {
  approvePlanVersionRequestSchema,
  archivePlanVersionRequestSchema,
  clonePlanVersionRequestSchema,
  createAiRunResponseSchema,
  createManualPlanVersionRequestSchema,
  createSessionTemplateRequestSchema,
  generatePlanRequestSchema,
  rejectPlanVersionRequestSchema,
  revalidatePlanVersionRequestSchema,
  sessionTemplateDetailResponseSchema,
  sessionTemplateListQuerySchema,
  sessionTemplateListResponseSchema,
  sessionTemplateResponseSchema,
  sessionTemplateVersionHistoryResponseSchema,
  sessionTemplateVersionListResponseSchema,
  sessionTemplateVersionResponseSchema,
  submitPlanVersionReviewRequestSchema,
  updatePlanVersionDraftRequestSchema,
  updateSessionTemplateRequestSchema,
} from "@ipa/contracts";
import type { AppDeps } from "../app-deps.js";
import { requireAuth, requireRole, requireSession } from "../http/session.js";
import { validate } from "../http/validation.js";
import {
  approvePlanVersion,
  archivePlanVersion,
  clonePlanVersion,
  createManualPlanVersion,
  createSessionTemplate,
  enqueuePlanGenerationRun,
  getPlanVersionDetail,
  getPlanVersionHistory,
  getSessionTemplateDetail,
  listPlanVersions,
  listSessionTemplates,
  patchPlanDraft,
  rejectPlanVersion,
  revalidatePlanVersion,
  submitPlanForReview,
  updateSessionTemplate,
} from "../services/session-template-service.js";

const sessionParamsSchema = z.object({
  sessionId: z.uuid(),
});

const sessionVersionParamsSchema = z.object({
  sessionId: z.uuid(),
  versionId: z.uuid(),
});

export function makeSessionTemplateRouter(deps: AppDeps): Router {
  const router = Router();

  // Fixed middleware order (D4 / ADR-10 D1 §1.2):
  // requestContext (app.ts) -> requireAuth -> requireRole("formateur") -> route-local jsonBody (POST/PATCH only) -> validate -> handler.
  // All 5 GET routes remain strictly parser-free.
  const jsonBody = express.json({ limit: "100kb" });
  router.use(requireAuth(deps.env));
  router.use(requireRole("formateur"));

  // 1. POST /api/session-templates
  router.post(
    "/",
    jsonBody,
    validate({ body: createSessionTemplateRequestSchema }),
    async (req, res, next) => {
      try {
        const body = createSessionTemplateRequestSchema.parse(req.validated?.body);
        const result = await createSessionTemplate(deps.db, {
          actorId: requireSession(req).sub,
          body,
          requestId: req.id,
        });
        res.status(201).json(sessionTemplateResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  // 2. GET /api/session-templates
  router.get(
    "/",
    validate({ query: sessionTemplateListQuerySchema }),
    async (req, res, next) => {
      try {
        const query = sessionTemplateListQuerySchema.parse(req.validated?.query);
        const result = await listSessionTemplates(deps.db, requireSession(req).sub, query);
        res.status(200).json(sessionTemplateListResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  // 3. GET /api/session-templates/:sessionId
  router.get(
    "/:sessionId",
    validate({ params: sessionParamsSchema }),
    async (req, res, next) => {
      try {
        const { sessionId } = sessionParamsSchema.parse(req.validated?.params);
        const result = await getSessionTemplateDetail(deps.db, requireSession(req).sub, sessionId);
        res.status(200).json(sessionTemplateDetailResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  // 4. PATCH /api/session-templates/:sessionId
  router.patch(
    "/:sessionId",
    jsonBody,
    validate({ params: sessionParamsSchema, body: updateSessionTemplateRequestSchema }),
    async (req, res, next) => {
      try {
        const { sessionId } = sessionParamsSchema.parse(req.validated?.params);
        const body = updateSessionTemplateRequestSchema.parse(req.validated?.body);
        const result = await updateSessionTemplate(deps.db, {
          actorId: requireSession(req).sub,
          sessionId,
          body,
          requestId: req.id,
        });
        res.status(200).json(sessionTemplateResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  // 5. POST /api/session-templates/:sessionId/versions (Manual Blank Draft)
  router.post(
    "/:sessionId/versions",
    jsonBody,
    validate({ params: sessionParamsSchema, body: createManualPlanVersionRequestSchema }),
    async (req, res, next) => {
      try {
        const { sessionId } = sessionParamsSchema.parse(req.validated?.params);
        const body = createManualPlanVersionRequestSchema.parse(req.validated?.body);
        const result = await createManualPlanVersion(deps.db, {
          actorId: requireSession(req).sub,
          sessionId,
          body,
          requestId: req.id,
        });
        res.status(201).json(sessionTemplateVersionResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  // 6. GET /api/session-templates/:sessionId/versions
  router.get(
    "/:sessionId/versions",
    validate({ params: sessionParamsSchema }),
    async (req, res, next) => {
      try {
        const { sessionId } = sessionParamsSchema.parse(req.validated?.params);
        const result = await listPlanVersions(deps.db, requireSession(req).sub, sessionId);
        res.status(200).json(sessionTemplateVersionListResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  // 7. GET /api/session-templates/:sessionId/versions/:versionId
  router.get(
    "/:sessionId/versions/:versionId",
    validate({ params: sessionVersionParamsSchema }),
    async (req, res, next) => {
      try {
        const { sessionId, versionId } = sessionVersionParamsSchema.parse(req.validated?.params);
        const result = await getPlanVersionDetail(
          deps.db,
          requireSession(req).sub,
          sessionId,
          versionId,
        );
        res.status(200).json(sessionTemplateVersionResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  // 8. PATCH /api/session-templates/:sessionId/versions/:versionId
  router.patch(
    "/:sessionId/versions/:versionId",
    jsonBody,
    validate({ params: sessionVersionParamsSchema, body: updatePlanVersionDraftRequestSchema }),
    async (req, res, next) => {
      try {
        const { sessionId, versionId } = sessionVersionParamsSchema.parse(req.validated?.params);
        const body = updatePlanVersionDraftRequestSchema.parse(req.validated?.body);
        const result = await patchPlanDraft(deps.db, {
          actorId: requireSession(req).sub,
          sessionId,
          versionId,
          body,
          requestId: req.id,
        });
        res.status(200).json(sessionTemplateVersionResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  // 9. POST /api/session-templates/:sessionId/versions/:versionId/clone
  router.post(
    "/:sessionId/versions/:versionId/clone",
    jsonBody,
    validate({ params: sessionVersionParamsSchema, body: clonePlanVersionRequestSchema }),
    async (req, res, next) => {
      try {
        const { sessionId, versionId } = sessionVersionParamsSchema.parse(req.validated?.params);
        const body = clonePlanVersionRequestSchema.parse(req.validated?.body);
        const result = await clonePlanVersion(deps.db, {
          actorId: requireSession(req).sub,
          sessionId,
          versionId,
          body,
          requestId: req.id,
        });
        res.status(201).json(sessionTemplateVersionResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  // 10. POST /api/session-templates/:sessionId/versions/:versionId/submit-review
  router.post(
    "/:sessionId/versions/:versionId/submit-review",
    jsonBody,
    validate({ params: sessionVersionParamsSchema, body: submitPlanVersionReviewRequestSchema }),
    async (req, res, next) => {
      try {
        const { sessionId, versionId } = sessionVersionParamsSchema.parse(req.validated?.params);
        const body = submitPlanVersionReviewRequestSchema.parse(req.validated?.body);
        const result = await submitPlanForReview(deps.db, {
          actorId: requireSession(req).sub,
          sessionId,
          versionId,
          body,
          requestId: req.id,
        });
        res.status(200).json(sessionTemplateVersionResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  // 11. POST /api/session-templates/:sessionId/versions/:versionId/revalidate
  router.post(
    "/:sessionId/versions/:versionId/revalidate",
    jsonBody,
    validate({ params: sessionVersionParamsSchema, body: revalidatePlanVersionRequestSchema }),
    async (req, res, next) => {
      try {
        const { sessionId, versionId } = sessionVersionParamsSchema.parse(req.validated?.params);
        const body = revalidatePlanVersionRequestSchema.parse(req.validated?.body);
        const result = await revalidatePlanVersion(deps.db, {
          actorId: requireSession(req).sub,
          sessionId,
          versionId,
          body,
          requestId: req.id,
        });
        res.status(200).json(sessionTemplateVersionResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  // 12. POST /api/session-templates/:sessionId/versions/:versionId/approve
  router.post(
    "/:sessionId/versions/:versionId/approve",
    jsonBody,
    validate({ params: sessionVersionParamsSchema, body: approvePlanVersionRequestSchema }),
    async (req, res, next) => {
      try {
        const { sessionId, versionId } = sessionVersionParamsSchema.parse(req.validated?.params);
        const body = approvePlanVersionRequestSchema.parse(req.validated?.body);
        const result = await approvePlanVersion(deps.db, {
          actorId: requireSession(req).sub,
          sessionId,
          versionId,
          body,
          requestId: req.id,
        });
        res.status(200).json(sessionTemplateVersionResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  // 13. POST /api/session-templates/:sessionId/versions/:versionId/reject
  router.post(
    "/:sessionId/versions/:versionId/reject",
    jsonBody,
    validate({ params: sessionVersionParamsSchema, body: rejectPlanVersionRequestSchema }),
    async (req, res, next) => {
      try {
        const { sessionId, versionId } = sessionVersionParamsSchema.parse(req.validated?.params);
        const body = rejectPlanVersionRequestSchema.parse(req.validated?.body);
        const result = await rejectPlanVersion(deps.db, {
          actorId: requireSession(req).sub,
          sessionId,
          versionId,
          body,
          requestId: req.id,
        });
        res.status(200).json(sessionTemplateVersionResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  // 14. POST /api/session-templates/:sessionId/versions/:versionId/archive
  router.post(
    "/:sessionId/versions/:versionId/archive",
    jsonBody,
    validate({ params: sessionVersionParamsSchema, body: archivePlanVersionRequestSchema }),
    async (req, res, next) => {
      try {
        const { sessionId, versionId } = sessionVersionParamsSchema.parse(req.validated?.params);
        const body = archivePlanVersionRequestSchema.parse(req.validated?.body);
        const result = await archivePlanVersion(deps.db, {
          actorId: requireSession(req).sub,
          sessionId,
          versionId,
          body,
          requestId: req.id,
        });
        res.status(200).json(sessionTemplateVersionResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  // 15. POST /api/session-templates/:sessionId/generate-plan (Async 202)
  router.post(
    "/:sessionId/generate-plan",
    jsonBody,
    validate({ params: sessionParamsSchema, body: generatePlanRequestSchema }),
    async (req, res, next) => {
      try {
        const { sessionId } = sessionParamsSchema.parse(req.validated?.params);
        const body = generatePlanRequestSchema.parse(req.validated?.body);
        const rawKey = req.header("idempotency-key");
        const idempotencyKey = rawKey && rawKey.trim().length > 0 ? rawKey.trim() : undefined;
        const result = await enqueuePlanGenerationRun(deps, {
          actorId: requireSession(req).sub,
          sessionId,
          body,
          idempotencyKey,
          requestId: req.id,
        });
        res.status(202).json(createAiRunResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  // 16. GET /api/session-templates/:sessionId/versions/:versionId/history
  router.get(
    "/:sessionId/versions/:versionId/history",
    validate({ params: sessionVersionParamsSchema }),
    async (req, res, next) => {
      try {
        const { sessionId, versionId } = sessionVersionParamsSchema.parse(req.validated?.params);
        const result = await getPlanVersionHistory(
          deps.db,
          requireSession(req).sub,
          sessionId,
          versionId,
        );
        res.status(200).json(sessionTemplateVersionHistoryResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
