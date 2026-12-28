import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import sharp from "sharp";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app.js";
import { Store } from "./db.js";
import { linkEarlierTelegramUsers, linkTelegramChatOnLogin, sendTelegramConversationMessage } from "./telegram-bridge.js";

test("Telegram bot chat can be linked only with a valid one-time private-chat token and revoked", async () => {
  const dir = mkdtempSync(join(tmpdir(), "blizu-telegram-"));
  const store = new Store(":memory:");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, result: { message_id: 700 } }), {
    status: 200, headers: { "content-type": "application/json" },
  });
  const { app } = createApp({
    store, demo: true, dataDir: dir, origin: "https://blizu.test",
    telegramBotToken: "test-bot-token",
    telegramBotUsername: "RyadomMonBot",
    telegramWebhookSecret: "test-webhook-secret",
  });
  const refreshedUsers: string[] = [];
  const unsubscribeRefresh = store.subscribeRefresh((userId) => refreshedUsers.push(userId));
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
      botUrl: "https://t.me/RyadomMonBot",
    });
    assert.equal(store.get<{ userId: string }>("SELECT userId FROM telegram_chat_links WHERE chatId='777001'")?.userId, "demo-customer");
    const at = new Date().toISOString();
    store.run("INSERT INTO conversations (id,kind,contextId,customerId,providerId,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)",
      "tg-thread", "listing", "l-repair", "demo-customer", "demo-provider", at, at);
    store.run("INSERT INTO conversation_participants VALUES (?,?,?),(?,?,?)",
      "tg-thread", "demo-customer", at, "tg-thread", "demo-provider", at);
    store.run(
      "INSERT INTO telegram_chat_links (userId,chatId,telegramUserId,username,linkedAt,consentAt) VALUES (?,?,?,?,?,?)",
      "demo-provider", "777002", "777002", "provider_member", at, at,
    );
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
        text: "/use_1",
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
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(store.get<{ status: string }>(
      "SELECT status FROM telegram_outbound_deliveries WHERE messageId=(SELECT id FROM conversation_messages WHERE sourceId=?)",
      "telegram-update:105",
    )?.status, "sent");
    assert.ok(refreshedUsers.includes("demo-customer"), "the sender receives a realtime refresh");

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
    unsubscribeRefresh();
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
  let refusal = { status: 403, description: "Forbidden: bot was blocked by the user" };
  globalThis.fetch = async () => new Response(
    JSON.stringify({ ok: false, description: refusal.description }), { status: refusal.status },
  );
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

    const relink = () => store.run(
      "INSERT INTO telegram_chat_links (userId,chatId,telegramUserId,username,linkedAt,consentAt) VALUES (?,?,?,?,?,?)",
      "demo-customer", "777003", "777003", "test_member", at, at,
    );
    relink();
    refusal = { status: 400, description: "Bad Request: message text is empty" };
    await sendTelegramConversationMessage(store, "test-bot-token", "demo-customer", "internal-message-bad", "blocked-thread", "Проверка");
    assert.ok(store.get("SELECT userId FROM telegram_chat_links WHERE userId='demo-customer'"), "other errors keep the chat");
    refusal = { status: 400, description: "Bad Request: chat not found" };
    await sendTelegramConversationMessage(store, "test-bot-token", "demo-customer", "internal-message-unseen", "blocked-thread", "Проверка");
    assert.equal(store.get("SELECT userId FROM telegram_chat_links WHERE userId='demo-customer'"), undefined);
  } finally {
    globalThis.fetch = originalFetch;
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("people who registered through Telegram earlier are connected without signing in again", async () => {
  const dir = mkdtempSync(join(tmpdir(), "blizu-telegram-earlier-"));
  const store = new Store(":memory:");
  const originalFetch = globalThis.fetch;
  const greeted: string[] = [];
  globalThis.fetch = async (_url, init) => {
    const chatId = JSON.parse(String(init?.body)).chat_id;
    greeted.push(chatId);
    return new Response(JSON.stringify({ ok: chatId !== "102" }), { status: chatId === "102" ? 403 : 200 });
  };
  createApp({ store, demo: true, dataDir: dir, origin: "https://blizu.test" });
  try {
    const at = "2026-12-15T22:30:43.901Z";
    const addUser = (id: string, chatId: string, registeredAt = at) => {
      store.run(
        "INSERT INTO users (id,name,email,password,city,role,contact,verified,createdAt) VALUES (?,?,?,?,?,?,?,?,?)",
        id, id, id + "@example.test", "x", "Будва", "customer", "", 1, registeredAt,
      );
      store.run("INSERT INTO auth_identities (provider,providerUserId,userId,createdAt) VALUES ('telegram',?,?,?)", chatId, id, at);
    };
    addUser("earlier", "101");
    addUser("no-permission", "102");
    addUser("switched-off", "103");
    store.run("INSERT INTO telegram_autolink_optouts (userId,createdAt) VALUES ('switched-off',?)", at);
    addUser("registered-by-email", "104", "2026-12-01T10:00:00.000Z");

    await linkEarlierTelegramUsers(store, "test-bot-token");
    await linkEarlierTelegramUsers(store, "");
    assert.deepEqual(greeted.sort(), ["101", "102"]);
    assert.deepEqual(
      store.all<{ userId: string }>("SELECT userId FROM telegram_chat_links").map((row) => row.userId),
      ["earlier"],
    );
  } finally {
    globalThis.fetch = originalFetch;
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("PM-81: people connected before the bot greeted anyone get one greeting", async () => {
  const dir = mkdtempSync(join(tmpdir(), "blizu-telegram-greeting-"));
  const store = new Store(":memory:");
  const originalFetch = globalThis.fetch;
  const greeted: string[] = [];
  const answers: Record<string, number> = { "202": 403, "203": 500 };
  globalThis.fetch = async (_url, init) => {
    const chatId = JSON.parse(String(init?.body)).chat_id;
    greeted.push(chatId);
    const status = answers[chatId] ?? 200;
    return new Response(JSON.stringify({ ok: status === 200 }), { status });
  };
  try {
    // The table as the first version created it, with a chat already connected.
    const at = "2026-12-23T15:36:14.958Z";
    store.db.exec(`CREATE TABLE telegram_chat_links (userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      chatId TEXT NOT NULL UNIQUE, telegramUserId TEXT NOT NULL, username TEXT NOT NULL DEFAULT '',
      linkedAt TEXT NOT NULL, consentAt TEXT NOT NULL, revokedAt TEXT)`);
    for (const [id, chatId] of [["greet-me", "201"], ["refuses", "202"], ["telegram-down", "203"]]) {
      store.run("INSERT INTO users (id,name,email,password,city,role,contact,verified,createdAt) VALUES (?,?,?,?,?,?,?,?,?)",
        id, id, id + "@example.test", "x", "Будва", "customer", "", 1, at);
      store.run("INSERT INTO telegram_chat_links (userId,chatId,telegramUserId,username,linkedAt,consentAt) VALUES (?,?,?,?,?,?)",
        id, chatId, chatId, "name_" + chatId, at, at);
    }
    createApp({ store, demo: true, dataDir: dir, origin: "https://blizu.test" });

    // Two at once must not greet twice.
    await Promise.all([
      linkEarlierTelegramUsers(store, "test-bot-token"),
      linkTelegramChatOnLogin(store, "test-bot-token", "greet-me", "201", ""),
    ]);
    assert.deepEqual([...greeted].sort(), ["201", "202", "203"]);
    assert.deepEqual(
      store.all<{ userId: string; username: string; linkedAt: string; greeted: number }>(
        "SELECT userId,username,linkedAt,greetedAt IS NOT NULL greeted FROM telegram_chat_links ORDER BY chatId",
      ).map((row) => ({ ...row })),
      [
        { userId: "greet-me", username: "name_201", linkedAt: at, greeted: 1 },
        { userId: "telegram-down", username: "name_203", linkedAt: at, greeted: 0 },
      ],
      "a refusal disconnects the chat, a failure of Telegram itself does not",
    );

    greeted.length = 0;
    delete answers["203"];
    await linkTelegramChatOnLogin(store, "test-bot-token", "greet-me", "201", "");
    await linkTelegramChatOnLogin(store, "test-bot-token", "telegram-down", "203", "");
    await linkEarlierTelegramUsers(store, "test-bot-token");
    assert.deepEqual(greeted, ["203"], "only the one that has not got its greeting yet");
  } finally {
    globalThis.fetch = originalFetch;
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});


test("pasted conversation images are stored privately and delivered to the recipient Telegram chat", async () => {
  const dir = mkdtempSync(join(tmpdir(), "blizu-conversation-image-"));
  const store = new Store(":memory:");
  const originalFetch = globalThis.fetch;
  const requests: string[] = [];
  globalThis.fetch = async (input) => {
    requests.push(String(input));
    return new Response(JSON.stringify({ ok: true, result: { message_id: 812 } }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  };
  const { app } = createApp({
    store, demo: true, dataDir: dir, origin: "https://blizu.test",
    telegramBotToken: "test-bot-token",
    telegramBotUsername: "RyadomMonBot",
    telegramWebhookSecret: "test-webhook-secret",
  });
  try {
    const agent = request.agent(app);
    await agent.post("/api/auth/demo").send({ role: "customer" }).expect(200);
    const at = new Date().toISOString();
    store.run(
      "INSERT INTO telegram_chat_links (userId,chatId,telegramUserId,username,linkedAt,consentAt) VALUES (?,?,?,?,?,?)",
      "demo-provider", "777812", "777812", "provider_member", at, at,
    );
    store.run(
      "INSERT INTO conversations (id,kind,contextId,customerId,providerId,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)",
      "image-thread", "listing", "l-repair", "demo-customer", "demo-provider", at, at,
    );
    store.run("INSERT INTO conversation_participants VALUES (?,?,?),(?,?,?)",
      "image-thread", "demo-customer", at, "image-thread", "demo-provider", at);
    const png = await sharp({
      create: { width: 2, height: 2, channels: 3, background: "#ffffff" },
    }).png().toBuffer();
    await agent.post("/api/conversations/image-thread/messages")
      .field("text", "Скриншот")
      .attach("image", png, { filename: "screenshot.png", contentType: "image/png" })
      .expect(201);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const message = store.get<{ id: string; text: string }>(
      "SELECT id,text FROM conversation_messages WHERE conversationId=?",
      "image-thread",
    );
    assert.equal(message?.text, "Скриншот");
    const attachment = store.get<{ fileName: string }>(
      "SELECT fileName FROM conversation_message_attachments WHERE messageId=?",
      message!.id,
    );
    assert.ok(attachment?.fileName.endsWith(".jpg"));
    assert.equal(store.get<{ status: string; telegramMessageId: number }>(
      "SELECT status,telegramMessageId FROM telegram_outbound_deliveries WHERE messageId=?",
      message!.id,
    )?.status, "sent");
    assert.ok(requests.some((url) => url.endsWith("/sendPhoto")));
    const thread = await agent.get("/api/conversations/image-thread").expect(200);
    assert.ok(thread.body.messages[0].attachmentUrl.includes(attachment!.fileName));
    await agent.get(thread.body.messages[0].attachmentUrl).expect(200);
  } finally {
    globalThis.fetch = originalFetch;
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});


test("Telegram inbound photos with captions are saved as conversation attachments and forwarded", async () => {
  const dir = mkdtempSync(join(tmpdir(), "blizu-telegram-inbound-photo-"));
  const store = new Store(":memory:");
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  const png = await sharp({
    create: { width: 3, height: 3, channels: 3, background: "#ffffff" },
  }).png().toBuffer();
  globalThis.fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("/getFile?")) return new Response(JSON.stringify({
      ok: true, result: { file_path: "photos/inbound.png", file_size: png.length },
    }), { status: 200, headers: { "content-type": "application/json" } });
    if (url.includes("/file/bot")) return new Response(png, { status: 200 });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 901 } }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  };
  const { app } = createApp({
    store, demo: true, dataDir: dir, origin: "https://blizu.test",
    telegramBotToken: "test-bot-token",
    telegramBotUsername: "RyadomMonBot",
    telegramWebhookSecret: "test-webhook-secret",
  });
  try {
    const agent = request.agent(app);
    await agent.post("/api/auth/demo").send({ role: "customer" }).expect(200);
    const at = new Date().toISOString();
    store.run(
      "INSERT INTO telegram_chat_links (userId,chatId,telegramUserId,username,linkedAt,consentAt) VALUES (?,?,?,?,?,?)",
      "demo-customer", "777901", "777901", "customer_member", at, at,
    );
    store.run(
      "INSERT INTO telegram_chat_links (userId,chatId,telegramUserId,username,linkedAt,consentAt) VALUES (?,?,?,?,?,?)",
      "demo-provider", "777902", "777902", "provider_member", at, at,
    );
    store.run(
      "INSERT INTO conversations (id,kind,contextId,customerId,providerId,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)",
      "telegram-photo-thread", "listing", "l-repair", "demo-customer", "demo-provider", at, at,
    );
    store.run("INSERT INTO conversation_participants VALUES (?,?,?),(?,?,?)",
      "telegram-photo-thread", "demo-customer", at, "telegram-photo-thread", "demo-provider", at);
    store.run(
      "INSERT INTO telegram_active_conversations (chatId,userId,conversationId,selectedAt) VALUES (?,?,?,?)",
      "777901", "demo-customer", "telegram-photo-thread", at,
    );

    await agent.post("/api/webhooks/telegram")
      .set("x-telegram-bot-api-secret-token", "test-webhook-secret")
      .send({ update_id: 901, message: {
        chat: { id: 777901, type: "private" },
        from: { id: 777901, is_bot: false },
        photo: [{ file_id: "inbound-photo", file_size: png.length }],
        caption: "Подпись к фотографии",
      } }).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const message = store.get<{ id: string; text: string }>(
      "SELECT id,text FROM conversation_messages WHERE sourceId=?",
      "telegram-update:901",
    );
    assert.equal(message?.text, "Подпись к фотографии");
    const attachment = store.get<{ fileName: string; mimeType: string }>(
      "SELECT fileName,mimeType FROM conversation_message_attachments WHERE messageId=?",
      message!.id,
    );
    assert.ok(attachment?.fileName.endsWith(".jpg"));
    assert.equal(attachment?.mimeType, "image/jpeg");
    assert.ok(calls.some((url) => url.includes("/getFile?")));
    assert.ok(calls.some((url) => url.includes("/file/bot")));
    assert.ok(calls.some((url) => url.endsWith("/sendPhoto")));
    const thread = await agent.get("/api/conversations/telegram-photo-thread").expect(200);
    assert.equal(thread.body.messages[0].text, "Подпись к фотографии");
    assert.ok(thread.body.messages[0].attachmentUrl.includes(attachment!.fileName));
    await agent.get(thread.body.messages[0].attachmentUrl).expect(200);
  } finally {
    globalThis.fetch = originalFetch;
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Telegram bot explains unsupported media and oversized photos", async () => {
  const dir = mkdtempSync(join(tmpdir(), "blizu-telegram-media-reject-"));
  const store = new Store(":memory:");
  const originalFetch = globalThis.fetch;
  const replies: string[] = [];
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith("/sendMessage")) {
      replies.push(String(JSON.parse(String(init?.body)).text));
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: 902 } }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  };
  const { app } = createApp({
    store, demo: true, dataDir: dir, origin: "https://blizu.test",
    telegramBotToken: "test-bot-token",
    telegramBotUsername: "RyadomMonBot",
    telegramWebhookSecret: "test-webhook-secret",
  });
  try {
    const at = new Date().toISOString();
    store.run(
      "INSERT INTO telegram_chat_links (userId,chatId,telegramUserId,username,linkedAt,consentAt) VALUES (?,?,?,?,?,?)",
      "demo-customer", "777903", "777903", "customer_member", at, at,
    );
    const agent = request.agent(app);
    await agent.post("/api/auth/demo").send({ role: "customer" }).expect(200);
    await agent.post("/api/webhooks/telegram")
      .set("x-telegram-bot-api-secret-token", "test-webhook-secret")
      .send({ update_id: 903, message: {
        chat: { id: 777903, type: "private" }, from: { id: 777903 },
        document: { file_id: "unsupported-document" },
      } }).expect(200);
    await agent.post("/api/webhooks/telegram")
      .set("x-telegram-bot-api-secret-token", "test-webhook-secret")
      .send({ update_id: 904, message: {
        chat: { id: 777903, type: "private" }, from: { id: 777903 },
        photo: [{ file_id: "too-large", file_size: 5 * 1024 * 1024 + 1 }],
      } }).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.ok(replies.some((reply) => reply.includes("тип файла пока не поддерживается")));
    assert.ok(replies.some((reply) => reply.includes("слишком большое")));
    assert.equal(store.get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM conversation_messages WHERE sourceId IN ('telegram-update:903','telegram-update:904')",
    )?.count, 0);
  } finally {
    globalThis.fetch = originalFetch;
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
