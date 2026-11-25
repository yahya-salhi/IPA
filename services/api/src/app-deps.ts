import type { Logger } from "pino";
import type { Db } from "./db/client.js";
import type { ApiEnv } from "./env.js";
import type { DownstreamReReviewMarker } from "./ports/downstream-rereview-marker.js";
import type { SourceParser } from "./ports/source-parser.js";

export interface AppDeps {
  env: ApiEnv;
  db: Db;
  logger: Logger;
  /** Injected in tests; production uses the HTTP adapter to the Python engine. */
  parser: SourceParser;
  /** Injected downstream re-review markers run atomically on official curriculum progression. */
  reReviewMarkers: readonly DownstreamReReviewMarker[];
}

export interface AppConfig extends Omit<AppDeps, "parser" | "reReviewMarkers"> {
  parser?: SourceParser;
  reReviewMarkers?: readonly DownstreamReReviewMarker[];
}
