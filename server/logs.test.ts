import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LogEntry } from "../shared/logs.js";
import { createApp } from "./app.js";
import { Store } from "./db.js";
import { attachConversationEmailNotifications } from "./email-notifications.js";
import { describeError, LogStore, redact, toRecord } from "./logs.js";

const BOT_TOKEN = "123456789:AAtest-bot-token-abcdefghijklmnopqrstu";
const SITE_TEXT = "Секретный текст с сайта";
const BOT_TEXT = "Секретный текст из бота";

async function fixture(telegram: () => Response | Promise<Response> = () => Response.json({ ok: true, result: { message_id: 700 } })) {
  const dir = mkdtempSync(join(tmpdir(), "blizu-logs-"));
  const originalFetch = globalThis.fetch;
  const sent: { text: string; reply_markup?: any }[] = [];
  globalThis.fetch = async (_url, init) => {
    sent.push(JSON.parse(String(init?.body)));
    return telegram();
  };
  const store = new Store(join(dir, "blizu.sqlite"));
  const { app } = createApp({
    store, demo: true, dataDir: dir, origin: "https://blizu.test",
    telegramBotToken: BOT_TOKEN, telegramBotUsername: "RyadomMonBot", telegramWebhookSecret: "hook-secret",
  });
  const at = new Date().toISOString();
  store.run("INSERT INTO conversations (id,kind,contextId,customerId,providerId,createdAt,updatedAt) VALUES ('thread','listing','l-repair','demo-customer','demo-provider',?,?)", at, at);
  store.run("INSERT INTO conversation_participants VALUES ('thread','demo-customer',?),('thread','demo-provider',?)", at, at);
  const login = async (role: string) => {
    const agent = request.agent(app);
    await agent.post("/api/auth/demo").send({ role }).expect(200);
    return agent;
  };
  const operator = await login("operator");
  let updateId = 1;
  return {
    app, store, dir, login, sent,
    connect: (userId: string, chatId: string) =>
      store.run("INSERT INTO telegram_chat_links (userId,chatId,telegramUserId,username,linkedAt,consentAt,greetedAt) VALUES (?,?,?,'',?,?,?)", userId, chatId, chatId, at, at, at),
    bot: (chatId: number, message: Record<string, unknown>) =>
      request(app).post("/api/webhooks/telegram").set("x-telegram-bot-api-secret-token", "hook-secret")
        .send({ update_id: updateId++, message: { chat: { id: chatId, type: "private" }, from: { id: chatId, is_bot: false, first_name: "Анна" }, ...message } })
        .expect(200),
    logs: async (query: Record<string, string>): Promise<LogEntry[]> => {
      // Telegram answers after the request itself is finished.
      await new Promise((done) => setTimeout(done, 30));
      return (await operator.get("/api/operator/logs").query({ pageSize: "100", ...query }).expect(200)).body.items;
    },
    cleanup() {
      globalThis.fetch = originalFetch;
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
const steps = (items: LogEntry[]) => items.map((item) => `${item.action} ${item.result}`);

test("every step of a site message and of a bot message is found by a user's name", async () => {
  const f = await fixture();
  try {
    f.connect("demo-provider", "7001");
    f.connect("demo-customer", "7002");
    const detach = attachConversationEmailNotifications(f.store, undefined, "https://blizu.test");
    const customer = await f.login("customer");
    await customer.post("/api/conversations/thread/messages").send({ text: SITE_TEXT }).expect(201);

    // Searching for the recipient gives the sender's steps too.
    const provider = f.store.get<{ name: string }>("SELECT name FROM users WHERE id='demo-provider'")!;
    const saved = (await f.logs({ q: provider.name, action: "message.saved" }))[0];
    assert.equal(saved.userId, "demo-customer");
    const chain = await f.logs({ trace: saved.traceId });
    assert.deepEqual(steps(chain).sort(), [
      "email.skip skipped", "http.request ok", "message.received ok", "message.recipient ok", "message.saved ok",
      "telegram.request started", "telegram.response ok",
    ]);
    assert.deepEqual(steps(chain).slice(0, 3), ["message.received ok", "message.saved ok", "message.recipient ok"]);
    const answer = chain.find((item) => item.action === "telegram.response")!;
    assert.equal(answer.userId, "demo-provider");
    assert.equal(answer.conversationId, "thread");
    assert.equal(answer.messageId, saved.messageId);
    assert.equal(answer.details.status, 200);
    assert.ok(answer.durationMs !== null);

    await f.bot(7001, { text: "/chats" });
    await f.bot(7001, { text: "/use_1" });
    await f.bot(7001, { text: BOT_TEXT });
    await f.bot(7001, { text: "/stop" });
    await f.bot(7001, { text: BOT_TEXT });
    const commands = await f.logs({ q: "demo-provider", action: "bot.command" });
    assert.deepEqual(commands.map((item) => item.details.command), ["/stop", "/use_1", "/chats"]);
    const [notSaved, fromBot] = await f.logs({ q: "demo-provider", action: "message.saved" });
    assert.match(notSaved.reason, /не выбрана переписка/);
    const botChain = await f.logs({ trace: fromBot.traceId });
    assert.equal(botChain[0].details.source, "bot");
    const forwarded = botChain.find((item) => item.action === "telegram.response" && item.userId === "demo-customer");
    assert.ok(forwarded, "the message is delivered to the recipient's connected Telegram");
    assert.equal(forwarded.result, "ok");
    detach();
  } finally {
    f.cleanup();
  }
});

test("the log says why a message was not sent, and what Telegram answered", async () => {
  const f = await fixture(() => Response.json({ ok: false, description: "Forbidden: bot was blocked by the user" }, { status: 403 }));
  try {
    const customer = await f.login("customer");
    await customer.post("/api/conversations/thread/messages").send({ text: SITE_TEXT }).expect(201);
    const [skip] = await f.logs({ q: "demo-provider", action: "telegram" });
    assert.equal(skip.action, "telegram.skip");
    assert.equal(skip.reason, "У получателя не подключён Telegram");

    f.connect("demo-provider", "7001");
    await customer.post("/api/conversations/thread/messages").send({ text: SITE_TEXT }).expect(201);
    const [refused] = await f.logs({ q: "demo-provider", action: "telegram.response" });
    assert.equal(refused.result, "failed");
    assert.equal(refused.level, "error");
    assert.equal(refused.details.status, 403);
    assert.equal(refused.reason, "Forbidden: bot was blocked by the user");
    assert.equal((await f.logs({ action: "telegram.disconnect" })).length, 1);
  } finally {
    f.cleanup();
  }
});

test("a Telegram timeout is logged with its reason", async () => {
  const f = await fixture(() => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); });
  try {
    f.connect("demo-provider", "7001");
    const customer = await f.login("customer");
    await customer.post("/api/conversations/thread/messages").send({ text: SITE_TEXT }).expect(201);
    const [answer] = await f.logs({ action: "telegram.response" });
    assert.equal(answer.result, "unknown");
    assert.equal(answer.reason, "Нет ответа за отведённое время");
    assert.equal(f.store.get<{ status: string }>("SELECT status FROM telegram_outbound_deliveries")!.status, "unknown");
  } finally {
    f.cleanup();
  }
});

test("the bot's silence is explained", async () => {
  const f = await fixture();
  try {
    await f.bot(9001, { text: BOT_TEXT });
    await f.bot(9001, { photo: [] });
    await f.bot(9001, { text: `/start ${"x".repeat(43)}` });
    const reasons = (await f.logs({ result: "skipped" })).map((item) => item.reason);
    assert.match(reasons[0], /фото/);
    assert.match(reasons[1], /не подключён/);
    assert.match((await f.logs({ action: "telegram.connect" }))[0].reason, /устарела/);
  } finally {
    f.cleanup();
  }
});

test("the list has one row per event, and filters look at the whole event", async () => {
  const f = await fixture(() => Response.json({ ok: false, description: "Forbidden: bot was blocked by the user" }, { status: 403 }));
  try {
    const customer = await f.login("customer");
    const send = () => customer.post("/api/conversations/thread/messages").send({ text: SITE_TEXT }).expect(201);
    await send();
    f.connect("demo-provider", "7001");
    await send();
    const list = async (query: Record<string, string>) =>
      await f.logs({ view: "chains", action: "message", ...query }) as unknown as { traceId: string; steps: LogEntry[] }[];
    const all = await list({});
    assert.equal(all.length, 2);
    // The newest event is first, its steps are in order.
    assert.equal(all[0].steps[0].action, "message.received");
    assert.ok(all[0].steps.some((step) => step.reason.includes("bot was blocked")));
    // "Message" and "failed" are different steps of one event.
    assert.deepEqual((await list({ result: "failed" })).map((chain) => chain.traceId), [all[0].traceId]);
    assert.deepEqual((await list({ level: "problem" })).map((chain) => chain.traceId), [all[0].traceId]);
    assert.equal((await list({ q: "demo-provider" })).length, 2);
    assert.equal((await list({ q: "nobody-here" })).length, 0);
    assert.equal((await list({ to: "2020-01-01T00:00:00.000Z" })).length, 0);
    assert.equal((await list({ pageSize: "1", page: "2" }))[0].traceId, all[1].traceId);
    await customer.get("/api/operator/logs?view=chains").expect(403);
  } finally { f.cleanup(); }
});

test("logs are only for operators", async () => {
  const f = await fixture();
  try {
    await request(f.app).get("/api/operator/logs").expect(401);
    for (const role of ["customer", "provider", "arbiter"])
      await (await f.login(role)).get("/api/operator/logs").expect(403);
  } finally {
    f.cleanup();
  }
});

test("message texts, tokens, links and login codes never get into the log", async () => {
  const f = await fixture();
  try {
    f.connect("demo-provider", "7001");
    const customer = await f.login("customer");
    await customer.post("/api/conversations/thread/messages").send({ text: SITE_TEXT }).expect(201);
    await customer.post("/api/conversations/thread/messages").set("content-type", "application/json").send(`{"text": ${SITE_TEXT}`).expect(400);
    await f.bot(7001, { text: "/chats" });
    await f.bot(7001, { text: "/use 1" });
    await f.bot(7001, { text: BOT_TEXT });
    await f.bot(7001, { text: `/${BOT_TEXT}` });
    const linked = await customer.post("/api/messaging/telegram/link").send({}).expect(200);
    const anonymous = request.agent(f.app);
    const prepared = await anonymous.post("/api/auth/telegram/prepare").send({}).expect(200);
    const linkToken = new URL(linked.body.url).searchParams.get("start")!;
    const loginStart = new URL(prepared.body.appUrl).searchParams.get("start")!;
    await f.bot(8001, { text: `/start ${loginStart}` });
    await f.logs({});
    const loginMessage = f.sent.find((message) => message.reply_markup)!;
    const loginToken = loginMessage.reply_markup.inline_keyboard[0][0].url.split("#")[1];
    const code = /код: (\d{6})/.exec(loginMessage.text)![1];
    await request(f.app).post("/api/auth/login").send({ email: "who@example.com", password: "my-secret-password" }).expect(401);
    await request(f.app).post("/api/client-errors")
      .send({ kind: "promise", message: `Error: https://x.test/login?code=1#${loginToken}`, path: `/login/telegram#${loginToken}` }).expect(204);

    const log = JSON.stringify(await f.logs({}));
    assert.match(log, /telegram\.login/);
    assert.match(log, /client\.error/);
    for (const secret of ["Секретный", BOT_TOKEN, BOT_TOKEN.split(":")[1], linkToken, loginStart, loginToken, code, "my-secret-password", "who@example.com", "hook-secret"])
      assert.ok(!log.includes(secret), `the log contains ${secret}`);
  } finally {
    f.cleanup();
  }
});

test("failed requests and browser errors are logged", async () => {
  const f = await fixture();
  try {
    const customer = await f.login("customer");
    const missing = await customer.post("/api/conversations/none/messages").send({ text: "x" }).expect(404);
    const [failed] = await f.logs({ trace: missing.headers["x-request-id"] });
    assert.equal(failed.userId, "demo-customer");
    assert.equal(failed.reason, "Диалог не найден.");
    assert.equal(failed.details.path, "/api/conversations/none/messages");
    await customer.post("/api/client-errors").send({ kind: "script", message: "TypeError: x is undefined", place: "index.js:1:2", path: "/dashboard" }).expect(204);
    const [error] = await f.logs({ q: "demo-customer", action: "client.error" });
    assert.equal(error.reason, "TypeError: x is undefined");
    assert.equal(error.details.path, "/dashboard");
    await customer.post("/api/client-errors").send({ kind: "other" }).expect(400);
  } finally {
    f.cleanup();
  }
});

test("records of a rolled back transaction are not written", () => {
  const store = new Store(":memory:");
  try {
    assert.throws(() => store.transaction(() => {
      store.log({ action: "message.saved" });
      throw new Error("no");
    }));
    store.log({ action: "server.start" });
    assert.deepEqual(store.logs.search({ limit: 10, offset: 0 }).items.map((item) => item.action), ["server.start"]);
  } finally {
    store.close();
  }
});

test("logs survive a restart, are kept 30 days and cannot fill the disk", () => {
  const dir = mkdtempSync(join(tmpdir(), "blizu-logs-"));
  const day = 24 * 60 * 60_000;
  const ago = (days: number) => new Date(Date.now() - days * day).toISOString();
  try {
    const first = new LogStore(join(dir, "logs.sqlite"));
    first.write(toRecord({ action: "message.saved", messageId: "today" }));
    first.write({ ...toRecord({ action: "message.saved", messageId: "29 days" }), at: ago(29) });
    first.write({ ...toRecord({ action: "message.saved", messageId: "31 days" }), at: ago(31) });
    first.close();
    const second = new LogStore(join(dir, "logs.sqlite"));
    const ids = () => second.search({ limit: 200, offset: 0 }).items.map((item) => item.messageId ?? item.action);
    second.clean();
    assert.deepEqual(ids(), ["today", "29 days"]);
    // Requests are limited per minute, and are deleted first when there is no space.
    for (let i = 0; i < 200; i++) second.write(toRecord({ action: "http.request" }));
    assert.equal(ids().length, 122);
    second.clean(Date.now(), 1);
    assert.deepEqual(ids(), ["today", "29 days"]);
    second.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("error texts are cleaned before they are written", () => {
  assert.equal(redact(`fetch https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`), "fetch https://api.telegram.org/bot[скрыто]/sendMessage");
  assert.equal(redact("me@example.com 123456"), "[email] [скрыто]");
  try { JSON.parse(SITE_TEXT); } catch (error) { assert.doesNotMatch(describeError(error).reason, /Секретный/); }
  const failed = new TypeError("fetch failed", { cause: Object.assign(new Error(), { code: "ENOTFOUND" }) });
  assert.equal(describeError(failed).reason, "TypeError: fetch failed (ENOTFOUND)");
  assert.match(describeError(failed).place!, /^logs\.test\.ts:\d+$/);
});
