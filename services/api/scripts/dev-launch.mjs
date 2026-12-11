#!/usr/bin/env node
/**
 * Allowlist-filtering local development launcher (ADR-10 Decision 10 Conditions 3 & 6).
 * Reads root `.env` and `services/api/.env` and spawns `tsx watch` with ONLY the
 * environment variables authorized for the target runtime role (`api` or `worker`),
 * preventing Owner/migration/provisioning credentials or peer DB URLs from entering
 * the child process's `process.env`.
 */
import { existsSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const mode = process.argv[2];
if (mode !== "api" && mode !== "worker") {
  console.error("Usage: node scripts/dev-launch.mjs <api|worker>");
  process.exit(1);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(here, "..");
const repoRoot = path.resolve(apiDir, "..", "..");

const SHARED_RUNTIME_KEYS = [
  "NODE_ENV",
  "LOG_LEVEL",
  "MAX_UPLOAD_BYTES",
  "STORAGE_ROOT",
  "MAX_PAGES",
  "AI_ENGINE_URL",
  "AI_ENGINE_TIMEOUT_MS",
  "REDIS_URL",
  "AI_ENABLED",
  "AI_RUN_MAX_ATTEMPTS",
  "AI_RUN_TIMEOUT_MS",
  "AI_WORKER_LEASE_MS",
  "AI_WORKER_CONCURRENCY",
  "AI_OUTBOX_POLL_MS",
  "AI_REAPER_POLL_MS",
];

const ROLE_ALLOWLIST = {
  api: new Set([...SHARED_RUNTIME_KEYS, "PORT", "API_DATABASE_URL", "SESSION_SECRET"]),
  worker: new Set([...SHARED_RUNTIME_KEYS, "WORKER_DATABASE_URL"]),
};

const SYSTEM_PASSTHROUGH_PREFIXES = [
  "PATH",
  "PATHEXT",
  "SystemRoot",
  "SYSTEMROOT",
  "ComSpec",
  "COMSPEC",
  "TEMP",
  "TMP",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "NODE_OPTIONS",
  "FORCE_COLOR",
  "NO_COLOR",
  "TERM",
  "TZ",
];

function parseEnvFile(filePath) {
  const result = {};
  if (!existsSync(filePath)) return result;
  const content = readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx < 1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

const mergedFileEnv = {
  ...parseEnvFile(path.join(repoRoot, ".env")),
  ...parseEnvFile(path.join(apiDir, ".env")),
};

const allowlist = ROLE_ALLOWLIST[mode];
const childEnv = {};

for (const key of SYSTEM_PASSTHROUGH_PREFIXES) {
  if (process.env[key] !== undefined) {
    childEnv[key] = process.env[key];
  }
}

for (const key of allowlist) {
  if (mergedFileEnv[key] !== undefined) {
    childEnv[key] = mergedFileEnv[key];
  }
  if (process.env[key] !== undefined) {
    childEnv[key] = process.env[key];
  }
}

const entry = mode === "api" ? "src/index.ts" : "src/worker.ts";
const require = createRequire(import.meta.url);
const tsxCli = require.resolve("tsx/cli");
const child = spawn(process.execPath, [tsxCli, "watch", entry], {
  cwd: apiDir,
  env: childEnv,
  stdio: "inherit",
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
