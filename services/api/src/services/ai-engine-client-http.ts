import {
  engineEmbedResponseSchema,
  ndjsonStreamFrameSchema,
  ndjsonStreamFrameV11Schema,
  type EngineEmbedResponse,
  type NdjsonStreamFrame,
  type NdjsonStreamFrameV11,
} from "@ipa/contracts";
import {
  AiEngineRequestError,
  type EngineExecuteWorkflowInput,
  type EngineHealthSnapshot,
  type EnginePlanWorkflowInput,
  type PlanWorkflowEngineClient,
} from "../ports/ai-engine-client.js";

const DELAY_SECONDS_RE = /^[0-9]+$/;
const IMF_FIXDATE_RE =
  /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), ([0-9]{2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) ([0-9]{4}) ([0-9]{2}):([0-9]{2}):([0-9]{2}) GMT$/;
const RFC850_DATE_RE =
  /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), ([0-9]{2})-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-([0-9]{2}) ([0-9]{2}):([0-9]{2}):([0-9]{2}) GMT$/;
const ASCTIME_DATE_RE =
  /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) ( [0-9]|[0-9]{2}) ([0-9]{2}):([0-9]{2}):([0-9]{2}) ([0-9]{4})$/;

const HTTP_MONTHS: Readonly<Record<string, number>> = {
  Jan: 1,
  Feb: 2,
  Mar: 3,
  Apr: 4,
  May: 5,
  Jun: 6,
  Jul: 7,
  Aug: 8,
  Sep: 9,
  Oct: 10,
  Nov: 11,
  Dec: 12,
};

/** JS Date.prototype.getUTCDay() convention: 0 = Sunday .. 6 = Saturday. */
const RFC850_UTC_WEEKDAYS: Readonly<Record<string, number>> = {
  Sunday: 0,
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6,
};

const DEFAULT_RATE_LIMIT_MESSAGE =
  "Limite de débit du fournisseur IA atteinte ; nouvelle tentative ultérieure requise.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function buildStrictUtcDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): Date | null {
  if (
    year < 1 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute ||
    date.getUTCSeconds() !== second
  ) {
    return null;
  }
  return date;
}

function isTupleGreater(a: readonly number[], b: readonly number[]): boolean {
  for (let i = 0; i < a.length; i += 1) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) {
      return av > bv;
    }
  }
  return false;
}

function parseStrictNonNegativeSafeInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    return null;
  }
  return value === 0 ? 0 : value;
}

/**
 * Strictly parse an HTTP `Retry-After` header per RFC 9110 §10.2.3 & §5.6.7.
 *
 * - Trims HTTP OWS (SP `0x20` and HTAB `0x09`) only; rejects CR/LF/VT/FF/Unicode whitespace.
 * - Accepts unsigned ASCII integer delay-seconds (`^[0-9]+$`), preserving explicit `0` as `0`.
 * - Accepts strictly the three RFC 9110 §5.6.7 HTTP-date productions (`IMF-fixdate`, `rfc850-date`
 *   with one-sided `> 50` year future century pullback + post-resolution UTC weekday check, and
 *   `asctime-date`), returning non-negative remaining seconds (equal/past dates -> `0`, future -> ceil).
 * - Never clamps to `[1, 60]`; returns raw unclamped seconds or `null` when absent/invalid.
 */
export function parseRetryAfterHeader(
  headerValue: string | null | undefined,
  nowMs?: number,
): number | null {
  if (headerValue === null || headerValue === undefined) {
    return null;
  }
  const trimmed = headerValue.replace(/^[ \t]+|[ \t]+$/g, "");
  if (trimmed.length === 0) {
    return null;
  }

  if (DELAY_SECONDS_RE.test(trimmed)) {
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed)) {
      return null;
    }
    return parsed === 0 ? 0 : parsed;
  }

  const effectiveNowMs =
    nowMs !== undefined && Number.isFinite(nowMs) ? nowMs : Date.now();
  const nowDate = new Date(effectiveNowMs);
  if (Number.isNaN(nowDate.getTime())) {
    return null;
  }

  let targetDate: Date | null = null;

  const imfMatch = IMF_FIXDATE_RE.exec(trimmed);
  if (imfMatch !== null) {
    const dayStr = imfMatch[2];
    const monthStr = imfMatch[3];
    const yearStr = imfMatch[4];
    const hourStr = imfMatch[5];
    const minStr = imfMatch[6];
    const secStr = imfMatch[7];
    const month = monthStr !== undefined ? HTTP_MONTHS[monthStr] : undefined;
    if (
      dayStr === undefined ||
      month === undefined ||
      yearStr === undefined ||
      hourStr === undefined ||
      minStr === undefined ||
      secStr === undefined
    ) {
      return null;
    }
    targetDate = buildStrictUtcDate(
      Number(yearStr),
      month,
      Number(dayStr),
      Number(hourStr),
      Number(minStr),
      Number(secStr),
    );
  } else {
    const rfc850Match = RFC850_DATE_RE.exec(trimmed);
    if (rfc850Match !== null) {
      const weekdayStr = rfc850Match[1];
      const dayStr = rfc850Match[2];
      const monthStr = rfc850Match[3];
      const yyStr = rfc850Match[4];
      const hourStr = rfc850Match[5];
      const minStr = rfc850Match[6];
      const secStr = rfc850Match[7];
      const expectedWeekday =
        weekdayStr !== undefined ? RFC850_UTC_WEEKDAYS[weekdayStr] : undefined;
      const month = monthStr !== undefined ? HTTP_MONTHS[monthStr] : undefined;
      if (
        expectedWeekday === undefined ||
        dayStr === undefined ||
        month === undefined ||
        yyStr === undefined ||
        hourStr === undefined ||
        minStr === undefined ||
        secStr === undefined
      ) {
        return null;
      }
      const day = Number(dayStr);
      const hour = Number(hourStr);
      const minute = Number(minStr);
      const second = Number(secStr);
      const initialYear = Math.floor(nowDate.getUTCFullYear() / 100) * 100 + Number(yyStr);
      const candidateDate = buildStrictUtcDate(initialYear, month, day, hour, minute, second);
      if (candidateDate === null) {
        return null;
      }

      const candidateTuple = [
        candidateDate.getUTCFullYear(),
        candidateDate.getUTCMonth() + 1,
        candidateDate.getUTCDate(),
        candidateDate.getUTCHours(),
        candidateDate.getUTCMinutes(),
        candidateDate.getUTCSeconds(),
        0,
      ];
      const cutoffTuple = [
        nowDate.getUTCFullYear() + 50,
        nowDate.getUTCMonth() + 1,
        nowDate.getUTCDate(),
        nowDate.getUTCHours(),
        nowDate.getUTCMinutes(),
        nowDate.getUTCSeconds(),
        nowDate.getUTCMilliseconds(),
      ];

      if (isTupleGreater(candidateTuple, cutoffTuple)) {
        targetDate = buildStrictUtcDate(initialYear - 100, month, day, hour, minute, second);
      } else {
        targetDate = candidateDate;
      }

      if (targetDate === null || targetDate.getUTCDay() !== expectedWeekday) {
        return null;
      }
    } else {
      const asctimeMatch = ASCTIME_DATE_RE.exec(trimmed);
      if (asctimeMatch === null) {
        return null;
      }
      const monthStr = asctimeMatch[2];
      const dayStr = asctimeMatch[3];
      const hourStr = asctimeMatch[4];
      const minStr = asctimeMatch[5];
      const secStr = asctimeMatch[6];
      const yearStr = asctimeMatch[7];
      const month = monthStr !== undefined ? HTTP_MONTHS[monthStr] : undefined;
      if (
        month === undefined ||
        dayStr === undefined ||
        hourStr === undefined ||
        minStr === undefined ||
        secStr === undefined ||
        yearStr === undefined
      ) {
        return null;
      }
      targetDate = buildStrictUtcDate(
        Number(yearStr),
        month,
        Number(dayStr.replace(/^ +/, "")),
        Number(hourStr),
        Number(minStr),
        Number(secStr),
      );
    }
  }

  if (targetDate === null) {
    return null;
  }

  const remainingMs = targetDate.getTime() - effectiveNowMs;
  if (remainingMs <= 0) {
    return 0;
  }
  const seconds = Math.ceil(remainingMs / 1000);
  return Number.isSafeInteger(seconds) ? seconds : null;
}

async function buildHttpErrorFromResponse(
  response: Response,
  defaults: {
    code: string;
    message: string;
    nonRetryableCodes: readonly string[];
  },
): Promise<AiEngineRequestError> {
  const isRateLimited = response.status === 429;
  let code = isRateLimited ? "AI_PROVIDER_RATE_LIMITED" : defaults.code;
  let message = isRateLimited ? DEFAULT_RATE_LIMIT_MESSAGE : defaults.message;
  let bodyRetryAfterSeconds: number | null = null;

  try {
    const payload: unknown = await response.json();
    if (isRecord(payload) && "detail" in payload) {
      const detail = payload.detail;
      if (isRecord(detail)) {
        if (typeof detail.code === "string" && detail.code.length > 0) {
          code = detail.code;
        }
        if (typeof detail.message === "string" && detail.message.length > 0) {
          message = detail.message;
        }
        if ("retry_after_seconds" in detail) {
          bodyRetryAfterSeconds = parseStrictNonNegativeSafeInt(detail.retry_after_seconds);
        }
      } else if (typeof detail === "string" && detail.length > 0) {
        message = detail;
      }
    }
  } catch {
    // keep default error code/message and null bodyRetryAfterSeconds
  }

  let retryAfterSeconds: number | null = null;
  if (isRateLimited) {
    const headerRetryAfter = parseRetryAfterHeader(response.headers.get("retry-after"));
    retryAfterSeconds = headerRetryAfter !== null ? headerRetryAfter : bodyRetryAfterSeconds;
  }

  const retryable =
    isRateLimited || (response.status >= 500 && !defaults.nonRetryableCodes.includes(code));
  return new AiEngineRequestError(code, message, response.status, retryable, retryAfterSeconds);
}

function parsePlanStreamFrame(line: string): NdjsonStreamFrameV11 {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(line);
  } catch {
    throw new AiEngineRequestError(
      "AI_ENGINE_INVALID_STREAM",
      "Flux NDJSON invalide retourné par le moteur IA.",
      502,
      false,
    );
  }
  const validated = ndjsonStreamFrameV11Schema.safeParse(parsedJson);
  if (!validated.success) {
    throw new AiEngineRequestError(
      "AI_ENGINE_INVALID_STREAM",
      "Trame NDJSON v1.1 invalide retournée par le moteur IA.",
      502,
      false,
    );
  }
  return validated.data;
}

function parseEngineHealth(body: unknown): EngineHealthSnapshot {
  if (!isRecord(body)) {
    return {
      reachable: false,
      aiEngineEnabled: null,
      providerHealth: {
        status: "unreachable",
        provider: null,
        model: null,
        isMock: false,
        runtimeVersion: null,
        detail: "Réponse de santé invalide du moteur IA.",
      },
    };
  }
  const aiEngineEnabled =
    typeof body.ai_engine_enabled === "boolean" ? body.ai_engine_enabled : null;
  const ph = isRecord(body.provider_health) ? body.provider_health : {};
  const rawStatus = ph.status;
  const status =
    rawStatus === "healthy" ||
    rawStatus === "unhealthy" ||
    rawStatus === "disabled" ||
    rawStatus === "unreachable"
      ? rawStatus
      : "unreachable";

  return {
    reachable: true,
    aiEngineEnabled,
    providerHealth: {
      status,
      provider: typeof ph.provider === "string" ? ph.provider : null,
      model: typeof ph.model === "string" ? ph.model : null,
      isMock: ph.is_mock === true,
      runtimeVersion: typeof ph.runtime_version === "string" ? ph.runtime_version : null,
      detail: typeof ph.detail === "string" ? ph.detail : null,
    },
  };
}

export function createHttpAiEngineClient(
  baseUrl: string,
  defaultTimeoutMs: number,
): PlanWorkflowEngineClient {
  const normalizedBase = baseUrl.replace(/\/+$/, "");

  return {
    async getHealth(): Promise<EngineHealthSnapshot> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.min(defaultTimeoutMs, 5_000));
      try {
        const res = await fetch(`${normalizedBase}/health`, {
          method: "GET",
          signal: controller.signal,
        });
        if (!res.ok) {
          return {
            reachable: false,
            aiEngineEnabled: null,
            providerHealth: {
              status: "unreachable",
              provider: null,
              model: null,
              isMock: false,
              runtimeVersion: null,
              detail: `Moteur IA indisponible (HTTP ${res.status}).`,
            },
          };
        }
        const body: unknown = await res.json();
        return parseEngineHealth(body);
      } catch {
        return {
          reachable: false,
          aiEngineEnabled: null,
          providerHealth: {
            status: "unreachable",
            provider: null,
            model: null,
            isMock: false,
            runtimeVersion: null,
            detail: "Impossible de joindre le moteur IA local.",
          },
        };
      } finally {
        clearTimeout(timer);
      }
    },

    async embedTexts(
      texts: readonly string[],
      options?: { signal?: AbortSignal; timeoutMs?: number },
    ): Promise<EngineEmbedResponse> {
      const controller = new AbortController();
      const timeoutMs = options?.timeoutMs ?? defaultTimeoutMs;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort(new Error("AI_EMBED_TIMEOUT"));
      }, timeoutMs);

      const onExternalAbort = (): void => {
        controller.abort(options?.signal?.reason);
      };
      if (options?.signal) {
        if (options.signal.aborted) {
          clearTimeout(timer);
          throw new AiEngineRequestError(
            "EXECUTION_ABORTED",
            "Calcul d'embeddings interrompu.",
            499,
            false,
          );
        }
        options.signal.addEventListener("abort", onExternalAbort, { once: true });
      }

      try {
        let response: Response;
        try {
          response = await fetch(`${normalizedBase}/embeddings`, {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json" },
            body: JSON.stringify({ texts: [...texts] }),
            signal: controller.signal,
          });
        } catch (error) {
          if (options?.signal?.aborted) {
            throw new AiEngineRequestError(
              "EXECUTION_ABORTED",
              "Calcul d'embeddings interrompu.",
              499,
              false,
            );
          }
          const isTimeout =
            timedOut ||
            (error instanceof Error &&
              (error.name === "AbortError" || error.message === "AI_EMBED_TIMEOUT"));
          throw new AiEngineRequestError(
            isTimeout ? "AI_PROVIDER_TIMEOUT" : "AI_ENGINE_UNREACHABLE",
            isTimeout
              ? "Le délai de calcul des embeddings a été dépassé."
              : "Le moteur IA local est inaccessible pour les embeddings.",
            503,
            true,
          );
        }

        if (!response.ok) {
          throw await buildHttpErrorFromResponse(response, {
            code: "AI_EMBED_ERROR",
            message: `Le moteur IA a refusé la requête d'embeddings (HTTP ${response.status}).`,
            nonRetryableCodes: ["AI_DISABLED"],
          });
        }

        const raw: unknown = await response.json();
        const parsed = engineEmbedResponseSchema.parse(raw);
        if (parsed.vectors.length !== texts.length) {
          throw new AiEngineRequestError(
            "AI_PROVIDER_INVALID_RESPONSE",
            "Nombre de vecteurs retournés incohérent avec le lot de textes envoyé.",
            502,
            true,
          );
        }
        return parsed;
      } finally {
        clearTimeout(timer);
        if (options?.signal) {
          options.signal.removeEventListener("abort", onExternalAbort);
        }
      }
    },

    async *executeWorkflow(
      input: EngineExecuteWorkflowInput,
      options?: { signal?: AbortSignal; timeoutMs?: number },
    ): AsyncIterable<NdjsonStreamFrame> {
      const controller = new AbortController();
      const timeoutMs = options?.timeoutMs ?? defaultTimeoutMs;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort(new Error("AI_RUN_TIMEOUT"));
      }, timeoutMs);

      const onExternalAbort = (): void => {
        controller.abort(options?.signal?.reason);
      };
      if (options?.signal) {
        if (options.signal.aborted) {
          clearTimeout(timer);
          throw new AiEngineRequestError(
            "EXECUTION_ABORTED",
            "Exécution interrompue.",
            499,
            false,
          );
        }
        options.signal.addEventListener("abort", onExternalAbort, { once: true });
      }

      try {
        let response: Response;
        try {
          response = await fetch(`${normalizedBase}/workflows/execute`, {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/x-ndjson" },
            body: JSON.stringify(input),
            signal: controller.signal,
          });
        } catch (error) {
          if (options?.signal?.aborted) {
            throw new AiEngineRequestError(
              "EXECUTION_ABORTED",
              "Exécution interrompue.",
              499,
              false,
            );
          }
          const isTimeout =
            timedOut ||
            (error instanceof Error &&
              (error.name === "AbortError" || error.message === "AI_RUN_TIMEOUT"));
          throw new AiEngineRequestError(
            isTimeout ? "AI_RUN_TIMEOUT" : "AI_ENGINE_UNREACHABLE",
            isTimeout
              ? "Le délai d'exécution du moteur IA a été dépassé."
              : "Le moteur IA local est inaccessible.",
            503,
            true,
          );
        }

        if (!response.ok) {
          throw await buildHttpErrorFromResponse(response, {
            code: "AI_ENGINE_ERROR",
            message: `Le moteur IA a retourné une erreur (HTTP ${response.status}).`,
            nonRetryableCodes: ["AI_DISABLED", "VALIDATION_FAILED"],
          });
        }

        if (!response.body) {
          throw new AiEngineRequestError(
            "AI_ENGINE_INVALID_STREAM",
            "Flux de réponse vide retourné par le moteur IA.",
            502,
            true,
          );
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let newlineIndex = buffer.indexOf("\n");
            while (newlineIndex >= 0) {
              const line = buffer.slice(0, newlineIndex).trim();
              buffer = buffer.slice(newlineIndex + 1);
              if (line.length > 0) {
                const parsedJson: unknown = JSON.parse(line);
                yield ndjsonStreamFrameSchema.parse(parsedJson);
              }
              newlineIndex = buffer.indexOf("\n");
            }
          }
          const trailing = (buffer + decoder.decode()).trim();
          if (trailing.length > 0) {
            const parsedJson: unknown = JSON.parse(trailing);
            yield ndjsonStreamFrameSchema.parse(parsedJson);
          }
        } finally {
          reader.releaseLock();
        }
      } finally {
        clearTimeout(timer);
        if (options?.signal) {
          options.signal.removeEventListener("abort", onExternalAbort);
        }
      }
    },

    async *executePlanWorkflow(
      input: EnginePlanWorkflowInput,
      options?: { signal?: AbortSignal; timeoutMs?: number },
    ): AsyncIterable<NdjsonStreamFrameV11> {
      const controller = new AbortController();
      const timeoutMs = options?.timeoutMs ?? defaultTimeoutMs;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort(new Error("AI_RUN_TIMEOUT"));
      }, timeoutMs);

      const onExternalAbort = (): void => {
        controller.abort(options?.signal?.reason);
      };
      if (options?.signal) {
        if (options.signal.aborted) {
          clearTimeout(timer);
          throw new AiEngineRequestError(
            "EXECUTION_ABORTED",
            "Exécution interrompue.",
            499,
            false,
          );
        }
        options.signal.addEventListener("abort", onExternalAbort, { once: true });
      }

      try {
        let response: Response;
        try {
          response = await fetch(`${normalizedBase}/workflows/plan`, {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/x-ndjson" },
            body: JSON.stringify(input),
            signal: controller.signal,
          });
        } catch (error) {
          if (options?.signal?.aborted) {
            throw new AiEngineRequestError(
              "EXECUTION_ABORTED",
              "Exécution interrompue.",
              499,
              false,
            );
          }
          const isTimeout =
            timedOut ||
            (error instanceof Error &&
              (error.name === "AbortError" || error.message === "AI_RUN_TIMEOUT"));
          throw new AiEngineRequestError(
            isTimeout ? "AI_RUN_TIMEOUT" : "AI_ENGINE_UNREACHABLE",
            isTimeout
              ? "Le délai d'exécution du moteur IA a été dépassé."
              : "Le moteur IA local est inaccessible.",
            503,
            true,
          );
        }

        if (!response.ok) {
          throw await buildHttpErrorFromResponse(response, {
            code: "AI_ENGINE_ERROR",
            message: `Le moteur IA a retourné une erreur (HTTP ${response.status}).`,
            nonRetryableCodes: ["AI_DISABLED", "VALIDATION_FAILED"],
          });
        }

        if (!response.body) {
          throw new AiEngineRequestError(
            "AI_ENGINE_INCOMPLETE_STREAM",
            "Flux de réponse vide retourné par le moteur IA.",
            502,
            true,
          );
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let sawTerminalResult = false;
        let streamDone = false;

        try {
          while (true) {
            if (options?.signal?.aborted) {
              throw new AiEngineRequestError(
                "EXECUTION_ABORTED",
                "Exécution interrompue.",
                499,
                false,
              );
            }
            let chunk: Awaited<ReturnType<typeof reader.read>>;
            try {
              chunk = await reader.read();
            } catch {
              if (options?.signal?.aborted) {
                throw new AiEngineRequestError(
                  "EXECUTION_ABORTED",
                  "Exécution interrompue.",
                  499,
                  false,
                );
              }
              if (timedOut) {
                throw new AiEngineRequestError(
                  "AI_RUN_TIMEOUT",
                  "Le délai d'exécution du moteur IA a été dépassé.",
                  503,
                  true,
                );
              }
              throw new AiEngineRequestError(
                "AI_ENGINE_INCOMPLETE_STREAM",
                "Flux de réponse interrompu avant le résultat terminal du moteur IA.",
                502,
                true,
              );
            }

            if (chunk.done) {
              streamDone = true;
              break;
            }

            buffer += decoder.decode(chunk.value, { stream: true });
            let newlineIndex = buffer.indexOf("\n");
            while (newlineIndex >= 0) {
              if (options?.signal?.aborted) {
                throw new AiEngineRequestError(
                  "EXECUTION_ABORTED",
                  "Exécution interrompue.",
                  499,
                  false,
                );
              }
              const line = buffer.slice(0, newlineIndex).trim();
              buffer = buffer.slice(newlineIndex + 1);
              if (line.length > 0) {
                const frame = parsePlanStreamFrame(line);
                if (frame.frame_type === "result") {
                  sawTerminalResult = true;
                }
                yield frame;
              }
              newlineIndex = buffer.indexOf("\n");
            }
          }

          const trailing = (buffer + decoder.decode()).trim();
          if (trailing.length > 0) {
            const frame = parsePlanStreamFrame(trailing);
            if (frame.frame_type === "result") {
              sawTerminalResult = true;
            }
            yield frame;
          }

          if (!sawTerminalResult) {
            throw new AiEngineRequestError(
              "AI_ENGINE_INCOMPLETE_STREAM",
              "Flux de réponse terminé sans trame de résultat terminal du moteur IA.",
              502,
              true,
            );
          }
        } finally {
          if (!streamDone) {
            await reader.cancel().catch(() => undefined);
          }
          reader.releaseLock();
        }
      } finally {
        clearTimeout(timer);
        if (options?.signal) {
          options.signal.removeEventListener("abort", onExternalAbort);
        }
      }
    },
  };
}
