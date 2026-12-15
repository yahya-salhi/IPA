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

export const PINNED_PG_IMAGE = "pgvector/pgvector:0.8.0-pg17";
export const PINNED_REDIS_IMAGE = "redis:7-alpine";
export const REQUIRED_NODE_MAJOR = 22;

const PREREQUISITE_PROFILES = Object.freeze({
  all: Object.freeze({
    target: "all",
    minNodeMajor: REQUIRED_NODE_MAJOR,
    requireNpm: true,
    nodeBins: Object.freeze(["tsc", "vitest", "eslint", "vite"]),
    pythonVenvTools: Object.freeze(["ruff", "mypy", "pytest"]),
    requireDocker: true,
    dockerImages: Object.freeze([PINNED_PG_IMAGE, PINNED_REDIS_IMAGE]),
    requirePowerShell: true,
  }),
  layer1: Object.freeze({
    target: "layer1",
    minNodeMajor: REQUIRED_NODE_MAJOR,
    requireNpm: true,
    nodeBins: Object.freeze(["tsc", "vitest", "eslint"]),
    pythonVenvTools: Object.freeze(["ruff", "mypy", "pytest"]),
    requireDocker: false,
    dockerImages: Object.freeze([]),
    requirePowerShell: false,
  }),
  layer2: Object.freeze({
    target: "layer2",
    minNodeMajor: REQUIRED_NODE_MAJOR,
    requireNpm: true,
    nodeBins: Object.freeze(["tsc", "vitest"]),
    pythonVenvTools: Object.freeze([]),
    requireDocker: true,
    dockerImages: Object.freeze([PINNED_PG_IMAGE]),
    requirePowerShell: true,
  }),
  layer3: Object.freeze({
    target: "layer3",
    minNodeMajor: REQUIRED_NODE_MAJOR,
    requireNpm: true,
    nodeBins: Object.freeze(["tsc", "vitest"]),
    pythonVenvTools: Object.freeze([]),
    requireDocker: true,
    dockerImages: Object.freeze([PINNED_PG_IMAGE, PINNED_REDIS_IMAGE]),
    requirePowerShell: false,
  }),
  layer4: Object.freeze({
    target: "layer4",
    minNodeMajor: REQUIRED_NODE_MAJOR,
    requireNpm: true,
    nodeBins: Object.freeze(["tsc", "vitest", "vite"]),
    pythonVenvTools: Object.freeze([]),
    requireDocker: false,
    dockerImages: Object.freeze([]),
    requirePowerShell: false,
  }),
});

export function getRequiredPrerequisites(target) {
  if (typeof target !== "string") {
    return null;
  }
  const normalized = target.trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(PREREQUISITE_PROFILES, normalized)) {
    return null;
  }
  return PREREQUISITE_PROFILES[normalized];
}

function defaultProbeCommand(command, args) {
  try {
    const result = spawnSync(command, args, {
      stdio: "pipe",
      encoding: "utf8",
      shell: false,
    });
    return {
      ok: !result.error && result.status === 0,
      status: result.status,
      error: result.error ? result.error.message : null,
      stdout: typeof result.stdout === "string" ? result.stdout : "",
      stderr: typeof result.stderr === "string" ? result.stderr : "",
    };
  } catch (err) {
    return {
      ok: false,
      status: null,
      error: err instanceof Error ? err.message : String(err),
      stdout: "",
      stderr: "",
    };
  }
}

function safeExistsCheck(existsFn, filePath) {
  try {
    return Boolean(existsFn(filePath));
  } catch {
    return false;
  }
}

function safeProbeCommand(probeFn, command, args) {
  try {
    const res = probeFn(command, args);
    if (!res || typeof res !== "object") {
      return { ok: false, status: null, error: "Invalid probe result" };
    }
    if (typeof res.ok === "boolean") {
      return {
        ok: res.ok,
        status: typeof res.status === "number" ? res.status : null,
        error: typeof res.error === "string" ? res.error : null,
      };
    }
    return {
      ok: !res.error && res.status === 0,
      status: typeof res.status === "number" ? res.status : null,
      error: typeof res.error === "string" ? res.error : null,
    };
  } catch (err) {
    return {
      ok: false,
      status: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function verifyOfflinePrerequisites(target, deps = {}) {
  const profile = getRequiredPrerequisites(target);
  if (!profile) {
    return {
      ok: false,
      missing: [
        `Unknown CI target '${String(target)}'. Expected one of: layer1, layer2, layer3, layer4, all.`,
      ],
      profile: null,
    };
  }

  const safeDeps = deps && typeof deps === "object" ? deps : {};
  const platform =
    typeof safeDeps.platform === "string" && safeDeps.platform.length > 0
      ? safeDeps.platform
      : process.platform;
  const isWin = platform === "win32";
  const pathApi = isWin ? path.win32 : path.posix;
  const nodeVersion =
    typeof safeDeps.nodeVersion === "string" ? safeDeps.nodeVersion : process.versions.node;
  const env =
    safeDeps.env && typeof safeDeps.env === "object" ? safeDeps.env : process.env;
  const effectiveRepoRoot =
    typeof safeDeps.repoRoot === "string" && safeDeps.repoRoot.length > 0
      ? safeDeps.repoRoot
      : repoRoot;
  const checkExists =
    typeof safeDeps.existsSync === "function" ? safeDeps.existsSync : existsSync;
  const probe =
    typeof safeDeps.probeCommand === "function" ? safeDeps.probeCommand : defaultProbeCommand;

  const missing = [];

  // 1. Node.js major version >= 22
  const versionMatch = String(nodeVersion ?? "")
    .trim()
    .match(/^v?(\d+)\./);
  if (!versionMatch) {
    missing.push(
      `Unable to parse Node.js version '${String(nodeVersion ?? "")}'. Install Node.js >= v${profile.minNodeMajor}.`,
    );
  } else {
    const major = Number.parseInt(versionMatch[1], 10);
    if (!Number.isFinite(major) || major < profile.minNodeMajor) {
      missing.push(
        `Node.js version '${String(nodeVersion).trim()}' is below required >= v${profile.minNodeMajor}.`,
      );
    }
  }

  // 2. npm availability (valid npm_execpath or platform CLI probe)
  if (profile.requireNpm) {
    const npmExecPath = env.npm_execpath;
    const hasNpmExecPath =
      typeof npmExecPath === "string" &&
      npmExecPath.length > 0 &&
      /\.(c|m)?js$/i.test(npmExecPath) &&
      safeExistsCheck(checkExists, npmExecPath);
    if (!hasNpmExecPath) {
      const npmProbe = isWin
        ? safeProbeCommand(probe, "cmd.exe", ["/d", "/s", "/c", "npm", "--version"])
        : safeProbeCommand(probe, "npm", ["--version"]);
      if (!npmProbe.ok) {
        missing.push(
          `npm is not available on PATH (install Node.js >= v${profile.minNodeMajor} with npm >= 10).`,
        );
      }
    }
  }

  // 3. Local node_modules & required platform-specific .bin executables
  if (profile.nodeBins.length > 0) {
    const nodeModulesDir = pathApi.join(effectiveRepoRoot, "node_modules");
    if (!safeExistsCheck(checkExists, nodeModulesDir)) {
      missing.push(
        `Local node_modules is missing (${nodeModulesDir}). One-time online prep: npm ci`,
      );
    } else {
      const binDir = pathApi.join(nodeModulesDir, ".bin");
      for (const tool of profile.nodeBins) {
        const fileName = isWin ? `${tool}.cmd` : tool;
        const binPath = pathApi.join(binDir, fileName);
        if (!safeExistsCheck(checkExists, binPath)) {
          missing.push(
            `Missing local Node tool '${fileName}' at ${binPath}. One-time online prep: npm ci`,
          );
        }
      }
    }
  }

  // 4. Local Python virtual environment tools (Layer 1 & all)
  if (profile.pythonVenvTools.length > 0) {
    const venvDir = pathApi.join(effectiveRepoRoot, "services", "ai-engine", ".venv");
    if (!safeExistsCheck(checkExists, venvDir)) {
      missing.push(
        `Local Python venv is missing (${venvDir}). One-time online prep: cd services/ai-engine && uv sync --frozen`,
      );
    } else {
      const venvBinDir = pathApi.join(venvDir, isWin ? "Scripts" : "bin");
      for (const pyTool of profile.pythonVenvTools) {
        const fileName = isWin ? `${pyTool}.exe` : pyTool;
        const toolPath = pathApi.join(venvBinDir, fileName);
        if (!safeExistsCheck(checkExists, toolPath)) {
          missing.push(
            `Missing Python tool '${fileName}' at ${toolPath}. One-time online prep: cd services/ai-engine && uv sync --frozen`,
          );
        }
      }
    }
  }

  // 5 & 6. Docker CLI/daemon + cached pinned images (Layers 2, 3 & all)
  if (profile.requireDocker) {
    const dockerProbe = safeProbeCommand(probe, "docker", [
      "info",
      "--format",
      "{{.ServerVersion}}",
    ]);
    if (!dockerProbe.ok) {
      missing.push(
        "Local Docker CLI or daemon is not reachable ('docker info' failed). Start Docker before running offline CI.",
      );
    } else {
      for (const image of profile.dockerImages) {
        const imageProbe = safeProbeCommand(probe, "docker", [
          "image",
          "inspect",
          image,
          "--format",
          "{{.Id}}",
        ]);
        if (!imageProbe.ok) {
          missing.push(
            `Required Docker image '${image}' is not cached locally. One-time online prep: docker pull ${image}`,
          );
        }
      }
    }
  }

  // 7. PowerShell runtime (Layer 2 Pillar 3 & all)
  if (profile.requirePowerShell) {
    const psBinary = isWin ? "powershell.exe" : "pwsh";
    const psArgs = isWin
      ? ["-NoProfile", "-NonInteractive", "-Command", "$PSVersionTable.PSVersion.Major"]
      : ["--version"];
    const psProbe = safeProbeCommand(probe, psBinary, psArgs);
    if (!psProbe.ok) {
      missing.push(
        `Required PowerShell runtime '${psBinary}' is not available on PATH (required by Layer 2 Pillar 3 Restore Option A tests).`,
      );
    }
  }

  return {
    ok: missing.length === 0,
    missing,
    profile,
  };
}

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

const USAGE_TEXT =
  "Usage: node infra/scripts/run-ci-layer.mjs <layer1|layer2|layer3|layer4|all> [--check-only]";

export function parseCliArgs(argv) {
  if (!Array.isArray(argv) || argv.length === 0 || argv.length > 2) {
    return { ok: false, error: USAGE_TEXT };
  }
  const target = typeof argv[0] === "string" ? argv[0].trim().toLowerCase() : "";
  if (!getRequiredPrerequisites(target)) {
    return { ok: false, error: USAGE_TEXT };
  }
  if (argv.length === 2) {
    if (argv[1] !== "--check-only") {
      return { ok: false, error: USAGE_TEXT };
    }
    return { ok: true, target, checkOnly: true };
  }
  return { ok: true, target, checkOnly: false };
}

export function runCli(argv, hooks = {}) {
  const log = typeof hooks.log === "function" ? hooks.log : console.log;
  const error = typeof hooks.error === "function" ? hooks.error : console.error;
  const verify =
    typeof hooks.verify === "function" ? hooks.verify : verifyOfflinePrerequisites;
  const runners = {
    layer1: hooks.runners?.layer1 ?? runLayer1,
    layer2: hooks.runners?.layer2 ?? runLayer2,
    layer3: hooks.runners?.layer3 ?? runLayer3,
    layer4: hooks.runners?.layer4 ?? runLayer4,
  };

  const parsed = parseCliArgs(argv);
  if (!parsed.ok) {
    error(parsed.error);
    return 2;
  }

  const checkResult = verify(parsed.target);
  if (!checkResult.ok) {
    error(
      `[MISSING LOCAL PREREQUISITES] Offline CI aborted for target '${parsed.target}' before starting any test layer:`,
    );
    for (const item of checkResult.missing) {
      error(`  - ${item}`);
    }
    return 2;
  }

  if (parsed.checkOnly) {
    log(`[CHECK ONLY PASS] Local offline prerequisites for '${parsed.target}' are ready.`);
    return 0;
  }

  switch (parsed.target) {
    case "layer1":
      runners.layer1();
      return 0;
    case "layer2":
      runners.layer2();
      return 0;
    case "layer3":
      runners.layer3();
      return 0;
    case "layer4":
      runners.layer4();
      return 0;
    case "all":
      runners.layer1();
      runners.layer2();
      runners.layer3();
      runners.layer4();
      log("\n============================================================");
      log("[ALL PASS] All 4 mandatory deterministic CI layers succeeded.");
      log("============================================================");
      return 0;
    default:
      error(USAGE_TEXT);
      return 2;
  }
}

function isExecutedDirectly() {
  if (typeof process.argv[1] !== "string" || process.argv[1].length === 0) {
    return false;
  }
  try {
    return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  const exitCode = runCli(process.argv.slice(2));
  if (exitCode !== 0) {
    process.exit(exitCode);
  }
}
