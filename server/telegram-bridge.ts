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
import {
  confirmTelegramLogin,
  createTelegramLoginTable,
  isTelegramLoginStart,
  telegramLoginMessage,
} from "./telegram-app-login.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

async function sendTelegramText(botToken: string, chatId: string, text: string) {
  if (!botToken) return;
  try {
    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Telegram delivery is best-effort; the Blizu conversation remains authoritative.
  }
}

const refusalReason = (response: globalThis.Response): Promise<string> =>
  response.json().then((body: { description?: string }) => body.description ?? "", () => "");

// The user blocked the bot or never allowed it to write.
const botMayNotWrite = (status: number, reason: string) =>
  status === 403 || (status === 400 && /chat not found/i.test(reason));

async function sendTelegramLogin(botToken: string, message: ReturnType<typeof telegramLoginMessage>) {
  if (!botToken) return;
  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) console.warn("Telegram refused the login message", { status: response.status });
  } catch (error) {
    console.error("Telegram login message failed", { reason: error instanceof Error ? error.name : "unknown" });
  }
}

export function registerTelegramBridge(
  app: Express,
  store: Store,
  requireUser: (req: AuthRequest, res: Response, next: NextFunction) => void,
  options: { botToken: string; botUsername: string; webhookSecret: string; appOrigin: string },
) {
  createTelegramLoginTable(store);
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
    CREATE TABLE IF NOT EXISTS telegram_outbound_deliveries (
      messageId TEXT PRIMARY KEY,
      chatId TEXT NOT NULL,
      conversationId TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK(status IN ('sending','sent','failed','unknown')),
      telegramMessageId INTEGER,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS telegram_webhook_updates (
      updateId INTEGER PRIMARY KEY,
      receivedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS telegram_conversation_choices (
      chatId TEXT NOT NULL,
      choiceNumber INTEGER NOT NULL,
      conversationId TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      expiresAt TEXT NOT NULL,
      PRIMARY KEY(chatId,choiceNumber)
    );
    CREATE TABLE IF NOT EXISTS telegram_autolink_optouts (
      userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      createdAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS telegram_active_conversations (
      chatId TEXT PRIMARY KEY,
      userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      conversationId TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      selectedAt TEXT NOT NULL
    );
  `);

  // Empty for chats connected before the bot greeted people; they get one greeting later.
  if (!store.all<{ name: string }>("PRAGMA table_info(telegram_chat_links)").some((column) => column.name === "greetedAt"))
    store.db.exec("ALTER TABLE telegram_chat_links ADD COLUMN greetedAt TEXT");

  app.get("/api/messaging/telegram/status", requireUser, (req: AuthRequest, res) => {
    const link = store.get<{ username: string; linkedAt: string }>(
      "SELECT username,linkedAt FROM telegram_chat_links WHERE userId=? AND revokedAt IS NULL",
      req.user!.id,
    );
    res.json({
      connected: !!link, username: link?.username || null, linkedAt: link?.linkedAt || null,
      botUrl: options.botToken && options.botUsername ? `https://t.me/${options.botUsername}` : null,
    });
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
      store.run("DELETE FROM telegram_conversation_choices WHERE chatId IN (SELECT chatId FROM telegram_chat_links WHERE userId=?)", req.user!.id);
      store.run("DELETE FROM telegram_active_conversations WHERE userId=?", req.user!.id);
      store.run("DELETE FROM telegram_chat_links WHERE userId=?", req.user!.id);
      store.run("DELETE FROM telegram_link_tokens WHERE userId=?", req.user!.id);
      store.run("INSERT OR IGNORE INTO telegram_autolink_optouts (userId,createdAt) VALUES (?,?)", req.user!.id, now());
    });
    res.json({ ok: true, connected: false });
  });

  app.post("/api/webhooks/telegram", (req, res) => {
    if (!verifyTelegramWebhookSecret(req.get("x-telegram-bot-api-secret-token"), options.webhookSecret)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const update = parseTelegramPrivateTextUpdate(req.body);
    if (!update || update.chatId !== update.fromId) { res.sendStatus(200); return; }

    const startToken = parseTelegramStartToken(update.text);
    let linkedUserId: string | null = null;
    let replyConversationId: string | null = null;
    let botReply: string | null = null;
    let loginMessage: ReturnType<typeof telegramLoginMessage> | null = null;
    try {
      store.transaction(() => {
        store.run("DELETE FROM telegram_webhook_updates WHERE receivedAt<?", new Date(Date.now() - 30 * 24 * 60 * 60_000).toISOString());
        const inserted = store.run(
          "INSERT OR IGNORE INTO telegram_webhook_updates (updateId,receivedAt) VALUES (?,?)",
          update.updateId, now(),
        );
        if (!inserted.changes) return;

        const link = store.get<{ userId: string }>(
          "SELECT userId FROM telegram_chat_links WHERE chatId=? AND revokedAt IS NULL",
          update.chatId,
        );

        if (startToken && isTelegramLoginStart(startToken)) {
          const from = (req.body as any).message.from as Record<string, unknown>;
          const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
          const confirmed = confirmTelegramLogin(store, startToken, {
            id: update.fromId,
            name: [text(from.first_name), text(from.last_name)].filter(Boolean).join(" ").slice(0, 80),
            username: text(from.username).slice(0, 64),
          });
          if (confirmed) loginMessage = telegramLoginMessage(options.appOrigin, update.chatId, confirmed);
          else botReply = "Эта ссылка для входа уже использована или устарела. Вернитесь на сайт Blizu и начните вход заново.";
          return;
        }

        if (startToken) {
          const pending = store.get<{ userId: string }>(
            "SELECT userId FROM telegram_link_tokens WHERE tokenHash=? AND consumedAt IS NULL AND expiresAt>?",
            hash(startToken), now(),
          );
          if (!pending) return;
          if (link && link.userId !== pending.userId) return;
          const at = now();
          store.run("UPDATE telegram_link_tokens SET consumedAt=? WHERE tokenHash=? AND consumedAt IS NULL", at, hash(startToken));
          store.run(
            `INSERT INTO telegram_chat_links (userId,chatId,telegramUserId,username,linkedAt,consentAt,revokedAt,greetedAt)
             VALUES (?,?,?,?,?,?,NULL,?)
             ON CONFLICT(userId) DO UPDATE SET chatId=excluded.chatId,telegramUserId=excluded.telegramUserId,
               username=excluded.username,linkedAt=excluded.linkedAt,consentAt=excluded.consentAt,revokedAt=NULL,greetedAt=excluded.greetedAt`,
            pending.userId, update.chatId, update.fromId,
            typeof (req.body as any)?.message?.from?.username === "string" ? (req.body as any).message.from.username.slice(0,64) : "",
            at, at, at,
          );
          store.run("DELETE FROM telegram_autolink_optouts WHERE userId=?", pending.userId);
          linkedUserId = pending.userId;
          botReply = "Telegram подключён к Blizu.\n\nЧтобы выбрать переписку, отправьте /chats.";
          return;
        }
        if (!link) return;
        linkedUserId = link.userId;

        if (/^\/chats(?:@\w+)?$/i.test(update.text)) {
          const chats = store.all<{ id: string; title: string; participantName: string }>(
            `SELECT c.id,COALESCE(l.title,r.title,o.title,'Переписка') title,
              CASE WHEN c.customerId=? THEN p.name ELSE b.name END participantName
             FROM conversations c
             JOIN conversation_participants cp ON cp.conversationId=c.id AND cp.userId=?
             JOIN users b ON b.id=c.customerId JOIN users p ON p.id=c.providerId
             LEFT JOIN listings l ON c.kind='listing' AND l.id=c.contextId
             LEFT JOIN requests r ON c.kind='request' AND r.id=c.contextId
             LEFT JOIN orders o ON c.kind='order' AND o.id=c.contextId
             ORDER BY c.updatedAt DESC,c.id DESC LIMIT 10`,
            link.userId, link.userId,
          );
          store.run("DELETE FROM telegram_conversation_choices WHERE chatId=?", update.chatId);
          if (!chats.length) {
            botReply = "Пока нет доступных переписок в Blizu.";
            return;
          }
          const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
          chats.forEach((chat, index) => store.run(
            "INSERT INTO telegram_conversation_choices (chatId,choiceNumber,conversationId,expiresAt) VALUES (?,?,?,?)",
            update.chatId, index + 1, chat.id, expiresAt,
          ));
          botReply = "Выберите переписку командой /use номер:\n\n" +
            chats.map((chat, index) => `${index + 1}. ${chat.title} — ${chat.participantName}`).join("\n") +
            "\n\nСписок действует 15 минут. Отправьте /use 1, /use 2 и т. д.";
          return;
        }

        const useMatch = /^\/use(?:@\w+)?\s+([1-9]\d?)$/i.exec(update.text);
        if (useMatch) {
          const choice = store.get<{ conversationId: string }>(
            "SELECT conversationId FROM telegram_conversation_choices WHERE chatId=? AND choiceNumber=? AND expiresAt>?",
            update.chatId, Number(useMatch[1]), now(),
          );
          if (!choice) {
            botReply = "Выбор не найден или список устарел. Отправьте /chats, чтобы обновить список.";
            return;
          }
          store.run(
            `INSERT INTO telegram_active_conversations (chatId,userId,conversationId,selectedAt)
             VALUES (?,?,?,?) ON CONFLICT(chatId) DO UPDATE SET userId=excluded.userId,
               conversationId=excluded.conversationId,selectedAt=excluded.selectedAt`,
            update.chatId, link.userId, choice.conversationId, now(),
          );
          const title = store.get<{ title: string }>(
            "SELECT COALESCE(l.title,r.title,o.title,'Переписка') title FROM conversations c LEFT JOIN listings l ON c.kind='listing' AND l.id=c.contextId LEFT JOIN requests r ON c.kind='request' AND r.id=c.contextId LEFT JOIN orders o ON c.kind='order' AND o.id=c.contextId WHERE c.id=?",
            choice.conversationId,
          )?.title || "Переписка";
          botReply = `Выбрана переписка «${title}». Теперь обычные сообщения будут отправляться туда. Чтобы сменить чат, отправьте /chats. Чтобы отключить выбор, отправьте /stop.`;
          return;
        }

        if (/^\/stop(?:@\w+)?$/i.test(update.text)) {
          store.run("DELETE FROM telegram_active_conversations WHERE chatId=? AND userId=?", update.chatId, link.userId);
          botReply = "Выбор переписки отключён. Отправьте /chats, чтобы выбрать другую.";
          return;
        }

        if (update.text.startsWith("/")) {
          botReply = "Команды: /chats — список переписок, /use номер — выбрать переписку, /stop — отключить выбранную переписку.";
          return;
        }

        let conversationId: string | null = null;
        if (update.replyToMessageId !== null) {
          const route = store.get<{ conversationId: string }>(
            "SELECT r.conversationId FROM telegram_message_routes r JOIN conversations c ON c.id=r.conversationId JOIN conversation_participants p ON p.conversationId=c.id AND p.userId=? WHERE r.chatId=? AND r.telegramMessageId=?",
            link.userId, update.chatId, update.replyToMessageId,
          );
          conversationId = route?.conversationId ?? null;
        } else {
          const active = store.get<{ conversationId: string }>(
            "SELECT a.conversationId FROM telegram_active_conversations a JOIN conversation_participants p ON p.conversationId=a.conversationId AND p.userId=a.userId WHERE a.chatId=? AND a.userId=?",
            update.chatId, link.userId,
          );
          conversationId = active?.conversationId ?? null;
        }
        if (!conversationId) {
          botReply = "Не выбрана переписка. Отправьте /chats, выберите нужную командой /use номер, затем просто пишите сообщения.";
          return;
        }
        const thread = store.get<{ customerId: string; providerId: string }>(
          "SELECT customerId,providerId FROM conversations WHERE id=? AND EXISTS(SELECT 1 FROM conversation_participants WHERE conversationId=? AND userId=?)",
          conversationId, conversationId, link.userId,
        );
        if (!thread) {
          store.run("DELETE FROM telegram_active_conversations WHERE chatId=? AND userId=?", update.chatId, link.userId);
          botReply = "Эта переписка больше недоступна. Отправьте /chats и выберите другую.";
          return;
        }
        const recipient = thread.customerId === link.userId ? thread.providerId : thread.customerId;
        const at = now();
        store.run("INSERT INTO conversation_messages (id,conversationId,authorId,text,createdAt,sourceType,sourceId) VALUES (?,?,?,?,?,'internal',?)",
          randomUUID(), conversationId, link.userId, update.text, at, "telegram-update:" + update.updateId);
        store.run("UPDATE conversations SET updatedAt=? WHERE id=?", at, conversationId);
        store.notify(recipient, "Новое сообщение в Blizu", "/dashboard/messages/" + conversationId);
        replyConversationId = conversationId;
      });
    } catch {
      res.sendStatus(200);
      return;
    }

    if (loginMessage) {
      void sendTelegramLogin(options.botToken, loginMessage);
    } else if (linkedUserId && replyConversationId && options.botToken) {
      // A short acknowledgement avoids sending the same text back as a duplicate Telegram message.
      void sendTelegramText(options.botToken, update.chatId, "Сообщение отправлено в выбранную переписку Blizu.");
    } else if (botReply && options.botToken) {
      void sendTelegramText(options.botToken, update.chatId, botReply);
    }
    res.sendStatus(200);
  });
}

// Users being greeted right now, so that two logins at once do not send two greetings.
const greeting = new Set<string>();

// Telegram Login gives the user's numeric id, which is also the id of their private chat
// with the bot. After a Telegram login the bot greets the user once, so it appears in their
// chat list, and only then the chat is connected: Telegram accepts the greeting only if the
// user allowed the bot to write. A chat connected by the first version, which did not greet,
// gets its greeting here too and is disconnected if Telegram refuses it. Skipped if the user
// switched Telegram off in the profile or the chat belongs to another account. Never throws:
// the login itself does not depend on it.
export async function linkTelegramChatOnLogin(
  store: Store,
  botToken: string,
  userId: string,
  telegramUserId: string,
  username: string,
) {
  if (!botToken || !/^\d{1,20}$/.test(telegramUserId) || greeting.has(userId)) return;
  // The chat to greet, or null if there is nothing to do.
  const chatToGreet = () => {
    if (store.get("SELECT userId FROM telegram_autolink_optouts WHERE userId=?", userId)) return null;
    const link = store.get<{ chatId: string; greetedAt: string | null }>(
      "SELECT chatId,greetedAt FROM telegram_chat_links WHERE userId=? AND revokedAt IS NULL", userId,
    );
    if (link) return link.greetedAt ? null : link.chatId;
    const owner = store.get<{ userId: string }>("SELECT userId FROM telegram_chat_links WHERE chatId=?", telegramUserId);
    return !owner || owner.userId === userId ? telegramUserId : null;
  };
  greeting.add(userId);
  try {
    const chatId = chatToGreet();
    if (!chatId) return;
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: "Telegram подключён к Blizu.\n\nСюда будут приходить новые сообщения из ваших переписок. Чтобы ответить, используйте «Ответить» на сообщении. Список переписок: /chats.\n\nОтключить можно в профиле на сайте.",
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      const reason = await refusalReason(response);
      console.warn("Telegram refused the greeting, chat is not connected", { userId, status: response.status, reason });
      if (botMayNotWrite(response.status, reason))
        store.run("DELETE FROM telegram_chat_links WHERE userId=? AND chatId=? AND greetedAt IS NULL", userId, chatId);
      return;
    }
    store.transaction(() => {
      // The user may have changed the connection while Telegram was answering.
      if (chatToGreet() !== chatId) return;
      const at = now();
      store.run(
        `INSERT INTO telegram_chat_links (userId,chatId,telegramUserId,username,linkedAt,consentAt,revokedAt,greetedAt)
         VALUES (?,?,?,?,?,?,NULL,?)
         ON CONFLICT(userId) DO UPDATE SET chatId=excluded.chatId,telegramUserId=excluded.telegramUserId,
           username=COALESCE(NULLIF(excluded.username,''),username),
           linkedAt=CASE WHEN revokedAt IS NULL THEN linkedAt ELSE excluded.linkedAt END,
           consentAt=CASE WHEN revokedAt IS NULL THEN consentAt ELSE excluded.consentAt END,
           revokedAt=NULL,greetedAt=excluded.greetedAt`,
        userId, chatId, chatId, username.slice(0, 64), at, at, at,
      );
    });
  } catch (error) {
    console.error("Telegram greeting failed", {
      userId, reason: error instanceof Error ? error.name : "unknown",
    });
  } finally {
    greeting.delete(userId);
  }
}

// Called once when the server starts. People who registered through Telegram before chats were
// connected on login get the same connection without signing in again, and people connected
// before the bot started to greet get their greeting.
export async function linkEarlierTelegramUsers(store: Store, botToken: string) {
  if (!botToken) return;
  const users = store.all<{ userId: string; chatId: string }>(
    `SELECT i.userId,i.providerUserId chatId FROM auth_identities i JOIN users u ON u.id=i.userId
     WHERE i.provider='telegram' AND abs(julianday(i.createdAt)-julianday(u.createdAt))*86400<5
       AND NOT EXISTS(SELECT 1 FROM telegram_chat_links l WHERE l.userId=i.userId AND l.revokedAt IS NULL)
       AND NOT EXISTS(SELECT 1 FROM telegram_autolink_optouts o WHERE o.userId=i.userId)
     UNION
     SELECT userId,chatId FROM telegram_chat_links WHERE revokedAt IS NULL AND greetedAt IS NULL`,
  );
  for (const user of users)
    await linkTelegramChatOnLogin(store, botToken, user.userId, user.chatId, "");
}

export async function sendTelegramConversationMessage(
  store: Store,
  botToken: string,
  recipientUserId: string,
  internalMessageId: string,
  conversationId: string,
  messageText: string,
) {
  if (!botToken || !conversationId || !internalMessageId) return;
  const link = store.get<{ chatId: string }>(
    "SELECT chatId FROM telegram_chat_links WHERE userId=? AND revokedAt IS NULL",
    recipientUserId,
  );
  if (!link) return;

  // Telegram sendMessage has no idempotency-key support. Claim each internal
  // message before the network call and never send it twice, even after an
  // ambiguous timeout/crash. This is at-most-once, best-effort delivery.
  const at = now();
  const claim = store.run(
    "INSERT OR IGNORE INTO telegram_outbound_deliveries (messageId,chatId,conversationId,status,createdAt,updatedAt) VALUES (?,?,?,'sending',?,?)",
    internalMessageId, link.chatId, conversationId, at, at,
  );
  if (!claim.changes) return;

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
    if (!response.ok) {
      // The bot may not write to this user (blocked, or never allowed), so the profile must
      // say that Telegram is not connected.
      const reason = await refusalReason(response);
      console.warn("Telegram refused a message", { userId: recipientUserId, messageId: internalMessageId, status: response.status, reason });
      if (botMayNotWrite(response.status, reason))
        store.run("DELETE FROM telegram_chat_links WHERE userId=? AND chatId=?", recipientUserId, link.chatId);
      store.run("UPDATE telegram_outbound_deliveries SET status='failed',updatedAt=? WHERE messageId=? AND status='sending'", now(), internalMessageId);
      return;
    }
    const payload = await response.json() as { ok?: boolean; result?: { message_id?: number } };
    const telegramMessageId = payload.result?.message_id;
    if (payload.ok && Number.isSafeInteger(telegramMessageId)) {
      store.transaction(() => {
        store.run(
          "INSERT OR IGNORE INTO telegram_message_routes (chatId,telegramMessageId,conversationId,createdAt) VALUES (?,?,?,?)",
          link.chatId, telegramMessageId!, conversationId, now(),
        );
        store.run(
          "UPDATE telegram_outbound_deliveries SET status='sent',telegramMessageId=?,updatedAt=? WHERE messageId=? AND status='sending'",
          telegramMessageId!, now(), internalMessageId,
        );
      });
    } else {
      store.run("UPDATE telegram_outbound_deliveries SET status='failed',updatedAt=? WHERE messageId=? AND status='sending'", now(), internalMessageId);
    }
  } catch {
    // Outcome may be unknown (Telegram could have accepted before timeout).
    // Keep the claim as 'sending'; a replay must not risk a duplicate send.
    store.run("UPDATE telegram_outbound_deliveries SET status='unknown',updatedAt=? WHERE messageId=? AND status='sending'", now(), internalMessageId);
  }
}
