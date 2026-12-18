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
