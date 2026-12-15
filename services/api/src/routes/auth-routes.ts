import express, { Router } from "express";
import { authSessionSchema, loginRequestSchema, type LoginRequest } from "@ipa/contracts";
import { authenticate } from "../services/auth-service.js";
import {
  createSessionToken,
  requireAuth,
  requireSession,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "../http/session.js";
import { unauthenticatedError } from "../http/errors.js";
import { validate } from "../http/validation.js";
import type { AppDeps } from "../app-deps.js";

export function makeAuthRouter(deps: AppDeps): Router {
  const router = Router();

  router.post(
    "/login",
    express.json({ limit: "100kb" }),
    validate({ body: loginRequestSchema }),
    async (req, res, next) => {
      try {
        const body = req.validated?.body as LoginRequest;
        const claims = await authenticate(deps.db, body.username, body.password);
        if (!claims) {
          // Same envelope for unknown username and wrong password — no enumeration.
          throw unauthenticatedError("Identifiants incorrects.");
        }
        const token = await createSessionToken(claims, deps.env.SESSION_SECRET);
        res.cookie(SESSION_COOKIE, token, sessionCookieOptions(deps.env, req.secure));
        res.status(200).json(
          authSessionSchema.parse({
            user: {
              id: claims.sub,
              username: claims.username,
              displayName: claims.displayName,
              roles: claims.roles,
            },
          }),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  router.get("/me", requireAuth(deps.env), (req, res, next) => {
    try {
      const claims = requireSession(req);
      res.status(200).json(
        authSessionSchema.parse({
          user: {
            id: claims.sub,
            username: claims.username,
            displayName: claims.displayName,
            roles: claims.roles,
          },
        }),
      );
    } catch (error) {
      next(error);
    }
  });

  // Clearing an invalid cookie is harmless, so logout stays unauthenticated.
  router.post("/logout", (_req, res) => {
    res.clearCookie(SESSION_COOKIE, sessionCookieOptions(deps.env, _req.secure));
    res.status(204).send();
  });

  return router;
}
