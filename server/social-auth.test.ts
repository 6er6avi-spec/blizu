import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, sign } from "node:crypto";
import { verifyGoogleIdToken, verifyTelegramLoginData } from "./social-auth.js";

test("Telegram login verifies the official HMAC and rejects stale payloads", () => {
  const botToken = "123456:bot-test-token";
  const now = 1_800_000_000_000;
  const data: Record<string, string> = {
    id: "123456789",
    first_name: "Ada",
    last_name: "Lovelace",
    username: "ada_lovelace",
    auth_date: String(Math.floor(now / 1000)),
  };
  const checkString = Object.entries(data)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => key + "=" + value)
    .join("\n");
  const secret = createHash("sha256").update(botToken).digest();
  const hash = createHmac("sha256", secret).update(checkString).digest("hex");
  const identity = verifyTelegramLoginData({ ...data, state: "csrf-state", hash }, botToken, now);
  assert.deepEqual(identity, {
    id: "123456789",
    name: "Ada Lovelace",
    username: "ada_lovelace",
  });
  assert.throws(
    () => verifyTelegramLoginData({ ...data, hash: "0".repeat(64) }, botToken, now),
    /signature/i,
  );
  assert.throws(
    () => verifyTelegramLoginData({ ...data, auth_date: "1", hash }, botToken, now),
    /invalid/i,
  );
});

test("Google ID token checks signature, audience, nonce and verified email", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" });
  const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "test-key" })).toString("base64url");
  const claims = Buffer.from(JSON.stringify({
    iss: "https://accounts.google.com",
    aud: "google-client-id",
    exp: Math.floor(Date.now() / 1000) + 300,
    iat: Math.floor(Date.now() / 1000),
    nonce: "expected-nonce",
    sub: "google-subject",
    email: "person@example.com",
    email_verified: true,
    name: "Example Person",
  })).toString("base64url");
  const input = header + "." + claims;
  const signature = sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url");
  const token = input + "." + signature;
  const fetcher: typeof fetch = async () => new Response(
    JSON.stringify({ keys: [{ ...jwk, kid: "test-key", alg: "RS256", use: "sig" }] }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
  const identity = await verifyGoogleIdToken(token, "google-client-id", "expected-nonce", fetcher);
  assert.deepEqual(identity, {
    sub: "google-subject",
    email: "person@example.com",
    name: "Example Person",
  });
  await assert.rejects(
    verifyGoogleIdToken(token, "google-client-id", "wrong-nonce", fetcher),
    /verification failed/i,
  );
  await assert.rejects(
    verifyGoogleIdToken(token, "another-client-id", "expected-nonce", fetcher),
    /verification failed/i,
  );
});
