import pino from "pino";
import { loadEnv } from "./env.js";
import { createDb } from "./db/client.js";
import { createApp } from "./app.js";

const env = loadEnv();
const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: ["password", "passwordHash", "req.headers.cookie", "req.headers.authorization"],
    censor: "[REDACTED]",
  },
});

const { db, client } = createDb(env);
const app = createApp({ env, db, logger });

const server = app.listen(env.PORT, () => {
  logger.info(`API listening on port ${env.PORT} (${env.NODE_ENV})`);
});

async function shutdown(signal: string): Promise<void> {
  logger.info(`${signal} received - shutting down`);
  server.close();
  await client.end({ timeout: 5 });
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
