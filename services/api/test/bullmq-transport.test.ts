import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Worker } from "bullmq";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBullMqQueue, createRedisClient } from "../src/services/ai-queue-bullmq.js";

const REDIS_CONTAINER = "ipa-test-redis-bullmq";
const REDIS_PORT = 56379;
const REDIS_URL = `redis://127.0.0.1:${REDIS_PORT}`;

let redisReady = false;

beforeAll(async () => {
  try {
    execSync(`docker rm -f ${REDIS_CONTAINER}`, { stdio: "ignore" });
  } catch {
    // not present
  }
  execSync(
    `docker run --rm -d --name ${REDIS_CONTAINER} -p 127.0.0.1:${REDIS_PORT}:6379 redis:7-alpine`,
    { stdio: "ignore" },
  );
  for (let i = 0; i < 40; i += 1) {
    try {
      const out = execSync(`docker exec ${REDIS_CONTAINER} redis-cli ping`, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      if (out.trim() === "PONG") {
        redisReady = true;
        break;
      }
    } catch {
      // still booting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}, 60_000);

afterAll(() => {
  try {
    execSync(`docker rm -f ${REDIS_CONTAINER}`, { stdio: "ignore" });
  } catch {
    // already gone
  }
});

describe("BullMQ real Redis transport & jobId deduplication", () => {
  it("delivers queued jobs once per bullmq jobId and cleanly drains on shutdown", async () => {
    expect(redisReady).toBe(true);

    const queueName = `ai-runs-test-${randomUUID().slice(0, 8)}`;
    const queue = createBullMqQueue(REDIS_URL, queueName);
    const received: Array<{ jobId: string | undefined; runId: string }> = [];

    const runId = randomUUID();
    const jobId = `${runId}:e1:a1`;

    // Enqueue the same bullmq jobId twice before starting worker -> BullMQ deduplicates it.
    await queue.enqueue({
      queueName,
      jobName: "source_grounding_check",
      jobId,
      payload: { runId, retryEpoch: 1 },
    });
    await queue.enqueue({
      queueName,
      jobName: "source_grounding_check",
      jobId,
      payload: { runId, retryEpoch: 1 },
    });

    const workerRedis = createRedisClient(REDIS_URL);
    const worker = new Worker<{ runId: string; retryEpoch: number }>(
      queueName,
      async (job) => {
        received.push({ jobId: job.id, runId: job.data.runId });
      },
      { connection: workerRedis, concurrency: 1 },
    );

    const deadline = Date.now() + 5_000;
    while (received.length < 1 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
    // Brief settle window to ensure no duplicate second delivery occurs
    await new Promise((r) => setTimeout(r, 200));

    await worker.close();
    await workerRedis.quit().catch(() => {
      workerRedis.disconnect();
    });
    await queue.close();

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual({ jobId, runId });
  });
});
