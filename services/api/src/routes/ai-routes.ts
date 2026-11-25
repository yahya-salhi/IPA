import { Router } from "express";
import { z } from "zod";
import {
  aiRunDetailSchema,
  aiRunEventsResponseSchema,
  aiRunListQuerySchema,
  aiRunListResponseSchema,
  aiStatusResponseSchema,
  createAiRunRequestSchema,
  createAiRunResponseSchema,
  updateAiRuntimeToggleRequestSchema,
} from "@ipa/contracts";
import type { AppDeps } from "../app-deps.js";
import { requireAuth, requireRole, requireSession } from "../http/session.js";
import { validate } from "../http/validation.js";
import {
  createAiRun,
  getAiRunDetail,
  getAiRunEvents,
  listAiRuns,
  retryAiRun,
} from "../services/ai-runs-service.js";
import { getAiStatus, updateAiRuntimeToggle } from "../services/ai-status-service.js";
import { publishPendingOutboxBatch } from "../services/ai-worker-service.js";

const runParamsSchema = z.object({ runId: z.uuid() });

export function makeAiRouter(deps: AppDeps): Router {
  const router = Router();

  router.use(requireAuth(deps.env));
  router.use(requireRole("formateur"));

  router.get("/status", async (_req, res, next) => {
    try {
      const status = await getAiStatus(deps);
      res.status(200).json(aiStatusResponseSchema.parse(status));
    } catch (error) {
      next(error);
    }
  });

  router.patch(
    "/status",
    validate({ body: updateAiRuntimeToggleRequestSchema }),
    async (req, res, next) => {
      try {
        const body = req.validated?.body as { enabled: boolean; reason?: string };
        await updateAiRuntimeToggle(deps.db, {
          actorId: requireSession(req).sub,
          enabled: body.enabled,
          reason: body.reason,
        });
        if (body.enabled) {
          try {
            await publishPendingOutboxBatch(deps, { limit: 20 });
          } catch (err) {
            deps.logger.warn(
              { err },
              "Immediate outbox drain after re-enabling AI failed; worker sweep will retry",
            );
          }
        }
        const status = await getAiStatus(deps);
        res.status(200).json(aiStatusResponseSchema.parse(status));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/runs",
    validate({ body: createAiRunRequestSchema }),
    async (req, res, next) => {
      try {
        const body = req.validated?.body as z.infer<typeof createAiRunRequestSchema>;
        const rawKey = req.header("idempotency-key");
        const idempotencyKey = rawKey && rawKey.trim().length > 0 ? rawKey.trim() : undefined;
        const result = await createAiRun(deps, {
          actorId: requireSession(req).sub,
          body,
          idempotencyKey,
        });
        res.status(202).json(createAiRunResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/runs",
    validate({ query: aiRunListQuerySchema }),
    async (req, res, next) => {
      try {
        const query = req.validated?.query as z.infer<typeof aiRunListQuerySchema>;
        const listing = await listAiRuns(deps.db, requireSession(req).sub, query);
        res.status(200).json(aiRunListResponseSchema.parse(listing));
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/runs/:runId",
    validate({ params: runParamsSchema }),
    async (req, res, next) => {
      try {
        const { runId } = req.validated?.params as { runId: string };
        const detail = await getAiRunDetail(deps.db, requireSession(req).sub, runId);
        res.status(200).json(aiRunDetailSchema.parse(detail));
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/runs/:runId/events",
    validate({ params: runParamsSchema }),
    async (req, res, next) => {
      try {
        const { runId } = req.validated?.params as { runId: string };
        const events = await getAiRunEvents(deps.db, requireSession(req).sub, runId);
        res.status(200).json(aiRunEventsResponseSchema.parse(events));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/runs/:runId/retry",
    validate({ params: runParamsSchema }),
    async (req, res, next) => {
      try {
        const { runId } = req.validated?.params as { runId: string };
        const retried = await retryAiRun(deps, {
          actorId: requireSession(req).sub,
          runId,
        });
        res.status(202).json(createAiRunResponseSchema.parse(retried));
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
