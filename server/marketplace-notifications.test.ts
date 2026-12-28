import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, now } from "./db.js";
import { attachMarketplaceEventNotifications } from "./marketplace-notifications.js";

const wait = () => new Promise((resolve) => setTimeout(resolve, 30));

test("request and deal events are sent once to connected Telegram and verified email with a deep link", async () => {
  const store = new Store(":memory:");
  const calls: { url: string; body: any }[] = [];
  store.run("INSERT INTO users (id,name,email,password,city,role,verified,createdAt) VALUES (?,?,?,?,?,?,1,?)",
    "notify-user", "Test User", "notify@example.com", "hash", "Будва", "provider", now());
  store.db.exec("CREATE TABLE telegram_chat_links (userId TEXT PRIMARY KEY, chatId TEXT NOT NULL, revokedAt TEXT)");
  store.run("INSERT INTO telegram_chat_links VALUES (?,?,NULL)", "notify-user", "12345");
  const close = attachMarketplaceEventNotifications(store, {
    botToken: "test-token", origin: "https://blizu.test",
    sendEmail: async (to, subject, text) => { calls.push({ url: "email:" + to, body: { subject, text } }); },
    fetcher: async (input, init) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? "{}")) });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }), { status: 200 });
    },
  });
  try {
    store.notify("notify-user", "Новая заявка: Проверка", "/requests/request-1", "request_match");
    await wait();
    assert.equal(calls.length, 2);
    const telegram = calls.find((call) => call.url.includes("api.telegram.org"));
    const email = calls.find((call) => call.url.startsWith("email:"));
    assert.match(telegram!.body.text, /https:\/\/blizu\.test\/requests\/request-1/);
    assert.match(email!.body.text, /https:\/\/blizu\.test\/requests\/request-1/);
    assert.equal(store.get<{ n: number }>("SELECT COUNT(*) n FROM marketplace_notification_deliveries WHERE status='sent'")?.n, 2);
  } finally { close(); store.close(); }
});

test("email opt-out does not suppress Telegram deal notifications", async () => {
  const store = new Store(":memory:");
  const calls: string[] = [];
  store.run("INSERT INTO users (id,name,email,password,city,role,verified,createdAt) VALUES (?,?,?,?,?,?,1,?)",
    "notify-user", "Test User", "notify@example.com", "hash", "Будва", "provider", now());
  store.run("INSERT INTO user_notification_preferences(userId,emailMessages,emailUpdates) VALUES (?,1,0)", "notify-user");
  store.db.exec("CREATE TABLE telegram_chat_links (userId TEXT PRIMARY KEY, chatId TEXT NOT NULL, revokedAt TEXT)");
  store.run("INSERT INTO telegram_chat_links VALUES (?,?,NULL)", "notify-user", "12345");
  const close = attachMarketplaceEventNotifications(store, {
    botToken: "test-token", origin: "https://blizu.test",
    sendEmail: async () => { calls.push("email"); },
    fetcher: async () => { calls.push("telegram"); return new Response(JSON.stringify({ ok: true }), { status: 200 }); },
  });
  try {
    store.notify("notify-user", "Вас выбрали исполнителем", "/orders/order-1", "executor_selected");
    await wait();
    assert.deepEqual(calls, ["telegram"]);
    assert.equal(store.get<{ n: number }>("SELECT COUNT(*) n FROM marketplace_notification_deliveries WHERE channel='email' AND status='skipped'")?.n, 1);
  } finally { close(); store.close(); }
});
