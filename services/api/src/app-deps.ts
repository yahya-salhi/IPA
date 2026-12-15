import type { Logger } from "pino";
import type { Db } from "./db/client.js";
import type { AppConfigEnv } from "./env.js";
import type { AiEngineClient } from "./ports/ai-engine-client.js";
import type { AiRunQueue } from "./ports/ai-queue.js";
import type { DownstreamReReviewMarker } from "./ports/downstream-rereview-marker.js";
import type { SourceParser } from "./ports/source-parser.js";

export interface AppDeps {
  env: AppConfigEnv;
  db: Db;
  logger: Logger;
  /** Injected in tests; production uses the HTTP adapter to the Python engine. */
  parser: SourceParser;
  /** Injected downstream re-review markers run atomically on official curriculum progression. */
  reReviewMarkers: readonly DownstreamReReviewMarker[];
  /** Injected in tests; production uses the HTTP NDJSON client to Python ai-engine. */
  aiEngineClient: AiEngineClient;
  /** Injected in tests; production uses BullMQ over Redis as execution transport. */
  aiQueue: AiRunQueue;
}

export interface AppConfig
  extends Omit<AppDeps, "parser" | "reReviewMarkers" | "aiEngineClient" | "aiQueue"> {
  parser?: SourceParser;
  reReviewMarkers?: readonly DownstreamReReviewMarker[];
  aiEngineClient?: AiEngineClient;
  aiQueue?: AiRunQueue;
}
