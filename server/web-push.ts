import {
  createCipheriv,
  createECDH,
  createHmac,
  createPrivateKey,
  createSign,
  randomBytes,
} from "node:crypto";
import type { Store } from "./db.js";
import { conversationOf, isMessageNotification, type LogInput } from "./logs.js";

type PushConfig = { publicKey: string; privateKey: string; subject: string };
type SubscriptionRow = { id: string; endpoint: string; p256dh: string; auth: string };

const decode = (value: string) => Buffer.from(value, "base64url");
const encode = (value: Buffer | string) => Buffer.from(value).toString("base64url");
const hmac = (key: Buffer, value: Buffer) => createHmac("sha256", key).update(value).digest();
const extract = (salt: Buffer, ikm: Buffer) => hmac(salt, ikm);
function expand(prk: Buffer, info: Buffer, length: number) {
  let previous = Buffer.alloc(0);
  let output = Buffer.alloc(0);
  for (let counter = 1; output.length < length; counter++) {
    previous = hmac(prk, Buffer.concat([previous, info, Buffer.from([counter])]));
    output = Buffer.concat([output, previous]);
  }
  return output.subarray(0, length);
}
const label = (value: string) => Buffer.concat([Buffer.from(value, "utf8"), Buffer.from([0])]);

function vapidToken(endpoint: string, config: PushConfig) {
  const url = new URL(endpoint);
  const header = encode(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = encode(JSON.stringify({
    aud: url.origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: config.subject,
  }));
  const input = `${header}.${claims}`;
  const publicBytes = decode(config.publicKey);
  const privateKey = createPrivateKey({
    key: {
      kty: "EC", crv: "P-256",
      x: encode(publicBytes.subarray(1, 33)),
      y: encode(publicBytes.subarray(33, 65)),
      d: config.privateKey,
    },
    format: "jwk",
  });
  const signer = createSign("SHA256");
  signer.update(input);
  signer.end();
  const signature = signer.sign({ key: privateKey, dsaEncoding: "ieee-p1363" });
  return `${input}.${encode(signature)}`;
}

function encryptPayload(subscription: SubscriptionRow, config: PushConfig, payload: Buffer) {
  const clientPublicKey = decode(subscription.p256dh);
  const authSecret = decode(subscription.auth);
  if (clientPublicKey.length !== 65 || authSecret.length < 16)
    throw new Error("Invalid Web Push subscription keys.");

  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const serverPublicKey = ecdh.getPublicKey();
  const sharedSecret = ecdh.computeSecret(clientPublicKey);
  const authPrk = extract(authSecret, sharedSecret);
  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info", "utf8"), Buffer.from([0]),
    clientPublicKey, serverPublicKey,
  ]);
  const inputKeyMaterial = expand(authPrk, keyInfo, 32);
  const salt = randomBytes(16);
  const contentPrk = extract(salt, inputKeyMaterial);
  const cek = expand(contentPrk, label("Content-Encoding: aes128gcm"), 16);
  const nonce = expand(contentPrk, label("Content-Encoding: nonce"), 12);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const encrypted = Buffer.concat([
    cipher.update(Buffer.concat([payload, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(4096);
  return Buffer.concat([
    salt, recordSize, Buffer.from([serverPublicKey.length]),
    serverPublicKey, encrypted,
  ]);
}

type About = Pick<LogInput, "userId" | "conversationId">;
async function sendOne(store: Store, subscription: SubscriptionRow, config: PushConfig, payload: Buffer, about: About) {
  store.log({ ...about, action: "push.request", result: "started" });
  const startedAt = performance.now();
  try {
    const body = encryptPayload(subscription, config, payload);
    const response = await fetch(subscription.endpoint, {
      method: "POST",
      headers: {
        Authorization: `vapid t=${vapidToken(subscription.endpoint, config)}, k=${config.publicKey}`,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "60",
        Urgency: "high",
      },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    const gone = response.status === 404 || response.status === 410;
    store.log({
      ...about, action: "push.response", result: response.ok ? "ok" : "failed", durationMs: performance.now() - startedAt,
      reason: gone ? "Подписка браузера больше не действует и удалена" : "", details: { status: response.status },
    });
    if (gone) {
      store.run("DELETE FROM push_subscriptions WHERE id=?", subscription.id);
    }
  } catch (error) {
    store.logError(error, { ...about, action: "push.response", durationMs: performance.now() - startedAt });
  }
}

export function attachWebPushNotifications(store: Store, config: PushConfig) {
  if (!config.publicKey || !config.privateKey) {
    console.log("Web Push is disabled: VAPID keys are not configured.");
    return store.subscribeNotifications((userId, text, href) => {
      if (isMessageNotification(text) || text.startsWith("PM-104:"))
        store.log({ action: "push.skip", result: "skipped", userId, conversationId: conversationOf(href), reason: "Push не настроен на сервере" });
    });
  }
  const publicBytes = decode(config.publicKey);
  const privateBytes = decode(config.privateKey);
  if (publicBytes.length !== 65 || publicBytes[0] !== 4 || privateBytes.length !== 32)
    throw new Error("VAPID keys are invalid. Generate a P-256 key pair with scripts/generate-vapid-keys.mjs.");
  const unsubscribe = store.subscribeNotifications((userId, text, href, notificationId) => {
    if (!isMessageNotification(text) && !text.startsWith("PM-104:")) return;
    const about = { userId, conversationId: conversationOf(href) };
    const skip = (reason: string) => store.log({ ...about, action: "push.skip", result: "skipped", reason });
    if (!text.startsWith("Новое сообщение:")) return skip("Для сообщений, написанных через бота, push не отправляется");
    const subscriptions = store.all<SubscriptionRow>(
      "SELECT id,endpoint,p256dh,auth FROM push_subscriptions WHERE userId=?",
      userId,
    );
    if (!subscriptions.length) return skip("Пользователь не включил push-уведомления");
    const safeHref = href.startsWith("/") && !href.startsWith("//") ? href : "/";
    const payload = Buffer.from(JSON.stringify({
      title: "Новое сообщение в Blizu",
      body: text.slice(0, 180),
      url: safeHref,
      tag: `blizu-${notificationId}`,
    }));
    for (const subscription of subscriptions)
      void sendOne(store, subscription, config, payload, about);
  });
  return unsubscribe;
}
