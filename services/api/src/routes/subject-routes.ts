import express, { Router } from "express";
import { z } from "zod";
import {
  subjectCreateInputSchema,
  subjectDeleteResponseSchema,
  subjectListResponseSchema,
  subjectSchema,
  subjectUpdateInputSchema,
  type SubjectCreateInput,
  type SubjectUpdateInput,
} from "@ipa/contracts";
import * as subjectsService from "../services/subjects-service.js";
import { requireAuth, requireRole, requireSession } from "../http/session.js";
import { validate } from "../http/validation.js";
import type { AppDeps } from "../app-deps.js";

const subjectParamsSchema = z.object({ subjectId: z.uuid() });

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export function makeSubjectRouter(deps: AppDeps): Router {
  const router = Router();

  // Authorization first (fixed middleware order): auth and role checks run
  // before JSON parsing and any resource lookup, so a 401/403 rejects before
  // untrusted payloads are parsed and never reveals whether a subject exists.
  router.use(requireAuth(deps.env));
  router.use(requireRole("formateur")); // apprenant access to subjects comes with ticket 16
  router.use(express.json({ limit: "100kb" }));

  router.get("/", validate({ query: listQuerySchema }), async (req, res, next) => {
    try {
      const query = req.validated?.query as { limit: number; offset: number };
      const subjectsList = await subjectsService.listSubjects(
        deps.db,
        requireSession(req).sub,
        query,
      );
      res.status(200).json(subjectListResponseSchema.parse({ subjects: subjectsList }));
    } catch (error) {
      next(error);
    }
  });

  router.post("/", validate({ body: subjectCreateInputSchema }), async (req, res, next) => {
    try {
      const input = req.validated?.body as SubjectCreateInput;
      const created = await subjectsService.createSubject(deps.db, requireSession(req), input);
      res.status(201).json(subjectSchema.parse(created));
    } catch (error) {
      next(error);
    }
  });

  router.get("/:subjectId", validate({ params: subjectParamsSchema }), async (req, res, next) => {
    try {
      const { subjectId } = req.validated?.params as { subjectId: string };
      const subject = await subjectsService.getSubject(deps.db, requireSession(req).sub, subjectId);
      res.status(200).json(subjectSchema.parse(subject));
    } catch (error) {
      next(error);
    }
  });

  router.patch(
    "/:subjectId",
    validate({ params: subjectParamsSchema, body: subjectUpdateInputSchema }),
    async (req, res, next) => {
      try {
        const { subjectId } = req.validated?.params as { subjectId: string };
        const input = req.validated?.body as SubjectUpdateInput;
        const updated = await subjectsService.updateSubject(
          deps.db,
          requireSession(req),
          subjectId,
          input,
        );
        res.status(200).json(subjectSchema.parse(updated));
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete(
    "/:subjectId",
    validate({ params: subjectParamsSchema }),
    async (req, res, next) => {
      try {
        const { subjectId } = req.validated?.params as { subjectId: string };
        const result = await subjectsService.deleteEmptySubject(
          deps.db,
          requireSession(req),
          subjectId,
        );
        res.status(200).json(subjectDeleteResponseSchema.parse(result));
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
