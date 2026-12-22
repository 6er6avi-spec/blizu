import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app.js";
import { Store } from "./db.js";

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
