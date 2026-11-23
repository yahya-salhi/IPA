import http from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import express from "express";
import pino from "pino";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { AppError, errorMiddleware } from "../src/http/errors.js";
import { requestContext } from "../src/http/request-context.js";
import { createHttpSourceParser } from "../src/services/ai-engine-parser.js";

const PDF = Buffer.from("%PDF-1.4\n% contenu confidentiel test\n%%EOF\n", "utf8");

async function startStubServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      ),
  };
}

async function getClosedPortUrl(): Promise<string> {
  const stub = await startStubServer((_req, res) => res.end());
  const url = stub.url;
  await stub.close();
  return url;
}

describe("createHttpSourceParser", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it("distingue un refus de connexion et ne divulgue jamais d'identifiants dans l'origine", async () => {
    const closedUrl = await getClosedPortUrl();
    const parsedUrl = new URL(closedUrl);
    const urlWithCreds = `http://user-secret:pass-secret@${parsedUrl.host}`;
    const parser = createHttpSourceParser(urlWithCreds, 2000);

    let captured: unknown;
    try {
      await parser.parse({ filename: "PDM.pdf", bytes: PDF, maxPages: 10 });
    } catch (error) {
      captured = error;
    }

    expect(captured).toBeInstanceOf(AppError);
    const err = captured as AppError;
    expect(err.status).toBe(502);
    expect(err.code).toBe("INTERNAL_ERROR");
    expect(err.message).toBe("Le moteur d'extraction est indisponible.");
    expect(err.cause).toBeTruthy();
    expect(err.logContext).toMatchObject({
      parserErrorCategory: "connection_error",
      filename: "PDM.pdf",
      timeoutMs: 2000,
      engineOrigin: closedUrl,
    });
    expect(JSON.stringify(err.logContext)).not.toContain("pass-secret");
    expect(JSON.stringify(err.logContext)).not.toContain("user-secret");
  });

  it("distingue un timeout du moteur d'un refus de connexion", async () => {
    const stub = await startStubServer((_req, res) => {
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end("{}");
        }
      }, 250);
    });
    cleanups.push(stub.close);

    const parser = createHttpSourceParser(stub.url, 40);
    let captured: unknown;
    try {
      await parser.parse({ filename: "GP.pdf", bytes: PDF, maxPages: 50 });
    } catch (error) {
      captured = error;
    }

    expect(captured).toBeInstanceOf(AppError);
    const err = captured as AppError;
    expect(err.status).toBe(502);
    expect(err.code).toBe("INTERNAL_ERROR");
    expect(err.message).toBe("Le moteur d'extraction est indisponible.");
    expect(err.logContext?.parserErrorCategory).toBe("timeout");
    expect((err.cause as Error)?.name).toMatch(/TimeoutError|AbortError/);
  });

  it("distingue un rejet HTTP amont (500/415) sans fuiter le corps brut", async () => {
    const stub = await startStubServer((_req, res) => {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end("SENSITIVE_UPSTREAM_TRACEBACK");
    });
    cleanups.push(stub.close);

    const parser = createHttpSourceParser(stub.url, 2000);
    let captured: unknown;
    try {
      await parser.parse({ filename: "GE.pdf", bytes: PDF });
    } catch (error) {
      captured = error;
    }

    expect(captured).toBeInstanceOf(AppError);
    const err = captured as AppError;
    expect(err.status).toBe(502);
    expect(err.code).toBe("INTERNAL_ERROR");
    expect(err.message).toBe("Le moteur d'extraction a refusé le document.");
    expect(err.logContext).toMatchObject({
      parserErrorCategory: "upstream_rejected",
      upstreamStatus: 500,
      filename: "GE.pdf",
      engineOrigin: stub.url,
    });
    expect(JSON.stringify(err.logContext)).not.toContain("SENSITIVE_UPSTREAM_TRACEBACK");
  });

  it("distingue une réponse invalide (JSON corrompu ou hors contrat) d'une panne réseau", async () => {
    const stub = await startStubServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ kind: "pdf" }));
    });
    cleanups.push(stub.close);

    const parser = createHttpSourceParser(stub.url, 2000);
    let captured: unknown;
    try {
      await parser.parse({ filename: "PDM.pdf", bytes: PDF });
    } catch (error) {
      captured = error;
    }

    expect(captured).toBeInstanceOf(AppError);
    const err = captured as AppError;
    expect(err.status).toBe(502);
    expect(err.code).toBe("INTERNAL_ERROR");
    expect(err.message).toBe("Le moteur d'extraction est indisponible.");
    expect(err.logContext?.parserErrorCategory).toBe("invalid_response");
    expect(err.cause).toBeTruthy();
  });

  it("préserve 413 PAGE_COUNT_EXCEEDED sans le convertir en 502", async () => {
    const stub = await startStubServer((_req, res) => {
      res.writeHead(413, { "content-type": "application/json" });
      res.end(JSON.stringify({ detail: { code: "PAGE_COUNT_EXCEEDED" } }));
    });
    cleanups.push(stub.close);

    const parser = createHttpSourceParser(stub.url, 2000);
    await expect(
      parser.parse({ filename: "PDM.pdf", bytes: PDF, maxPages: 12 }),
    ).rejects.toMatchObject({
      status: 413,
      code: "PAGE_COUNT_EXCEEDED",
    });
  });

  it("journalise la cause technique une seule fois côté serveur sans l'exposer au client", async () => {
    const closedUrl = await getClosedPortUrl();
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk, _encoding, callback) {
        lines.push(chunk.toString("utf8"));
        callback();
      },
    });
    const logger = pino({ level: "info" }, sink);
    const parser = createHttpSourceParser(closedUrl, 2000);

    const app = express();
    app.use(requestContext(logger));
    app.post("/test-parse", async (_req, res, next) => {
      try {
        await parser.parse({ filename: "PDM.pdf", bytes: PDF, maxPages: 20 });
        res.json({ ok: true });
      } catch (error) {
        next(error);
      }
    });
    app.use(errorMiddleware());

    const response = await request(app).post("/test-parse").send();
    expect(response.status).toBe(502);
    expect(response.body).toEqual({
      error: {
        code: "INTERNAL_ERROR",
        message: "Le moteur d'extraction est indisponible.",
        request_id: expect.any(String),
        details: [],
      },
    });
    const publicJson = JSON.stringify(response.body);
    expect(publicJson).not.toContain("ECONNREFUSED");
    expect(publicJson).not.toContain("connection_error");
    expect(publicJson).not.toContain(closedUrl);
    expect(publicJson).not.toContain("stack");

    const records = lines
      .join("")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const errorLogs = records.filter((entry) => entry.level === 50);
    expect(errorLogs).toHaveLength(1);
    expect(errorLogs[0]?.parserErrorCategory).toBe("connection_error");
    expect(errorLogs[0]?.filename).toBe("PDM.pdf");
    expect(JSON.stringify(errorLogs[0])).toContain("ECONNREFUSED");
    expect(JSON.stringify(errorLogs[0])).not.toContain("contenu confidentiel test");
  });
});
