import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { LogAction, LogDetails, LogEntry, LogLevel, LogResult } from "../shared/logs.js";

// Application log (PM-82). It lives in its own SQLite file next to the main database, on the
// same volume, so it survives a deploy and never slows down or breaks the main data.

export type LogInput = {
  action: LogAction;
  result?: LogResult;
  level?: LogLevel;
  userId?: string | null;
  conversationId?: string | null;
  messageId?: string | null;
  reason?: string;
  durationMs?: number;
  details?: LogDetails;
  traceId?: string;
};
export type LogRecord = Required<Omit<LogInput, "durationMs">> & { at: string; durationMs: number | null };

const RETENTION_DAYS = 30;
const MAX_BYTES = 300 * 1024 * 1024;
// Anyone can cause these records, so they are limited and are the first to go if space runs out.
const NOISY = new Set<LogAction>(["http.request", "client.error"]);
const NOISY_PER_MINUTE = 120;
const HOUR = 60 * 60_000;

const traces = new AsyncLocalStorage<string>();
export const newTraceId = () => randomBytes(6).toString("hex");
export const currentTraceId = () => traces.getStore();
// Everything logged inside fn, including what it starts asynchronously, gets the same chain number.
export const withTrace = <T>(traceId: string, fn: () => T): T => traces.run(traceId, fn);

// Message notifications are recognised by their text and link, see Store.notify.
export const isMessageNotification = (text: string) => text.startsWith("Новое сообщение");
export const conversationOf = (href: string) => /^\/dashboard\/messages\/([^/?#]+)$/.exec(href)?.[1] ?? null;

// The last line of defence: reasons come from our own code and from services, but an error text
// can quote a link or a token.
export function redact(text: string) {
  return text
    .replace(/bot\d+:[\w-]+/gi, "bot[скрыто]")
    .replace(/\b\d{6,}:[\w-]{20,}/g, "[скрыто]")
    .replace(/(https?:\/\/[^\s?#]+)[?#]\S*/gi, "$1")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/[\w-]{32,}/g, "[скрыто]")
    .replace(/\b\d{6}\b/g, "[скрыто]")
    .slice(0, 500);
}

export function describeError(error: unknown): { reason: string; place?: string } {
  if (!(error instanceof Error)) return { reason: "Неизвестная ошибка" };
  const place = /([\w.-]+\.(?:ts|js)):(\d+):\d+/.exec(error.stack?.split("\n").slice(1).join("\n") ?? "");
  const cause = error.cause as { code?: unknown } | undefined;
  const reason =
    error.name === "TimeoutError" ? "Нет ответа за отведённое время"
    // A JSON error quotes the text that could not be parsed.
    : error instanceof SyntaxError ? "SyntaxError: не удалось разобрать данные"
    : `${error.name}: ${error.message}${typeof cause?.code === "string" ? ` (${cause.code})` : ""}`;
  return { reason: redact(reason), ...(place ? { place: `${place[1]}:${place[2]}` } : {}) };
}

export function toRecord(input: LogInput): LogRecord {
  const result = input.result ?? "ok";
  return {
    at: new Date().toISOString(),
    action: input.action,
    result,
    level: input.level ?? (result === "failed" || result === "unknown" ? "error" : "info"),
    userId: input.userId ?? null,
    conversationId: input.conversationId ?? null,
    messageId: input.messageId ?? null,
    traceId: input.traceId ?? currentTraceId() ?? newTraceId(),
    reason: redact(input.reason ?? ""),
    durationMs: input.durationMs === undefined ? null : Math.round(input.durationMs),
    details: input.details ?? {},
  };
}

export type LogSearch = {
  // Ids of the users found by name, plus the text itself, which may be any id.
  text?: string;
  userIds?: string[];
  traceId?: string;
  from?: string;
  to?: string;
  action?: string;
  result?: string;
  level?: string;
  limit: number;
  offset: number;
};

export class LogStore {
  // Also print every record, so that the log can be read when the site does not open.
  print = false;
  private db: DatabaseSync;
  private cleanedAt = 0;
  private minute = 0;
  private noisy = 0;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=2000;
      CREATE TABLE IF NOT EXISTS log (
        id INTEGER PRIMARY KEY,
        at TEXT NOT NULL, level TEXT NOT NULL, action TEXT NOT NULL, result TEXT NOT NULL,
        userId TEXT, conversationId TEXT, messageId TEXT, traceId TEXT NOT NULL,
        reason TEXT NOT NULL, durationMs INTEGER, details TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS log_at ON log(at);
      CREATE INDEX IF NOT EXISTS log_trace ON log(traceId);
      CREATE INDEX IF NOT EXISTS log_user ON log(userId,at);
      CREATE INDEX IF NOT EXISTS log_conversation ON log(conversationId);
      CREATE INDEX IF NOT EXISTS log_message ON log(messageId);
    `);
  }
  // Never throws: a problem with the log must not break the action being logged.
  write(record: LogRecord) {
    try {
      if (NOISY.has(record.action) && !this.allowNoisy()) return;
      if (this.print) console.log(JSON.stringify(record));
      this.insert(record);
      if (Date.now() - this.cleanedAt > HOUR) this.clean();
    } catch (error) {
      console.error("Log write failed", describeError(error));
    }
  }
  private insert(r: LogRecord) {
    this.db.prepare(
      `INSERT INTO log (at,level,action,result,userId,conversationId,messageId,traceId,reason,durationMs,details)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(r.at, r.level, r.action, r.result, r.userId, r.conversationId, r.messageId, r.traceId, r.reason, r.durationMs, JSON.stringify(r.details));
  }
  private allowNoisy() {
    const minute = Math.floor(Date.now() / 60_000);
    if (minute !== this.minute) {
      const dropped = this.noisy - NOISY_PER_MINUTE;
      this.minute = minute;
      this.noisy = 0;
      if (dropped > 0)
        this.insert(toRecord({ action: "log.dropped", level: "warn", reason: "Слишком много запросов за минуту", details: { dropped } }));
    }
    return ++this.noisy <= NOISY_PER_MINUTE;
  }
  clean(nowMs = Date.now(), maxBytes = MAX_BYTES) {
    this.cleanedAt = nowMs;
    this.db.prepare("DELETE FROM log WHERE at<?").run(new Date(nowMs - RETENTION_DAYS * 24 * HOUR).toISOString());
    const pragma = (name: string) => Number(Object.values(this.db.prepare(`PRAGMA ${name}`).get()!)[0]);
    const used = () => (pragma("page_count") - pragma("freelist_count")) * pragma("page_size");
    while (used() > maxBytes) {
      const deleted = this.db.prepare(
        "DELETE FROM log WHERE id IN (SELECT id FROM log WHERE action IN ('http.request','client.error') ORDER BY id LIMIT 20000)",
      ).run();
      if (!deleted.changes) break;
    }
  }
  // Whose log and when: the part of a search that is the same for a list and for chains.
  private scope(search: LogSearch) {
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    const add = (sql: string, ...values: SQLInputValue[]) => { where.push(sql); params.push(...values); };
    if (search.traceId) add("traceId=?", search.traceId);
    // The whole chain is found by any of its steps: the sender, the recipient or an id.
    if (search.text)
      add(
        `traceId IN (SELECT traceId FROM log WHERE userId IN (SELECT value FROM json_each(?))
          UNION SELECT traceId FROM log WHERE conversationId=? UNION SELECT traceId FROM log WHERE messageId=?
          UNION SELECT ?)`,
        JSON.stringify(search.userIds ?? []), search.text, search.text, search.text,
      );
    if (search.from) add("at>=?", search.from);
    if (search.to) add("at<=?", search.to);
    return { where, params, add };
  }
  // One item per chain. A chain fits if it has a step with the action and a step with the
  // result, not necessarily the same one: "messages that have a problem".
  chains(search: LogSearch) {
    const { where, params } = this.scope(search);
    const having: string[] = [];
    const need = (sql: string, ...values: SQLInputValue[]) => { having.push(`SUM(${sql})>0`); params.push(...values); };
    if (search.action) need("action=? OR substr(action,1,?)=?", search.action, search.action.length + 1, search.action + ".");
    if (search.result) need("result=?", search.result);
    if (search.level === "problem") need("level<>'info'");
    else if (search.level) need("level=?", search.level);
    // "+" keeps SQLite from reading the whole log in traceId order: first the period or the user.
    const found = `SELECT traceId,MAX(id) last FROM log${where.length ? ` WHERE ${where.join(" AND ")}` : ""}
      GROUP BY ${where.length ? "+" : ""}traceId${having.length ? ` HAVING ${having.join(" AND ")}` : ""}`;
    const { total } = this.db.prepare(`SELECT COUNT(*) total FROM (${found})`).get(...params) as { total: number };
    const items = this.db.prepare(`${found} ORDER BY last DESC LIMIT ? OFFSET ?`)
      .all(...params, search.limit, search.offset)
      .map(({ traceId }) => ({
        traceId: String(traceId),
        steps: this.search({ traceId: String(traceId), limit: 100, offset: 0 }).items,
      }));
    return { items, total };
  }
  search(search: LogSearch) {
    const { where, params, add } = this.scope(search);
    if (search.action) add("(action=? OR substr(action,1,?)=?)", search.action, search.action.length + 1, search.action + ".");
    if (search.result) add("result=?", search.result);
    if (search.level === "problem") add("level<>'info'");
    else if (search.level) add("level=?", search.level);
    const sql = where.length ? ` WHERE ${where.join(" AND ")}` : "";
    const { total } = this.db.prepare(`SELECT COUNT(*) total FROM log${sql}`).get(...params) as { total: number };
    // A chain reads from its first step, a list from the newest record.
    const order = search.traceId ? "at,id" : "at DESC,id DESC";
    const items = this.db.prepare(`SELECT * FROM log${sql} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...params, search.limit, search.offset)
      .map((row) => ({ ...row, details: JSON.parse(String(row.details)) })) as unknown as Omit<LogEntry, "userName">[];
    return { items, total };
  }
  close() {
    this.db.close();
  }
}
