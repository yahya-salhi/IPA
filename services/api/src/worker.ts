import { Worker } from "bullmq";
import { assertDatabaseIdentity, createDbFromUrl } from "./db/client.js";
import { loadWorkerEnv } from "./env.js";
import { createAppLogger } from "./http/logger.js";
import { createHttpAiEngineClient } from "./services/ai-engine-client-http.js";
import { createHttpSourceParser } from "./services/ai-engine-parser.js";
import { createBullMqQueue, createRedisClient } from "./services/ai-queue-bullmq.js";
import {
  processAiRunJob,
  publishPendingOutboxBatch,
  reapExpiredLeases,
  type PlanCapableAiWorkerDeps,
} from "./services/ai-worker-service.js";

const env = loadWorkerEnv();
const logger = createAppLogger(env.LOG_LEVEL);

const { db, client } = createDbFromUrl(env.WORKER_DATABASE_URL);
try {
  await assertDatabaseIdentity(client, "ipa_worker");
} catch (error) {
  logger.fatal(
    { reason: error instanceof Error ? error.message : String(error) },
    "Worker startup aborted: PostgreSQL runtime identity check failed",
  );
  await client.end({ timeout: 5 });
  process.exit(1);
}

const parser = createHttpSourceParser(env.AI_ENGINE_URL, env.AI_ENGINE_TIMEOUT_MS);
const aiEngineClient = createHttpAiEngineClient(env.AI_ENGINE_URL, env.AI_RUN_TIMEOUT_MS);
const aiQueue = createBullMqQueue(env.REDIS_URL);
// Production worker executes every workflow, including `pedagogical_plan_generation`:
// statically require the plan-capable AI Engine client (Ticket 08, ADR-10 D9 Clarification 4).
const workerDeps: PlanCapableAiWorkerDeps = {
  env,
  db,
  logger,
  parser,
  aiEngineClient,
  aiQueue,
};
const workerId = `ipa-worker-${process.pid}`;

const workerRedis = createRedisClient(env.REDIS_URL);

const bullWorker = new Worker<{ runId: string; retryEpoch: number }>(
  "ai-runs",
  async (job) => {
    const runId = job.data?.runId;
    const retryEpoch = Number(job.data?.retryEpoch ?? 1);
    if (typeof runId !== "string" || !Number.isInteger(retryEpoch) || retryEpoch < 1) {
      logger.warn({ jobId: job.id }, "Ignoring malformed ai-runs BullMQ payload");
      return;
    }
    const result = await processAiRunJob(workerDeps, { runId, retryEpoch, workerId });
    logger.info({ runId, retryEpoch, ...result }, "Processed AI run job");
  },
  {
    connection: workerRedis,
    concurrency: env.AI_WORKER_CONCURRENCY,
  },
);

bullWorker.on("error", (err) => {
  logger.warn({ err }, "BullMQ worker connection error (PostgreSQL outbox remains authoritative)");
});

let outboxRunning = false;
const outboxTimer = setInterval(() => {
  if (outboxRunning) return;
  outboxRunning = true;
  void publishPendingOutboxBatch(workerDeps, { limit: 20 })
    .catch((err) => {
      logger.warn({ err }, "Outbox publisher sweep failed");
    })
    .finally(() => {
      outboxRunning = false;
    });
}, env.AI_OUTBOX_POLL_MS);

let reaperRunning = false;
const reaperTimer = setInterval(() => {
  if (reaperRunning) return;
  reaperRunning = true;
  void reapExpiredLeases(workerDeps)
    .catch((err) => {
      logger.warn({ err }, "Lease reaper sweep failed");
    })
    .finally(() => {
      reaperRunning = false;
    });
}, env.AI_REAPER_POLL_MS);

logger.info(
  {
    workerId,
    concurrency: env.AI_WORKER_CONCURRENCY,
    aiEnabled: env.AI_ENABLED,
  },
  "IPA AI worker started",
);

async function shutdown(signal: string): Promise<void> {
  logger.info(`${signal} received - draining AI worker`);
  clearInterval(outboxTimer);
  clearInterval(reaperTimer);
  await bullWorker.close();
  await workerRedis.quit().catch(() => {
    workerRedis.disconnect();
  });
  await aiQueue.close();
  await client.end({ timeout: 5 });
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
