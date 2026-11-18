import type { Logger } from "pino";
import type { Db } from "./db/client.js";
import type { ApiEnv } from "./env.js";
import type { SourceParser } from "./ports/source-parser.js";

export interface AppDeps {
  env: ApiEnv;
  db: Db;
  logger: Logger;
  /** Injected in tests; production uses the HTTP adapter to the Python engine. */
  parser: SourceParser;
}

export interface AppConfig extends Omit<AppDeps, "parser"> {
  parser?: SourceParser;
}
