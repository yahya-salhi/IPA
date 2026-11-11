import { Router } from "express";
import { sql } from "drizzle-orm";
import type { AppDeps } from "../app-deps.js";

export function makeHealthRouter(deps: AppDeps): Router {
  const router = Router();

  // Liveness: the process is up. No dependency checks — used for restart decisions.
  router.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });

  // Readiness: dependencies reachable — the compose startup order gates on this.
  router.get("/ready", async (_req, res) => {
    try {
      await deps.db.execute(sql`SELECT 1`);
      res.status(200).json({ status: "ready" });
    } catch (error) {
      _req.log.error({ err: error }, "readiness check failed");
      res.status(503).json({ status: "unavailable" });
    }
  });

  return router;
}
