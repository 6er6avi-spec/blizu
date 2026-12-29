import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import sharp from "sharp";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createServer } from "node:http";
import { createHash, createHmac } from "node:crypto";
import { createApp, type AppOptions } from "./app.js";
import { assistantConfig, preloadAssistant } from "./assistant.js";
import { Store } from "./db.js";
import { attachConversationEmailNotifications } from "./email-notifications.js";
import { chatStreamType, readJsonLines } from "../shared/assistant-stream.js";


test("catalog filters are applied before pagination and include a stable total", async () => {
  const f = fixture();
  try {
    const all = (await request(f.app).get("/api/listings").expect(200)).body;
    assert.equal(all.total, all.items.length);
    const cheap = (
      await request(f.app)
        .get("/api/listings?maxPrice=20&sort=price")
        .expect(200)
    ).body;
    assert.ok(cheap.items.length > 0);
    assert.ok(cheap.items.every((item: { price: number }) => item.price <= 20));
    assert.deepEqual(
      cheap.items.map((item: { price: number }) => item.price),
      cheap.items
        .map((item: { price: number }) => item.price)
        .sort((a: number, b: number) => a - b),
    );
    const trusted = (
      await request(f.app)
        .get("/api/listings?minRating=4.9&verified=1&minPrice=10")
        .expect(200)
    ).body;
    assert.ok(
      trusted.items.every(
        (item: {
          price: number;
          providerRating: number;
          providerVerified: boolean;
        }) =>
          item.price >= 10 &&
          item.providerRating >= 4.9 &&
          item.providerVerified,
      ),
    );
    const first = (
      await request(f.app)
        .get("/api/listings?limit=2&sort=price_desc")
        .expect(200)
    ).body;
    const next = (
      await request(f.app)
        .get("/api/listings?limit=2&offset=2&sort=price_desc")
        .expect(200)
    ).body;
    assert.equal(first.items.length, 2);
    assert.equal(next.items.length, 2);
    assert.equal(first.total, all.total);
    assert.equal(next.total, all.total);
    assert.ok(
      first.items.every(
        (item: { id: string }) =>
          !next.items.some((other: { id: string }) => other.id === item.id),
      ),
    );
    assert.ok(first.items[1].price >= next.items[0].price);
    await request(f.app)
      .get("/api/listings?minPrice=100&maxPrice=10")
      .expect(400);
    await request(f.app).get("/api/listings?minRating=6").expect(400);
    await request(f.app).get("/api/listings?verified=unknown").expect(400);
  } finally {
    f.cleanup();
  }
});

function fixture(demo = true, deliveryEnabled = true, assistant?: AppOptions["assistant"], requireCharter = false, extra: Partial<AppOptions> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "blizu-test-"));
  const store = new Store(":memory:");
  const result = createApp({
    store,
    demo,
    deliveryEnabled,
    assistant,
    requireCharter,
    ...extra,
    dataDir: dir,
    origin: "https://blizu.test",
  });
  return {
    ...result,
    dataDir: dir,
    cleanup: () => {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("providers can upload multiple photos when creating a listing", async () => {
  const f = fixture();
  try {
    const agent = request.agent(f.app);
    await agent.post("/api/auth/demo").send({ role: "provider" }).expect(200);
    const photo = await sharp({
      create: { width: 2, height: 2, channels: 3, background: "#d94b4b" },
    }).png().toBuffer();
    const secondPhoto = await sharp({
      create: { width: 2, height: 2, channels: 3, background: "#3974c6" },
    }).png().toBuffer();
    const created = await agent
      .post("/api/listings")
      .field("data", JSON.stringify({
        title: "Photo upload test listing",
        description: "A sufficiently detailed description for the uploaded photo test.",
        category: "repair",
        city: "Будва",
        price: 25,
        unit: "услуга",
        image: "repair",
      }))
      .attach("photos", photo, "listing.png")
      .attach("photos", secondPhoto, "listing-second.png")
      .expect(201);
    const editor = await agent
      .get(`/api/listings/${created.body.id}/edit`)
      .expect(200);
    assert.equal(editor.body.photos.length, 2);
    for (const photoUrl of editor.body.photos) {
      const file = String(photoUrl).split("/").at(-1);
      assert.match(file, /^edit-[a-f0-9]{32}\.webp$/);
      await agent.get(`/api/listing-images/${created.body.id}/${file}`).expect(200);
    }
  } finally {
    f.cleanup();
  }
});
test("charter acceptance is required before member API access and is versioned", async () => {
  const f = fixture(true, true, undefined, true);
  f.store.run(
    "INSERT INTO requests (id,customerId,title,description,category,city,budget,kind,productUrl,origin,status,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
    "charter-private-request",
    "demo-customer",
    "Private request",
    "This request is used to test consent-gated offers.",
    "repair",
    "Будва",
    20,
    "service",
    "",
    "",
    "open",
    new Date().toISOString(),
  );
  f.store.run(
    "INSERT INTO offers VALUES (?,?,?,?,?,?,?)",
    "charter-private-offer",
    "charter-private-request",
    "demo-provider",
    15,
    "Private offer message",
    "Tomorrow",
    new Date().toISOString(),
  );
  try {
    const agent = request.agent(f.app);
    await agent.post("/api/auth/demo").send({ role: "customer" }).expect(200);
    const me = await agent.get("/api/auth/me").expect(200);
    assert.equal(me.body.user.charterAccepted, false);
    await agent.get("/api/profile").expect(428);
    const privateBefore = await agent.get("/api/requests/charter-private-request").expect(200);
    assert.deepEqual(privateBefore.body.offers, []);
    const charter = await agent.get("/api/auth/charter").expect(200);
    assert.equal(typeof charter.body.version, "string");
    await agent.post("/api/auth/charter/accept")
      .send({ version: "outdated-version" }).expect(409);
    await agent.post("/api/auth/charter/accept")
      .send({ version: charter.body.version }).expect(200, {
        ok: true,
        version: charter.body.version,
        accepted: true,
      });
    await agent.post("/api/auth/charter/accept")
      .send({ version: charter.body.version }).expect(200);
    assert.equal(
      f.store.get<{ count: number }>(
        "SELECT COUNT(*) count FROM charter_acceptances WHERE userId='demo-customer'",
      )?.count,
      1,
    );
    assert.equal(
      (await agent.get("/api/auth/me").expect(200)).body.user.charterAccepted,
      true,
    );
    await agent.get("/api/profile").expect(200);
    const privateAfter = await agent.get("/api/requests/charter-private-request").expect(200);
    assert.equal(privateAfter.body.offers.length, 1);
  } finally {
    f.cleanup();
  }
});

test("passwordless email code is hashed, expires and can only be used once", async () => {
  const sent: { email: string; code: string }[] = [];
  const f = fixture(false, true, undefined, false, {
    emailCodePepper: "test-only-pepper",
    sendEmailCode: async (email, code) => { sent.push({ email, code }); },
  });
  try {
    const agent = request.agent(f.app);
    const email = "new.user@example.com";
    await agent.post("/api/auth/email/start").send({ email }).expect(200);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].email, email);
    assert.match(sent[0].code, /^\d{6}$/);
    const stored = f.store.get<{ codeHash: string }>(
      "SELECT codeHash FROM email_login_codes WHERE email=?",
      email,
    );
    assert.ok(stored);
    assert.notEqual(stored.codeHash, sent[0].code);
    await agent.post("/api/auth/email/verify")
      .send({ email, code: "000000" }).expect(401);
    const verified = await agent.post("/api/auth/email/verify")
      .send({ email, code: sent[0].code }).expect(200);
    assert.equal(verified.body.user.email, email);
    assert.equal(verified.body.user.verified, true);
    await agent.post("/api/auth/email/verify")
      .send({ email, code: sent[0].code }).expect(401);
    await agent.post("/api/auth/email/start").send({ email }).expect(200);
    f.store.run(
      "UPDATE email_login_codes SET expiresAt=? WHERE email=?",
      new Date(Date.now() - 1000).toISOString(),
      email,
    );
    await agent.post("/api/auth/email/verify")
      .send({ email, code: sent[1].code }).expect(401);
  } finally {
    f.cleanup();
  }
});

test("email-code recovery lets an existing password user set a new password", async () => {
  const sent: { email: string; code: string }[] = [];
  const f = fixture(false, true, undefined, false, {
    emailCodePepper: "test-only-recovery-pepper",
    sendEmailCode: async (email, code) => { sent.push({ email, code }); },
  });
  try {
    const agent = request.agent(f.app);
    const email = "recovery@example.com";
    await agent.post("/api/auth/register").send({
      name: "Recovery User",
      email,
      password: "old-password-2026",
      city: "Бар",
      role: "customer",
      contact: "recovery@example.com",
    }).expect(201);
    await agent.post("/api/auth/logout").send({}).expect(200);
    await agent.post("/api/auth/email/start").send({ email }).expect(200);
    await agent.post("/api/auth/email/verify")
      .send({ email, code: sent[0].code }).expect(200);
    await agent.post("/api/profile/password")
      .send({ password: "new-password-2026" }).expect(200);
    await agent.post("/api/auth/logout").send({}).expect(200);
    await agent.post("/api/auth/login").send({
      email,
      password: "new-password-2026",
    }).expect(200);
    await agent.post("/api/auth/login").send({
      email,
      password: "old-password-2026",
    }).expect(401);
  } finally {
    f.cleanup();
  }
});

test("Telegram login creates a verified account and can link to an authenticated account", async () => {
  const botToken = "123456:blizu-test-token";
  const f = fixture(true, true, undefined, false, {
    telegramBotToken: botToken,
    telegramBotUsername: "blizu_test_bot",
    origin: "https://blizu.test",
  });
  function signedPayload(id: string, state: string) {
    const data: Record<string, string> = {
      id,
      first_name: "Telegram",
      last_name: "Tester",
      auth_date: String(Math.floor(Date.now() / 1000)),
    };
    const check = Object.entries(data)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => key + "=" + value)
      .join("\n");
    const secret = createHash("sha256").update(botToken).digest();
    const hash = createHmac("sha256", secret).update(check).digest("hex");
    return { ...data, state, hash };
  }
  const originalFetch = globalThis.fetch;
  const greeted: string[] = [];
  let botMayWrite = false;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  globalThis.fetch = async (_url, init) => {
    greeted.push(JSON.parse(String(init?.body)).chat_id);
    return new Response(JSON.stringify({ ok: botMayWrite }), { status: botMayWrite ? 200 : 403 });
  };
  try {
    const guest = request.agent(f.app);
    const prepared = await guest.post("/api/auth/telegram/prepare").send({}).expect(200);
    const state = new URL(prepared.body.authUrl).searchParams.get("state");
    assert.ok(state);
    await guest.get("/api/auth/telegram/callback")
      .query(signedPayload("123456789", state!)).expect(302);
    const me = await guest.get("/api/auth/me").expect(200);
    assert.equal(me.body.user.name, "Telegram Tester");
    assert.equal(me.body.user.verified, true);
    assert.equal(
      f.store.get<{ userId: string }>(
        "SELECT userId FROM auth_identities WHERE provider='telegram' AND providerUserId='123456789'",
      )?.userId,
      me.body.user.id,
    );
    // PM-129: the bot greets the user on login. Without permission to write, the profile
    // must not say that the chat is connected.
    await settle();
    assert.deepEqual(greeted, ["123456789"]);
    assert.equal((await guest.get("/api/messaging/telegram/status").expect(200)).body.connected, false);

    botMayWrite = true;
    for (let i = 0; i < 2; i++) {
      const retry = await guest.post("/api/auth/telegram/prepare").send({}).expect(200);
      await guest.get("/api/auth/telegram/callback")
        .query(signedPayload("123456789", new URL(retry.body.authUrl).searchParams.get("state")!)).expect(302);
      await settle();
    }
    assert.equal((await guest.get("/api/messaging/telegram/status").expect(200)).body.connected, true);
    assert.deepEqual(greeted, ["123456789", "123456789"], "a connected chat is greeted only once");
    assert.equal(
      f.store.get<{ userId: string }>("SELECT userId FROM telegram_chat_links WHERE chatId='123456789' AND revokedAt IS NULL")?.userId,
      me.body.user.id,
    );
    await guest.delete("/api/messaging/telegram/link").expect(200);
    const again = await guest.post("/api/auth/telegram/prepare").send({}).expect(200);
    await guest.get("/api/auth/telegram/callback")
      .query(signedPayload("123456789", new URL(again.body.authUrl).searchParams.get("state")!)).expect(302);
    await settle();
    assert.equal(
      f.store.get("SELECT userId FROM telegram_chat_links WHERE chatId='123456789'"),
      undefined,
      "a chat the user switched off is not connected again on the next login",
    );

    const member = request.agent(f.app);
    await member.post("/api/auth/demo").send({ role: "customer" }).expect(200);
    const linkPrep = await member.post("/api/auth/telegram/prepare").send({}).expect(200);
    const linkState = new URL(linkPrep.body.authUrl).searchParams.get("state");
    assert.ok(linkState);
    await member.get("/api/auth/telegram/callback")
      .query(signedPayload("987654321", linkState!)).expect(302);
    await settle();
    assert.equal(
      f.store.get<{ userId: string }>(
        "SELECT userId FROM auth_identities WHERE provider='telegram' AND providerUserId='987654321'",
      )?.userId,
      "demo-customer",
    );
    assert.equal(
      f.store.get<{ userId: string }>("SELECT userId FROM telegram_chat_links WHERE chatId='987654321'")?.userId,
      "demo-customer",
    );
  } finally {
    globalThis.fetch = originalFetch;
    f.cleanup();
  }
});

test("Google OAuth start creates a short-lived PKCE state and supports account linking", async () => {
  const f = fixture(true, true, undefined, false, {
    googleClientId: "test-google-client",
    googleClientSecret: "test-google-secret",
    googleRedirectUri: "https://blizu.test/api/auth/google/callback",
    origin: "https://blizu.test",
  });
  try {
    const guest = request.agent(f.app);
    const providers = await guest.get("/api/auth/providers").expect(200);
    assert.equal(providers.body.google, true);
    const login = await guest.get("/api/auth/google/start").expect(302);
    const loginUrl = new URL(login.headers.location);
    const state = loginUrl.searchParams.get("state");
    assert.ok(state);
    assert.equal(loginUrl.searchParams.get("code_challenge_method"), "S256");
    assert.ok(loginUrl.searchParams.get("code_challenge"));
    const loginState = f.store.get<{ provider: string; userId: string | null; verifier: string }>(
      "SELECT provider,userId,verifier FROM oauth_states WHERE stateHash=?",
      createHash("sha256").update(state!).digest("hex"),
    );
    assert.equal(loginState?.provider, "google");
    assert.equal(loginState?.userId, null);
    assert.ok(loginState?.verifier);

    const member = request.agent(f.app);
    await member.post("/api/auth/demo").send({ role: "customer" }).expect(200);
    const link = await member.post("/api/auth/google/link").send({}).expect(200);
    const linkState = new URL(link.body.url).searchParams.get("state");
    assert.ok(linkState);
    assert.equal(
      f.store.get<{ userId: string }>(
        "SELECT userId FROM oauth_states WHERE stateHash=?",
        createHash("sha256").update(linkState!).digest("hex"),
      )?.userId,
      "demo-customer",
    );
  } finally {
    f.cleanup();
  }
});

test("Google OAuth callback validates the one-time server state without requiring a browser cookie", async () => {
  const f = fixture(true, true, undefined, false, {
    googleClientId: "test-google-client",
    googleClientSecret: "test-google-secret",
    googleRedirectUri: "https://blizu.test/api/auth/google/callback",
    origin: "https://blizu.test",
  });
  try {
    const start = await request(f.app).get("/api/auth/google/start").expect(302);
    const state = new URL(start.headers.location).searchParams.get("state");
    assert.ok(state);
    const callback = await request(f.app)
      .get("/api/auth/google/callback")
      .query({ state })
      .expect(401);
    assert.match(callback.body.error, /Вход через Google был отменён или не завершён/);
    assert.equal(
      f.store.get("SELECT stateHash FROM oauth_states WHERE stateHash=?", createHash("sha256").update(state).digest("hex")),
      undefined,
    );
  } finally {
    f.cleanup();
  }
});

async function login(app: ReturnType<typeof createApp>["app"], role: string) {
  const agent = request.agent(app);
  await agent.post("/api/auth/demo").send({ role }).expect(200);
  return agent;
}

test("providers can publish and edit listings with a negotiable price", async () => {
  const f = fixture();
  try {
    const provider = await login(f.app, "provider");
    const guest = request(f.app);
    const base = {
      title: "Помощь по дому",
      description: "Мелкий ремонт и разные работы по дому в удобное время.",
      category: "repair",
      city: "Бар",
      unit: "услуга",
    };
    await provider.post("/api/listings").send(base).expect(400);
    const created = await provider.post("/api/listings").send({
      ...base,
      price: null,
      negotiablePrice: true,
    }).expect(201);
    const path = `/api/listings/${created.body.id}`;
    const detail = (await guest.get(path).expect(200)).body.item;
    assert.equal(detail.negotiablePrice, true);
    assert.equal(detail.price, 0);

    const editor = (await provider.get(`${path}/edit`).expect(200)).body;
    assert.equal(editor.negotiablePrice, true);
    assert.equal(editor.price, null);
    const { id: listingId, imported, ...fields } = editor;
    assert.equal(listingId, created.body.id);
    assert.equal(imported, false);
    await provider.patch(path).send({
      ...fields,
      revision: fields.revision,
      price: 32,
      negotiablePrice: false,
    }).expect(200);
    const updated = (await guest.get(path).expect(200)).body.item;
    assert.equal(updated.negotiablePrice, false);
    assert.equal(updated.price, 32);
    const refreshed = (await provider.get(`${path}/edit`).expect(200)).body;
    assert.equal(refreshed.negotiablePrice, false);
    assert.equal(refreshed.price, 32);
  } finally {
    f.cleanup();
  }
});

test("free and exchange listings are published, edited and found by the filter", async () => {
  const f = fixture();
  try {
    const provider = await login(f.app, "provider");
    const guest = request(f.app);
    const base = {
      title: "Кроссовки, размер 42",
      description: "Почти новые, носили один сезон. Заберите в центре.",
      category: "goods",
      city: "Бар",
      unit: "товар",
    };
    const publish = async (fields: object) =>
      (await provider.post("/api/listings").send({ ...base, ...fields }).expect(201)).body.id as string;
    const free = await publish({ price: 0 });
    const exchange = await publish({ price: null, exchange: true });
    const negotiable = await publish({ price: null, negotiablePrice: true });
    const paid = await publish({ price: 20 });
    await provider.post("/api/listings").send({ ...base, price: -1 }).expect(400);
    await provider.post("/api/listings")
      .send({ ...base, price: null, exchange: true, negotiablePrice: true }).expect(400);

    const own = [free, exchange, negotiable, paid];
    const found = async (query: string) =>
      ((await guest.get(`/api/listings?limit=100&${query}`).expect(200)).body.items as { id: string }[])
        .map(({ id }) => id).filter((id) => own.includes(id));
    assert.deepEqual(await found("free=1"), [free]);
    assert.deepEqual(await found("exchange=1"), [exchange]);
    assert.deepEqual((await found("free=1&exchange=1")).sort(), [free, exchange].sort());
    // Обмен и договорная цена не попадают в диапазон цен и при сортировке идут после сумм.
    assert.deepEqual((await found("maxPrice=50")).sort(), [free, paid].sort());
    assert.deepEqual(await found("minPrice=1"), [paid]);
    assert.deepEqual((await found("sort=price")).slice(0, 2), [free, paid]);
    assert.deepEqual((await found("sort=price_desc")).slice(0, 2), [paid, free]);

    const path = `/api/listings/${exchange}`;
    assert.equal((await guest.get(path).expect(200)).body.item.exchange, true);
    const { id: _id, imported: _imported, ...editor } = (await provider.get(`${path}/edit`).expect(200)).body;
    assert.equal(editor.exchange, true);
    assert.equal(editor.price, null);
    await provider.patch(path).send({ ...editor, negotiablePrice: true }).expect(400);
    await provider.patch(path).send({ ...editor, price: 0, exchange: false }).expect(200);
    assert.deepEqual((await found("free=1")).sort(), [free, exchange].sort());
    assert.deepEqual(await found("exchange=1"), []);

    const saved = (await provider.get(`/api/listings/${free}/edit`).expect(200)).body;
    assert.equal(saved.price, 0);
  } finally {
    f.cleanup();
  }
});

test("Ollama chat works for guests, answers greetings locally and streams model text", async () => {
  const disabled = fixture();
  try {
    const client = request(disabled.app);
    assert.equal((await client.get("/api/meta").expect(200)).body.assistantEnabled, false);
    await client.post("/api/assistant/chat").send({ language: "ru", message: "Вопрос" }).expect(404);
  } finally {
    disabled.cleanup();
  }

  const forwarded: { url?: string; payload: Record<string, unknown> }[] = [];
  let finishStream!: () => void;
  const waitForFirstEvent = new Promise<void>((resolve) => { finishStream = resolve; });
  const upstream = createServer(async (req, res) => {
    req.setEncoding("utf8");
    let raw = "";
    for await (const part of req) raw += part;
    const payload = JSON.parse(raw);
    forwarded.push({ url: req.url, payload });
    if (!payload.messages.length) {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ done: true, done_reason: "load" }));
      return;
    }
    if (payload.stream) {
      res.setHeader("Content-Type", chatStreamType);
      res.write(JSON.stringify({ message: { content: "Откройте " }, done: false }) + "\n");
      await waitForFirstEvent;
      res.end(JSON.stringify({ message: { content: "раздел «Мои заказы»." }, done: true }) + "\n");
      return;
    }
    res.setHeader("Content-Type", "application/json");
    if (forwarded.length === 1) {
      res.end(JSON.stringify({ message: { content: "Откройте раздел «Мои заказы»." } }));
    } else {
      res.writeHead(503).end();
    }
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const address = upstream.address();
  assert.ok(address && typeof address === "object");
  const options = {
    LLM_ENABLED: "true",
    LLM_BASE_URL: `http://127.0.0.1:${address.port}`,
    LLM_MODEL: "qwen3:8b",
    LLM_TIMEOUT_MS: "8000",
  };
  const config = assistantConfig(options)!;
  assert.equal(
    assistantConfig({ ...options, LLM_KEEP_WARM: "false" })?.keepWarm,
    false,
  );
  const enabled = fixture(true, false, config);
  const http = enabled.app.listen(0, "127.0.0.1");
  try {
    const guest = request(enabled.app);
    const chat = { language: "ru", message: "Где мои заказы?" };
    assert.equal((await guest.get("/api/meta").expect(200)).body.assistantEnabled, true);
    const endpoint = "/api/assistant/chat";
    await guest.post(endpoint).set("Origin", "https://other.test").send(chat).expect(403);
    await guest.post(endpoint).send({ ...chat, history: [{ role: "system", content: "Other" }] }).expect(400);
    await guest.post(endpoint).send({ ...chat, message: "Привет!" })
      .expect(200, { answer: "Привет! Чем могу помочь в Blizu?" });
    assert.equal(forwarded.length, 0);
    await preloadAssistant(config);
    assert.deepEqual(forwarded.shift(), {
      url: "/api/chat",
      payload: {
        model: "qwen3:8b",
        messages: [],
        stream: false,
        keep_alive: -1,
        options: { num_ctx: 4096 },
      },
    });
    await guest.post(endpoint).send(chat).expect(200, { answer: "Откройте раздел «Мои заказы»." });
    assert.equal(forwarded[0].url, "/api/chat");
    assert.equal(forwarded[0].payload.model, "qwen3:8b");
    assert.equal(forwarded[0].payload.stream, false);
    assert.equal(forwarded[0].payload.keep_alive, -1);
    const messages = forwarded[0].payload.messages as { role: string; content: string }[];
    assert.deepEqual(messages.map(({ role }) => role), ["system", "user"]);
    assert.equal(messages[1].content, chat.message);
    await guest.post(endpoint).send(chat).expect(503);

    const listenAddress = http.address();
    assert.ok(listenAddress && typeof listenAddress === "object");
    const response = await fetch(`http://127.0.0.1:${listenAddress.port}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: chatStreamType },
      body: JSON.stringify(chat),
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Accel-Buffering"), "no");
    assert.ok(response.body);
    const events = readJsonLines(response.body);
    assert.deepEqual(await events.next(), { value: { delta: "Откройте " }, done: false });
    finishStream();
    assert.deepEqual(await events.next(), { value: { delta: "раздел «Мои заказы»." }, done: false });
    assert.deepEqual(await events.next(), { value: { done: true }, done: false });
    assert.equal((await events.next()).done, true);
    assert.equal(forwarded[2].payload.stream, true);
  } finally {
    finishStream();
    http.closeAllConnections();
    await new Promise<void>((resolve) => http.close(() => resolve()));
    enabled.cleanup();
    upstream.closeAllConnections();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  }
});

test("assistant uses the public catalog and prepares a listing without publishing it", async () => {
  const calls: string[] = [];
  const draft = {
    title: "Городской велосипед",
    description: "Продаю городской велосипед в хорошем состоянии.",
    category: "goods",
    city: "Бар",
    price: 120,
    unit: "товар",
  };
  const upstream = createServer(async (req, res) => {
    req.setEncoding("utf8");
    let body = "";
    for await (const part of req) body += part;
    const { messages, tools, stream } = JSON.parse(body);
    assert.ok(tools.some((tool: { function: { name: string } }) => tool.function.name === "search_catalog"));
    const question = messages.at(-1).content as string;
    calls.push(question);
    const call = question.includes("велосипед")
      ? { name: "prepare_listing", arguments: draft }
      : {
          name: "search_catalog",
          arguments: {
            q: question.includes("массаж") ? "массаж" : "Skoda",
            category: "beauty",
            city: "Подгорица",
            maxPrice: 10,
          },
        };
    const reply = { done: true, message: { content: "", tool_calls: [{ function: call }] } };
    res.setHeader("Content-Type", stream ? chatStreamType : "application/json");
    res.end(JSON.stringify(reply) + (stream ? "\n" : ""));
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const address = upstream.address();
  assert.ok(address && typeof address === "object");
  const f = fixture(true, false, {
    baseUrl: `http://127.0.0.1:${address.port}`,
    model: "qwen3:8b",
    timeoutMs: 5000,
  });
  try {
    const author = await login(f.app, "provider");
    const offer = { ...draft, title: "Skoda Fabia", category: "auto", city: "Будва", price: 4600 };
    const published = await author.post("/api/listings").send(offer).expect(201);
    const overBudget = await author.post("/api/listings").send({ ...offer, price: 5100 }).expect(201);
    const guest = request(f.app);
    const send = (message: string) => guest.post("/api/assistant/chat").send({ language: "ru", message });
    const simple = (await send("найди объявление по авто").expect(200)).body.action;
    assert.equal(simple.kind, "catalog");
    assert.deepEqual(simple.filters, { category: "auto" });
    assert.equal(calls.length, 0);

    const found = (await send("Найди Skoda в Будве до 5000 €").expect(200)).body.action;
    assert.deepEqual(found.listings.map((item: { id: string }) => item.id), [published.body.id]);
    assert.ok(!found.listings.some((item: { id: string }) => item.id === overBudget.body.id));
    assert.deepEqual(found.filters, { q: "Skoda", city: "Будва", maxPrice: 5000 });
    assert.equal(calls.length, 0);

    const interpreted = (
      await send("Подскажите, где предлагают массаж?").expect(200)
    ).body.action;
    assert.deepEqual(interpreted.filters, { q: "массаж" });
    assert.deepEqual(interpreted.listings.map(({ id }: { id: string }) => id), ["l-beauty"]);
    assert.equal(calls.length, 1);

    const prepared = await send("Мне нужно разместить городской велосипед в Баре за 120 €")
      .set("Accept", chatStreamType)
      .expect(200);
    const events = prepared.text.trim().split("\n").map((line: string) => JSON.parse(line));
    assert.equal(events[0].result.action.kind, "listingDraft");
    assert.deepEqual(events[0].result.action.draft, draft);
    assert.deepEqual(events[1], { done: true });
    assert.equal(f.store.get("SELECT id FROM listings WHERE title=?", draft.title), undefined);
    await guest.post("/api/listings").send(draft).expect(401);
  } finally {
    f.cleanup();
    upstream.closeAllConnections();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  }
});

test("assistant request drafts open the customer request flow", async () => {
  const draft = {
    title: "Починить кран в ванной",
    description: "Кран течёт после закрытия. Нужен мастер, который сможет приехать завтра.",
    category: "repair",
    city: "Будва",
  };
  let calls = 0;
  const upstream = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk.toString();
    const input = JSON.parse(body);
    assert.deepEqual(
      input.tools.map((tool: { function: { name: string } }) => tool.function.name),
      ["prepare_request"],
    );
    const call = calls++ === 0
      ? { name: "prepare_listing", arguments: { ...draft, price: 60, unit: "услуга" } }
      : { name: "prepare_request", arguments: draft };
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ message: { tool_calls: [{ function: call }] } }));
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const address = upstream.address();
  assert.ok(address && typeof address === "object");
  const f = fixture(true, false, {
    baseUrl: `http://127.0.0.1:${address.port}`,
    model: "qwen3:8b",
    timeoutMs: 5000,
  });
  try {
    const customer = await login(f.app, "customer");
    const message = "Создай заявку\nНужен ремонт крана в Будве.";
    const unrelated = await customer.post("/api/assistant/chat").send({ message, language: "ru" }).expect(200);
    assert.equal(unrelated.body.action, undefined);
    const prepared = await customer.post("/api/assistant/chat").send({
      message: "Можно завтра после обеда",
      language: "ru",
      history: [
        { role: "user", content: message },
        { role: "assistant", content: "Когда вам удобно?" },
      ],
    }).expect(200);
    assert.equal(prepared.body.action.kind, "requestDraft");
    assert.deepEqual(prepared.body.action.draft, { ...draft, budget: 0 });
    assert.equal(f.store.get("SELECT id FROM requests WHERE title=?", draft.title), undefined);
    const published = await customer.post("/api/requests").send({
      ...prepared.body.action.draft, kind: "service",
    }).expect(201);
    assert.ok(f.store.get("SELECT id FROM requests WHERE id=?", published.body.id));
    assert.equal(f.store.get("SELECT id FROM listings WHERE title=?", draft.title), undefined);
  } finally {
    f.cleanup();
    upstream.closeAllConnections();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  }
});

test("assistant keyword search finds word forms across cities and ranks title matches", async () => {
  const f = fixture(true, false, {
    baseUrl: "http://127.0.0.1:1",
    model: "qwen3:8b",
    timeoutMs: 1500,
  });
  try {
    const author = await login(f.app, "provider");
    const publish = async (title: string, description: string, city: string) => {
      const response = await author.post("/api/listings").send({
        title, description, city, category: "goods", price: 40, unit: "товар",
      }).expect(201);
      return response.body.id as string;
    };
    const dryer = await publish("Сухожар", "Стерилизатор для инструментов в хорошем состоянии.", "Ульцинь");
    const fan = await publish("Вентилятор Philips", "Настольный вентилятор, три скорости, есть таймер.", "Подгорица");
    const localFan = await publish(
      "Ventilator Rovus",
      "Stoni ventilator sa postoljem, spreman za preuzimanje.",
      "Подгорица",
    );
    const pc = await publish("Игровой компьютер", "Охлаждение двумя вентиляторами, есть SSD.", "Бар");
    const hidden = await publish("Вентилятор скрытый", "Этот товар снят с публикации модератором.", "Подгорица");
    f.store.run(
      "INSERT INTO listing_moderation (listingId,operatorId,reason,createdAt) VALUES (?,?,?,?)",
      hidden, "demo-provider", "Снят с публикации", new Date().toISOString(),
    );

    const guest = request(f.app);
    const search = async (message: string, language = "ru") => {
      const { body } = await guest.post("/api/assistant/chat").send({ language, message }).expect(200);
      assert.equal(body.action.kind, "catalog");
      return body.action;
    };
    const ids = (action: { listings: { id: string }[] }) => action.listings.map(({ id }) => id);

    const dryers = await search("найди мне объявления по сухожарам");
    assert.deepEqual(dryers.filters, { q: "сухожарам" });
    assert.deepEqual(ids(dryers), [dryer]);
    assert.deepEqual(ids(await search("найди объявление по сухожару")), [dryer]);
    const fans = await search("найди вентиляторы");
    assert.deepEqual(ids(fans), [fan, pc]);
    assert.equal(fans.total, 2);
    assert.deepEqual(ids(await search("вентиляторы")), [fan, pc]);
    assert.deepEqual(ids(await search("найди вентиляторы настольные")), [fan]);
    const results = await guest.get("/api/listings").query(fans.filters).expect(200);
    assert.deepEqual(results.body.items.map(({ id }: { id: string }) => id), ids(fans));
    assert.deepEqual(ids(await search("Pronađi ventilatore u Podgorici", "me")), [localFan]);
    assert.deepEqual(ids(await search("Найди Philips в Подгорице до 35 евро")), []);
    assert.deepEqual(ids(await search("найди массаж")), ["l-beauty"]);
    const empty = await search("найди квантовый самовар");
    assert.equal(empty.total, 0);
    assert.deepEqual(ids(empty), []);
  } finally {
    f.cleanup();
  }
});

test("MVP keeps local order help, excludes new international delivery, and seeds demos once", async () => {
  const f = fixture(true, false);
  try {
    const client = request(f.app);
    assert.equal(
      (await client.get("/api/meta").expect(200)).body.deliveryEnabled,
      false,
    );
    const demos = (await client.get("/api/listings?source=demo").expect(200))
      .body;
    assert.equal(demos.total, 19);
    assert.ok(
      demos.items.every((item: { providerId: string }) =>
        item.providerId.startsWith("demo-"),
      ),
    );
    assert.ok(
      demos.items.some(
        (item: { category: string }) => item.category === "delivery",
      ),
    );
    const second = createApp({
      store: f.store,
      demo: true,
      dataDir: f.dataDir,
    });
    assert.equal(
      (await request(second.app).get("/api/listings?source=demo").expect(200))
        .body.total,
      19,
    );
    assert.deepEqual(
      (await client.get("/api/requests?kind=delivery").expect(200)).body.items,
      [],
    );

    const customer = await login(f.app, "customer");
    const input = {
      title: "Нужна помощь с покупкой",
      description: "Помогите разобраться с оформлением заказа.",
      category: "delivery",
      city: "Будва",
      budget: 20,
    };
    await customer
      .post("/api/requests")
      .send({
        ...input,
        kind: "delivery",
        productUrl: "https://example.com/product",
        origin: "Европа",
      })
      .expect(403);
    await customer
      .post("/api/requests")
      .send({ ...input, kind: "service" })
      .expect(201);
  } finally {
    f.cleanup();
  }
});

test("registration, persistent session, logout and protection against role escalation", async () => {
  const f = fixture(false);
  try {
    const agent = request.agent(f.app);
    await agent
      .post("/api/auth/register")
      .send({
        name: "Тест",
        email: "test@example.com",
        password: "long-password-2026",
        city: "Будва",
        role: "arbiter",
        contact: "@test",
      })
      .expect(400);
    const r = await agent
      .post("/api/auth/register")
      .send({
        name: "Тест",
        email: "test@example.com",
        password: "long-password-2026",
        city: "Будва",
        role: "customer",
        contact: "@test",
      })
      .expect(201);
    assert.equal(r.body.user.role, "customer");
    assert.equal("password" in r.body.user, false);
    const session = await agent.get("/api/auth/me").expect(200);
    assert.equal(session.body.user.email, "test@example.com");
    await agent.post("/api/auth/logout").expect(200);
    assert.equal((await agent.get("/api/auth/me")).body.user, null);
    await agent.get("/api/dashboard").expect(401);
    await agent
      .post("/api/auth/login")
      .send({ email: "test@example.com", password: "wrong" })
      .expect(401);
    await agent
      .post("/api/auth/login")
      .send({ email: "TEST@example.com", password: "long-password-2026" })
      .expect(200);
    await agent
      .post("/api/listings")
      .send({
        title: "Помощь с переездом",
        description: "Помогу упаковать и перевезти вещи по Будве.",
        category: "repair",
        city: "Будва",
        price: 25,
        unit: "услуга",
      })
      .expect(201);
    await request(f.app)
      .post("/api/auth/demo")
      .send({ role: "arbiter" })
      .expect(404);
  } finally {
    f.cleanup();
  }
});

test("every signed-in role can publish a listing under its own account", async () => {
  const f = fixture();
  try {
    const offer = {
      title: "Продаю настольный вентилятор",
      description: "Компактный вентилятор в хорошем состоянии, самовывоз из Бара.",
      category: "goods",
      city: "Бар",
      price: 40,
      unit: "товар",
    };
    const visitor = request(f.app);
    await visitor.post("/api/listings").send(offer).expect(401);

    for (const role of ["customer", "provider", "arbiter", "operator"]) {
      const author = await login(f.app, role);
      const { user } = (await author.get("/api/auth/me").expect(200)).body;
      const { id } = (
        await author.post("/api/listings").send(offer).expect(201)
      ).body;
      const { item } = (
        await visitor.get("/api/listings/" + id).expect(200)
      ).body;
      assert.equal(item.providerId, user.id);
      const { items } = (
        await visitor.get("/api/providers/" + user.id).expect(200)
      ).body;
      assert.ok(items.some((listing: { id: string }) => listing.id === id));
    }
  } finally {
    f.cleanup();
  }
});

test("authors and operators can edit listings with photos, while other accounts cannot", async () => {
  const f = fixture();
  try {
    const author = await login(f.app, "customer");
    const other = await login(f.app, "provider");
    const admin = await login(f.app, "operator");
    const guest = request(f.app);
    const published = await author.post("/api/listings").send({
      title: "Настольная лампа",
      description: "Настольная лампа для чтения, самовывоз из Бара.",
      category: "goods",
      city: "Бар",
      price: 28,
      unit: "товар",
    }).expect(201);
    const path = `/api/listings/${published.body.id}`;
    const { id, imported, ...initial } = (await author.get(`${path}/edit`).expect(200)).body;
    assert.equal(imported, false);
    assert.equal(initial.revision, 0);
    await guest.get(`${path}/edit`).expect(401);
    await guest.patch(path).send(initial).expect(401);
    await other.get(`${path}/edit`).expect(403);
    await other.patch(path).send(initial).expect(403);

    const png = await sharp({
      create: { width: 48, height: 64, channels: 3, background: "#354940" },
    }).png().toBuffer();
    const change = {
      ...initial,
      title: "Лампа с регулировкой наклона",
      description: "Рабочая настольная лампа. Можно проверить при встрече.",
      city: "Будва",
      price: 35.5,
      viber: "+382 67 123 456",
      photos: [{ upload: 0 }, { upload: 1 }],
    };
    await author.patch(path).field("data", JSON.stringify(change))
      .attach("photos", png, "first.png")
      .attach("photos", Buffer.from("Invalid image"), "bad.png")
      .expect(400);
    assert.equal((await author.get(`${path}/edit`).expect(200)).body.revision, 0);
    await author.patch(path).field("data", JSON.stringify(change))
      .attach("photos", png, "first.png")
      .attach("photos", png, "second.png")
      .expect(200);

    const { item } = (await guest.get(path).expect(200)).body;
    assert.equal(item.title, change.title);
    assert.equal(item.description, change.description);
    assert.equal(item.price, 35.5);
    assert.equal(item.city, "Будва");
    assert.equal(item.publicContact.viber, "+38267123456");
    assert.equal(item.photos.length, 2);
    const [first, second] = item.photos;
    assert.equal(item.image, first);
    await guest.get(`${first}?variant=card`).expect("Content-Type", /image\/webp/).expect(200);
    assert.deepEqual(
      (await author.get("/api/dashboard").expect(200)).body.listings.find(
        (listing: { id: string }) => listing.id === id,
      ).photos,
      item.photos,
    );

    await author.patch(path).send(initial).expect(409);
    const { id: operatorListing, imported: sourceListing, ...current } =
      (await admin.get(`${path}/edit`).expect(200)).body;
    assert.equal(operatorListing, id);
    assert.equal(sourceListing, false);
    await admin.patch(path).send({
      ...current, photos: [{ keep: "/images/home.jpg" }],
    }).expect(400);
    await admin.patch(path).field("data", JSON.stringify({
      ...current, price: 30, photos: [{ keep: second }, { upload: 0 }],
    })).attach("photos", png, "replacement.png").expect(200);
    const { item: edited } = (await guest.get(path).expect(200)).body;
    assert.equal(edited.image, second);
    assert.equal(edited.price, 30);
    assert.notEqual(edited.photos[1], first);
    await guest.get(first).expect(404);
    await guest.get(edited.photos[1]).expect("Content-Type", /image\/webp/).expect(200);
    assert.ok(f.store.get("SELECT id FROM operator_audit WHERE action='listing.edit' AND targetId=?", id));

    await author.patch(path).send({
      ...current, revision: current.revision + 1, price: 30, photos: [],
    }).expect(200);
    const { item: withoutPhotos } = (await guest.get(path).expect(200)).body;
    assert.deepEqual(withoutPhotos.photos, []);
    assert.ok(!withoutPhotos.image.startsWith("/api/listing-images/"));
    await guest.get(second).expect(404);
    await guest.get(edited.photos[1]).expect(404);
  } finally {
    f.cleanup();
  }
});

test("a deal offered from a listing becomes an order once the author confirms it", async () => {
  const f = fixture();
  try {
    const buyer = await login(f.app, "customer");
    const author = await login(f.app, "provider");
    const outsider = await login(f.app, "arbiter");
    const terms = { description: "Повесить три полки и карниз", price: 45.5, eta: "Завтра после 14:00" };
    await request(f.app).post("/api/listings/l-repair/deals").send(terms).expect(401);
    await author.post("/api/listings/l-repair/deals").send(terms).expect(400);
    await buyer.post("/api/listings/l-repair/deals").send({ ...terms, price: -5 }).expect(400);
    assert.equal((await buyer.get("/api/listings/l-repair/conversation")).body.id, null, "a refused offer leaves no chat");

    const { id, conversationId } = (await buyer.post("/api/listings/l-repair/deals").send(terms).expect(201)).body;
    await buyer.post("/api/listings/l-repair/deals").send(terms).expect(409);
    const seenBy = async (who: typeof buyer) =>
      (await who.get(`/api/conversations/${conversationId}`).expect(200)).body;
    const offered = await seenBy(author);
    assert.equal(offered.deals.length, 1);
    assert.equal(offered.deals[0].status, "pending");
    assert.equal(offered.deals[0].messageId, offered.messages[0].id);
    assert.ok(
      (await author.get("/api/notifications")).body.items.some((item: { text: string }) =>
        item.text.startsWith("Вам предлагают сделку")),
    );

    await buyer.post(`/api/deals/${id}/accept`).send({}).expect(403);
    await author.post(`/api/deals/${id}/withdraw`).send({}).expect(403);
    await outsider.post(`/api/deals/${id}/decline`).send({}).expect(404);
    const { orderId } = (await author.post(`/api/deals/${id}/accept`).send({}).expect(201)).body;
    await author.post(`/api/deals/${id}/accept`).send({}).expect(409);
    await author.post(`/api/deals/${id}/decline`).send({}).expect(409);
    for (const who of [buyer, author]) {
      const [deal] = (await seenBy(who)).deals;
      assert.deepEqual([deal.status, deal.orderId], ["accepted", orderId]);
      assert.ok((await who.get("/api/dashboard")).body.orders.some((order: { id: string }) => order.id === orderId));
    }
    const { order, events, messages } = (await buyer.get(`/api/orders/${orderId}`).expect(200)).body;
    assert.deepEqual([order.price, order.status, order.kind, order.requestId], [45.5, "confirmed", "service", null]);
    assert.match(events[0].note, /Завтра после 14:00.*Повесить три полки/);
    assert.equal(messages.length, 1, "the order shows the same chat");
    assert.ok(
      (await buyer.get("/api/notifications")).body.items.some((item: { href: string }) => item.href === `/orders/${orderId}`),
    );
    assert.ok(
      f.store.get("SELECT 1 FROM pm104_response_timers WHERE conversationId=? AND respondedAt IS NOT NULL", conversationId),
      "the decision counts as the author's reply",
    );
    await author.patch(`/api/orders/${orderId}/status`).send({ status: "in_progress" }).expect(200);
    await buyer.patch(`/api/orders/${orderId}/status`).send({ status: "completed" }).expect(200);
    await buyer.post(`/api/orders/${orderId}/review`).send({ rating: 5 }).expect(201);
  } finally {
    f.cleanup();
  }
});

test("a deal can be free of charge and the chat stops offering deals once the listing is gone", async () => {
  const f = fixture();
  try {
    const buyer = await login(f.app, "customer");
    const author = await login(f.app, "provider");
    const terms = { description: "Заберу велосипед сегодня", price: 0, eta: "Сегодня вечером" };
    await buyer.post("/api/listings/l-repair/deals").send({ ...terms, price: -1 }).expect(400);
    const { id, conversationId } = (await buyer.post("/api/listings/l-repair/deals").send(terms).expect(201)).body;
    const chat = async (who: typeof buyer) => (await who.get(`/api/conversations/${conversationId}`).expect(200)).body;
    assert.match((await chat(author)).messages[0].text, /Без оплаты/);
    assert.equal((await chat(buyer)).canOfferDeal, false, "one offer at a time");
    const { orderId } = (await author.post(`/api/deals/${id}/accept`).send({}).expect(201)).body;
    const { order, events } = (await buyer.get(`/api/orders/${orderId}`).expect(200)).body;
    assert.equal(order.price, 0);
    assert.match(events[0].note, /Без оплаты\.$/);

    assert.equal((await chat(buyer)).canOfferDeal, true);
    assert.equal((await chat(author)).canOfferDeal, false, "the author does not offer deals on their own listing");
    f.store.run("INSERT INTO listing_response_suspensions VALUES ('l-repair','demo-provider','Проверка',?,3)", new Date().toISOString());
    assert.equal((await chat(buyer)).canOfferDeal, false, "the listing left the catalogue");
  } finally {
    f.cleanup();
  }
});

test("an older orders table is rebuilt for free deals and keeps its rows", () => {
  const dir = mkdtempSync(join(tmpdir(), "blizu-orders-"));
  const path = join(dir, "blizu.sqlite");
  let store = new Store(path);
  try {
    store.db.exec(`
      PRAGMA foreign_keys=OFF;
      DROP TABLE orders;
      CREATE TABLE orders (
        id TEXT PRIMARY KEY, customerId TEXT NOT NULL REFERENCES users(id), providerId TEXT NOT NULL REFERENCES users(id),
        requestId TEXT REFERENCES requests(id), title TEXT NOT NULL, kind TEXT NOT NULL, city TEXT NOT NULL,
        price REAL NOT NULL CHECK(price>0), status TEXT NOT NULL DEFAULT 'confirmed', createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
      );
      INSERT INTO orders VALUES ('old','u1','u2',NULL,'Ремонт','service','Бар',45.5,'completed','2026-01-01','2026-01-02');
      INSERT INTO events VALUES ('e1','old','completed','Готово','2026-01-02');
    `);
    const before = store.get("SELECT * FROM orders WHERE id='old'");
    store.close();
    store = new Store(path);
    assert.deepEqual(store.get("SELECT * FROM orders WHERE id='old'"), before);
    assert.equal(store.get<{ orderId: string }>("SELECT orderId FROM events WHERE id='e1'")?.orderId, "old");
    const { sql } = store.get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name='orders'")!;
    assert.match(sql, /CHECK\(price>=0\)/);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a declined or withdrawn deal makes no order and lets the buyer offer again", async () => {
  const f = fixture();
  try {
    const buyer = await login(f.app, "customer");
    const author = await login(f.app, "provider");
    const orders = () => f.store.get<{ count: number }>("SELECT COUNT(*) count FROM orders")!.count;
    const before = orders();
    const offer = async () =>
      (await buyer.post("/api/listings/l-repair/deals")
        .send({ description: "Починить кран на кухне", price: 30, eta: "На этой неделе" }).expect(201)).body;
    const first = await offer();
    await author.post(`/api/deals/${first.id}/decline`).send({}).expect(200);
    const second = await offer();
    await buyer.post(`/api/deals/${second.id}/withdraw`).send({}).expect(200);
    await author.post(`/api/deals/${second.id}/accept`).send({}).expect(409);
    const third = await offer();
    assert.equal(third.conversationId, first.conversationId, "one chat per listing");
    f.store.run(
      "INSERT INTO account_restrictions (userId,reason,operatorId,createdAt) VALUES ('demo-customer','Проверка','demo-operator',?)",
      new Date().toISOString(),
    );
    await author.post(`/api/deals/${third.id}/accept`).send({}).expect(409);
    const { deals } = (await author.get(`/api/conversations/${first.conversationId}`).expect(200)).body;
    assert.deepEqual(deals.map((deal: { status: string }) => deal.status), ["declined", "withdrawn", "pending"]);
    assert.equal(orders(), before);
  } finally {
    f.cleanup();
  }
});

test("listing conversations notify the author and only participants can read or reply", async () => {
  const f = fixture();
  try {
    const buyer = await login(f.app, "customer");
    const author = await login(f.app, "provider");
    const outsider = await login(f.app, "arbiter");
    const { id } = (
      await buyer
        .post("/api/listings/l-repair/conversations")
        .send({ text: "Здравствуйте! Когда можно договориться?" })
        .expect(201)
    ).body;
    assert.equal(
      (await author.get("/api/conversations").expect(200)).body.items[0].id,
      id,
    );
    assert.ok(
      (await author.get("/api/notifications").expect(200)).body.items.some(
        (item: { href: string }) => item.href.endsWith(id),
      ),
    );
    // PM-134: the listing page asks for the buyer's own chat so it can open it.
    const chatFor = async (who: typeof buyer) =>
      (await who.get("/api/listings/l-repair/conversation").expect(200)).body.id;
    assert.equal(await chatFor(buyer), id);
    assert.equal(await chatFor(outsider), null);
    assert.equal(await chatFor(author), null);
    await request(f.app).get("/api/listings/l-repair/conversation").expect(401);
    await outsider.get(`/api/conversations/${id}`).expect(404);
    await outsider
      .post(`/api/conversations/${id}/messages`)
      .send({ text: "Проверка" })
      .expect(404);
    await author
      .post(`/api/conversations/${id}/messages`)
      .send({ text: "Завтра после обеда." })
      .expect(201);
    assert.deepEqual(
      (
        await buyer.get(`/api/conversations/${id}`).expect(200)
      ).body.messages.map((item: { text: string }) => item.text),
      ["Здравствуйте! Когда можно договориться?", "Завтра после обеда."],
    );
    await author.delete("/api/notifications").send({}).expect(200);
    assert.equal(
      (await author.get("/api/notifications").expect(200)).body.items.length,
      0,
    );
    assert.ok(
      (await buyer.get("/api/notifications").expect(200)).body.items.length > 0,
    );
    const { provider, items } = (
      await request(f.app).get("/api/providers/demo-provider").expect(200)
    ).body;
    assert.equal(provider.email, undefined);
    assert.ok(items.some((item: { id: string }) => item.id === "l-repair"));
  } finally {
    f.cleanup();
  }
});

test("listing details publish only contacts explicitly shared by the author", async () => {
  const f = fixture();
  try {
    const guest = request(f.app);
    const provider = await login(f.app, "arbiter");
    await guest.get("/api/profile").expect(401);
    await guest.patch("/api/profile").send({}).expect(401);
    const { profile } = (await provider.get("/api/profile").expect(200)).body;
    assert.equal(profile.showListingContacts, false);
    const savedProfile = (
      await provider
        .patch("/api/profile")
        .send({
          ...profile,
          name: "Алексей Мастер",
          bio: "Ремонтирую бытовую технику.",
          telegram: "https://t.me/master_profile/",
          viber: "+382 (67) 123-456",
        })
        .expect(200)
    ).body.profile;
    assert.equal(savedProfile.telegram, "master_profile");
    assert.equal(savedProfile.viber, "+38267123456");
    assert.equal(
      (await provider.get("/api/auth/me").expect(200)).body.user.name,
      "Алексей Мастер",
    );
    await provider
      .patch("/api/profile")
      .send({ ...savedProfile, verified: true })
      .expect(400);
    const input = {
      title: "Ремонт бытовой техники",
      description: "Диагностика и ремонт бытовой техники на дому.",
      category: "repair",
      city: "Бар",
      price: 30,
      unit: "услуга",
    };
    const privateListing = await provider
      .post("/api/listings")
      .send(input)
      .expect(201);
    const privateDetail = await guest
      .get(`/api/listings/${privateListing.body.id}`)
      .expect(200);
    assert.equal(privateDetail.body.item.publicContact, undefined);
    assert.equal(privateDetail.body.item.providerBio, savedProfile.bio);
    await provider
      .patch("/api/profile")
      .send({ ...savedProfile, showListingContacts: true })
      .expect(200);
    const inherited = await guest
      .get(`/api/listings/${privateListing.body.id}`)
      .expect(200);
    assert.deepEqual(inherited.body.item.publicContact, {
      telegram: savedProfile.telegram,
      viber: savedProfile.viber,
    });

    await provider
      .post("/api/listings")
      .send({ ...input, telegram: "https://example.test" })
      .expect(400);
    const published = await provider
      .post("/api/listings")
      .send({
        ...input,
        telegram: "@blizu_example",
        viber: "+382 (67) 555-010",
      })
      .expect(201);
    const detail = await guest
      .get(`/api/listings/${published.body.id}`)
      .expect(200);
    assert.deepEqual(detail.body.item.publicContact, {
      telegram: "blizu_example",
      viber: "+38267555010",
    });
    await provider
      .patch("/api/profile")
      .send({ ...savedProfile, showListingContacts: false })
      .expect(200);
    assert.equal(
      (await guest.get(`/api/listings/${privateListing.body.id}`).expect(200))
        .body.item.publicContact,
      undefined,
    );
    const search = await guest
      .get("/api/listings")
      .query({ q: input.title })
      .expect(200);
    assert.equal(search.body.items.length, 2);
    assert.ok(
      search.body.items.every(
        (item: { publicContact?: unknown }) => !item.publicContact,
      ),
    );
  } finally {
    f.cleanup();
  }
});

test("courses are published in the education category and found by it and by word", async () => {
  const f = fixture();
  try {
    const provider = await login(f.app, "provider");
    const course = {
      title: "Курсы английского для взрослых",
      description: "Занятия в небольшой группе два раза в неделю, вечером.",
      category: "education",
      city: "Бар",
    };
    const { id } = (
      await provider
        .post("/api/listings")
        .send({ ...course, price: 15, unit: "занятие", image: "education" })
        .expect(201)
    ).body;
    const search = async (query: Record<string, string>) =>
      (
        await request(f.app).get("/api/listings").query(query).expect(200)
      ).body.items.map((item: { id: string }) => item.id);
    assert.deepEqual(await search({ category: "education" }), [id]);
    assert.deepEqual(await search({ q: "английский" }), [id]);
    assert.ok(!(await search({ category: "business" })).includes(id));

    const customer = await login(f.app, "customer");
    const wanted = (
      await customer
        .post("/api/requests")
        .send({
          ...course,
          title: "Ищу репетитора английского",
          budget: 100,
          kind: "service",
        })
        .expect(201)
    ).body.id;
    const requests = await request(f.app)
      .get("/api/requests")
      .query({ category: "education" })
      .expect(200);
    assert.deepEqual(
      requests.body.items.map((item: { id: string }) => item.id),
      [wanted],
    );
  } finally {
    f.cleanup();
  }
});

test("catalog search uses Russian case folding, combined filters and safe parameterized queries", async () => {
  const f = fixture();
  try {
    const r = await request(f.app)
      .get("/api/listings")
      .query({ q: "КОНДИЦИОНЕР", category: "repair", city: "Бар" })
      .expect(200);
    assert.equal(r.body.items.length, 1);
    assert.equal(r.body.items[0].id, "l-repair");
    assert.ok(Array.isArray(r.body.items[0].tags));
    const injected = await request(f.app)
      .get("/api/listings")
      .query({ category: "repair' OR 1=1--" })
      .expect(200);
    assert.equal(injected.body.items.length, 0);
    await request(f.app).get("/api/listings?limit=100000").expect(400);
    const customer = await login(f.app, "customer");
    await customer
      .put("/api/favorites/l-repair")
      .send({ saved: true })
      .expect(200);
    assert.deepEqual((await customer.get("/api/favorites")).body.ids, [
      "l-repair",
    ]);
    await customer
      .put("/api/favorites/l-repair")
      .send({ saved: false })
      .expect(200);
    assert.deepEqual((await customer.get("/api/favorites")).body.ids, []);
  } finally {
    f.cleanup();
  }
});

test("request → private offer → atomic selection → order, contacts and service completion", async () => {
  const f = fixture();
  try {
    const customer = await login(f.app, "customer");
    const provider = await login(f.app, "provider");
    const arbiter = await login(f.app, "arbiter");
    const created = await customer
      .post("/api/requests")
      .send({
        title: "Нужен ремонт сантехники",
        description: "Нужно заменить смеситель на кухне, подскажите время.",
        category: "repair",
        city: "Бар",
        budget: 100,
        kind: "service",
      })
      .expect(201);
    const id = created.body.id;
    const submitted = await provider
      .post(`/api/requests/${id}/offers`)
      .send({
        price: 60,
        message: "Заменю смеситель, инструменты привезу с собой.",
        eta: "Завтра с 12 до 14",
      })
      .expect(201);
    const offerId = submitted.body.id;
    await provider
      .post(`/api/requests/${id}/offers`)
      .send({
        price: 70,
        message: "Повторный отклик, не должен сохраниться.",
        eta: "Завтра",
      })
      .expect(409);
    assert.equal(
      (await request(f.app).get(`/api/requests/${id}`)).body.offers.length,
      0,
    );
    assert.equal(
      (await customer.get(`/api/requests/${id}`)).body.offers.length,
      1,
    );
    await provider.post(`/api/offers/${offerId}/accept`).send({}).expect(403);
    const accepted = await customer
      .post(`/api/offers/${offerId}/accept`)
      .send({})
      .expect(201);
    const orderId = accepted.body.id;
    await customer.post(`/api/offers/${offerId}/accept`).send({}).expect(409);
    const detail = await customer.get(`/api/orders/${orderId}`).expect(200);
    assert.equal(detail.body.order.price, 60);
    assert.equal(detail.body.order.providerContact, "@sergey_demo");
    assert.equal(detail.body.events.length, 1);
    await request(f.app).get(`/api/orders/${orderId}`).expect(401);
    await customer
      .patch(`/api/orders/${orderId}/status`)
      .send({ status: "in_progress" })
      .expect(403);
    await provider
      .patch(`/api/orders/${orderId}/status`)
      .send({ status: "in_progress" })
      .expect(200);
    await provider
      .patch(`/api/orders/${orderId}/status`)
      .send({ status: "completed" })
      .expect(403);
    await customer
      .post(`/api/orders/${orderId}/messages`)
      .send({ text: "Спасибо, буду ждать мастера к 12." })
      .expect(201);
    assert.ok(
      (await arbiter.get(`/api/orders/${orderId}`)).body.messages.some(
        (entry: { text: string }) => entry.text === "Спасибо, буду ждать мастера к 12.",
      ),
    );
    const unifiedThreads = (await customer.get("/api/conversations").expect(200)).body.items;
    const selectedThread = unifiedThreads.find(
      (thread: { id: string }) => thread.id === `request:${id}:${"demo-provider"}`,
    );
    assert.ok(selectedThread, "accepted offer continues its own request conversation");
    const unifiedHistory = (
      await customer.get(`/api/conversations/${selectedThread.id}`).expect(200)
    ).body.messages;
    assert.ok(
      unifiedHistory.some((entry: { text: string }) =>
        entry.text === "Спасибо, буду ждать мастера к 12.",
      ),
      "order messages must appear in the unified conversation history",
    );
    assert.ok(
      unifiedHistory.some((entry: { text: string }) =>
        entry.text === "Заменю смеситель, инструменты привезу с собой.",
      ),
      "the original offer text must be retained in the same conversation",
    );
    await customer.post(`/api/orders/${orderId}/review`).send({ rating: 4, text: "До завершения сделки." }).expect(409);
    await customer
      .patch(`/api/orders/${orderId}/status`)
      .send({ status: "completed" })
      .expect(200);
    assert.equal(
      (await customer.get(`/api/requests/${id}`)).body.item.status,
      "closed",
    );
    assert.equal(
      (await customer.get(`/api/orders/${orderId}`)).body.events.length,
      3,
    );
    await customer.post(`/api/orders/${orderId}/review`).send({ rating: 4, text: "Работа выполнена хорошо." }).expect(201);
    await customer.post(`/api/orders/${orderId}/review`).send({ rating: 5, text: "Повторный отзыв." }).expect(409);
    const customerReview = (await customer.get(`/api/orders/${orderId}`)).body;
    assert.equal(customerReview.order.providerRating, 4);
    assert.equal(customerReview.order.providerReviewCount, 1);
    assert.equal(customerReview.reviews.length, 1);
    assert.equal(customerReview.myReview.rating, 4);
    await provider.post(`/api/orders/${orderId}/review`).send({ rating: 5, text: "Отличный заказчик." }).expect(201);
    const providerReview = (await provider.get(`/api/orders/${orderId}`)).body;
    assert.equal(providerReview.order.customerRating, 5);
    assert.equal(providerReview.order.customerReviewCount, 1);
    const ratedListings = (await request(f.app).get("/api/listings?minRating=4.5").expect(200)).body.items;
    assert.ok(!ratedListings.some((item: { providerId: string }) => item.providerId === "demo-provider"));

    const unrelated = request.agent(f.app);
    const registered = await unrelated
      .post("/api/auth/register")
      .send({
        name: "Другой",
        email: "other@example.com",
        password: "long-password-2026",
        city: "Бар",
        role: "customer",
        contact: "@other",
      })
      .expect(201);
    assert.equal(registered.body.user.rating, 0);
    await unrelated.get(`/api/orders/${orderId}`).expect(403);
    await unrelated
      .post(`/api/orders/${orderId}/messages`)
      .send({ text: "Нет доступа" })
      .expect(403);
  } finally {
    f.cleanup();
  }
});

test("photo evidence is private, invalid photos rejected, arbiter resolution is validated and final", async () => {
  const f = fixture();
  try {
    const customer = await login(f.app, "customer");
    const provider = await login(f.app, "provider");
    const arbiter = await login(f.app, "arbiter");
    await provider
      .post("/api/orders/order-demo/incident")
      .field("description", "Повреждён товар, открывает не та сторона.")
      .expect(403);
    await customer
      .post("/api/orders/order-demo/incident")
      .field("description", "Коробка пришла повреждённой, товар разбит.")
      .attach("evidence", Buffer.from("<script>bad</script>"), "bad.png")
      .expect(400);
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3e0AAAAASUVORK5CYII=",
      "base64",
    );
    const created = await customer
      .post("/api/orders/order-demo/incident")
      .field("description", "Коробка пришла повреждённой, товар разбит.")
      .attach("evidence", png, "photo.png")
      .expect(201);
    const id = created.body.id;
    assert.equal(
      (await customer.get("/api/orders/order-demo")).body.order.status,
      "disputed",
    );
    await request(f.app).get(`/api/incidents/${id}/evidence`).expect(401);
    await customer
      .get(`/api/incidents/${id}/evidence`)
      .expect("Content-Type", /image\/png/)
      .expect(200);
    const body = {
      decision: "refund",
      refundAmount: 48,
      resolution:
        "Подтверждено повреждение, исполнитель возвращает полную стоимость.",
      guilty: "provider",
    };
    await customer.post(`/api/incidents/${id}/resolve`).send(body).expect(403);
    await arbiter
      .post(`/api/incidents/${id}/resolve`)
      .send({ ...body, refundAmount: 100 })
      .expect(400);
    await arbiter.post(`/api/incidents/${id}/resolve`).send(body).expect(200);
    await arbiter.post(`/api/incidents/${id}/resolve`).send(body).expect(409);
    const detail = (await customer.get("/api/orders/order-demo")).body;
    assert.equal(detail.order.status, "resolved");
    assert.equal(detail.incident.refundAmount, 48);
    assert.equal(detail.incident.status, "closed");
    assert.equal(
      f.store.get<{ rating: number }>(
        "SELECT rating FROM users WHERE id=?",
        "demo-logistic",
      )?.rating,
      0,
    );
  } finally {
    f.cleanup();
  }
});

test("delivery statuses are ordered; customer confirms receipt; watchdog opens one incident only", async () => {
  const f = fixture();
  try {
    const customer = await login(f.app, "customer");
    await customer
      .patch("/api/orders/order-demo/status")
      .send({ status: "completed" })
      .expect(409);
    f.store.run(
      "UPDATE orders SET updatedAt=? WHERE id=?",
      new Date(Date.now() - 96 * 3600000).toISOString(),
      "order-demo",
    );
    assert.equal(f.checkStaleOrders(), 1);
    assert.equal(f.checkStaleOrders(), 0);
    assert.equal(
      (await customer.get("/api/orders/order-demo")).body.order.status,
      "disputed",
    );
    assert.equal(
      f.store.get<{ n: number }>(
        "SELECT COUNT(*) n FROM incidents WHERE orderId=?",
        "order-demo",
      )?.n,
      1,
    );
    const delivery = await customer
      .post("/api/requests")
      .send({
        title: "Доставить ноутбук",
        description: "Новая покупка, вес около двух килограммов.",
        category: "delivery",
        city: "Будва",
        budget: 80,
        kind: "delivery",
        origin: "Европа",
        productUrl: "javascript:alert(1)",
      })
      .expect(400);
    assert.ok(delivery.body.error);
  } finally {
    f.cleanup();
  }
});

test("a delivery follows the whole route and only its customer confirms receipt", async () => {
  const f = fixture();
  try {
    const customer = await login(f.app, "customer");
    const provider = await login(f.app, "provider");
    const item = await customer
      .post("/api/requests")
      .send({
        title: "Доставить кофемашину в Будву",
        description: "Новая кофемашина из магазина в Европе, примерно 4 кг.",
        category: "delivery",
        city: "Будва",
        budget: 90,
        kind: "delivery",
        origin: "Европа",
        productUrl: "https://example.com/product",
      })
      .expect(201);
    const offer = await provider
      .post(`/api/requests/${item.body.id}/offers`)
      .send({
        price: 75,
        message: "Сюда входит получение и доставка до Будвы.",
        eta: "В течение 14 дней",
      })
      .expect(201);
    const accepted = await customer
      .post(`/api/offers/${offer.body.id}/accept`)
      .send({})
      .expect(201);
    const id = accepted.body.id;
    await provider
      .patch(`/api/orders/${id}/status`)
      .send({ status: "arrived" })
      .expect(409);
    for (const status of ["in_progress", "in_transit", "arrived"])
      await provider
        .patch(`/api/orders/${id}/status`)
        .send({ status, note: `Этап: ${status}` })
        .expect(200);
    await provider
      .patch(`/api/orders/${id}/status`)
      .send({ status: "completed" })
      .expect(403);
    await customer
      .patch(`/api/orders/${id}/status`)
      .send({ status: "completed" })
      .expect(200);
    const detail = (await customer.get(`/api/orders/${id}`)).body;
    assert.equal(detail.order.status, "completed");
    assert.equal(detail.events.length, 5);
    assert.equal(f.checkStaleOrders(), 0);
  } finally {
    f.cleanup();
  }
});

test("people not chosen learn about it once every performer is selected", async () => {
  const f = fixture();
  try {
    const customer = await login(f.app, "customer"), provider = await login(f.app, "provider");
    const id = (await customer.post("/api/requests").send({
      title: "Покрасить забор", description: "Нужно покрасить забор, краска уже куплена.",
      category: "repair", city: "Бар", budget: 100, kind: "service", requestedPerformers: 2,
    }).expect(201)).body.id as string;
    const waiting = (await provider.post(`/api/requests/${id}/offers`).send({
      price: 50, message: "Готов покрасить в выходные.", eta: "В субботу",
    }).expect(201)).body.id as string;
    const waitingUser = f.store.get<{ providerId: string }>("SELECT providerId FROM offers WHERE id=?", waiting)!.providerId;
    const chosen = f.store.all<{ id: string }>(
      "SELECT id FROM users WHERE role IN ('customer','provider') AND id NOT LIKE 'source-%' AND id NOT IN (?,(SELECT customerId FROM requests WHERE id=?)) LIMIT 2", waitingUser, id);
    assert.equal(chosen.length, 2);
    for (const user of chosen)
      f.store.run("INSERT INTO offers VALUES (?,?,?,?,?,?,?)", `offer-${user.id}`, id, user.id, 40, "Могу покрасить завтра.", "Завтра", new Date().toISOString());
    const events: [string, string | undefined][] = [];
    f.store.subscribeNotifications((userId, _text, _href, _id, eventType) => events.push([userId, eventType]));
    const refused = () => f.store.all<{ userId: string; text: string; href: string }>(
      "SELECT userId,text,href FROM notifications WHERE text LIKE '%выбрали другого исполнителя%'").map((item) => ({ ...item }));

    await customer.post(`/api/offers/offer-${chosen[0].id}/accept`).send({}).expect(201);
    assert.deepEqual(refused(), []);
    await customer.post(`/api/offers/offer-${chosen[1].id}/accept`).send({}).expect(201);
    assert.deepEqual(refused(), [{
      userId: waitingUser, text: "По заявке «Покрасить забор» выбрали другого исполнителя.", href: `/requests/${id}`,
    }]);
    assert.deepEqual(events.filter(([, type]) => type === "executor_not_selected"), [[waitingUser, "executor_not_selected"]]);
  } finally {
    f.cleanup();
  }
});

test("PM-96 keeps recruitment open until all requested performers are selected and supports early close", async () => {
  const f = fixture();
  try {
    const customer = await login(f.app, "customer");
    const provider = await login(f.app, "provider");
    const created = await customer.post("/api/requests").send({
      title: "Нужны два мастера",
      description: "Нужно одновременно выполнить две независимые части большой работы.",
      category: "repair", city: "Бар", budget: 200, kind: "service", requestedPerformers: 2,
    }).expect(201);
    const requestId = created.body.id;
    const first = await provider.post(`/api/requests/${requestId}/offers`).send({
      price: 80, message: "Готов выполнить первую часть работы.", eta: "Завтра",
    }).expect(201);
    f.store.run("INSERT INTO offers VALUES (?,?,?,?,?,?,?)", "pm96-second-offer", requestId, "demo-elena", 90, "Готова выполнить вторую часть работы.", "Послезавтра", new Date().toISOString());
    const firstOrder = await customer.post(`/api/offers/${first.body.id}/accept`).send({}).expect(201);
    let detail = (await customer.get(`/api/requests/${requestId}`).expect(200)).body.item;
    assert.equal(detail.status, "open");
    assert.equal(detail.selectedPerformers, 1);
    assert.equal(detail.requestedPerformers, 2);
    const secondOrder = await customer.post("/api/offers/pm96-second-offer/accept").send({}).expect(201);
    assert.notEqual(firstOrder.body.id, secondOrder.body.id);
    detail = (await customer.get(`/api/requests/${requestId}`).expect(200)).body.item;
    assert.equal(detail.status, "closed");
    assert.equal(detail.selectedPerformers, 2);
    assert.equal(f.store.get<{ count: number }>("SELECT COUNT(*) count FROM orders WHERE requestId=?", requestId)?.count, 2);
    await customer.post("/api/requests/" + requestId + "/close").send({}).expect(409);

    const early = await customer.post("/api/requests").send({
      title: "Нужен ещё один мастер", description: "Нужно выполнить небольшую дополнительную работу в доме.",
      category: "repair", city: "Бар", budget: 50, kind: "service", requestedPerformers: 3,
    }).expect(201);
    await customer.post(`/api/requests/${early.body.id}/close`).send({}).expect(200);
    await provider.post(`/api/requests/${early.body.id}/offers`).send({
      price: 40, message: "Могу выполнить эту работу в ближайшее время.", eta: "Завтра",
    }).expect(409);
  } finally {
    f.cleanup();
  }
});

test("an author edits an open request and closes it, notifying only people still waiting", async () => {
  const f = fixture();
  try {
    const customer = await login(f.app, "customer"), provider = await login(f.app, "provider");
    const id = (await customer.post("/api/requests").send({
      title: "Повесить две полки", description: "Нужно повесить две полки на бетонную стену.",
      category: "repair", city: "Бар", budget: 50, kind: "service", requestedPerformers: 2,
    }).expect(201)).body.id as string;
    const edit = {
      title: "Повесить три полки", description: "Нужно повесить три полки, дрель есть.",
      budget: 70, serviceAreaType: "selected", serviceCities: ["Будва", "Котор"],
    };
    const patch = (agent: typeof customer, body: object) => agent.patch(`/api/requests/${id}`).send(body);
    const listed = async (city: string) => (await request(f.app).get(`/api/requests?city=${encodeURIComponent(city)}`).expect(200))
      .body.items.some((item: { id: string }) => item.id === id);

    await patch(request.agent(f.app), edit).expect(401);
    await patch(provider, edit).expect(403);
    await patch(customer, { ...edit, title: "Нет" }).expect(400);
    await patch(customer, { ...edit, budget: -1 }).expect(400);
    await patch(customer, { ...edit, serviceCities: [] }).expect(400);
    await patch(customer, { ...edit, status: "closed" }).expect(400);
    assert.equal(await listed("Бар"), true);

    await patch(customer, edit).expect(200);
    const shown = (await provider.get(`/api/requests/${id}`).expect(200)).body.item;
    assert.deepEqual(
      [shown.title, shown.description, shown.budget, shown.city, [...shown.serviceCities].sort(), shown.requestedPerformers, shown.status],
      [edit.title, edit.description, 70, "Будва", ["Будва", "Котор"], 2, "open"],
    );
    assert.equal(await listed("Бар"), false);
    assert.equal(await listed("Котор"), true);

    const offer = await provider.post(`/api/requests/${id}/offers`).send({
      price: 60, message: "Готов повесить полки завтра.", eta: "Завтра",
    }).expect(201);
    await customer.post(`/api/offers/${offer.body.id}/accept`).send({}).expect(201);
    f.store.run("INSERT INTO offers VALUES (?,?,?,?,?,?,?)", "pm90-waiting", id, "demo-elena", 65, "Тоже могу помочь.", "Завтра", new Date().toISOString());
    const notices = (userId: string, start = "Автор закрыл заявку") => f.store.all<{ href: string }>(
      "SELECT href FROM notifications WHERE userId=? AND text LIKE ?", userId, `${start}%`);
    const chosen = (await provider.get("/api/auth/me").expect(200)).body.user.id;

    await patch(customer, { ...edit, budget: 80 }).expect(200);
    assert.equal(notices("demo-elena", "Автор изменил заявку").length, 1);
    assert.equal(notices(chosen, "Автор изменил заявку").length, 0);

    await provider.post(`/api/requests/${id}/close`).send({}).expect(403);
    await customer.post(`/api/requests/${id}/close`).send({}).expect(200);
    await customer.post(`/api/requests/${id}/close`).send({}).expect(409);
    await patch(customer, edit).expect(409);
    assert.deepEqual(notices("demo-elena").map((item) => item.href), [`/requests/${id}`]);
    assert.deepEqual(notices(chosen), []);
    assert.equal(await listed("Котор"), false);
  } finally {
    f.cleanup();
  }
});

test("records and server sessions survive reopening a file-backed SQLite database", async () => {
  const dir = mkdtempSync(join(tmpdir(), "blizu-persistence-"));
  const path = join(dir, "blizu.sqlite");
  let store = new Store(path);
  try {
    const first = createApp({ store, demo: true, dataDir: dir });
    const r = await request(first.app)
      .post("/api/auth/demo")
      .send({ role: "customer" })
      .expect(200);
    const cookie = r.headers["set-cookie"][0].split(";")[0];
    await request(first.app)
      .put("/api/favorites/l-repair")
      .set("Cookie", cookie)
      .send({ saved: true })
      .expect(200);
    store.close();
    store = new Store(path);
    const second = createApp({ store, demo: false, dataDir: dir });
    assert.equal(
      (await request(second.app).get("/api/auth/me").set("Cookie", cookie)).body
        .user.id,
      "demo-customer",
    );
    assert.deepEqual(
      (await request(second.app).get("/api/favorites").set("Cookie", cookie))
        .body.ids,
      ["l-repair"],
    );
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cross-site writes are blocked and all API responses disable caching", async () => {
  const f = fixture();
  try {
    await request(f.app)
      .post("/api/auth/demo")
      .set("Origin", "https://evil.example")
      .send({ role: "customer" })
      .expect(403);
    await request(f.app)
      .post("/api/auth/demo")
      .set("Sec-Fetch-Site", "cross-site")
      .send({ role: "customer" })
      .expect(403);
    await request(f.app)
      .get("/api/health")
      .expect("Cache-Control", "no-store")
      .expect(200);
  } finally {
    f.cleanup();
  }
});


test("an online listing is found in any city and by its own filter", async () => {
  const f = fixture();
  try {
    const provider = await login(f.app, "provider");
    const base = {
      title: "Уроки английского по видеосвязи",
      description: "Занимаемся по видеосвязи в удобное время, первый урок бесплатный.",
      category: "business",
      price: 15,
      unit: "занятие",
    };
    const { id } = (
      await provider.post("/api/listings").send({
        ...base, city: "Онлайн", serviceAreaType: "online", serviceCities: ["Онлайн"],
      }).expect(201)
    ).body;
    const found = async (query: Record<string, string>) =>
      (await request(f.app).get("/api/listings").query({ limit: "100", ...query }).expect(200))
        .body.items.map((item: { id: string }) => item.id) as string[];
    for (const cities of ["Бар", "Подгорица", "Бар,Будва", "Онлайн"])
      assert.ok((await found({ cities })).includes(id), cities);
    assert.ok((await found({ city: "Никшич" })).includes(id));
    assert.deepEqual(await found({ cities: "Онлайн" }), [id]);
    assert.deepEqual((await request(f.app).get(`/api/listings/${id}`).expect(200)).body.item.serviceCities, ["Онлайн"]);

    const customer = await login(f.app, "customer");
    const wanted = {
      title: "Нужен учитель английского",
      description: "Ищу учителя для подготовки к экзамену, два раза в неделю.",
      category: "business", budget: 100, kind: "service",
    };
    await customer.post("/api/requests").send({ ...wanted, city: "Онлайн" }).expect(400);
    const requestId = (
      await customer.post("/api/requests").send({ ...wanted, city: "Цетине", serviceCities: ["Цетине"] }).expect(201)
    ).body.id;
    assert.ok(f.store.get(
      "SELECT id FROM notifications WHERE userId='demo-provider' AND href=?",
      `/requests/${requestId}`,
    ));

    const editor = (await provider.get(`/api/listings/${id}/edit`).expect(200)).body;
    assert.equal(editor.serviceAreaType, "online");
    const { id: _id, imported: _imported, ...fields } = editor;
    await provider.patch(`/api/listings/${id}`).send({
      ...fields, city: "Бар", serviceAreaType: "selected", serviceCities: ["Бар"], photos: [],
    }).expect(200);
    assert.ok((await found({ cities: "Бар" })).includes(id));
    assert.ok(!(await found({ cities: "Подгорица" })).includes(id));
    assert.deepEqual(await found({ cities: "Онлайн" }), []);
  } finally {
    f.cleanup();
  }
});

test("service areas include listings and requests in every selected city", async () => {
  const f = fixture();
  try {
    const provider = request.agent(f.app);
    await provider.post("/api/auth/demo").send({ role: "provider" }).expect(200);
    const listing = await provider.post("/api/listings").send({
      title: "Мастер работает по всему побережью",
      description: "Ремонт бытовой техники с выездом по городам побережья Черногории.",
      category: "repair",
      city: "Бар",
      serviceAreaType: "coast",
      serviceCities: ["Бар"],
      price: 35,
      unit: "услуга",
    }).expect(201);
    const editor = (await provider.get(`/api/listings/${listing.body.id}/edit`).expect(200)).body;
    assert.equal(editor.serviceAreaType, "coast");
    assert.ok(editor.serviceCities.includes("Будва"));
    const budvaListings = (await request(f.app).get("/api/listings?city=Будва").expect(200)).body.items;
    const podgoricaListings = (await request(f.app).get("/api/listings?city=Подгорица").expect(200)).body.items;
    assert.ok(budvaListings.some((item: { id: string }) => item.id === listing.body.id));
    assert.ok(!podgoricaListings.some((item: { id: string }) => item.id === listing.body.id));

    const customer = request.agent(f.app);
    await customer.post("/api/auth/demo").send({ role: "customer" }).expect(200);
    const serviceRequest = await customer.post("/api/requests").send({
      title: "Нужен мастер в двух городах",
      description: "Ищу мастера, который может приехать в Бар или Будву на этой неделе.",
      category: "repair",
      city: "Бар",
      serviceAreaType: "selected",
      serviceCities: ["Бар", "Будва"],
      budget: 60,
      kind: "service",
    }).expect(201);
    const budvaRequests = (await request(f.app).get("/api/requests?city=Будва").expect(200)).body.items;
    const podgoricaRequests = (await request(f.app).get("/api/requests?city=Подгорица").expect(200)).body.items;
    assert.ok(budvaRequests.some((item: { id: string }) => item.id === serviceRequest.body.id));
    assert.ok(!podgoricaRequests.some((item: { id: string }) => item.id === serviceRequest.body.id));
  } finally {
    f.cleanup();
  }
});


test("conversation email notifications batch messages and require a verified real email", async () => {
  const f = fixture();
  const sent: Array<{ to: string; subject: string; text: string }> = [];
  // Two requests must fit into one batch even on a slow machine.
  const batchMs = 250;
  const settle = () => new Promise((resolve) => setTimeout(resolve, batchMs * 2));
  const detach = attachConversationEmailNotifications(
    f.store,
    async (to, subject, text) => { sent.push({ to, subject, text }); },
    "https://test.blizu.club",
    batchMs,
  );
  try {
    f.store.run(
      "UPDATE users SET email=?,verified=1 WHERE id='demo-customer'",
      "customer@example.test",
    );
    const buyer = await login(f.app, "customer");
    const author = await login(f.app, "provider");
    const { id } = (
      await buyer.post("/api/listings/l-repair/conversations")
        .send({ text: "Первое сообщение" }).expect(201)
    ).body;
    await buyer.post(`/api/conversations/${id}/active`)
      .send({ active: true }).expect(200);
    await author.post(`/api/conversations/${id}/messages`)
      .send({ text: "Сообщение при открытом чате" }).expect(201);
    await settle();
    assert.equal(sent.length, 0);

    await buyer.post(`/api/conversations/${id}/active`)
      .send({ active: false }).expect(200);
    await author.post(`/api/conversations/${id}/messages`)
      .send({ text: "Первый ответ мастера" }).expect(201);
    await author.post(`/api/conversations/${id}/messages`)
      .send({ text: "Последний ответ мастера" }).expect(201);
    await settle();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "customer@example.test");
    assert.match(sent[0].subject, /Кондиционер снова как новый/);
    assert.match(sent[0].text, /Последний ответ мастера/);
    assert.match(sent[0].text, /https:\/\/test\.blizu\.club\/dashboard\/messages\//);
    assert.doesNotMatch(sent[0].text, /Первый ответ мастера/);

    // Telegram creates the same message event with a different notification label.
    // The email channel must depend on the event type, not on the display text.
    f.store.notify("demo-customer", "Новое сообщение в Blizu", "/dashboard/messages/" + id);
    await settle();
    assert.equal(sent.length, 2);
    assert.match(sent[1].text, /Последний ответ мастера/);

    await buyer.patch("/api/notification-preferences")
      .send({ emailMessages: false }).expect(200);
    await author.post(`/api/conversations/${id}/messages`)
      .send({ text: "Уведомления отключены" }).expect(201);
    await settle();
    assert.equal(sent.length, 2);

    await buyer.patch("/api/notification-preferences")
      .send({ emailMessages: true }).expect(200);
    f.store.run("UPDATE users SET verified=0 WHERE id='demo-customer'");
    await author.post(`/api/conversations/${id}/messages`)
      .send({ text: "Неподтверждённый адрес" }).expect(201);
    await settle();
    assert.equal(sent.length, 2);
  } finally {
    detach();
    f.cleanup();
  }
});
