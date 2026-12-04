import pino from "pino";
import { loadApiEnv } from "./env.js";
import { assertDatabaseIdentity, createDbFromUrl } from "./db/client.js";
import { createApp } from "./app.js";
import { createHttpAiEngineClient } from "./services/ai-engine-client-http.js";
import { createBullMqQueue } from "./services/ai-queue-bullmq.js";

const env = loadApiEnv();
const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: ["password", "passwordHash", "req.headers.cookie", "req.headers.authorization"],
    censor: "[REDACTED]",
  },
});

const { db, client } = createDbFromUrl(env.API_DATABASE_URL);
try {
  await assertDatabaseIdentity(client, "ipa_api");
} catch (error) {
  logger.fatal(
    { reason: error instanceof Error ? error.message : String(error) },
    "API startup aborted: PostgreSQL runtime identity check failed",
  );
  await client.end({ timeout: 5 });
  process.exit(1);
}

const aiEngineClient = createHttpAiEngineClient(env.AI_ENGINE_URL, env.AI_RUN_TIMEOUT_MS);
const aiQueue = createBullMqQueue(env.REDIS_URL);
const app = createApp({ env, db, logger, aiEngineClient, aiQueue });

const server = app.listen(env.PORT, () => {
  logger.info(`API listening on port ${env.PORT} (${env.NODE_ENV})`);
});

async function shutdown(signal: string): Promise<void> {
  logger.info(`${signal} received - shutting down`);
  server.close();
  await aiQueue.close();
  await client.end({ timeout: 5 });
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
