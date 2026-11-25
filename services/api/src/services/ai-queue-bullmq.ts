import { Queue } from "bullmq";
import { Redis } from "ioredis";
import type { AiRunQueue, EnqueueAiJobInput } from "../ports/ai-queue.js";

export function createRedisClient(redisUrl: string): Redis {
  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    retryStrategy: (times: number) => Math.min(times * 250, 2_000),
  });
  // Prevent unhandled ioredis 'error' events from crashing API/worker during Redis outages.
  client.on("error", () => {
    // Transactional PostgreSQL outbox recovers once Redis returns.
  });
  return client;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms),
    ),
  ]);
}

export function createBullMqQueue(redisUrl: string, queueName = "ai-runs"): AiRunQueue {
  let redis: Redis | null = null;
  let queue: Queue | null = null;

  function ensureInitialized(): { redis: Redis; queue: Queue } {
    if (!redis || !queue) {
      redis = createRedisClient(redisUrl);
      queue = new Queue(queueName, {
        connection: redis,
        defaultJobOptions: {
          attempts: 1, // Retries are durably orchestrated by PostgreSQL outbox + reaper (D-16).
          removeOnComplete: 500,
          removeOnFail: 1000,
        },
      });
      queue.on("error", () => {
        // Transactional outbox recovers once Redis returns.
      });
    }
    return { redis, queue };
  }

  return {
    async enqueue(input: EnqueueAiJobInput): Promise<void> {
      const { redis: r, queue: q } = ensureInitialized();
      await withTimeout(r.ping(), 2_000, "Redis ping");
      await withTimeout(
        q.add(input.jobName, input.payload, { jobId: input.jobId }),
        2_500,
        "BullMQ enqueue",
      );
    },

    async ping(): Promise<boolean> {
      try {
        const { redis: r } = ensureInitialized();
        const pong = await withTimeout(r.ping(), 1_500, "Redis ping");
        return pong === "PONG";
      } catch {
        return false;
      }
    },

    async close(): Promise<void> {
      if (queue) {
        await queue.close();
        queue = null;
      }
      if (redis) {
        await redis.quit().catch(() => {
          redis?.disconnect();
        });
        redis = null;
      }
    },
  };
}
