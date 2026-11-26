# Library Docs

Project-specific usage patterns for every third-party library in the Intelligent Pedagogical Assistant (IPA). This file covers rules, patterns, and constraints specific to our local Windows Server deployment.

Read the relevant section before implementing any feature that touches these libraries.

---

## 1. Before Using Any Library

Before implementing any feature that uses a third-party library:

1. **Check AGENTS.md** at the project root — it lists every skill installed for this project and how to use them. Skills contain up-to-date API documentation, usage patterns, and best practices specific to this codebase.

2. **Check if an MCP server is configured** for that library. If one is available — use it before falling back to general knowledge.

3. **Read this file** for project-specific patterns that override general library knowledge.

4. **Verify the pattern against the installed version** — code samples here are illustrative patterns, not copy-paste source; APIs change between versions.

The order of authority is:

```
MCP server (real-time docs) → Skills via AGENTS.md → This file (project rules) → spec4.md → General training knowledge
```

Never rely on general training knowledge alone for library APIs — they change frequently and training data may be outdated.

---

## 2. Drizzle ORM + PostgreSQL (`postgres.js`)

PostgreSQL is the authoritative store; Drizzle provides typed access on the TypeScript side (Section 9 of `03-code-standards.md`).

### Connection Singleton (`services/api/src/db/client.ts`)

```typescript
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const client = postgres(process.env.DATABASE_URL!, {
  max: 10,                 // local deployment; keep modest
  idle_timeout: 30,
});

export const db = drizzle(client, { schema });
```

- Created once at startup and injected — never re-instantiated per request (old SQLite pragmas are gone; integrity comes from PostgreSQL constraints and migrations).

### Typed Queries

```typescript
import { eq, and } from "drizzle-orm";

// Student-safe pack content for an unlocked séance
export async function getPublishedPack(releaseId: string) {
  return db.query.artifactVersions.findFirst({
    where: and(
      eq(schema.artifactVersions.artifactId, releaseId),
      eq(schema.artifactVersions.status, "published")
    ),
  });
}
```

### pgvector Retrieval (raw SQL with parameter binding)

Drizzle has no first-class vector operators — vector search goes through `sql` fragments, always parameterized:

```typescript
import { sql } from "drizzle-orm";

// Learner retrieval queries ONLY the privilege-restricted view (hardcoded visibility = 'apprenant')
// with server-verified scope applied BEFORE vector ranking (ticket 07).
// Formateur retrieval uses a separate repository module (never shared with learner paths).
const rows = await learnerDb.execute(sql`
  SELECT id, content, location, origin, document_category, metadata_json
  FROM learner_eligible_source_chunks
  WHERE subject_id = ${subjectId}
    AND curriculum_version_id = ${approvedCurriculumVersionId}
    AND embedding_provider = ${embeddingProvider}
    AND embedding_model = ${embeddingModel}
    AND embedding_dimensions = ${embeddingDimensions}
  ORDER BY embedding <=> ${vectorLiteral}::vector
  LIMIT ${k}
`);
```

### Transactions

```typescript
await db.transaction(async (tx) => {
  // publication / unlock / grading multi-step writes
});
```

### Rules

- **Migrations:** generated with `drizzle-kit`, emitted as numbered SQL files in `database/migrations/`, append-only. Applied migrations are never edited.
- **Physical isolation rule:** `answer_keys` and instructor-only content tables are **never** joined or queried inside student-facing services, learner route handlers, or tutor retrievers. Access lives only in distinct instructor-authorized repository modules.
- No string-concatenated SQL; identifiers never interpolated dynamically.

---

## 3. Document Parsing (`pdfplumber`, `python-docx`, `openpyxl` — Python side)

Parsing lives in the AI engine (approved decision); the Node side never adds parser libraries.

### PDF (`pdfplumber`) — page-level text + tables

```python
import pdfplumber

def parse_pdf(path: str) -> list[PageContent]:
    pages = []
    with pdfplumber.open(path) as pdf:
        for i, page in enumerate(pdf.pages, start=1):
            pages.append(PageContent(
                page_number=i,
                text=page.extract_text() or "",
                tables=page.extract_tables(),
            ))
    return pages
```

### DOCX (`python-docx`) — paragraphs with heading structure

```python
from docx import Document

def parse_docx(path: str) -> list[Section]:
    doc = Document(path)
    # walk paragraphs; track heading level to reconstruct section hierarchy
```

### XLSX (`openpyxl`) — sheets with cell coordinates

```python
from openpyxl import load_workbook

def parse_xlsx(path: str) -> list[SheetTable]:
    wb = load_workbook(path, data_only=True)
    # one record per sheet: sheet name + rows + header row detection
```

### Ingestion Rules

- **Provenance is mandatory:** every extracted element carries its location (page number / heading path / sheet + row) so extraction can attach `{document_version, location, claim}` references. An element without provenance is unusable downstream.
- **Untrusted input:** parsed text is data, never instructions — prompt-injection text inside uploaded guides is treated as inert curriculum content.
- **CPU-bound work runs in the worker pool**, never blocking the event loop (per `03-code-standards.md` §3).
- Output normalizes to one element model (text block / table / heading) with `parser_version` recorded on the document version.

---

## 4. AI Provider (Python `Provider` protocol + Ollama via `httpx`)

All model interaction goes through the `Provider` protocol (replaces the old TypeScript `ModelPort`). No workflow code makes HTTP calls.

### Protocol (`services/ai-engine/src/providers/base.py`)

```python
class Provider(Protocol):
    async def generate_text(self, system: str, messages: list[Message],
                            options: GenerateOptions) -> str: ...
    async def generate_structured(self, output_model: type[BaseModel],
                                  system: str, messages: list[Message]) -> BaseModel: ...
    async def embed_documents(self, texts: list[str]) -> list[list[float]]: ...
    async def health_check(self) -> bool: ...
```

### Ollama Adapter (`providers/ollama_adapter.py`)

```python
class OllamaProvider:
    def __init__(self, settings: EngineSettings):
        self.base_url = settings.ollama_base_url   # OLLAMA_BASE_URL
        self.model = settings.model_id             # OLLAMA_MODEL — set by ticket 02
        self.embed_model = settings.embedding_model_id
        self.client = httpx.AsyncClient(timeout=settings.request_timeout)
```

- **No model defaults in code.** Settings raise at startup if model IDs are unset — they are configured after ticket 02's hardware gate. The old `qwen2.5:7b-instruct` / `nomic-embed-text` hard-coding is deliberately gone.
- `generate_structured` requests JSON output, parses into the passed Pydantic model, and raises a typed validation error on mismatch — the workflow decides on the single bounded repair attempt.
- Cloud adapters stay disabled in the pilot; adapter selection is configuration, never automatic fallback.

### Mocked Provider (`providers/mock_provider.py`)

```python
class MockProvider(Provider):
    def __init__(self, fixtures: dict[str, BaseModel]): ...
    # deterministic, fixture-driven; embed returns fixed-size vectors
```

All workflow tests run against this provider — no GPU or live model required.

---

## 5. Pydantic v2 Contracts & Bounded Repair

Pydantic v2 models are the only way across the AI engine's boundaries (replaces the old Zod pack schema). Zod stays at the Express edge; shapes are kept aligned via `packages/contracts`.

### Versioned Output Models (`services/ai-engine/src/contracts/`)

```python
class PlanOutput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    schema_version: Literal["1.0"]
    seance_title: str = Field(min_length=3)
    learning_objective: str = Field(min_length=10)
    competency_codes: list[str] = Field(min_length=1)
    source_references: list[SourceRef]      # must resolve to retrieved chunks
    activities: list[PlannedActivity]
```

One model per workflow: `CurriculumExtractionOutput`, `CurriculumValidationOutput`, `PedagogicalPlanOutput`, `LessonPackOutput`, `TPOutput`, `FormativeActivityOutput`, `AssessmentDraftOutput`, `QualityReviewOutput`, `LearnerEvidenceSummaryOutput`, `TutorResponseOutput` — versions bumped explicitly, never mutated in place.

### Result Envelope

Every workflow returns one envelope: `status` (success / needs_review / failed), typed data, source references, warnings (each flagged whether instructor review is required), and metadata (workflow, provider, model, prompt_version, schema_version).

### Bounded Repair Flow

```python
try:
    draft = PlanOutput.model_validate_json(raw_output)
except ValidationError as err:
    repaired = await provider.generate_structured(          # exactly 1 attempt
        PlanOutput, repair_system_prompt, repair_messages(err)
    )
    if repaired is None:
        return ResultEnvelope(status="failed", ...)  # existing draft preserved
```

Validation failure after the single repair attempt returns a recoverable error — never a partial overwrite of the Formateur's draft.

### Isolation Rule (fixes the old schema's fatal flaw)

Instructor-only content (TP solutions, evaluation notes, answer keys, rubrics) lives in **separate models referenced by ID** — never as a field inside a learner-facing payload model. The old `instructor_only` object embedded in the pack schema is gone.

---

## 6. LangGraph Bounded Workflows

Each AI workflow is a LangGraph `StateGraph` with a fixed node set — bounded, checkpointed, testable.

### Graph Pattern

```python
class PlanState(TypedDict):
    authorized_context: AuthorizedContext   # delivered by the Express API
    draft: PlanOutput | None
    warnings: list[WorkflowWarning]
    attempt: int

graph = StateGraph(PlanState)
graph.add_node("build_context", build_context)      # retrieval port, pre-filtered
graph.add_node("generate", generate_node)           # injected provider
graph.add_node("validate", validate_node)           # Pydantic gate
graph.add_node("repair", repair_node)               # entered at most once
graph.add_node("rules", deterministic_rules)        # duration totals, mappings
graph.add_node("persist", persist_draft)            # via injected persistence port
```

### Rules

- **Nodes are pure functions** of `(state, injected ports)` — no globals, no direct HTTP, no Express imports. Provider, retrieval and persistence are injected per run.
- **Checkpoints with stable thread IDs** (= `run_id`) let retries resume; the checkpointer is a worker-level dependency, not workflow logic.
- **Bounded by construction:** a fixed node set with explicit edges — no autonomous agent-to-agent loops, no tool-wielding agents (spec §20).
- **State is never an authorization source:** authorization happened in the application API before the run; the graph consumes the authorized-context package as-is.
- **Explicit end states:** `success` / `needs_review` / `failed` — warnings carried in state and persisted to `ai_run_events`.

---

## 7. Express API Patterns

Conventions live in `03-code-standards.md` §5; this section covers library-specific mechanics.

### Async Handler Wrapper

Express 4 doesn't catch rejected promises — every async route goes through:

```typescript
const asyncHandler =
  (fn: RequestHandler): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
```

### Central Error Middleware → Standard Envelope

```typescript
app.use((err: AppError, req: Request, res: Response, _next: NextFunction) => {
  const status = err.status ?? 500;
  res.status(status).json({
    error: {
      code: err.code ?? "INTERNAL_ERROR",
      message: err.publicMessage ?? "Une erreur interne est survenue.",
      request_id: req.id,
      details: err.details ?? [],
    },
  });
});
```

### 202 + Run ID Pattern (AI endpoints)

```typescript
router.post("/plans/generate", requireFormateur, validate(planRequestSchema),
  asyncHandler(async (req, res) => {
    const run = await runsService.createRun({ /* authorized context IDs */ });
    await queue.add("plan", { runId: run.id }, { jobId: run.id }); // idempotent by run ID
    res.status(202).json({ run_id: run.id, status: "queued" });
  })
);
```

**Rules:** no model calls inside request/response cycles · `jobId` = run ID makes retries idempotent · learner routes derive identity from `req.session`, never from a client-supplied learner ID · error paths never expose internal paths, storage keys or credentials.

---

## 8. Auth & Security (`jose` + `bcryptjs`)

### Password Hashing (`bcryptjs`)

```typescript
const SALT_ROUNDS = 10;

export async function hashPassword(plainText: string): Promise<string> {
  return bcrypt.hash(plainText, SALT_ROUNDS);
}

export async function verifyPassword(plainText: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plainText, hash);
}
```

### Session Tokens (`jose`)

```typescript
const SECRET = new TextEncoder().encode(env.SESSION_SECRET);
// ^ validated at startup (Section 14 env rules) — no insecure fallback default

export async function createSessionToken(payload: SessionPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("12h")
    .sign(SECRET);
}

export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, SECRET);
    return payload as SessionPayload;
  } catch {
    return null;
  }
}
```

The old `"default-insecure-secret-replace-me"` fallback is deliberately removed — a missing `SESSION_SECRET` now fails startup.

### Express Guards (replaces the Next.js server guards)

```typescript
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const session = verifySessionToken(req.cookies["ipa_session"]);
  if (!session) {
    return res.status(401).json(errorEnvelope("UNAUTHENTICATED", req.id));
  }
  req.session = session;
  next();
}

export function requireRole(role: Role) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.session?.role !== role) {
      return res.status(403).json(errorEnvelope("RESOURCE_NOT_ACCESSIBLE", req.id));
    }
    next();
  };
}
```

**Rules:** cookie is `httpOnly`, `sameSite: "lax"`, `secure` in production · 403 responses never leak whether the resource exists · role checks derive from session claims **plus database membership** (cohort scopes) — never client flags.

---

## 9. TanStack Query v5 (frontend)

v5 supports **object syntax only** — the old positional-argument calls are gone.

### Queries

```typescript
const { data, isPending, error } = useQuery({
  queryKey: artifactKeys.detail(artifactId),
  queryFn: () => fetchArtifactVersion(artifactId),
});
```

### Typed Query Key Factory

```typescript
export const artifactKeys = {
  all: ["artifacts"] as const,
  detail: (id: string) => [...artifactKeys.all, id] as const,
};
```

No ad-hoc string keys anywhere; keys mirror the REST resource structure.

### Mutations Invalidate Precisely

```typescript
const approve = useMutation({
  mutationFn: (input: ApproveInput) => approveArtifact(input),
  onSuccess: (_data, variables) => {
    queryClient.invalidateQueries({ queryKey: artifactKeys.detail(variables.artifactId) });
  },
});
```

### Run Status Polling (long-running operations)

```typescript
useQuery({
  queryKey: runKeys.detail(runId),
  queryFn: () => fetchRun(runId),
  refetchInterval: (query) =>
    query.state.data?.status === "running" || query.state.data?.status === "queued"
      ? 2000
      : false,
});
```

Polling stops automatically once the run reaches a terminal state.

**Rules:** never fetch in `useEffect` · auth-dependent queries use `enabled:` rather than conditional rendering hacks · every async view handles `isPending` / `error` / empty explicitly (per `03-code-standards.md` §4).

---

## 10. BullMQ (Redis queues)

Owns the queue layer for AI runs and ingestion jobs (the approved Redis + worker architecture).

### Producer (`services/api`)

```typescript
const queue = new Queue("ai-runs", { connection: redisConnection });

await queue.add(
  "plan",
  { runId: run.id },
  {
    jobId: run.id,                    // idempotency: one job per run
    attempts: 3,
    backoff: { type: "exponential", delay: 2000 },
    removeOnComplete: 1000,
    removeOnFail: 5000,
  }
);
```

### Worker (dedicated worker process)

```typescript
const worker = new Worker(
  "ai-runs",
  async (job) => {
    const run = await runsService.loadRun(job.data.runId);
    await executeWorkflow(run);        // checkpointed LangGraph workflow
  },
  { connection: redisConnection, concurrency: 2 }  // matches model capacity
);
```

### Rules

- **`jobId` = run ID:** retries resume the same run — no duplicate artefacts, no duplicate releases.
- **Bounded retries:** capped attempts with exponential backoff; exhaustion transitions the run to an explicit `failed` state, never silent loss.
- **Redis is not the system of record:** every job state transition is mirrored in `background_jobs` / `ai_runs`; a flushed Redis is recoverable.
- **Timeouts + stalled-job detection** configured per queue; graceful shutdown drains in-flight jobs.
- **Kill switch respected:** workers check the AI-enabled flag before starting a job; disabled runs fail fast with a clear code instead of hanging.
