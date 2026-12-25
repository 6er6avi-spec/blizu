import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app.js";
import { Store } from "./db.js";

function fixture(sendEmail?: (to: string, subject: string, text: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "blizu-messenger-interest-"));
  const store = new Store(":memory:");
  const { app } = createApp({
    store,
    demo: true,
    dataDir: dir,
    origin: "https://blizu.test",
    sendMessengerInterestEmail: sendEmail,
    messengerInterestEmail: "cap7goo@gmail.com",
  });
  return { app, store, cleanup: () => { store.close(); rmSync(dir, { recursive: true, force: true }); } };
}

async function registeredAgent(app: ReturnType<typeof createApp>["app"], store: Store) {
  const agent = request.agent(app);
  await agent.post("/api/auth/demo").send({ role: "customer" }).expect(200);
  store.run("UPDATE users SET contact=? WHERE id=?", "+38267123456", "demo-customer");
  return agent;
}

test("anonymous login-page request requires name, contact and explicit consent, then emails admin", async () => {
  const sent: { to: string; subject: string; text: string }[] = [];
  const f = fixture(async (to, subject, text) => { sent.push({ to, subject, text }); });
  try {
    const endpoint = request(f.app).post("/api/messaging/interest/visitor");
    await endpoint.send({ channel: "whatsapp", name: "Иван", contact: "@ivan", consent: false }).expect(400);
    await request(f.app).post("/api/messaging/interest/visitor")
      .send({ channel: "whatsapp", name: "Иван", consent: true }).expect(400);
    await request(f.app).post("/api/messaging/interest/visitor")
      .send({ channel: "whatsapp", name: "Иван", contact: "@ivan", consent: true }).expect(400);
    await request(f.app).post("/api/messaging/interest/visitor")
      .send({ channel: "whatsapp", name: "Иван", contact: "@ivan", message: "Хочу подключить WhatsApp", consent: true }).expect(201);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "cap7goo@gmail.com");
    assert.match(sent[0].subject, /WhatsApp/);
    assert.match(sent[0].text, /Имя: Иван/);
    assert.match(sent[0].text, /Контакт для связи: @ivan/);
    assert.match(sent[0].text, /Сообщение: Хочу подключить WhatsApp/);
    assert.match(sent[0].text, /дал согласие/i);
    const saved = f.store.get<{visitorName:string;visitorContact:string;visitorMessage:string;consentAt:string;notifiedAt:string|null}>(
      "SELECT visitorName,visitorContact,visitorMessage,consentAt,notifiedAt FROM messenger_interest_visitors WHERE channel='whatsapp'"
    );
    assert.equal(saved?.visitorName, "Иван");
    assert.equal(saved?.visitorContact, "@ivan");
    assert.equal(saved?.visitorMessage, "Хочу подключить WhatsApp");
    assert.ok(saved?.consentAt);
    assert.ok(saved?.notifiedAt);
  } finally {
    f.cleanup();
  }
});

test("login-page messenger button rejects invalid channels and retains the existing consent flow", async () => {
  const f = fixture(async () => {});
  try {
    await request(f.app).post("/api/messaging/interest/visitor")
      .send({ channel: "telegram" }).expect(400);
    assert.equal(
      f.store.get<{ count: number }>("SELECT COUNT(*) count FROM messenger_interest_visitors")?.count,
      0,
    );
  } finally {
    f.cleanup();
  }
});

test("messenger interest requires consent and emails the account contact to the administrator", async () => {
  const sent: { to: string; subject: string; text: string }[] = [];
  const f = fixture(async (to, subject, text) => { sent.push({ to, subject, text }); });
  try {
    const agent = await registeredAgent(f.app, f.store);
    await agent.post("/api/messaging/interest").send({ channel: "viber", consent: false }).expect(400);
    const response = await agent.post("/api/messaging/interest")
      .send({ channel: "viber", message: "Прошу подключить Viber", consent: true }).expect(201);
    assert.equal(response.body.ok, true);
    assert.equal(response.body.notificationSent, true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "cap7goo@gmail.com");
    assert.match(sent[0].subject, /Viber/);
    assert.match(sent[0].text, /\+38267123456/);
    assert.match(sent[0].text, /Сообщение: Прошу подключить Viber/);
    assert.match(sent[0].text, /согласие/i);
    assert.equal(
      f.store.get<{ count: number }>("SELECT COUNT(*) count FROM messenger_interest_requests WHERE channel='viber'")?.count,
      1,
    );
    const duplicate = await agent.post("/api/messaging/interest")
      .send({ channel: "viber", message: "Прошу подключить Viber", consent: true }).expect(200);
    assert.equal(duplicate.body.duplicate, true);
    assert.equal(sent.length, 1);
  } finally {
    f.cleanup();
  }
});

test("messenger interest is retained when administrator email delivery fails", async () => {
  const f = fixture(async () => { throw new Error("mail unavailable"); });
  try {
    const agent = await registeredAgent(f.app, f.store);
    const response = await agent.post("/api/messaging/interest")
      .send({ channel: "whatsapp", message: "Прошу подключить WhatsApp", consent: true }).expect(201);
    assert.equal(response.body.ok, true);
    assert.equal(response.body.notificationSent, false);
    assert.equal(
      f.store.get<{ count: number }>("SELECT COUNT(*) count FROM messenger_interest_requests WHERE channel='whatsapp'")?.count,
      1,
    );
    assert.equal(
      f.store.get<{ notifiedAt: string | null }>("SELECT notifiedAt FROM messenger_interest_requests WHERE channel='whatsapp'")?.notifiedAt,
      null,
    );
  } finally {
    f.cleanup();
  }
});


test("generic auth provider interest accepts only placeholder providers and emails the administrator", async () => {
  const sent: { to: string; subject: string; text: string }[] = [];
  const f = fixture(async (to, subject, text) => { sent.push({ to, subject, text }); });
  try {
    await request(f.app).post("/api/auth/provider-interest")
      .send({ provider: "google", name: "Иван", contact: "@ivan", consent: true }).expect(400);
    await request(f.app).post("/api/auth/provider-interest")
      .send({ provider: "apple", name: "Иван", contact: "@ivan", consent: false }).expect(400);
    await request(f.app).post("/api/auth/provider-interest")
      .send({ provider: "apple", name: "Иван", contact: "@ivan", message: "Нужен вход Apple ID", consent: true }).expect(201);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "cap7goo@gmail.com");
    assert.match(sent[0].subject, /Apple ID/);
    assert.match(sent[0].text, /Имя: Иван/);
    assert.match(sent[0].text, /Контакт: @ivan/);
    assert.match(sent[0].text, /Нужен вход Apple ID/);
    assert.match(sent[0].text, /дал согласие/i);
    assert.equal(
      f.store.get<{ count: number }>("SELECT COUNT(*) count FROM auth_provider_interest_requests WHERE provider='apple'")?.count,
      1,
    );
  } finally {
    f.cleanup();
  }
});

test("signed-in auth provider interest uses account contact and deduplicates requests", async () => {
  const sent: { to: string; subject: string; text: string }[] = [];
  const f = fixture(async (to, subject, text) => { sent.push({ to, subject, text }); });
  try {
    const agent = await registeredAgent(f.app, f.store);
    const response = await agent.post("/api/auth/provider-interest")
      .send({ provider: "whatsapp", message: "Хочу вход через WhatsApp", consent: true }).expect(201);
    assert.equal(response.body.ok, true);
    assert.equal(response.body.notificationSent, true);
    assert.equal(sent.length, 1);
    assert.match(sent[0].subject, /WhatsApp/);
    assert.match(sent[0].text, /Имя: Анастасия/);
    assert.match(sent[0].text, /\+38267123456/);
    const duplicate = await agent.post("/api/auth/provider-interest")
      .send({ provider: "whatsapp", consent: true }).expect(200);
    assert.equal(duplicate.body.duplicate, true);
    assert.equal(sent.length, 1);
  } finally {
    f.cleanup();
  }
});
