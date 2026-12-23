import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app.js";
import { Store } from "./db.js";

type Sent = { chat_id: string; text: string; reply_markup?: { inline_keyboard: { text: string; url: string }[][] } };

async function withBot(
  run: (t: {
    app: ReturnType<typeof createApp>["app"];
    store: Store;
    sent: Sent[];
    begin: (browser: ReturnType<typeof request.agent>) => Promise<string>;
    pressStart: (startToken: string, telegramId: number, firstName?: string) => Promise<{ token: string; code: string } | null>;
  }) => Promise<void>,
  webhookSecret = "test-webhook-secret",
) {
  const dir = mkdtempSync(join(tmpdir(), "blizu-app-login-"));
  const store = new Store(":memory:");
  const sent: Sent[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    sent.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), { status: 200 });
  };
  const { app } = createApp({
    store, demo: true, dataDir: dir, origin: "https://blizu.test",
    telegramBotToken: "test-bot-token", telegramBotUsername: "RyadomMonBot", telegramWebhookSecret: webhookSecret,
  });
  let updateId = 1;
  try {
    await run({
      app, store, sent,
      begin: async (browser) => {
        const prepared = await browser.post("/api/auth/telegram/prepare").send({}).expect(200);
        const url = new URL(prepared.body.appUrl);
        assert.equal(url.origin + url.pathname, "https://t.me/RyadomMonBot");
        const start = url.searchParams.get("start")!;
        assert.match(start, /^[A-Za-z0-9_-]{1,64}$/, "Telegram accepts at most 64 such characters");
        return start;
      },
      pressStart: async (startToken, telegramId, firstName = "Мария") => {
        const before = sent.length;
        await request(app).post("/api/webhooks/telegram")
          .set("x-telegram-bot-api-secret-token", webhookSecret)
          .send({ update_id: updateId++, message: {
            chat: { id: telegramId, type: "private" },
            from: { id: telegramId, is_bot: false, first_name: firstName, username: "maria" },
            text: `/start ${startToken}`,
          } }).expect(200);
        const message = sent.slice(before).find((item) => item.reply_markup);
        if (!message) return null;
        assert.equal(message.chat_id, String(telegramId), "the button goes only to the person who pressed Start");
        const button = new URL(message.reply_markup!.inline_keyboard[0][0].url);
        assert.equal(button.origin + button.pathname, "https://blizu.test/login/telegram");
        return { token: button.hash.slice(1), code: /: (\d{6})/.exec(message.text)![1] };
      },
    });
  } finally {
    globalThis.fetch = originalFetch;
    store.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
const me = async (browser: ReturnType<typeof request.agent>) => (await browser.get("/api/auth/me").expect(200)).body.user;

test("PM-83: the bot's button signs in once and later logins open the same account", () =>
  withBot(async ({ app, store, begin, pressStart }) => {
    const phone = request.agent(app);
    const proof = (await pressStart(await begin(phone), 777001))!;
    assert.equal(await me(phone), null, "pressing Start alone does not sign the site in");
    assert.deepEqual(
      (await phone.post("/api/auth/telegram/app/preview").send({ token: proof.token }).expect(200)).body,
      { name: "Мария", sameBrowser: true },
    );
    await phone.post("/api/auth/telegram/app/finish").send({ token: proof.token }).expect(200);
    const first = await me(phone);
    assert.equal(first.name, "Мария");

    await request.agent(app).post("/api/auth/telegram/app/finish").send({ token: proof.token }).expect(401);
    await request.agent(app).post("/api/auth/telegram/app/preview").send({ token: proof.token }).expect(401);

    const again = request.agent(app);
    const second = (await pressStart(await begin(again), 777001))!;
    await again.post("/api/auth/telegram/app/finish").send({ token: second.token }).expect(200);
    assert.equal((await me(again)).id, first.id);
    assert.equal(store.get<{ n: number }>("SELECT COUNT(*) n FROM auth_identities WHERE provider='telegram'")!.n, 1);
    // PM-81: pressing Start allows the bot to write, so chats are connected right away.
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal((await again.get("/api/messaging/telegram/status").expect(200)).body.connected, true);
  }));

test("PM-83: an account made with the old Telegram login is reused", () =>
  withBot(async ({ app, store, begin, pressStart }) => {
    store.run("INSERT INTO auth_identities (provider,providerUserId,userId,createdAt) VALUES ('telegram','777002','demo-customer',?)", new Date().toISOString());
    const phone = request.agent(app);
    const proof = (await pressStart(await begin(phone), 777002))!;
    await phone.post("/api/auth/telegram/app/finish").send({ token: proof.token }).expect(200);
    assert.equal((await me(phone)).id, "demo-customer");
  }));

test("PM-83: sending someone a login link does not open their account", () =>
  withBot(async ({ app, begin, pressStart }) => {
    const attacker = request.agent(app);
    const victim = request.agent(app);
    const link = await begin(attacker);
    const proof = (await pressStart(link, 777003, "Жертва"))!;
    assert.equal(await me(attacker), null);
    await attacker.post("/api/auth/telegram/app/finish").send({}).expect(401);
    await attacker.post("/api/auth/telegram/app/finish").send({ token: link }).expect(401);
    assert.equal(await me(attacker), null);
    // The code is of no use in a browser that did not start this login.
    await victim.post("/api/auth/telegram/app/finish").send({ code: proof.code }).expect(401);
    assert.equal(
      (await victim.post("/api/auth/telegram/app/preview").send({ token: proof.token }).expect(200)).body.sameBrowser,
      false, "another browser asks before signing in",
    );
    await victim.post("/api/auth/telegram/app/finish").send({ token: proof.token }).expect(200);
    assert.equal((await me(victim)).name, "Жертва");
    assert.equal(await me(attacker), null);
  }));

test("PM-83: the code signs in the browser that started, and guessing it is limited", () =>
  withBot(async ({ app, begin, pressStart }) => {
    const phone = request.agent(app);
    const proof = (await pressStart(await begin(phone), 777004))!;
    await phone.post("/api/auth/telegram/app/finish").send({ code: proof.code }).expect(200);
    assert.equal((await me(phone)).name, "Мария");

    const guesser = request.agent(app);
    const target = (await pressStart(await begin(guesser), 777005))!;
    const wrong = target.code === "000000" ? "000001" : "000000";
    for (let i = 0; i < 5; i++)
      await guesser.post("/api/auth/telegram/app/finish").send({ code: wrong }).expect(401);
    await guesser.post("/api/auth/telegram/app/finish").send({ code: target.code }).expect(401);
    assert.equal(await me(guesser), null);
  }));

test("PM-83: used and expired links do not work", () =>
  withBot(async ({ app, store, sent, begin, pressStart }) => {
    const phone = request.agent(app);
    const link = await begin(phone);
    const proof = (await pressStart(link, 777006))!;
    assert.equal(await pressStart(link, 777007), null, "a bot link works once");
    assert.match(sent.at(-1)!.text, /уже использована или устарела/);
    const past = new Date(Date.now() - 1000).toISOString();
    store.run("UPDATE telegram_login_requests SET expiresAt=?", past);
    await phone.post("/api/auth/telegram/app/finish").send({ token: proof.token }).expect(401);
    await phone.post("/api/auth/telegram/app/finish").send({ code: proof.code }).expect(401);

    const late = await begin(phone);
    store.run("UPDATE telegram_login_requests SET expiresAt=?", past);
    assert.equal(await pressStart(late, 777006), null);
    assert.equal(await me(phone), null);
  }));

test("PM-83: no app login without the bot webhook or for a signed-in user", async () => {
  await withBot(async ({ app }) => {
    const member = request.agent(app);
    await member.post("/api/auth/demo").send({ role: "customer" }).expect(200);
    assert.equal((await member.post("/api/auth/telegram/prepare").send({}).expect(200)).body.appUrl, null);
  });
  await withBot(async ({ app }) => {
    assert.equal((await request(app).post("/api/auth/telegram/prepare").send({}).expect(200)).body.appUrl, null);
  }, "");
});
