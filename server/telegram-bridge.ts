import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Express, NextFunction, Response } from "express";
import type { AuthRequest } from "./app.js";
import type { Store } from "./db.js";
import { now } from "./db.js";
import { HttpError } from "./errors.js";
import {
  parseTelegramPrivateTextUpdate,
  parseTelegramStartToken,
  verifyTelegramWebhookSecret,
} from "./telegram-messenger.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export function registerTelegramBridge(
  app: Express,
  store: Store,
  requireUser: (req: AuthRequest, res: Response, next: NextFunction) => void,
  options: { botToken: string; botUsername: string; webhookSecret: string },
) {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS telegram_chat_links (
      userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      chatId TEXT NOT NULL UNIQUE,
      telegramUserId TEXT NOT NULL,
      username TEXT NOT NULL DEFAULT '',
      linkedAt TEXT NOT NULL,
      consentAt TEXT NOT NULL,
      revokedAt TEXT
    );
    CREATE TABLE IF NOT EXISTS telegram_link_tokens (
      tokenHash TEXT PRIMARY KEY,
      userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expiresAt TEXT NOT NULL,
      consumedAt TEXT,
      createdAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS telegram_link_tokens_expiry ON telegram_link_tokens(expiresAt);
    CREATE TABLE IF NOT EXISTS telegram_message_routes (
      chatId TEXT NOT NULL,
      telegramMessageId INTEGER NOT NULL,
      conversationId TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      createdAt TEXT NOT NULL,
      PRIMARY KEY(chatId,telegramMessageId)
    );
    CREATE TABLE IF NOT EXISTS telegram_webhook_updates (
      updateId INTEGER PRIMARY KEY,
      receivedAt TEXT NOT NULL
    );
  `);

  app.get("/api/messaging/telegram/status", requireUser, (req: AuthRequest, res) => {
    const link = store.get<{ username: string; linkedAt: string }>(
      "SELECT username,linkedAt FROM telegram_chat_links WHERE userId=? AND revokedAt IS NULL",
      req.user!.id,
    );
    res.json({ connected: !!link, username: link?.username || null, linkedAt: link?.linkedAt || null });
  });

  app.post("/api/messaging/telegram/link", requireUser, (req: AuthRequest, res) => {
    if (!options.botToken || !options.botUsername)
      throw new HttpError(503, "Подключение Telegram временно недоступно.");
    const token = randomBytes(32).toString("base64url");
    const at = now();
    store.transaction(() => {
      store.run("DELETE FROM telegram_link_tokens WHERE expiresAt<=? OR consumedAt IS NOT NULL", at);
      store.run("DELETE FROM telegram_link_tokens WHERE userId=?", req.user!.id);
      store.run(
        "INSERT INTO telegram_link_tokens (tokenHash,userId,expiresAt,createdAt) VALUES (?,?,?,?)",
        hash(token), req.user!.id, new Date(Date.now() + 10 * 60_000).toISOString(), at,
      );
    });
    res.json({ url: `https://t.me/${options.botUsername}?start=${token}`, expiresInSeconds: 600 });
  });

  app.delete("/api/messaging/telegram/link", requireUser, (req: AuthRequest, res) => {
    store.transaction(() => {
      store.run("DELETE FROM telegram_chat_links WHERE userId=?", req.user!.id);
      store.run("DELETE FROM telegram_link_tokens WHERE userId=?", req.user!.id);
    });
    res.json({ ok: true, connected: false });
  });

  app.post("/api/webhooks/telegram", (req, res) => {
    if (!verifyTelegramWebhookSecret(req.get("x-telegram-bot-api-secret-token"), options.webhookSecret)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const update = parseTelegramPrivateTextUpdate(req.body);
    if (!update) { res.sendStatus(200); return; }
    const startToken = parseTelegramStartToken(update.text);
    if (update.chatId !== update.fromId || (!startToken && update.replyToMessageId === null)) { res.sendStatus(200); return; }
    let linkedUserId: string | null = null;
    let replyConversationId: string | null = null;
    try {
      store.transaction(() => {
        store.run("DELETE FROM telegram_webhook_updates WHERE receivedAt<?", new Date(Date.now() - 30 * 24 * 60 * 60_000).toISOString());
        const inserted = store.run(
          "INSERT OR IGNORE INTO telegram_webhook_updates (updateId,receivedAt) VALUES (?,?)",
          update.updateId, now(),
        );
        if (!inserted.changes) return;
        if (!startToken) {
          const route = store.get<{ userId: string; conversationId: string; customerId: string; providerId: string }>(
            "SELECT l.userId,r.conversationId,c.customerId,c.providerId FROM telegram_chat_links l JOIN telegram_message_routes r ON r.chatId=l.chatId AND r.telegramMessageId=? JOIN conversations c ON c.id=r.conversationId JOIN conversation_participants p ON p.conversationId=c.id AND p.userId=l.userId WHERE l.chatId=? AND l.revokedAt IS NULL",
            update.replyToMessageId, update.chatId,
          );
          if (!route) return;
          const at = now();
          store.run("INSERT OR IGNORE INTO conversation_messages (id,conversationId,authorId,text,createdAt,sourceType,sourceId) VALUES (?,?,?,?,?,'internal',?)",
            randomUUID(), route.conversationId, route.userId, update.text, at, "telegram-update:" + update.updateId);
          store.run("UPDATE conversations SET updatedAt=? WHERE id=?", at, route.conversationId);
          const recipient = route.customerId === route.userId ? route.providerId : route.customerId;
          store.notify(recipient, "Новое сообщение в Blizu", "/dashboard/messages/" + route.conversationId);
          linkedUserId = recipient;
          replyConversationId = route.conversationId;
          return;
        }
        const pending = store.get<{ userId: string }>(
          "SELECT userId FROM telegram_link_tokens WHERE tokenHash=? AND consumedAt IS NULL AND expiresAt>?",
          hash(startToken), now(),
        );
        if (!pending) return;
        const current = store.get<{ userId: string }>(
          "SELECT userId FROM telegram_chat_links WHERE chatId=? AND revokedAt IS NULL",
          update.chatId,
        );
        if (current && current.userId !== pending.userId) return;
        const at = now();
        store.run("UPDATE telegram_link_tokens SET consumedAt=? WHERE tokenHash=? AND consumedAt IS NULL", at, hash(startToken));
        store.run(
          `INSERT INTO telegram_chat_links (userId,chatId,telegramUserId,username,linkedAt,consentAt,revokedAt)
           VALUES (?,?,?,?,?,?,NULL)
           ON CONFLICT(userId) DO UPDATE SET chatId=excluded.chatId,telegramUserId=excluded.telegramUserId,
             username=excluded.username,linkedAt=excluded.linkedAt,consentAt=excluded.consentAt,revokedAt=NULL`,
          pending.userId, update.chatId, update.fromId,
          typeof (req.body as any)?.message?.from?.username === "string" ? (req.body as any).message.from.username.slice(0,64) : "",
          at, at,
        );
        linkedUserId = pending.userId;
      });
    } catch {
      res.sendStatus(200);
      return;
    }
    if (linkedUserId && replyConversationId && options.botToken) {
      void sendTelegramConversationMessage(store, options.botToken, linkedUserId, replyConversationId, update.text);
    }
    if (linkedUserId && !replyConversationId && options.botToken) {
      void fetch(`https://api.telegram.org/bot${options.botToken}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: update.chatId, text: "Telegram подключён к Blizu. Теперь вы можете получать уведомления о сообщениях." }),
        signal: AbortSignal.timeout(5000),
      }).catch(() => undefined);
    }
    res.sendStatus(200);
  });
}


export async function sendTelegramConversationMessage(
  store: Store,
  botToken: string,
  recipientUserId: string,
  conversationId: string,
  messageText: string,
) {
  if (!botToken || !conversationId) return;
  const link = store.get<{ chatId: string }>(
    "SELECT chatId FROM telegram_chat_links WHERE userId=? AND revokedAt IS NULL",
    recipientUserId,
  );
  if (!link) return;
  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: link.chatId,
        text: `Новое сообщение в Blizu:\n${messageText}\n\nОтветьте на это сообщение, чтобы продолжить диалог.`,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return;
    const payload = await response.json() as { ok?: boolean; result?: { message_id?: number } };
    const messageId = payload.result?.message_id;
    if (payload.ok && Number.isSafeInteger(messageId)) {
      store.run(
        "INSERT OR IGNORE INTO telegram_message_routes (chatId,telegramMessageId,conversationId,createdAt) VALUES (?,?,?,?)",
        link.chatId, messageId!, conversationId, now(),
      );
    }
  } catch {
    // Telegram delivery is best-effort; the Blizu message remains saved.
  }
}
