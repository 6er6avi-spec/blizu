import type { Express, Response } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { AuthRequest } from "./app.js";
import type { Store } from "./db.js";
import { HttpError } from "./errors.js";
import { describeError, newTraceId, withTrace } from "./logs.js";

const SLOW_MS = 3000;
// "The chat is open" is repeated all the time, and browser errors have records of their own.
const NOT_LOGGED = /^\/api\/(conversations\/[^/]+\/active|client-errors)$/;

function failure(error: unknown): { reason: string; place?: string } {
  if (error instanceof z.ZodError)
    return { reason: error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ") };
  if (error instanceof HttpError) {
    const cause = error.cause === undefined ? null : describeError(error.cause);
    return { reason: cause ? `${error.message} Причина: ${cause.reason}` : error.message, place: cause?.place };
  }
  return describeError(error);
}

// Gives every request a chain number and logs those that change something, fail or are slow.
export function registerRequestLog(app: Express, store: Store) {
  app.use("/api", (req: AuthRequest, res: Response, next) => {
    const traceId = newTraceId();
    const startedAt = performance.now();
    const path = req.originalUrl.split("?")[0].slice(0, 200);
    res.set("X-Request-Id", traceId);
    res.once("close", () => {
      if (NOT_LOGGED.test(path)) return;
      const durationMs = performance.now() - startedAt;
      const aborted = !res.writableFinished;
      const failed = res.statusCode >= 400;
      const slow = durationMs >= SLOW_MS && !path.startsWith("/api/assistant");
      if (req.method === "GET" && !failed && !slow) return;
      // The bot logs what it did with the message itself.
      if (path === "/api/webhooks/telegram" && !failed && !aborted && !slow) return;
      const error = res.locals.logError;
      const { reason, place } = error === undefined ? { reason: "", place: undefined } : failure(error);
      store.log({
        traceId, durationMs,
        action: res.statusCode >= 500 ? "server.error" : "http.request",
        result: failed ? "failed" : aborted ? "unknown" : "ok",
        level: res.statusCode >= 500 ? "error" : failed || aborted || slow ? "warn" : "info",
        userId: req.user?.id ?? res.locals.logUserId,
        conversationId: /^\/api\/conversations\/([^/]+)/.exec(path)?.[1],
        reason: reason || (res.statusCode === 429 ? "Слишком много запросов" : aborted ? "Браузер закрыл соединение раньше ответа" : slow ? "Медленный ответ" : ""),
        details: { method: req.method, path, status: res.statusCode, ...(place ? { place } : {}) },
      });
    });
    withTrace(traceId, next);
  });
}

const clientError = z.object({
  kind: z.enum(["script", "promise", "render", "resource", "network", "response"]),
  message: z.string().max(1000).default(""),
  place: z.string().max(200).default(""),
  path: z.string().max(200).default(""),
  delaySeconds: z.number().int().min(0).max(86400).default(0),
});
// Errors that happen in the browser and would otherwise never reach the server.
export function registerClientErrors(app: Express, store: Store) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 20, message: { error: "Слишком много запросов." } });
  app.post("/api/client-errors", limiter, (req: AuthRequest, res) => {
    const { message, path, ...input } = clientError.parse(req.body);
    store.log({
      action: "client.error", result: "failed", userId: req.user?.id,
      reason: message.replace(/^(Uncaught )?SyntaxError:.*/s, "SyntaxError"),
      details: { ...input, path: path.split(/[?#]/)[0], browser: (req.get("user-agent") ?? "").slice(0, 200) },
    });
    res.sendStatus(204);
  });
}
