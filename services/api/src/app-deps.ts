import type { Logger } from "pino";
import type { Db } from "./db/client.js";
import type { ApiEnv } from "./env.js";

export interface AppDeps {
  env: ApiEnv;
  db: Db;
  logger: Logger;
}
