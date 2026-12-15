#!/usr/bin/env node
/**
 * Authoritative cross-platform CI layer orchestrator (ADR-10 Decisions 11 & 12).
 *
 * Shared by both `.github/workflows/ci.yml` (`ubuntu-latest`) and
 * `infra/scripts/run-ci.ps1` (Windows PowerShell 5.1) via root `npm run ci:layer1`..`ci:layer4`.
 *
 * Guarantees:
 * - Single authoritative definition of Layers 1..4 and strict fail-fast order.
 * - Zero silent package installs (`npm ci` / `uv sync` / `pip install`) or `docker pull`.
 * - Strict zero-external-LLM environment (`AI_PROVIDER=mock`, `AI_ALLOW_CLOUD_PROVIDERS=false`,
 *   `AI_ENVIRONMENT=test`) with cloud/provider credentials stripped from child environments.
 * - Distinct exit codes: 0 = pass, 2 = missing prerequisite / invalid usage, 1+ = layer failure.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");
const aiEngineDir = path.join(repoRoot, "services", "ai-engine");

const STRIPPED_PROVIDER_ENV_KEYS = [
  "OPENAI_API_KEY",
  "OPENAI_MODEL",
  "OPENAI_EMBEDDING_MODEL",
  "GEMINI_API_KEY",
  "GEMINI_MODEL",
  "GEMINI_EMBEDDING_MODEL",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_MODEL",
  "OPENROUTER_API_KEY",
  "OPENROUTER_MODEL",
  "OPENROUTER_EMBEDDING_MODEL",
  "VLLM_API_KEY",
  "VLLM_BASE_URL",
  "VLLM_MODEL",
  "VLLM_EMBEDDING_MODEL",
  "OLLAMA_BASE_URL",
  "OLLAMA_MODEL",
  "EMBEDDING_MODEL",
  "AI_TEXT_PROVIDER",
  "AI_TEXT_MODEL",
  "AI_STRUCTURED_PROVIDER",
  "AI_STRUCTURED_MODEL",
  "AI_EMBEDDING_PROVIDER",
  "AI_EMBEDDING_MODEL",
  "AI_CLASSIFICATION_PROVIDER",
  "AI_CLASSIFICATION_MODEL",
  "AI_RERANK_PROVIDER",
  "AI_RERANK_MODEL",
];

function buildDeterministicCiEnv(options = {}) {
  const env = { ...process.env };
  for (const key of STRIPPED_PROVIDER_ENV_KEYS) {
    delete env[key];
  }
  env.NO_COLOR = "1";
  if (options.hermeticPythonUnit === true) {
    // Keep Pydantic BaseSettings tests hermetic: tests assert default fail-closed values
    // (missing AI_PROVIDER, default AI_ENVIRONMENT=production, default AI_ALLOW_CLOUD_PROVIDERS=false).
    delete env.AI_PROVIDER;
    delete env.AI_ENVIRONMENT;
    delete env.AI_ENGINE_ENABLED;
    delete env.AI_ALLOW_CLOUD_PROVIDERS;
    return env;
  }
  env.AI_PROVIDER = "mock";
  env.AI_ALLOW_CLOUD_PROVIDERS = "false";
  env.AI_ENVIRONMENT = "test";
  return env;
}

function resolveVenvBinary(toolName) {
  const isWin = process.platform === "win32";
  const binDir = isWin ? "Scripts" : "bin";
  const fileName = isWin ? `${toolName}.exe` : toolName;
  const candidate = path.join(aiEngineDir, ".venv", binDir, fileName);
  if (!existsSync(candidate)) {
    console.error(
      `[CI PREREQUISITE MISSING] Python tool '${toolName}' not found at ${candidate}.`,
    );
    console.error(
      "Run one-time preparation before offline CI: cd services/ai-engine && uv sync --frozen",
    );
    process.exit(2);
  }
  return candidate;
}

function runCommand(label, command, args, options = {}) {
  const cwd = options.cwd ?? repoRoot;
  console.log(`\n==> [${label}]`);
  const result = spawnSync(command, args, {
    cwd,
    env: buildDeterministicCiEnv({ hermeticPythonUnit: options.hermeticPythonUnit === true }),
    stdio: "inherit",
    shell: false,
  });

  if (result.error) {
    console.error(`[CI ERROR] Failed to launch '${label}': ${result.error.message}`);
    process.exit(2);
  }
  if (typeof result.status === "number" && result.status !== 0) {
    console.error(`[CI FAILED] Step '${label}' exited with code ${result.status}.`);
    process.exit(result.status);
  }
  if (result.signal) {
    console.error(`[CI FAILED] Step '${label}' terminated by signal ${result.signal}.`);
    process.exit(1);
  }
}

function runNpm(label, npmArgs) {
  const npmExecPath = process.env.npm_execpath;
  if (
    typeof npmExecPath === "string" &&
    npmExecPath.length > 0 &&
    existsSync(npmExecPath) &&
    /\.(c|m)?js$/i.test(npmExecPath)
  ) {
    runCommand(label, process.execPath, [npmExecPath, ...npmArgs]);
    return;
  }
  if (process.platform === "win32") {
    runCommand(label, "cmd.exe", ["/d", "/s", "/c", "npm", ...npmArgs]);
    return;
  }
  runCommand(label, "npm", npmArgs);
}

function runLayer1() {
  console.log("============================================================");
  console.log("CI LAYER 1 — Pure Unit & Static Checks (Zero DB / Zero Docker)");
  console.log("============================================================");
  const ruffBin = resolveVenvBinary("ruff");
  const mypyBin = resolveVenvBinary("mypy");
  const pytestBin = resolveVenvBinary("pytest");

  runNpm("Layer 1.1: Build @ipa/contracts", ["run", "build", "-w", "@ipa/contracts"]);
  runCommand("Layer 1.2: Python ruff check", ruffBin, ["check"], { cwd: aiEngineDir });
  runCommand("Layer 1.3: Python mypy --strict", mypyBin, [], { cwd: aiEngineDir });
  runCommand("Layer 1.4: Python pytest", pytestBin, [], {
    cwd: aiEngineDir,
    hermeticPythonUnit: true,
  });
  runNpm("Layer 1.5: Node API pure unit tests", ["run", "test:unit", "-w", "@ipa/api"]);
  runNpm("Layer 1.6: Root ESLint static checks", ["run", "lint"]);
  console.log("\n[PASS] CI Layer 1 completed successfully.");
}

function runLayer2() {
  console.log("============================================================");
  console.log("CI LAYER 2 — PostgreSQL 17 Integration, Triggers, Privileges & Pillars");
  console.log("============================================================");
  runNpm("Layer 2.1: Build @ipa/contracts", ["run", "build", "-w", "@ipa/contracts"]);
  runNpm("Layer 2.2: PG17 integration & C2/Pillar suites", ["run", "test:layer2", "-w", "@ipa/api"]);
  console.log("\n[PASS] CI Layer 2 completed successfully.");
}

function runLayer3() {
  console.log("============================================================");
  console.log("CI LAYER 3 — API/Worker E2E, Real Redis/BullMQ & Security/Redaction");
  console.log("============================================================");
  runNpm("Layer 3.1: Build @ipa/contracts", ["run", "build", "-w", "@ipa/contracts"]);
  runNpm("Layer 3.2: API/Worker/Redis E2E & security suites", ["run", "test:layer3", "-w", "@ipa/api"]);
  console.log("\n[PASS] CI Layer 3 completed successfully.");
}

function runLayer4() {
  console.log("============================================================");
  console.log("CI LAYER 4 — React UI Tests & TypeScript/Vite Production Builds");
  console.log("============================================================");
  runNpm("Layer 4.1: Build @ipa/contracts", ["run", "build", "-w", "@ipa/contracts"]);
  runNpm("Layer 4.2: Web React Testing Library suite", ["run", "test", "-w", "@ipa/web"]);
  runNpm("Layer 4.3: Web TypeScript & Vite production build", ["run", "build", "-w", "@ipa/web"]);
  runNpm("Layer 4.4: API TypeScript build", ["run", "build", "-w", "@ipa/api"]);
  console.log("\n[PASS] CI Layer 4 completed successfully.");
}

const target = (process.argv[2] ?? "").trim().toLowerCase();

switch (target) {
  case "layer1":
    runLayer1();
    break;
  case "layer2":
    runLayer2();
    break;
  case "layer3":
    runLayer3();
    break;
  case "layer4":
    runLayer4();
    break;
  case "all":
    runLayer1();
    runLayer2();
    runLayer3();
    runLayer4();
    console.log("\n============================================================");
    console.log("[ALL PASS] All 4 mandatory deterministic CI layers succeeded.");
    console.log("============================================================");
    break;
  default:
    console.error("Usage: node infra/scripts/run-ci-layer.mjs <layer1|layer2|layer3|layer4|all>");
    process.exit(2);
}
