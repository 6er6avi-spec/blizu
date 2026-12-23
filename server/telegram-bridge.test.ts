import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app.js";
import { Store } from "./db.js";
import { sendTelegramConversationMessage } from "./telegram-bridge.js";

test("Telegram bot chat can be linked only with a valid one-time private-chat token and revoked", async () => {
  const dir = mkdtempSync(join(tmpdir(), "blizu-telegram-"));
  const store = new Store(":memory:");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }), {
    status: 200, headers: { "content-type": "application/json" },
  });
  const { app } = createApp({
    store, demo: true, dataDir: dir, origin: "https://blizu.test",
    telegramBotToken: "test-bot-token",
    telegramBotUsername: "RyadomMonBot",
    telegramWebhookSecret: "test-webhook-secret",
  });
  try {
    const agent = request.agent(app);
    await agent.post("/api/auth/demo").send({ role: "customer" }).expect(200);
    await agent.post("/api/webhooks/telegram").send({ update_id: 1 }).expect(401);
    const created = await agent.post("/api/messaging/telegram/link").send({}).expect(200);
    const deepLink = new URL(created.body.url);
    assert.equal(deepLink.hostname, "t.me");
    assert.equal(deepLink.pathname, "/RyadomMonBot");
    const token = deepLink.searchParams.get("start");
    assert.ok(token && token.length >= 40);
    const update = {
      update_id: 101,
      message: {
        chat: { id: 777001, type: "private" },
        from: { id: 777001, is_bot: false, username: "test_member" },
        text: `/start ${token}`,
      },
    };
    await agent.post("/api/webhooks/telegram")
      .set("x-telegram-bot-api-secret-token", "test-webhook-secret")
      .send(update).expect(200);
    const status = await agent.get("/api/messaging/telegram/status").expect(200);
    assert.deepEqual(status.body, {
      connected: true, username: "test_member",
      linkedAt: status.body.linkedAt,
    });
    assert.equal(store.get<{ userId: string }>("SELECT userId FROM telegram_chat_links WHERE chatId='777001'")?.userId, "demo-customer");
    const at = new Date().toISOString();
    store.run("INSERT INTO conversations (id,kind,contextId,customerId,providerId,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)",
      "tg-thread", "listing", "l-repair", "demo-customer", "demo-provider", at, at);
    store.run("INSERT INTO conversation_participants VALUES (?,?,?),(?,?,?)",
      "tg-thread", "demo-customer", at, "tg-thread", "demo-provider", at);
    store.run("INSERT INTO telegram_message_routes (chatId,telegramMessageId,conversationId,createdAt) VALUES (?,?,?,?)",
      "777001", 501, "tg-thread", at);
    await agent.post("/api/webhooks/telegram")
      .set("x-telegram-bot-api-secret-token", "test-webhook-secret")
      .send({ update_id: 102, message: {
        chat: { id: 777001, type: "private" },
        from: { id: 777001, is_bot: false },
        text: "/chats",
      } }).expect(200);
    await agent.post("/api/webhooks/telegram")
      .set("x-telegram-bot-api-secret-token", "test-webhook-secret")
      .send({ update_id: 103, message: {
        chat: { id: 777001, type: "private" },
        from: { id: 777001, is_bot: false },
        text: "/use 1",
      } }).expect(200);
    await agent.post("/api/webhooks/telegram")
      .set("x-telegram-bot-api-secret-token", "test-webhook-secret")
      .send({ update_id: 104, message: {
        chat: { id: 777001, type: "private" },
        from: { id: 777001, is_bot: false },
        text: "Обычное сообщение без Reply",
      } }).expect(200);
    const plainInbound = store.get<{ authorId: string; text: string }>(
      "SELECT authorId,text FROM conversation_messages WHERE sourceId=?", "telegram-update:104");
    assert.equal(plainInbound?.authorId, "demo-customer");
    assert.equal(plainInbound?.text, "Обычное сообщение без Reply");

    await agent.post("/api/webhooks/telegram")
      .set("x-telegram-bot-api-secret-token", "test-webhook-secret")
      .send({ update_id: 105, message: {
        chat: { id: 777001, type: "private" },
        from: { id: 777001, is_bot: false },
        text: "Ответ из Telegram", reply_to_message: { message_id: 501 },
      } }).expect(200);
    const inbound = store.get<{ authorId: string; text: string }>(
      "SELECT authorId,text FROM conversation_messages WHERE sourceId=?", "telegram-update:105");
    assert.equal(inbound?.authorId, "demo-customer");
    assert.equal(inbound?.text, "Ответ из Telegram");

    // Telegram may retry the same update_id; it must not create a duplicate message.
    await agent.post("/api/webhooks/telegram")
      .set("x-telegram-bot-api-secret-token", "test-webhook-secret")
      .send({ update_id: 105, message: {
        chat: { id: 777001, type: "private" },
        from: { id: 777001, is_bot: false },
        text: "Ответ из Telegram", reply_to_message: { message_id: 501 },
      } }).expect(200);
    const replayCount = store.get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM conversation_messages WHERE sourceId=?",
      "telegram-update:105");
    assert.equal(replayCount?.count, 1);
    await agent.delete("/api/messaging/telegram/link").send({}).expect(200);
    assert.equal((await agent.get("/api/messaging/telegram/status").expect(200)).body.connected, false);
    assert.equal(store.get("SELECT userId FROM telegram_chat_links WHERE chatId='777001'"), undefined);
    // Replayed update IDs are harmless and cannot recreate the revoked binding.
    await agent.post("/api/webhooks/telegram")
      .set("x-telegram-bot-api-secret-token", "test-webhook-secret")
      .send(update).expect(200);
    assert.equal(store.get("SELECT userId FROM telegram_chat_links WHERE chatId='777001'"), undefined);
  } finally {
    globalThis.fetch = originalFetch;
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});


test("outbound Telegram delivery sends each internal message at most once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "blizu-telegram-outbound-"));
  const store = new Store(":memory:");
  const originalFetch = globalThis.fetch;
  let sendCount = 0;
  globalThis.fetch = async () => {
    sendCount += 1;
    return new Response(JSON.stringify({ ok: true, result: { message_id: 700 } }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  };
  try {
    const agent = request.agent(createApp({
      store, demo: true, dataDir: dir, origin: "https://blizu.test",
      telegramBotToken: "test-bot-token",
      telegramBotUsername: "RyadomMonBot",
      telegramWebhookSecret: "test-webhook-secret",
    }).app);
    await agent.post("/api/auth/demo").send({ role: "customer" }).expect(200);
    const at = new Date().toISOString();
    store.run(
      "INSERT INTO telegram_chat_links (userId,chatId,telegramUserId,username,linkedAt,consentAt) VALUES (?,?,?,?,?,?)",
      "demo-customer", "777001", "777001", "test_member", at, at,
    );
    store.run(
      "INSERT INTO conversations (id,kind,contextId,customerId,providerId,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)",
      "outbound-thread", "listing", "l-repair", "demo-customer", "demo-provider", at, at,
    );
    store.run("INSERT INTO conversation_participants VALUES (?,?,?),(?,?,?)",
      "outbound-thread", "demo-customer", at, "outbound-thread", "demo-provider", at);

    await sendTelegramConversationMessage(store, "test-bot-token", "demo-customer", "internal-message-1", "outbound-thread", "Проверка");
    await sendTelegramConversationMessage(store, "test-bot-token", "demo-customer", "internal-message-1", "outbound-thread", "Проверка");
    assert.equal(sendCount, 1);
    assert.equal(store.get<{ status: string; telegramMessageId: number }>(
      "SELECT status,telegramMessageId FROM telegram_outbound_deliveries WHERE messageId=?",
      "internal-message-1",
    )?.status, "sent");
    assert.equal(store.get<{ telegramMessageId: number }>(
      "SELECT telegramMessageId FROM telegram_outbound_deliveries WHERE messageId=?",
      "internal-message-1",
    )?.telegramMessageId, 700);
    assert.equal(store.get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM telegram_message_routes WHERE chatId=? AND telegramMessageId=?",
      "777001", 700,
    )?.count, 1);
  } finally {
    globalThis.fetch = originalFetch;
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ambiguous Telegram send failure is not automatically retried", async () => {
  const dir = mkdtempSync(join(tmpdir(), "blizu-telegram-unknown-"));
  const store = new Store(":memory:");
  const originalFetch = globalThis.fetch;
  let sendCount = 0;
  globalThis.fetch = async () => {
    sendCount += 1;
    throw new Error("network timeout");
  };
  createApp({
    store, demo: true, dataDir: dir, origin: "https://blizu.test",
    telegramBotToken: "test-bot-token",
    telegramBotUsername: "RyadomMonBot",
    telegramWebhookSecret: "test-webhook-secret",
  });
  try {
    const at = new Date().toISOString();
    store.run(
      "INSERT INTO telegram_chat_links (userId,chatId,telegramUserId,username,linkedAt,consentAt) VALUES (?,?,?,?,?,?)",
      "demo-customer", "777002", "777002", "test_member", at, at,
    );
    store.run(
      "INSERT INTO conversations (id,kind,contextId,customerId,providerId,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)",
      "unknown-thread", "listing", "l-repair", "demo-customer", "demo-provider", at, at,
    );
    store.run("INSERT INTO conversation_participants VALUES (?,?,?),(?,?,?)",
      "unknown-thread", "demo-customer", at, "unknown-thread", "demo-provider", at);

    await sendTelegramConversationMessage(store, "test-bot-token", "demo-customer", "internal-message-unknown", "unknown-thread", "Проверка");
    await sendTelegramConversationMessage(store, "test-bot-token", "demo-customer", "internal-message-unknown", "unknown-thread", "Проверка");
    assert.equal(sendCount, 1);
    assert.equal(store.get<{ status: string }>(
      "SELECT status FROM telegram_outbound_deliveries WHERE messageId=?",
      "internal-message-unknown",
    )?.status, "unknown");
  } finally {
    globalThis.fetch = originalFetch;
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a chat is disconnected when the user has blocked the bot", async () => {
  const dir = mkdtempSync(join(tmpdir(), "blizu-telegram-blocked-"));
  const store = new Store(":memory:");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: false }), { status: 403 });
  createApp({
    store, demo: true, dataDir: dir, origin: "https://blizu.test",
    telegramBotToken: "test-bot-token",
    telegramBotUsername: "RyadomMonBot",
    telegramWebhookSecret: "test-webhook-secret",
  });
  try {
    const at = new Date().toISOString();
    store.run(
      "INSERT INTO telegram_chat_links (userId,chatId,telegramUserId,username,linkedAt,consentAt) VALUES (?,?,?,?,?,?)",
      "demo-customer", "777003", "777003", "test_member", at, at,
    );
    store.run(
      "INSERT INTO conversations (id,kind,contextId,customerId,providerId,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)",
      "blocked-thread", "listing", "l-repair", "demo-customer", "demo-provider", at, at,
    );
    await sendTelegramConversationMessage(store, "test-bot-token", "demo-customer", "internal-message-blocked", "blocked-thread", "Проверка");
    assert.equal(store.get<{ status: string }>(
      "SELECT status FROM telegram_outbound_deliveries WHERE messageId=?",
      "internal-message-blocked",
    )?.status, "failed");
    assert.equal(store.get("SELECT userId FROM telegram_chat_links WHERE userId='demo-customer'"), undefined);
  } finally {
    globalThis.fetch = originalFetch;
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
