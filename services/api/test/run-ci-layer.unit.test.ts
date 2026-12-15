import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  PINNED_PG_IMAGE,
  PINNED_REDIS_IMAGE,
  REQUIRED_NODE_MAJOR,
  getRequiredPrerequisites,
  parseCliArgs,
  runCli,
  verifyOfflinePrerequisites,
} from "../../../infra/scripts/run-ci-layer.mjs";

interface RecordedProbeCall {
  command: string;
  args: readonly string[];
}

interface FakeProbeResult {
  ok: boolean;
  status?: number | null;
  error?: string | null;
}

function createFakeEnvironment(options?: {
  platform?: NodeJS.Platform;
  repoRoot?: string;
  nodeVersion?: string;
  env?: Record<string, string | undefined>;
  missingPaths?: readonly string[];
  probeHandler?: (command: string, args: readonly string[]) => FakeProbeResult;
}) {
  const platform = options?.platform ?? "linux";
  const repoRoot = options?.repoRoot ?? (platform === "win32" ? "C:\\repo" : "/repo");
  const missingSet = new Set(options?.missingPaths ?? []);
  const checkedPaths: string[] = [];
  const probeCalls: RecordedProbeCall[] = [];

  const existsSync = (filePath: string): boolean => {
    checkedPaths.push(filePath);
    return !missingSet.has(filePath);
  };

  const probeCommand = (command: string, args: readonly string[]): FakeProbeResult => {
    probeCalls.push({ command, args });
    if (options?.probeHandler) {
      return options.probeHandler(command, args);
    }
    return { ok: true, status: 0, error: null };
  };

  return {
    deps: {
      platform,
      repoRoot,
      nodeVersion: options?.nodeVersion ?? "22.17.1",
      env: options?.env ?? {},
      existsSync,
      probeCommand,
    },
    checkedPaths,
    probeCalls,
  };
}

describe("H4 — run-ci-layer.mjs prerequisite profiles, offline verifier & CLI guard", () => {
  it("13. importing run-ci-layer.mjs does not trigger CLI execution side effects", () => {
    expect(typeof getRequiredPrerequisites).toBe("function");
    expect(typeof verifyOfflinePrerequisites).toBe("function");
    expect(typeof parseCliArgs).toBe("function");
    expect(typeof runCli).toBe("function");
    expect(REQUIRED_NODE_MAJOR).toBe(22);
  });

  it("1. defines exact verified prerequisite profiles for all five targets and returns null for unknown targets", () => {
    expect(getRequiredPrerequisites("all")).toEqual({
      target: "all",
      minNodeMajor: 22,
      requireNpm: true,
      nodeBins: ["tsc", "vitest", "eslint", "vite"],
      pythonVenvTools: ["ruff", "mypy", "pytest"],
      requireDocker: true,
      dockerImages: [PINNED_PG_IMAGE, PINNED_REDIS_IMAGE],
      requirePowerShell: true,
    });

    expect(getRequiredPrerequisites("layer1")).toEqual({
      target: "layer1",
      minNodeMajor: 22,
      requireNpm: true,
      nodeBins: ["tsc", "vitest", "eslint"],
      pythonVenvTools: ["ruff", "mypy", "pytest"],
      requireDocker: false,
      dockerImages: [],
      requirePowerShell: false,
    });

    expect(getRequiredPrerequisites("layer2")).toEqual({
      target: "layer2",
      minNodeMajor: 22,
      requireNpm: true,
      nodeBins: ["tsc", "vitest"],
      pythonVenvTools: [],
      requireDocker: true,
      dockerImages: [PINNED_PG_IMAGE],
      requirePowerShell: true,
    });

    expect(getRequiredPrerequisites("layer3")).toEqual({
      target: "layer3",
      minNodeMajor: 22,
      requireNpm: true,
      nodeBins: ["tsc", "vitest"],
      pythonVenvTools: [],
      requireDocker: true,
      dockerImages: [PINNED_PG_IMAGE, PINNED_REDIS_IMAGE],
      requirePowerShell: false,
    });

    expect(getRequiredPrerequisites("layer4")).toEqual({
      target: "layer4",
      minNodeMajor: 22,
      requireNpm: true,
      nodeBins: ["tsc", "vitest", "vite"],
      pythonVenvTools: [],
      requireDocker: false,
      dockerImages: [],
      requirePowerShell: false,
    });

    expect(getRequiredPrerequisites("LAYER2")).toEqual(getRequiredPrerequisites("layer2"));
    expect(getRequiredPrerequisites("layer5")).toBeNull();
    expect(getRequiredPrerequisites("")).toBeNull();
  });

  it("2. enforces Node.js >= 22 and rejects older or malformed versions", () => {
    const oldNode = createFakeEnvironment({ nodeVersion: "20.19.0" });
    const oldRes = verifyOfflinePrerequisites("layer4", oldNode.deps);
    expect(oldRes.ok).toBe(false);
    expect(oldRes.missing.some((m: string) => m.includes("20.19.0") && m.includes("v22"))).toBe(
      true,
    );

    const badNode = createFakeEnvironment({ nodeVersion: "not-a-version" });
    const badRes = verifyOfflinePrerequisites("layer4", badNode.deps);
    expect(badRes.ok).toBe(false);
    expect(badRes.missing.some((m: string) => m.includes("Unable to parse Node.js version"))).toBe(
      true,
    );

    const validNode = createFakeEnvironment({ nodeVersion: "v24.1.0" });
    const validRes = verifyOfflinePrerequisites("layer4", validNode.deps);
    expect(validRes.ok).toBe(true);
    expect(validRes.missing).toEqual([]);
  });

  it("3. detects npm via valid existing npm_execpath without probing, and falls back to platform npm probe otherwise", () => {
    const withExecPath = createFakeEnvironment({
      platform: "linux",
      env: { npm_execpath: "/usr/lib/node_modules/npm/bin/npm-cli.js" },
    });
    const resExec = verifyOfflinePrerequisites("layer4", withExecPath.deps);
    expect(resExec.ok).toBe(true);
    expect(withExecPath.probeCalls).toEqual([]);

    const winFallback = createFakeEnvironment({
      platform: "win32",
      env: {},
    });
    const resWin = verifyOfflinePrerequisites("layer4", winFallback.deps);
    expect(resWin.ok).toBe(true);
    expect(winFallback.probeCalls).toEqual([
      { command: "cmd.exe", args: ["/d", "/s", "/c", "npm", "--version"] },
    ]);

    const linuxMissingNpm = createFakeEnvironment({
      platform: "linux",
      env: { npm_execpath: "/missing/npm-cli.js" },
      missingPaths: ["/missing/npm-cli.js"],
      probeHandler: () => ({ ok: false, status: 1, error: "ENOENT" }),
    });
    const resMissing = verifyOfflinePrerequisites("layer4", linuxMissingNpm.deps);
    expect(resMissing.ok).toBe(false);
    expect(linuxMissingNpm.probeCalls).toEqual([{ command: "npm", args: ["--version"] }]);
    expect(resMissing.missing.some((m: string) => m.includes("npm is not available"))).toBe(true);
  });

  it("4 & 5. resolves Windows (.cmd / Scripts/*.exe) and POSIX (no ext / bin/*) node_modules and Python venv paths", () => {
    const winEnv = createFakeEnvironment({
      platform: "win32",
      repoRoot: "C:\\workspace",
      env: { npm_execpath: "C:\\node\\npm-cli.js" },
    });
    const winRes = verifyOfflinePrerequisites("layer1", winEnv.deps);
    expect(winRes.ok).toBe(true);
    expect(winEnv.checkedPaths).toContain("C:\\workspace\\node_modules\\.bin\\tsc.cmd");
    expect(winEnv.checkedPaths).toContain("C:\\workspace\\node_modules\\.bin\\vitest.cmd");
    expect(winEnv.checkedPaths).toContain("C:\\workspace\\node_modules\\.bin\\eslint.cmd");
    expect(winEnv.checkedPaths).toContain(
      "C:\\workspace\\services\\ai-engine\\.venv\\Scripts\\ruff.exe",
    );
    expect(winEnv.checkedPaths).toContain(
      "C:\\workspace\\services\\ai-engine\\.venv\\Scripts\\mypy.exe",
    );
    expect(winEnv.checkedPaths).toContain(
      "C:\\workspace\\services\\ai-engine\\.venv\\Scripts\\pytest.exe",
    );
    expect(winEnv.probeCalls).toEqual([]); // Layer 1 never probes Docker or PowerShell

    const linuxEnv = createFakeEnvironment({
      platform: "linux",
      repoRoot: "/workspace",
      env: { npm_execpath: "/opt/npm-cli.js" },
      missingPaths: [
        "/workspace/node_modules/.bin/vite",
        "/workspace/services/ai-engine/.venv/bin/pytest",
      ],
    });
    const linuxRes = verifyOfflinePrerequisites("all", linuxEnv.deps);
    expect(linuxRes.ok).toBe(false);
    expect(linuxEnv.checkedPaths).toContain("/workspace/node_modules/.bin/tsc");
    expect(linuxEnv.checkedPaths).toContain("/workspace/node_modules/.bin/vite");
    expect(linuxEnv.checkedPaths).toContain("/workspace/services/ai-engine/.venv/bin/pytest");
    expect(linuxRes.missing.some((m: string) => m.includes("Missing local Node tool 'vite'"))).toBe(
      true,
    );
    expect(linuxRes.missing.some((m: string) => m.includes("Missing Python tool 'pytest'"))).toBe(
      true,
    );
  });

  it("6 & 7. reports unreachable Docker daemon and skips docker image inspect when docker info fails", () => {
    const fake = createFakeEnvironment({
      platform: "linux",
      env: { npm_execpath: "/opt/npm-cli.js" },
      probeHandler: (command, args) => {
        if (command === "docker" && args[0] === "info") {
          return { ok: false, status: 1, error: "Cannot connect to Docker daemon" };
        }
        return { ok: true, status: 0, error: null };
      },
    });

    const res = verifyOfflinePrerequisites("layer3", fake.deps);
    expect(res.ok).toBe(false);
    expect(res.missing.some((m: string) => m.includes("docker info"))).toBe(true);
    expect(
      fake.probeCalls.some((c) => c.command === "docker" && c.args[0] === "image"),
    ).toBe(false);
  });

  it("8. detects missing pinned pgvector and Redis images with exact docker pull prep instructions", () => {
    const missingBoth = createFakeEnvironment({
      platform: "linux",
      env: { npm_execpath: "/opt/npm-cli.js" },
      probeHandler: (command, args) => {
        if (command === "docker" && args[0] === "image" && args[1] === "inspect") {
          return { ok: false, status: 1, error: null };
        }
        return { ok: true, status: 0, error: null };
      },
    });

    const layer2Res = verifyOfflinePrerequisites("layer2", missingBoth.deps);
    expect(layer2Res.ok).toBe(false);
    expect(layer2Res.missing).toEqual([
      `Required Docker image '${PINNED_PG_IMAGE}' is not cached locally. One-time online prep: docker pull ${PINNED_PG_IMAGE}`,
    ]);

    const layer3Res = verifyOfflinePrerequisites("layer3", missingBoth.deps);
    expect(layer3Res.ok).toBe(false);
    expect(layer3Res.missing).toEqual([
      `Required Docker image '${PINNED_PG_IMAGE}' is not cached locally. One-time online prep: docker pull ${PINNED_PG_IMAGE}`,
      `Required Docker image '${PINNED_REDIS_IMAGE}' is not cached locally. One-time online prep: docker pull ${PINNED_REDIS_IMAGE}`,
    ]);
  });

  it("9. aggregates all simultaneous missing prerequisites and survives throwing probes safely", () => {
    const broken = createFakeEnvironment({
      platform: "linux",
      repoRoot: "/broken",
      nodeVersion: "18.20.0",
      env: {},
      missingPaths: ["/broken/node_modules", "/broken/services/ai-engine/.venv"],
      probeHandler: () => {
        throw new Error("simulated probe crash");
      },
    });

    const res = verifyOfflinePrerequisites("all", broken.deps);
    expect(res.ok).toBe(false);
    expect(res.missing).toHaveLength(6);
    expect(res.missing.some((m: string) => m.includes("18.20.0"))).toBe(true);
    expect(res.missing.some((m: string) => m.includes("npm is not available"))).toBe(true);
    expect(res.missing.some((m: string) => m.includes("Local node_modules is missing"))).toBe(true);
    expect(res.missing.some((m: string) => m.includes("Local Python venv is missing"))).toBe(true);
    expect(res.missing.some((m: string) => m.includes("docker info"))).toBe(true);
    expect(res.missing.some((m: string) => m.includes("'pwsh'"))).toBe(true);
  });

  it("10. probes powershell.exe on win32 and pwsh on non-Windows for Layer 2 (and skips PowerShell for Layer 3)", () => {
    const winMissingPs = createFakeEnvironment({
      platform: "win32",
      env: { npm_execpath: "C:\\node\\npm-cli.js" },
      probeHandler: (command) =>
        command === "powershell.exe"
          ? { ok: false, status: 1, error: "ENOENT" }
          : { ok: true, status: 0, error: null },
    });
    const winRes = verifyOfflinePrerequisites("layer2", winMissingPs.deps);
    expect(winRes.ok).toBe(false);
    expect(winMissingPs.probeCalls.some((c) => c.command === "powershell.exe")).toBe(true);
    expect(winRes.missing.some((m: string) => m.includes("'powershell.exe'"))).toBe(true);

    const linuxMissingPwsh = createFakeEnvironment({
      platform: "linux",
      env: { npm_execpath: "/opt/npm-cli.js" },
      probeHandler: (command) =>
        command === "pwsh"
          ? { ok: false, status: 1, error: "ENOENT" }
          : { ok: true, status: 0, error: null },
    });
    const linuxL2 = verifyOfflinePrerequisites("layer2", linuxMissingPwsh.deps);
    expect(linuxL2.ok).toBe(false);
    expect(linuxMissingPwsh.probeCalls.some((c) => c.command === "pwsh")).toBe(true);
    expect(linuxL2.missing.some((m: string) => m.includes("'pwsh'"))).toBe(true);

    // Layer 3 does NOT require PowerShell
    const linuxL3 = verifyOfflinePrerequisites("layer3", linuxMissingPwsh.deps);
    expect(linuxL3.ok).toBe(true);
  });

  it("11 & 12 & 14. enforces CLI argument validation, --check-only without layer execution, exit code 2 on missing prereqs, and fail-fast dispatch order", () => {
    const errors: string[] = [];
    const logs: string[] = [];
    const executed: string[] = [];

    const runners = {
      layer1: vi.fn(() => executed.push("layer1")),
      layer2: vi.fn(() => executed.push("layer2")),
      layer3: vi.fn(() => executed.push("layer3")),
      layer4: vi.fn(() => executed.push("layer4")),
    };

    // Invalid CLI arguments -> exit code 2, zero runners called
    expect(runCli([], { error: (m: string) => errors.push(m), runners })).toBe(2);
    expect(runCli(["unknown"], { error: (m: string) => errors.push(m), runners })).toBe(2);
    expect(runCli(["layer1", "--bad-flag"], { error: (m: string) => errors.push(m), runners })).toBe(
      2,
    );
    expect(
      runCli(["layer1", "--check-only", "extra"], {
        error: (m: string) => errors.push(m),
        runners,
      }),
    ).toBe(2);
    expect(executed).toEqual([]);

    // Missing prerequisites -> exit code 2, prints all items, zero runners called
    errors.length = 0;
    const failedExit = runCli(["all"], {
      verify: () => ({
        ok: false,
        missing: ["missing-a", "missing-b"],
        profile: getRequiredPrerequisites("all"),
      }),
      error: (m: string) => errors.push(m),
      runners,
    });
    expect(failedExit).toBe(2);
    expect(errors.some((line) => line.includes("missing-a"))).toBe(true);
    expect(errors.some((line) => line.includes("missing-b"))).toBe(true);
    expect(executed).toEqual([]);

    // --check-only with passing prerequisites -> exit code 0, zero runners called
    const checkOnlyExit = runCli(["all", "--check-only"], {
      verify: () => ({ ok: true, missing: [], profile: getRequiredPrerequisites("all") }),
      log: (m: string) => logs.push(m),
      runners,
    });
    expect(checkOnlyExit).toBe(0);
    expect(logs.some((line) => line.includes("[CHECK ONLY PASS]"))).toBe(true);
    expect(executed).toEqual([]);

    // Valid target with passing prerequisites -> dispatches layers in exact sequential order
    const allExit = runCli(["all"], {
      verify: () => ({ ok: true, missing: [], profile: getRequiredPrerequisites("all") }),
      log: (m: string) => logs.push(m),
      runners,
    });
    expect(allExit).toBe(0);
    expect(executed).toEqual(["layer1", "layer2", "layer3", "layer4"]);
  });

  it("11 & 12 (isolated Docker-free CLI subprocess): returns exit code 2 on invalid args and exit code 0 on layer1 --check-only", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const scriptPath = path.resolve(here, "../../../infra/scripts/run-ci-layer.mjs");

    const invalid = spawnSync(process.execPath, [scriptPath, "not-a-layer"], {
      encoding: "utf8",
      shell: false,
    });
    expect(invalid.status).toBe(2);
    expect(invalid.stderr).toContain("Usage: node infra/scripts/run-ci-layer.mjs");

    // layer1 has requireDocker=false and requirePowerShell=false -> zero Docker calls
    const checkOnly = spawnSync(process.execPath, [scriptPath, "layer1", "--check-only"], {
      encoding: "utf8",
      shell: false,
    });
    expect(checkOnly.status).toBe(0);
    expect(checkOnly.stdout).toContain("[CHECK ONLY PASS]");
  });
});
