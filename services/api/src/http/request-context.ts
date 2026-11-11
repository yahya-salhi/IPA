import crypto from "node:crypto";
import type { RequestHandler } from "express";
import type { Logger } from "pino";
import type { SessionClaims } from "./session.js";

declare module "express-serve-static-core" {
  interface Request {
    id: string;
    log: Logger;
    session?: SessionClaims;
    validated?: Partial<Record<"body" | "params" | "query", unknown>>;
  }
}

/** request-id → logging (fixed middleware order, code-standards §5). */
export function requestContext(logger: Logger): RequestHandler {
  return (req, res, next) => {
    req.id = crypto.randomUUID();
    req.log = logger.child({ request_id: req.id });
    const startedAt = Date.now();
    res.on("finish", () => {
      // Never log bodies, cookies or authorization headers — secrets-safe logging.
      req.log.info(
        {
          method: req.method,
          url: req.url,
          status: res.statusCode,
          duration_ms: Date.now() - startedAt,
        },
        "request completed",
      );
    });
    next();
  };
}
