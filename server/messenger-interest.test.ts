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
    dataDir: dir,
    origin: "https://blizu.test",
    sendMessengerInterestEmail: sendEmail,
    messengerInterestEmail: "cap7goo@gmail.com",
  });
  return { app, store, cleanup: () => { store.close(); rmSync(dir, { recursive: true, force: true }); } };
}

async function registeredAgent(app: ReturnType<typeof createApp>["app"]) {
  const agent = request.agent(app);
  await agent.post("/api/auth/register").send({
    name: "Test Member",
    email: "member@example.com",
    password: "a-long-test-password-2026",
    city: "Бар",
    role: "customer",
    contact: "+38267123456",
  }).expect(201);
  return agent;
}

test("messenger interest requires consent and emails the account contact to the administrator", async () => {
  const sent: { to: string; subject: string; text: string }[] = [];
  const f = fixture(async (to, subject, text) => { sent.push({ to, subject, text }); });
  try {
    const agent = await registeredAgent(f.app);
    await agent.post("/api/messaging/interest").send({ channel: "viber", consent: false }).expect(400);
    const response = await agent.post("/api/messaging/interest")
      .send({ channel: "viber", consent: true }).expect(201);
    assert.equal(response.body.ok, true);
    assert.equal(response.body.notificationSent, true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "cap7goo@gmail.com");
    assert.match(sent[0].subject, /Viber/);
    assert.match(sent[0].text, /\+38267123456/);
    assert.match(sent[0].text, /согласие/i);
    assert.equal(
      f.store.get<{ count: number }>("SELECT COUNT(*) count FROM messenger_interest_requests WHERE channel='viber'")?.count,
      1,
    );
    const duplicate = await agent.post("/api/messaging/interest")
      .send({ channel: "viber", consent: true }).expect(200);
    assert.equal(duplicate.body.duplicate, true);
    assert.equal(sent.length, 1);
  } finally {
    f.cleanup();
  }
});

test("messenger interest is retained when administrator email delivery fails", async () => {
  const f = fixture(async () => { throw new Error("mail unavailable"); });
  try {
    const agent = await registeredAgent(f.app);
    const response = await agent.post("/api/messaging/interest")
      .send({ channel: "whatsapp", consent: true }).expect(201);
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
