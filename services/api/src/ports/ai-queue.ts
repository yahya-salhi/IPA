export interface EnqueueAiJobInput {
  queueName: string;
  jobName: string;
  jobId: string;
  payload: Record<string, unknown>;
}

/**
 * Transport port for enqueueing durable PostgreSQL outbox jobs to Redis/BullMQ.
 * Injected in tests so Redis-outage, crash-between-enqueue-and-commit, and
 * in-process contract tests stay deterministic.
 */
export interface AiRunQueue {
  enqueue(input: EnqueueAiJobInput): Promise<void>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}
