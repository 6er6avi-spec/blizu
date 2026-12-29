import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app.js";
import { Store } from "./db.js";
import { createTelegramLoginTable } from "./telegram-app-login.js";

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
      { name: "Мария", linking: false, sameBrowser: true },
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

test("PM-83: no app login without the bot webhook", async () => {
  await withBot(async ({ app }) => {
    assert.equal((await request(app).post("/api/auth/telegram/prepare").send({}).expect(200)).body.appUrl, null);
  }, "");
});

const member = async (app: ReturnType<typeof createApp>["app"], role = "customer") => {
  const browser = request.agent(app);
  await browser.post("/api/auth/demo").send({ role }).expect(200);
  return browser;
};
const providers = async (browser: ReturnType<typeof request.agent>) =>
  (await browser.get("/api/auth/identities").expect(200)).body.providers;

test("PM-86: a signed-in user adds Telegram through the app and then signs in with it", () =>
  withBot(async ({ app, sent, begin, pressStart }) => {
    const browser = await member(app);
    const proof = (await pressStart(await begin(browser), 777020))!;
    assert.match(sent.at(-1)!.text, /Привязка Telegram к Blizu/);
    assert.equal(sent.at(-1)!.reply_markup!.inline_keyboard[0][0].text, "Привязать Telegram");
    assert.deepEqual(await providers(browser), [], "pressing Start alone links nothing");
    assert.equal((await browser.post("/api/auth/telegram/app/preview").send({ token: proof.token }).expect(200)).body.linking, true);
    await browser.post("/api/auth/telegram/app/finish").send({ token: proof.token }).expect(200);
    assert.deepEqual(await providers(browser), ["telegram"]);
    assert.equal((await me(browser)).id, "demo-customer");
    assert.equal((await browser.get("/api/messaging/telegram/status").expect(200)).body.connected, true);
    await browser.post("/api/auth/telegram/app/finish").send({ token: proof.token }).expect(401);

    const phone = request.agent(app);
    const login = (await pressStart(await begin(phone), 777020))!;
    assert.match(sent.at(-1)!.text, /Вход в Blizu/);
    await phone.post("/api/auth/telegram/app/finish").send({ token: login.token }).expect(200);
    assert.equal((await me(phone)).id, "demo-customer");
  }));

test("PM-86: the code links Telegram in the browser that started", () =>
  withBot(async ({ app, begin, pressStart }) => {
    const browser = await member(app);
    const proof = (await pressStart(await begin(browser), 777021))!;
    await browser.post("/api/auth/telegram/app/finish").send({ code: proof.code }).expect(200);
    assert.deepEqual(await providers(browser), ["telegram"]);
  }));

test("PM-86: a link sent to someone else does not add their Telegram to the sender's account", () =>
  withBot(async ({ app, store, begin, pressStart }) => {
    const attacker = await member(app);
    const proof = (await pressStart(await begin(attacker), 777022, "Жертва"))!;
    // The victim opens the bot's button: signed out, and signed in to their own account.
    const signedOut = request.agent(app);
    const victim = await member(app, "provider");
    for (const browser of [signedOut, victim]) {
      await browser.post("/api/auth/telegram/app/preview").send({ token: proof.token }).expect(403);
      await browser.post("/api/auth/telegram/app/finish").send({ token: proof.token }).expect(403);
    }
    assert.equal(await me(signedOut), null);
    assert.equal(store.get<{ n: number }>("SELECT COUNT(*) n FROM auth_identities WHERE provider='telegram'")!.n, 0);

    // Leaving the account cancels the linking in the same browser too.
    await attacker.post("/api/auth/logout").send({}).expect(200);
    await attacker.post("/api/auth/telegram/app/finish").send({ code: proof.code }).expect(403);
    assert.equal(await me(attacker), null);
  }));

test("PM-86: a Telegram account belongs to one Blizu account only", () =>
  withBot(async ({ app, begin, pressStart }) => {
    const owner = await member(app);
    const finish = async (browser: typeof owner, telegramId: number, status: number) => {
      const { token } = (await pressStart(await begin(browser), telegramId))!;
      return browser.post("/api/auth/telegram/app/finish").send({ token }).expect(status);
    };
    await finish(owner, 777023, 200);
    const other = await member(app, "provider");
    const taken = await finish(other, 777023, 409);
    assert.match(taken.body.error, /уже привязан к другому аккаунту/);
    const second = await finish(owner, 777024, 409);
    assert.match(second.body.error, /уже привязан другой Telegram/);
    assert.deepEqual(await providers(other), []);
  }));

test("PM-86: the table made before linking gets the new column", () => {
  const store = new Store(":memory:");
  store.db.exec(`CREATE TABLE telegram_login_requests (startHash TEXT PRIMARY KEY, browserHash TEXT NOT NULL,
    telegramUserId TEXT, name TEXT NOT NULL DEFAULT '', username TEXT NOT NULL DEFAULT '', linkHash TEXT UNIQUE,
    codeHash TEXT, attempts INTEGER NOT NULL DEFAULT 0, expiresAt TEXT NOT NULL, createdAt TEXT NOT NULL)`);
  createTelegramLoginTable(store);
  createTelegramLoginTable(store);
  assert.ok(store.all<{ name: string }>("PRAGMA table_info(telegram_login_requests)").some((column) => column.name === "userId"));
  store.db.close();
});


test("blocked Telegram account receives appeal-only session after bot verification", () =>
  withBot(async ({ app, store, begin, pressStart }) => {
    const reason = "Проверено командой: обнаружено нарушение правил сервиса.";
    const operator = request.agent(app);
    await operator.post("/api/auth/demo").send({ role: "operator" }).expect(200);
    await operator.patch("/api/operator/users/demo-customer")
      .send({ action: "block", reason }).expect(200);
    store.run(
      "INSERT INTO auth_identities (provider,providerUserId,userId,createdAt) VALUES ('telegram','777099','demo-customer',?)",
      new Date().toISOString(),
    );
    const browser = request.agent(app);
    const proof = (await pressStart(await begin(browser), 777099))!;
    const result = await browser.post("/api/auth/telegram/app/finish")
      .send({ token: proof.token }).expect(200);
    assert.equal(result.body.blocked, true);
    assert.equal(result.body.reason, reason);
    assert.equal((await browser.post("/api/auth/appeals/status").send({}).expect(200)).body.blocked, true);
    await browser.post("/api/auth/appeals").send({
      description: "Прошу повторно проверить блокировку моего аккаунта.",
    }).expect(201);
    const me = await browser.get("/api/auth/me").expect(200);
    assert.equal(me.body.user, null, "appeal cookie must not authenticate regular APIs");
    await browser.get("/api/dashboard").expect(401);
  }));
