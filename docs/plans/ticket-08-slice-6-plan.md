# Ticket 08 — Slice 6 Decision Record & Implementation Plan

**Status:** Decisions S6-D1 through S6-D4 Approved & Documented — **READ-ONLY Planning Artifact**  
**Implementation Authorization:** **NOT GRANTED** (Slice 6A and Slice 6B remain NOT GRANTED / NOT YET IMPLEMENTED / NOT YET VERIFIED; stop and wait for separate explicit human authorization for Slice 6A, then separate human acceptance of Slice 6A before starting Slice 6B)  
**Date:** 2026-12-15  
**Branch Baseline:** `feature/ticket-08-pedagogical-plan-approval` (`4dd41fd` — Slices 0, 1, 1B Hardening Pillars 1–4, Slice 2, Slice 3, Slice 4A/4B, and Slice 5A/5B complete & formally accepted)  
**Upstream Authority:** `.scratch/pedagogical-ai-copilot/spec4.md` · `.scratch/pedagogical-ai-copilot/issues/08-pedagogical-plan-approval.md` (AC1–AC6) · `docs/adr/ticket-08-pedagogical-plan-adrs.md` (especially ADR-10 Decisions 3, 9, 10, 11, and 12 — Readiness Audit Conditions C2 & C3) · `context/03-code-standards.md` · `context/09-progress-tracker.md`

---

## 1. Inspected Authoritative Repository Baseline (`4dd41fd`)

All paths, scripts, test files, Docker images, lockfiles, and PowerShell functions below were verified directly against the current repository at commit `4dd41fd`:

- **Ticket & Architecture Specifications:**
  - `.scratch/pedagogical-ai-copilot/issues/08-pedagogical-plan-approval.md` (`L1-14`, canonical AC1–AC6; currently `Status: ready-for-agent`, 0/6 checked).
  - `docs/adr/ticket-08-pedagogical-plan-adrs.md`:
    - **ADR-10 Decision 3** (`L3597-3685`): Four-layer mandatory deterministic offline CI test pyramid + separate non-CI local Ollama smoke evaluation + Ticket 08 Implementation DoD (`L3664-3675`).
    - **ADR-10 Decision 9** (`L4477-4616`): Four-connection PG17 harness (`ownerDb`, `apiDb`, `workerDb`, `learnerTestDb`), Clarification 4 (`L4530-4535`) preserving all 12 Ticket 03–07 integration test files **100% untouched**.
    - **ADR-10 Decision 10** (`L4619-4868`): Restore Option A controlled non-atomic cutover with `MIGRATION_TARGET_DB` reconciliation + role-specific env contract.
    - **ADR-10 Decision 11** (`L4871-4979`): Hybrid CI execution model (`.github/workflows/ci.yml` on `ubuntu-latest` + matching local offline runner `infra/scripts/run-ci.ps1` / `npm run ci`), bound by 8 mandatory conditions.
    - **ADR-10 Decision 12** (`L4982-5120`): Four sequential fail-fast GitHub Actions jobs (`layer1 → layer2 → layer3 → layer4` via `needs:`), shared targets `npm run ci:layer1`–`ci:layer4`, lockfile-frozen installs (`npm ci`, `uv sync --frozen`), minimal `permissions: { contents: read }`, explicit `main` + `feature/**` push/PR triggers, branch/PR `concurrency` cancellation, upfront local offline prerequisite checks, and **full commit-SHA pinning** of all GitHub Actions `uses:`.
- **Workspace Manifests, Lockfiles & Existing Test Configs:**
  - `package.json` (`engines: node >=22, npm >=10`; scripts `build`, `dev:*`, `test`, `lint`, `format`, `format:check` — zero `ci:*` scripts yet) and committed `package-lock.json`.
  - `packages/contracts/package.json` (`exports["."]` points to `./dist/index.js` & `./dist/index.d.ts`, meaning every isolated CI runner must build `@ipa/contracts` before running downstream workspace tests).
  - `services/api/package.json` (`test` = `vitest run` running all 42 files together; `test:unit` = `vitest run --config vitest.unit.config.ts` running 14 unit files), `services/api/vitest.config.ts`, `services/api/vitest.unit.config.ts`.
  - `services/api/test/global-setup.ts:26` (`docker run ... pgvector/pgvector:0.8.0-pg17`) and `services/api/test/bullmq-transport.test.ts:20` (`docker run ... redis:7-alpine`), plus `pillar2-arrangement-ab.test.ts:185`, `pillar3-restore-option-a.test.ts:162`, `pillar4-populated-upgrade.test.ts:490` (all pinning `pgvector/pgvector:0.8.0-pg17`).
  - `services/api/test/pillar3-restore-option-a.test.ts:91-95` (Ticket 08 Slice 1B test currently hardcoding `"powershell.exe"`).
  - `apps/web/package.json` (`build` = `tsc -p tsconfig.json && vite build`, `test` = `vitest run`; `9/9` files / `38/38` RTL tests).
  - `services/ai-engine/pyproject.toml` (`requires-python = ">=3.12"`, `[dependency-groups] dev`: `pytest`, `pytest-asyncio`, `ruff`, `mypy`, `types-openpyxl`; `170/170` tests) and committed `services/ai-engine/uv.lock`.
- **Deployment, Backup/Restore & Context Docs:**
  - `docker-compose.yml` (7 services: `postgres`, `redis`, `ai-engine`, one-shot `migrate`, `api`, `worker`, `web`).
  - `infra/scripts/backup-database.ps1` and `infra/scripts/restore-database.ps1` (Restore Option A implemented & dot-sourceable).
  - No `.github/` directory and no `infra/scripts/run-ci.ps1` exist yet.
  - `context/01-project-overview.md:414-419`, `context/03-code-standards.md:220`, and `context/08-ui-registry.md` already carry Ticket 08 audit vocabulary and Slice 5A/5B UI imprints (to be verified for currency during Slice 6B close-out).
- **Verified Local Host Baseline (Windows PowerShell 5.1):**
  - Node `v22.17.1`, npm `10.9.2`, `uv 0.11.17`, Docker `28.3.2`.
  - Both pinned images already cached locally (`pgvector/pgvector:0.8.0-pg17`, `redis:7-alpine`).
  - Local Python venv binaries present: `services/ai-engine/.venv/Scripts/{pytest,ruff,mypy}.exe`.
  - Git remote: `origin https://github.com/yahya-salhi/IPA.git`.

---

## 2. Approved Decision Record (S6-D1 through S6-D4)

All four decisions were formally approved as **Option A** on **2026-12-15**:

| ID | Topic | Approved Choice | Rationale & Binding Constraints | Rejected Alternative |
|---|---|---|---|---|
| **S6-D1** | **Layer 1 static checks vs. `prettier --check`** | **Option A — Exclude repo-wide `prettier --check` from `ci:layer1`** | Layer 1 runs `npm run build -w @ipa/contracts`, Python `pytest` + `ruff check` + `mypy --strict`, Node `test:unit`, and `npm run lint` (`eslint .`). Empirical read-only check showed `prettier --check .` (even with `--end-of-line auto`) warns on ~30+ pre-existing files across Tickets 03–08 (including frozen `@ipa/contracts` and `schema.ts`). Matches ADR-10 Decision 12 §12.3 (`L5090`) while preserving frozen Ticket 03–07 files and `@ipa/contracts` 100% untouched. | *Option B (add `format:check` + repo-wide `prettier --write .`):* Rejected because it would mutate frozen Ticket 03–07 files and `@ipa/contracts` outside Slice 6 scope. |
| **S6-D2** | **Cross-platform `pillar3-restore-option-a.test.ts` execution on `ubuntu-latest` vs. Windows** | **Option A — Minimal 1-line binary selector (`win32 ? "powershell.exe" : "pwsh"`)** | `pillar3-restore-option-a.test.ts:92` is a Ticket 08 Slice 1B test (NOT one of the 12 frozen Ticket 03–07 files) that currently hardcodes `"powershell.exe"`, which fails with `ENOENT` on GitHub Actions `ubuntu-latest`. Selecting `process.platform === "win32" ? "powershell.exe" : "pwsh"` (plus `NO_COLOR: "1"` in spawned env) preserves Windows PowerShell 5.1 execution locally (verified in Slice 6A) AND targets the same 18 Restore Option A scenarios under `pwsh` 7.4+ on `ubuntu-latest` (pending empirical GitHub Actions execution after an explicitly authorized push or PR; see §5). | *Option B (skip Pillar 3 on Linux):* Rejected because it violates ADR-10 Decision 11 Condition 2 (exact 4-layer parity between GitHub Actions and local runner) and ADR-10 Decision 3 §3.4 (zero skipped DB/security tests). |
| **S6-D3** | **Pre-existing non-blocking hygiene (`MIGRATE_DATABASE_URL` typo in `logger.ts:26` & `secret-scanner.ts:61`; stale `services/api/.env.example:9` / `README.md`)** | **Option A — Keep strictly outside Slice 6** | Slice 6 touches zero application runtime code (`services/api/src/`, `services/ai-engine/src/`, `apps/web/src/`, `packages/contracts/src/`, `database/migrations/`). Carrying these pre-existing non-blocking hygiene items into post-Ticket-08 cleanup prevents scope creep and avoids re-testing frozen Slices 0–5B runtime invariants. | *Option B (bundle fixes into Slice 6):* Rejected to maintain strict C3 CI + verification + close-out boundary. |
| **S6-D4** | **Slice 6 execution & close-out cadence** | **Option A — Two gated sub-slices (`6A → gate → 6B`)** | **Slice 6A:** Implement C3 4-layer offline CI (`infra/scripts/run-ci-layer.mjs`, `vitest.layer2/3.config.ts`, `package.json` targets, S6-D2 `pillar3-restore-option-a.test.ts` selector, `infra/scripts/run-ci.ps1`, SHA-pinned `.github/workflows/ci.yml`) and run full local offline verification via `infra/scripts/run-ci.ps1`. **Hard human acceptance gate before 6B.** **Slice 6B:** Live Docker Compose + Restore Option A rehearsal, two-axis `/code-review` (Standards + Spec), currency check of `context/01`, `03`, `08`, and Ticket 08 AC1–AC6 + `context/09-progress-tracker.md` close-out. | *Option B (single un-gated pass):* Rejected because separating CI implementation from live Compose/Restore rehearsal and Ticket 08 closure gives clean review boundaries and rollback isolation. |

---

## 3. Mandatory Scope Boundaries & Preserved Invariants

1. **Zero edits to application runtime code:** `services/api/src/**`, `services/api/scripts/**`, `services/ai-engine/src/**`, `apps/web/src/**`, `packages/contracts/**`, `database/migrations/**`, and `docker-compose*.yml` remain **100% untouched** throughout Slice 6.
2. **Zero edits to the 12 frozen Ticket 03–07 integration test files (ADR-10 Decision 9 Clarification 4, `L4530-4535`):**
   1. `services/api/test/auth.test.ts`
   2. `services/api/test/authorization.test.ts`
   3. `services/api/test/subjects.test.ts`
   4. `services/api/test/curriculum-upload.test.ts`
   5. `services/api/test/curriculum-extraction.test.ts`
   6. `services/api/test/curriculum-service.test.ts`
   7. `services/api/test/amendments-version-progression.test.ts`
   8. `services/api/test/migration-0009-constraints.test.ts`
   9. `services/api/test/ai-run-infrastructure.test.ts`
   10. `services/api/test/bullmq-transport.test.ts`
   11. `services/api/test/grounded-retrieval-e2e.test.ts`
   12. `services/api/test/retrieval-pg17-security-concurrency.test.ts`
3. **Preserve existing `npm run test -w @ipa/api` unchanged:** `services/api/vitest.config.ts` and `services/api/vitest.unit.config.ts` remain untouched; `npm run test -w @ipa/api` continues executing all 42 suites, while additive `vitest.layer2.config.ts` and `vitest.layer3.config.ts` provide strict sequential Layer 2 vs. Layer 3 separation.
4. **Zero edits to ADRs or accepted plans:** `docs/adr/ticket-08-pedagogical-plan-adrs.md`, `docs/plans/ticket-08-slice-4-plan.md`, and `docs/plans/ticket-08-slice-5-plan.md` remain untouched.
5. **Keep deferred hygiene strictly outside Slice 6 (S6-D3):** Do not edit `services/api/src/http/logger.ts:26`, `services/api/src/domain/secret-scanner.ts:61`, `services/api/.env.example:9`, or `README.md`.
6. **Strict offline & zero-external-LLM CI boundary (ADR-10 D11 Condition 4):** `AI_PROVIDER=mock`, `AI_ALLOW_CLOUD_PROVIDERS=false`, `AI_ENVIRONMENT=test`, zero external network access, zero external LLM/API calls, and zero provider API keys (local Docker networking required for PostgreSQL 17 and Redis 7 integration tests in Layers 2–3 is permitted). Supplementary local Ollama smoke evaluation (ADR-10 D3 §3.3 / Readiness Audit C4) stays strictly outside CI and outside Slice 6 gating.

---

## 4. Exact Four-Layer Test Partition (Authoritative Single Definition)

Both `.github/workflows/ci.yml` (`ubuntu-latest`) and `infra/scripts/run-ci.ps1` (Windows PowerShell 5.1) delegate exclusively to the four root scripts `npm run ci:layer1` through `npm run ci:layer4` (backed by one cross-platform zero-dependency Node orchestrator `infra/scripts/run-ci-layer.mjs`).

### Layer 1 — Pure Unit & Static Checks (`npm run ci:layer1`)
- **External services & network:** Zero PostgreSQL, zero Redis, zero Docker, zero external network access, zero external LLM/API calls, and zero provider API keys.
- **Forced env:** `AI_PROVIDER=mock`, `AI_ALLOW_CLOUD_PROVIDERS=false`, `AI_ENVIRONMENT=test`.
- **Sequential fail-fast steps:**
  1. `npm run build -w @ipa/contracts` *(ensures `@ipa/contracts/dist` exists on clean ephemeral runners)*
  2. Python `services/ai-engine` using pre-provisioned `.venv` binaries directly (never invoking `uv sync` or `pip install` during test runs):
     - `.venv/{Scripts|bin}/ruff check`
     - `.venv/{Scripts|bin}/mypy` *(uses `pyproject.toml`: `strict = true`, `packages = ["ai_engine"]`)*
     - `.venv/{Scripts|bin}/pytest` *(all 6 Python suites — `170/170` tests)*
  3. `npm run test:unit -w @ipa/api` (`vitest.unit.config.ts` — **14** pure unit files, `173/173` tests):
     1. `ai-engine-client-http.unit.test.ts`
     2. `ai-engine-parser.unit.test.ts`
     3. `amendment-rules.unit.test.ts`
     4. `citation-verifier.unit.test.ts`
     5. `curriculum-diff.unit.test.ts`
     6. `curriculum-extraction.unit.test.ts`
     7. `curriculum-validation.unit.test.ts`
     8. `env.unit.test.ts`
     9. `module-reconciliation.unit.test.ts`
     10. `pedagogical-plan-contracts.unit.test.ts`
     11. `pedagogical-plan-diff-secrets-logger.unit.test.ts`
     12. `pedagogical-plan-stage3-citations.unit.test.ts`
     13. `pedagogical-plan-validation.unit.test.ts`
     14. `retrieval-domain.unit.test.ts`
  4. `npm run lint` (`eslint .` — 0 errors, 0 warnings).

### Layer 2 — PostgreSQL 17 Integration, Triggers, Privileges, Concurrency & Pillars (`npm run ci:layer2`)
- **External services & network:** Real Docker `pgvector/pgvector:0.8.0-pg17` only (zero Redis). Zero external network access and zero external LLM/API calls. Local Docker networking required for PostgreSQL and Redis integration tests is permitted. Zero provider API keys.
- **Forced env:** `AI_PROVIDER=mock`, `AI_ALLOW_CLOUD_PROVIDERS=false`, `AI_ENVIRONMENT=test`.
- **Sequential fail-fast steps:**
  1. `npm run build -w @ipa/contracts`
  2. `npm run test:layer2 -w @ipa/api` (`vitest run --config vitest.layer2.config.ts`, reusing `globalSetup: ["./test/global-setup.ts"]`, `fileParallelism: false`, `testTimeout: 30000`, `hookTimeout: 60000`) — **12** PG17 integration files:
     1. `curriculum-service.test.ts` *(frozen Ticket 04)*
     2. `migration-0009-constraints.test.ts` *(frozen Ticket 05)*
     3. `retrieval-pg17-security-concurrency.test.ts` *(frozen Ticket 07)*
     4. `migration-0013-constraints.test.ts`
     5. `c2-runtime-privileges.test.ts`
     6. `pillar1-security-posture-audit.test.ts`
     7. `pillar2-arrangement-ab.test.ts`
     8. `pillar3-restore-option-a.test.ts` *(S6-D2 cross-platform `powershell.exe` / `pwsh`)*
     9. `pillar4-gates-1-to-6.test.ts`
     10. `pillar4-gate-7-stage5-rls-learner.test.ts`
     11. `pillar4-populated-upgrade.test.ts`
     12. `plan-stage1-retrieval.test.ts`

### Layer 3 — API / Worker E2E, Real Redis/BullMQ Transport & Security/Redaction (`npm run ci:layer3`)
- **External services & network:** Real Docker `pgvector/pgvector:0.8.0-pg17` + real Docker `redis:7-alpine`, `MockProvider` exclusively. Zero external network access and zero external LLM/API calls. Local Docker networking required for PostgreSQL and Redis integration tests is permitted. Zero provider API keys.
- **Forced env:** `AI_PROVIDER=mock`, `AI_ALLOW_CLOUD_PROVIDERS=false`, `AI_ENVIRONMENT=test`.
- **Sequential fail-fast steps:**
  1. `npm run build -w @ipa/contracts`
  2. `npm run test:layer3 -w @ipa/api` (`vitest run --config vitest.layer3.config.ts`, reusing `globalSetup: ["./test/global-setup.ts"]`, `fileParallelism: false`, `testTimeout: 30000`, `hookTimeout: 60000`) — **16** API/Worker/Redis/E2E/Security files:
     1. `auth.test.ts` *(frozen Ticket 03)*
     2. `authorization.test.ts` *(frozen Ticket 03/04)*
     3. `subjects.test.ts` *(frozen Ticket 03)*
     4. `curriculum-upload.test.ts` *(frozen Ticket 04)*
     5. `curriculum-extraction.test.ts` *(frozen Ticket 04)*
     6. `amendments-version-progression.test.ts` *(frozen Ticket 05)*
     7. `ai-run-infrastructure.test.ts` *(frozen Ticket 06)*
     8. `bullmq-transport.test.ts` *(frozen Ticket 06 — real `redis:7-alpine` container)*
     9. `grounded-retrieval-e2e.test.ts` *(frozen Ticket 07)*
     10. `middleware-auth-before-json.test.ts`
     11. `curriculum-hierarchy.test.ts`
     12. `session-template-rereview-marker.test.ts`
     13. `session-templates-api.test.ts`
     14. `plan-worker-pipeline.test.ts`
     15. `plan-worker-killswitch-and-adversarial.test.ts`
     16. `pedagogical-plan-e2e-and-pino-redaction.test.ts`

*Coverage accounting proof:* `14 (Layer 1) + 12 (Layer 2) + 16 (Layer 3) = 42` files = 100% of `services/api/test/*.test.ts` with zero duplicates, zero omissions, and all 12 frozen Ticket 03–07 files accounted for intact (`3` in Layer 2 + `9` in Layer 3 = `12`).

### Layer 4 — React UI & Production Build Verification (`npm run ci:layer4`)
- **External services & network:** Zero DB, zero Redis, zero Docker, zero external network access, zero external LLM/API calls, and zero provider API keys.
- **Sequential fail-fast steps:**
  1. `npm run build -w @ipa/contracts`
  2. `npm run test -w @ipa/web` (`9/9` files / `38/38` Vitest + RTL tests)
  3. `npm run build -w @ipa/web` (`tsc -p tsconfig.json && vite build`)
  4. `npm run build -w @ipa/api` (`tsc -p tsconfig.json` — proves full TypeScript build parity across all workspaces)

---

## 5. S6-D2 Cross-Platform Verification Analysis (`powershell.exe` 5.1 vs. `pwsh` on `ubuntu-latest`)

Static compatibility analysis of `infra/scripts/restore-database.ps1` (`L1-579`) and `services/api/test/pillar3-restore-option-a.test.ts` (`L64-763`) indicates that the 18 Restore Option A scenarios are designed to execute under both Windows PowerShell 5.1 and PowerShell 7.4+ on `ubuntu-latest`.

Windows PowerShell 5.1 compatibility will be verified through the full local Slice 6A run. Ubuntu PowerShell 7.4+ compatibility remains pending empirical GitHub Actions execution after an explicitly authorized push or PR.

No claim of 100% cross-runtime behavioral parity is made before both execution environments have passed.

| Verification Dimension | Windows Local (`powershell.exe` 5.1) | GitHub Actions (`ubuntu-latest`, `pwsh` 7.4+) | Expected Compatibility & Safeguard |
|---|---|---|---|
| **Binary availability** | Built-in `powershell.exe` on Windows 10/11 & Windows Server. | Pre-installed `/usr/bin/pwsh` on GitHub-hosted `ubuntu-latest` runner image. | `pillar3-restore-option-a.test.ts` selects `process.platform === "win32" ? "powershell.exe" : "pwsh"`; `.github/workflows/ci.yml` `layer2` job asserts `pwsh --version` upfront so a missing binary fails cleanly before tests start. |
| **`#Requires -Version 5.1`** (`restore-database.ps1:1`) | Satisfied (`5.1 >= 5.1`). | Satisfied (`7.4+ >= 5.1`). | Expected to be accepted on both runtimes. |
| **Dot-source boundary** (`restore-database.ps1:579`) | `if ($MyInvocation.InvocationName -ne ".")` skips top-level Compose/`cmd /c` block (`L580-729`). | Expected `$MyInvocation.InvocationName -eq "."` dot-source behavior on `pwsh` 7.4+. | Windows-only `cmd /c` binary stdin redirect (`L662`) is strictly unreachable when dot-sourced; top-level Compose flow is separately verified live on Windows in Slice 6B. |
| **Dot-sourced functions (`L44-576`)** | Uses `Set-StrictMode -Version Latest`, `$ErrorActionPreference = "Stop"`, pure .NET types (`System.Collections.Generic.List[string]`, `[pscustomobject]`, `[System.Management.Automation.Language.Parser]::ParseFile`), `Start-Sleep`, `Write-Warning`, `Write-Output`, `throw`, and `& $PsqlExec` / `& $PsqlQuery`. | Compatible .NET/PowerShell APIs; zero COM/WMI/Registry/Windows-only cmdlets; zero Windows path separators in SQL or arguments. | Statically cross-platform; `restoreScriptPath` comes from Node `path.join(...)`, producing native paths on both OSes (empirical `pwsh` confirmation pending GitHub Actions run). |
| **Native command `$LASTEXITCODE` & stderr** (`pillar3:74-88, 199-201`) | `psql` non-zero exit falls through to `if ($LASTEXITCODE -ne 0) { throw ... }`. | `$PSNativeCommandUseErrorActionPreference` defaults to `$false` in `pwsh 7.4+`; non-zero exit is expected to trigger `if ($LASTEXITCODE -ne 0) { throw ... }`. | Pass `env: { ...process.env, NO_COLOR: "1" }` to `execFileSync` so `pwsh` does not inject ANSI escape sequences into `stderr`, preserving exact regex assertions (`/CUTOVER_ABORTED_COMPENSATED/`, `/POST_CUTOVER_REVERSED/`, etc.). |
| **ICU / `libc` locale scenarios** (`pillar3:568-620`) | Executes `CREATE DATABASE ... LOCALE_PROVIDER icu ICU_LOCALE 'fr-FR'` inside Docker container `pgvector/pgvector:0.8.0-pg17`. | Same Docker image `pgvector/pgvector:0.8.0-pg17`. | Containerized PG17 locale execution is OS-independent; all 18 scenarios are targeted to run on both platforms, subject to empirical verification in each environment. |

---

## 6. Exact File Ownership Map (Slice 6A & Slice 6B)

### 6.1 Slice 6A — C3 Four-Layer Offline CI Implementation

| Action | File Path | Responsibility |
|---|---|---|
| **Create** | `infra/scripts/run-ci-layer.mjs` | Zero-dependency cross-platform Node ESM orchestrator executing `layer1`, `layer2`, `layer3`, or `layer4` strictly fail-fast, enforcing `AI_PROVIDER=mock`, `AI_ALLOW_CLOUD_PROVIDERS=false`, `AI_ENVIRONMENT=test`, resolving `.venv/{Scripts\|bin}` directly (zero silent installs/downloads), and reporting clear pass/fail/missing-prerequisite diagnostics without printing secrets. |
| **Create** | `services/api/vitest.layer2.config.ts` | Thin Vitest config pinned to `globalSetup: ["./test/global-setup.ts"]`, `fileParallelism: false`, and explicit `include` list of the 12 Layer 2 PG17 integration suites. |
| **Create** | `services/api/vitest.layer3.config.ts` | Thin Vitest config pinned to `globalSetup: ["./test/global-setup.ts"]`, `fileParallelism: false`, and explicit `include` list of the 16 Layer 3 API/Worker/Redis/E2E/Security suites. |
| **Modify** | `services/api/package.json` | Add `"test:layer2": "vitest run --config vitest.layer2.config.ts"` and `"test:layer3": "vitest run --config vitest.layer3.config.ts"` while keeping `"test"` and `"test:unit"` 100% unchanged. |
| **Modify** | `package.json` | Add authoritative root scripts: `"ci:layer1"`, `"ci:layer2"`, `"ci:layer3"`, `"ci:layer4"`, and `"ci"` (sequential fail-fast execution of layers 1→4 via `node infra/scripts/run-ci-layer.mjs`). |
| **Modify** | `services/api/test/pillar3-restore-option-a.test.ts` | **S6-D2 only:** Minimal change at `L91-95` selecting `process.platform === "win32" ? "powershell.exe" : "pwsh"` with `NO_COLOR: "1"`. Zero change to test assertions or coverage. |
| **Create** | `infra/scripts/run-ci.ps1` | Windows PowerShell 5.1 local offline CI runner (`#Requires -Version 5.1`, `Set-StrictMode -Version Latest`, `$ErrorActionPreference = "Stop"`). Runs upfront offline prerequisite checks BEFORE any test starts (Docker daemon `docker info`, `docker image inspect pgvector/pgvector:0.8.0-pg17`, `docker image inspect redis:7-alpine`, local `node_modules`, local `services/ai-engine/.venv` binaries, `node`/`npm`), performs **zero** `npm ci` / `uv sync` / `docker pull`, invokes `npm run ci:layer1` → `ci:layer2` → `ci:layer3` → `ci:layer4` sequentially fail-fast, and distinguishes full pass vs. test failure vs. missing local prerequisites cleanly. |
| **Create** | `.github/workflows/ci.yml` | GitHub Actions workflow per ADR-10 Decisions 11–12: `permissions: { contents: read }`; triggers strictly on `push` and `pull_request` for `main` and `feature/**`; branch/PR `concurrency` (`group: ci-${{ github.workflow }}-${{ github.event.pull_request.number \|\| github.ref }}`, `cancel-in-progress: true`); four sequential jobs `layer1 → layer2 → layer3 → layer4` chained via `needs:`; pinned Node `22` (`npm ci`) & Python `3.12` (`uv sync --frozen` in `services/ai-engine`); pre-pull pinned Docker images (`pgvector/pgvector:0.8.0-pg17` in `layer2`/`layer3`, `redis:7-alpine` in `layer3`) with bounded readiness awareness; `pwsh --version` check in `layer2`; all `uses:` actions **pinned to verified full 40-char commit SHAs**; zero external LLM/API calls and zero provider API keys (local Docker networking permitted only for PostgreSQL and Redis integration tests). |

### 6.2 Slice 6B — Live Verification, `/code-review` & Ticket 08 Close-Out

| Action | File Path | Responsibility |
|---|---|---|
| **Verify (No Edit Expected)** | `docker-compose.yml`, `infra/scripts/backup-database.ps1`, `infra/scripts/restore-database.ps1`, `context/01-project-overview.md`, `context/03-code-standards.md`, `context/08-ui-registry.md` | Execute live 7-service Docker Compose verification + Restore Option A rehearsal (`backup-database.ps1` → mutation → `restore-database.ps1` → verify OID cutover, restored sentinel, `api`/`worker` health & real Formateur flow); confirm context docs are already current (edit only if a genuine gap is uncovered). |
| **Modify (6B Close-Out Only)** | `.scratch/pedagogical-ai-copilot/issues/08-pedagogical-plan-approval.md` | Check off canonical AC1–AC6 (`[x]`) and flip `Status: ready-for-agent` → `Status: done` strictly AFTER all 6A/6B gates pass. |
| **Modify (6B Close-Out Only)** | `context/09-progress-tracker.md` | Mark Slice 6 and Ticket 08 `✅ Done` with exact commit hashes and truthful empirical execution evidence across all 4 CI layers, live Compose/Restore rehearsal, and two-axis `/code-review`. |

---

## 7. Local Offline Prerequisites vs. One-Time Preparation (ADR-10 D11 Condition 5 & D12 Condition 7)

Explicitly separate **one-time online setup** from **offline execution**:

- **One-time online preparation (never executed by `infra/scripts/run-ci.ps1`):**
  1. `npm ci` (against committed `package-lock.json`)
  2. `cd services/ai-engine; uv sync --frozen` (against committed `services/ai-engine/uv.lock`)
  3. `docker pull pgvector/pgvector:0.8.0-pg17`
  4. `docker pull redis:7-alpine`
- **Upfront offline checks enforced by `infra/scripts/run-ci.ps1` before Layer 1 starts:**
  1. `node` (major >= 22) and `npm` available on `PATH`.
  2. Local `node_modules` directory and key workspace binaries (`vitest`, `eslint`, `tsc`) exist locally.
  3. Local `services/ai-engine/.venv` exists with `pytest`, `ruff`, and `mypy` executables present.
  4. Local Docker daemon reachable (`docker info`).
  5. Both pinned images already present locally via `docker image inspect pgvector/pgvector:0.8.0-pg17` and `docker image inspect redis:7-alpine` (preventing any implicit `docker pull` when `global-setup.ts`, `pillar2/3/4`, or `bullmq-transport.test.ts` run `docker run`).
  - **Fail-fast contract:** If any prerequisite is missing, `run-ci.ps1` prints the exact missing item and the one-time setup command, exits non-zero (`exit 2`), and launches **zero** test layers.

---

## 8. Execution Gates & Expected Verification Results

### Gate 1 — Slice 6A Acceptance Criteria (Before Starting Slice 6B)
1. All Slice 6A files created/updated per §6.1 with zero runtime app code or frozen Ticket 03–07 file modifications.
2. Full local offline run `powershell -NoProfile -ExecutionPolicy Bypass -File infra/scripts/run-ci.ps1` passes end-to-end sequentially (`Layer 1 → Layer 2 → Layer 3 → Layer 4`):
   - **Layer 1:** `@ipa/contracts` build PASS · Python `ruff check` PASS · `mypy` strict PASS · `pytest` `170/170` PASS · Node unit `14/14` files (`173/173` tests) PASS · `eslint .` `0` errors / `0` warnings.
   - **Layer 2:** `12/12` PG17 integration files PASS (including all 4-connection C2 checks, Migration `0013` triggers/cycles, and Pillar 1–4 suites including Pillar 3 Restore Option A under Windows PowerShell 5.1).
   - **Layer 3:** `16/16` API/Worker/Redis/E2E/Security files PASS (including `bullmq-transport.test.ts` on real `redis:7-alpine`, auth-before-JSON, and Pino redaction).
   - **Layer 4:** `apps/web` `9/9` files (`38/38` RTL tests) PASS · `apps/web` `tsc && vite build` PASS · `services/api` `tsc` PASS.
3. Negative/fail-fast verification of `run-ci.ps1` and `run-ci-layer.mjs` (e.g., verify prerequisite check reports missing prerequisites cleanly without starting partial suites; verify `npm run test -w @ipa/api` still passes unchanged).
4. Static validation of `.github/workflows/ci.yml`: YAML syntax valid, `permissions: { contents: read }`, exact `needs:` chain `layer1 → layer2 → layer3 → layer4`, exact `main` + `feature/**` push/PR triggers, `concurrency` configured, zero mutable action tags (all `uses:` pinned to verified full 40-char commit SHAs), zero API keys/secrets.
5. **STOP for explicit human acceptance of Slice 6A** before starting Slice 6B.

### Gate 2 — Slice 6B Acceptance Criteria & Ticket 08 Close-Out
1. **Live Docker Compose Verification:**
   - Rebuild/start the 7-service stack (`postgres` healthy → one-shot `migrate` exits `0` → `redis`, `ai-engine` (`AI_PROVIDER=mock`, `AI_ALLOW_CLOUD_PROVIDERS=false`), `api`, `worker`, `web` healthy).
   - Verify Formateur sign-in through Nginx (`http://localhost:${WEB_PORT:-8080}`), `/api/health`, `/api/ai/status`, `/api/session-templates`, and non-AI operational continuity.
2. **Live Restore Option A Rehearsal:**
   - Take a fresh live backup via `infra/scripts/backup-database.ps1` (preserving existing `storage/backups/*` and `sourcedata` volume untouched).
   - Create/mutate a disposable sentinel record in the live DB, execute `infra/scripts/restore-database.ps1 -DumpFile <new_dump>`, verify `api`/`worker` restart healthy, confirm post-cutover OID swap + offline `<db>_pre_restore_*` retention + sentinel reversion + `ipa_api`/`ipa_worker` runtime health, and clean up only the temporary rehearsal dump/pre-restore DB if desired (never auto-dropping anything inside the script).
3. **Two-Axis `/code-review` (Standards + Spec)** across the branch changes since `main` (`feature/ticket-08-pedagogical-plan-approval`).
4. **Canonical Ticket 08 AC1–AC6 Evidence Mapping & Close-Out:**
   - Map each of AC1–AC6 in `.scratch/pedagogical-ai-copilot/issues/08-pedagogical-plan-approval.md` to verified automated test suites + live Compose verification evidence, check off all 6 boxes, and update `context/09-progress-tracker.md` (keeping supplementary non-CI local Ollama smoke evaluation truthfully recorded as pending Ticket 02 server access / Readiness Audit C4).
5. **STOP for final human acceptance of Slice 6B & Ticket 08** (never merge to `main` or push to remote without explicit human instruction).

---

## 9. Rollback Considerations

1. **Slice 6A (CI & test-runner configs):** Purely additive config/script files (`infra/scripts/run-ci-layer.mjs`, `infra/scripts/run-ci.ps1`, `.github/workflows/ci.yml`, `services/api/vitest.layer{2,3}.config.ts`) plus 1-line OS selector in `pillar3-restore-option-a.test.ts` and additive scripts in root/`services/api` `package.json`. Reverting the 6A commit restores the exact `4dd41fd` baseline with zero data, schema, or contract impact.
2. **Slice 6B (Live Compose & Restore Option A rehearsal):**
   - `restore-database.ps1` never overwrites or drops the original live database in place: it preserves `<pgDb>_pre_restore_<ts>_<hex8>` offline (`ALLOW_CONNECTIONS false`), includes Rename #2 compensating rollback, and includes post-cutover reverse rollback if `api`/`worker` fail to restart.
   - Before rehearsing on the local Compose stack, a fresh backup via `backup-database.ps1` guarantees full point-in-time recovery of local dev data and `sourcedata` remains untouched.
3. **Close-out docs commit (`08-pedagogical-plan-approval.md`, `09-progress-tracker.md`):** Isolated final docs commit, trivially reversible without touching code or CI.

---

## 10. Consistency Audit (ADR-10 Decisions 3, 9, 10, 11, 12 & Ticket 08 AC1–AC6)

| Authority Reference | Mandatory Requirement | Plan Coverage & Verdict |
|---|---|---|
| **ADR-10 D3 (`L3597-3685`)** | 4 mandatory offline CI layers, zero skipped DB/security tests, Ticket 04–07 regression unchanged, local Ollama strictly non-CI, canonical 6-AC DoD + context doc verification. | **CONSISTENT** — §§3, 4, 6.2, 8 cover all 4 layers, 0 skipped tests, all 12 Ticket 03–07 suites unchanged, Ollama explicitly non-CI, and AC1–AC6 DoD enforced in 6B. |
| **ADR-10 D9 (`L4477-4616`)** | Real `applyMigrations` + `provision-roles` 4-connection PG17 harness (`ownerDb`/`apiDb`/`workerDb`/`learnerTestDb`); Clarification 4 (`L4530-4535`) preserves all 12 Ticket 03–07 integration files untouched. | **CONSISTENT** — Layer 2 & Layer 3 both reuse unmodified `global-setup.ts`; all 12 frozen files enumerated in §3 & §4 with zero edits; only Slice 1B's `pillar3-restore-option-a.test.ts` receives S6-D2's 1-line binary selector. |
| **ADR-10 D10 (`L4619-4868`)** | Restore Option A controlled non-atomic cutover (`--no-owner --no-privileges --no-comments --exit-on-error`, `MIGRATION_TARGET_DB`, `ALLOW_CONNECTIONS` + OID checks, explicit rollbacks) & role-scoped env contract. | **CONSISTENT** — Automated 18-scenario Pillar 3 coverage is configured for Layer 2 on Windows PowerShell 5.1 (verified locally in 6A) and targeted for `pwsh` 7.4+ on `ubuntu-latest` (pending empirical GitHub Actions execution per §5), plus live end-to-end Docker Compose + `restore-database.ps1` rehearsal in Slice 6B (§8 Gate 2). |
| **ADR-10 D11 (`L4871-4979`)** | Hybrid CI (`.github/workflows/ci.yml` on `ubuntu-latest` + `infra/scripts/run-ci.ps1` / `npm run ci`), 8 mandatory conditions (1 authoritative definition, exact 4-layer parity, real PG17 & Redis 7, strict MockProvider/zero-LLM-network, true local offline zero-pull/zero-install, readiness probes, fail-fast secret-free reports, no self-hosted runner dependency). | **CONSISTENT** — Single `infra/scripts/run-ci-layer.mjs` orchestrator shared by both paths; upfront `docker image inspect` & `.venv` checks prevent silent pulls/installs; `AI_PROVIDER=mock` & `AI_ALLOW_CLOUD_PROVIDERS=false` forced everywhere. |
| **ADR-10 D12 (`L4982-5120`)** | 4 sequential fail-fast GitHub Actions jobs (`layer1 → layer2 → layer3 → layer4` via `needs:`), shared `ci:layer1`–`ci:layer4`, `npm ci` + `uv sync --frozen`, Node 22 + Python 3.12, `permissions: { contents: read }`, `main` + `feature/**` push/PR triggers, branch/PR `concurrency` cancellation, upfront local prerequisite verification, full commit-SHA pinning on all `uses:`. | **CONSISTENT** — §§4, 6.1, 7, 8 satisfy all 8 conditions verbatim. *(Note: exact 40-char commit SHAs for GitHub Actions `uses:` will be verified & pinned during Slice 6A authoring — see §11.)* |
| **Ticket 08 AC1–AC6 (`issues/08:9-14`)** | AC1 (authorized Formateur context + `pdm`/`guide_pedagogique`/`guide_evaluation`/enrichment grounding), AC2 (typed output + max 1 repair + draft preservation), AC3 (deterministic duration/fields/competencies/resources validation), AC4 (AI-assisted/unapproved markers + full provenance + enrichment separation), AC5 (regeneration preserving approved content), AC6 (no generation from unapproved curriculum). | **CONSISTENT** — All 6 ACs are exercised across Layers 1–4 (`test_pedagogical_plan_workflow.py`, `pedagogical-plan-*.unit.test.ts`, `migration-0013-constraints.test.ts`, `plan-stage1-retrieval.test.ts`, `plan-worker-pipeline.test.ts`, `session-templates-api.test.ts`, `pedagogical-plan-e2e-and-pino-redaction.test.ts`, `session-planner.test.tsx`, `session-plan-studio.test.tsx`) and formally verified & closed in Slice 6B Gate 2. |

---

## 11. Unresolved Operational Items (Non-Blocking for Plan Approval)

1. **GitHub Actions full commit-SHA resolution (Slice 6A authoring step):** Pinning `actions/checkout`, `actions/setup-node`, `astral-sh/setup-uv`, and `actions/setup-python` to verified full 40-char commit SHAs (ADR-10 D12 Condition 8) requires resolving current official release commit SHAs during Slice 6A implementation (no guesswork or placeholder SHAs permitted).
2. **GitHub Actions `ubuntu-latest` live run observation:** Local Windows execution of `infra/scripts/run-ci.ps1` in Slice 6A will verify Layers 1–4 on Windows PowerShell 5.1, while Ubuntu PowerShell 7.4+ (`pwsh`) and `uv sync --frozen` compatibility remain pending empirical GitHub Actions execution after an explicitly authorized push or PR.
3. **Readiness Audit Condition C4 (non-CI, outside Slice 6):** Supplementary local Ollama smoke evaluation remains blocked on centre server access & Ticket 02 model selection (`docs/pilot/hardware-gate/model-selection.md`).
4. **Deferred post-Ticket-08 hygiene (S6-D3):** `MIGRATE_DATABASE_URL` typo in `services/api/src/http/logger.ts:26` & `services/api/src/domain/secret-scanner.ts:61`, stale `services/api/.env.example:9` (`DATABASE_URL`), and stale Ticket 03 wording in `README.md` remain intentionally untouched in Slice 6.
