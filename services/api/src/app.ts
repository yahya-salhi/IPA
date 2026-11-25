import express from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { requestContext } from "./http/request-context.js";
import { errorEnvelope, errorMiddleware } from "./http/errors.js";
import { makeAuthRouter } from "./routes/auth-routes.js";
import { makeSubjectRouter } from "./routes/subject-routes.js";
import { makeCurriculumRouter } from "./routes/curriculum-routes.js";
import { makeHealthRouter } from "./routes/health-routes.js";
import type { AppConfig } from "./app-deps.js";
import { createDefaultReReviewMarkers } from "./ports/downstream-rereview-marker.js";
import { createHttpSourceParser } from "./services/ai-engine-parser.js";

export function createApp(config: AppConfig): express.Express {
  const deps = {
    ...config,
    parser:
      config.parser ??
      createHttpSourceParser(config.env.AI_ENGINE_URL, config.env.AI_ENGINE_TIMEOUT_MS),
    reReviewMarkers: config.reReviewMarkers ?? createDefaultReReviewMarkers(),
  };
  const app = express();

  app.disable("x-powered-by");
  if (deps.env.NODE_ENV === "production") {
    // behind the compose nginx reverse proxy
    app.set("trust proxy", 1);
  }

  // Fixed middleware order (code-standards §5): security headers, cookies, body
  // parsing, then request-id → logging; auth/authorization/validation live on routers.
  app.use(helmet());
  app.use(cookieParser());
  app.use(express.json({ limit: "100kb" }));
  app.use(requestContext(deps.logger));

  app.use("/api/auth", makeAuthRouter(deps));
  app.use("/api/subjects", makeSubjectRouter(deps));
  app.use("/api/curriculum", makeCurriculumRouter(deps));
  app.use("/api", makeHealthRouter(deps));

  app.use((req, res) => {
    res.status(404).json(errorEnvelope("NOT_FOUND", req.id, "Ressource introuvable.", []));
  });

  app.use(errorMiddleware());

  return app;
}
