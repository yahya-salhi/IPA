import {
  engineEmbedResponseSchema,
  ndjsonStreamFrameSchema,
  type EngineEmbedResponse,
  type NdjsonStreamFrame,
} from "@ipa/contracts";
import {
  AiEngineRequestError,
  type AiEngineClient,
  type EngineExecuteWorkflowInput,
  type EngineHealthSnapshot,
} from "../ports/ai-engine-client.js";

function parseEngineHealth(body: unknown): EngineHealthSnapshot {
  if (typeof body !== "object" || body === null) {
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
  const record = body as Record<string, unknown>;
  const aiEngineEnabled =
    typeof record.ai_engine_enabled === "boolean" ? record.ai_engine_enabled : null;
  const ph =
    typeof record.provider_health === "object" && record.provider_health !== null
      ? (record.provider_health as Record<string, unknown>)
      : {};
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
): AiEngineClient {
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
      const timer = setTimeout(() => controller.abort(new Error("AI_EMBED_TIMEOUT")), timeoutMs);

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
            error instanceof Error &&
            (error.name === "AbortError" || error.message === "AI_EMBED_TIMEOUT");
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
          let code = "AI_EMBED_ERROR";
          let message = `Le moteur IA a refusé la requête d'embeddings (HTTP ${response.status}).`;
          try {
            const payload = (await response.json()) as {
              detail?: { code?: string; message?: string } | string;
            };
            if (typeof payload.detail === "object" && payload.detail !== null) {
              if (typeof payload.detail.code === "string") code = payload.detail.code;
              if (typeof payload.detail.message === "string") message = payload.detail.message;
            } else if (typeof payload.detail === "string") {
              message = payload.detail;
            }
          } catch {
            // keep default message
          }
          const retryable = response.status >= 500 && code !== "AI_DISABLED";
          throw new AiEngineRequestError(code, message, response.status, retryable);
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
      const timer = setTimeout(() => controller.abort(new Error("AI_RUN_TIMEOUT")), timeoutMs);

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
            error instanceof Error &&
            (error.name === "AbortError" || error.message === "AI_RUN_TIMEOUT");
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
          let code = "AI_ENGINE_ERROR";
          let message = `Le moteur IA a retourné une erreur (HTTP ${response.status}).`;
          try {
            const payload = (await response.json()) as {
              detail?: { code?: string; message?: string } | string;
            };
            if (typeof payload.detail === "object" && payload.detail !== null) {
              if (typeof payload.detail.code === "string") code = payload.detail.code;
              if (typeof payload.detail.message === "string") message = payload.detail.message;
            } else if (typeof payload.detail === "string") {
              message = payload.detail;
            }
          } catch {
            // keep default error text
          }
          const retryable =
            response.status >= 500 && code !== "AI_DISABLED" && code !== "VALIDATION_FAILED";
          throw new AiEngineRequestError(code, message, response.status, retryable);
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
  };
}
