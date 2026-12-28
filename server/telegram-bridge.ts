import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";
import type { Express, NextFunction, Response } from "express";
import type { AuthRequest } from "./app.js";
import type { Store } from "./db.js";
import { now } from "./db.js";
import { recordPm104ConversationMessage } from "./pm104-response-timeout.js";
import { HttpError } from "./errors.js";
import { newTraceId, withTrace, type LogInput } from "./logs.js";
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

type TelegramSend = Pick<LogInput, "userId" | "conversationId" | "messageId"> & {
  purpose: NonNullable<LogInput["details"]>["purpose"];
};
type TelegramAnswer = {
  // "unknown": no clear answer, so Telegram may have accepted the message.
  outcome: "ok" | "refused" | "unknown";
  status: number;
  reason: string;
  messageId?: number;
};

// The only place that calls sendMessage, so every request and every answer is in the log.
// Never throws. The text and the token are not logged.
async function callTelegram(
  store: Store,
  botToken: string,
  body: Record<string, unknown>,
  { purpose, ...about }: TelegramSend,
): Promise<TelegramAnswer> {
  store.log({ ...about, action: "telegram.request", result: "started", details: { purpose } });
  const startedAt = performance.now();
  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    const answer = await response.json().catch(() => null) as
      { ok?: boolean; description?: string; result?: { message_id?: number } } | null;
    const outcome = !response.ok || answer?.ok === false ? "refused" : answer ? "ok" : "unknown";
    const reason = answer?.description ?? (answer ? "" : "Telegram ответил без понятного результата");
    store.log({
      ...about, action: "telegram.response",
      result: outcome === "refused" ? "failed" : outcome,
      reason, durationMs: performance.now() - startedAt, details: { purpose, status: response.status },
    });
    return { outcome, status: response.status, reason, messageId: answer?.result?.message_id };
  } catch (error) {
    store.logError(error, {
      ...about, action: "telegram.response", result: "unknown",
      durationMs: performance.now() - startedAt, details: { purpose },
    });
    return { outcome: "unknown", status: 0, reason: "" };
  }
}

// The user blocked the bot or never allowed it to write.
const botMayNotWrite = ({ status, reason }: TelegramAnswer) =>
  status === 403 || (status === 400 && /chat not found/i.test(reason));

export function logRecipient(store: Store, recipientUserId: string, conversationId: string | null, messageId: string) {
  store.log({
    action: "message.recipient", userId: recipientUserId, conversationId, messageId,
    details: {
      telegramConnected: !!store.get("SELECT userId FROM telegram_chat_links WHERE userId=? AND revokedAt IS NULL", recipientUserId),
    },
  });
}

export function registerTelegramBridge(
  app: Express,
  store: Store,
  requireUser: (req: AuthRequest, res: Response, next: NextFunction) => void,
  options: { botToken: string; botUsername: string; webhookSecret: string; appOrigin: string; uploadDir?: string },
) {
  createTelegramLoginTable(store);
  const conversationUploadDir = resolve(options.uploadDir || process.env.DATA_DIR || ".", "conversations");
  mkdirSync(conversationUploadDir, { recursive: true });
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
    store.log({ action: "telegram.connect", result: "started", userId: req.user!.id, reason: "Выдана ссылка на бота" });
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
    store.log({ action: "telegram.disconnect", userId: req.user!.id, reason: "Пользователь отключил Telegram в профиле" });
    res.json({ ok: true, connected: false });
  });

  app.post("/api/webhooks/telegram", async (req, res) => {
    if (!verifyTelegramWebhookSecret(req.get("x-telegram-bot-api-secret-token"), options.webhookSecret)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const update = parseTelegramPrivateTextUpdate(req.body);
    if (!update || update.chatId !== update.fromId) {
      const kind = Object.keys(req.body ?? {}).find((key) => key !== "update_id");
      store.log({
        action: "message.received", result: "skipped", level: "warn",
        reason: kind === "message"
          ? "Бот принимает только текст в личном чате: фото, файлы и группы не обрабатываются"
          : "Событие Telegram, которое бот не обрабатывает",
        details: { source: "bot", kind },
      });
      res.sendStatus(200);
      return;
    }

    const startToken = parseTelegramStartToken(update.text);
    let photoPath: string | null = null;
    let photoFileName: string | null = null;
    let photoFailure: string | null = null;
    if (update.photoFileId) {
      const linked = store.get<{ userId: string }>(
        "SELECT userId FROM telegram_chat_links WHERE chatId=? AND revokedAt IS NULL", update.chatId,
      );
      if (!linked) {
        store.log({ action: "message.received", result: "skipped", reason: "Фото отправлено из неподключённого Telegram", details: { source: "bot" } });
        res.sendStatus(200);
        return;
      }
      if ((update.photoFileSize ?? 0) > 5 * 1024 * 1024) {
        photoFailure = "Фото слишком большое. Максимальный размер изображения — 5 МБ. Отправьте файл меньшего размера.";
      } else if (!options.botToken) {
        photoFailure = "Не удалось принять фото: Telegram временно недоступен. Попробуйте позже.";
      } else {
        try {
          const fileInfoResponse = await fetch(
            "https://api.telegram.org/bot" + options.botToken + "/getFile?file_id=" + encodeURIComponent(update.photoFileId),
            { signal: AbortSignal.timeout(8000) },
          );
          const fileInfo = await fileInfoResponse.json().catch(() => null) as
            { ok?: boolean; result?: { file_path?: string; file_size?: number } } | null;
          const filePath = fileInfo?.result?.file_path;
          if (!fileInfoResponse.ok || !fileInfo?.ok || typeof filePath !== "string" ||
              !/^[A-Za-z0-9_./-]+$/.test(filePath) || filePath.includes("..") ||
              (fileInfo.result?.file_size ?? 0) > 5 * 1024 * 1024) {
            throw new Error("Telegram photo file is unavailable or exceeds the size limit");
          }
          const imageResponse = await fetch(
            "https://api.telegram.org/file/bot" + options.botToken + "/" + filePath,
            { signal: AbortSignal.timeout(10000) },
          );
          if (!imageResponse.ok) throw new Error("Telegram photo download failed");
          const imageBuffer = Buffer.from(await imageResponse.arrayBuffer());
          if (!imageBuffer.length || imageBuffer.length > 5 * 1024 * 1024) throw new Error("Telegram photo exceeds the size limit");
          const normalized = await sharp(imageBuffer, { limitInputPixels: 20_000_000 }).rotate().jpeg({ quality: 82 }).toBuffer();
          photoFileName = randomUUID() + ".jpg";
          photoPath = resolve(conversationUploadDir, photoFileName);
          writeFileSync(photoPath, normalized, { flag: "wx" });
        } catch (error) {
          store.logError(error, { action: "message.received", userId: linked.userId, details: { source: "bot", media: "photo" } });
          photoFailure = "Не удалось обработать это фото. Отправьте изображение JPG, PNG или WebP размером до 5 МБ.";
        }
      }
    }
    let linkedUserId: string | null = null;
    let replyConversationId: string | null = null;
    let replyMessageId: string | null = null;
    let loginUserId: string | null = null;
    let botReply: string | null = null;
    let loginMessage: ReturnType<typeof telegramLoginMessage> | null = null;
    try {
      store.transaction(() => {
        store.run("DELETE FROM telegram_webhook_updates WHERE receivedAt<?", new Date(Date.now() - 30 * 24 * 60 * 60_000).toISOString());
        const inserted = store.run(
          "INSERT OR IGNORE INTO telegram_webhook_updates (updateId,receivedAt) VALUES (?,?)",
          update.updateId, now(),
        );
        if (!inserted.changes) {
          store.log({ action: "message.received", result: "skipped", reason: "Telegram прислал это сообщение повторно", details: { source: "bot" } });
          return;
        }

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
          const userId = store.get<{ userId: string }>(
            "SELECT userId FROM auth_identities WHERE provider='telegram' AND providerUserId=?", update.fromId,
          )?.userId;
          loginUserId = confirmed?.userId ?? userId ?? null;
          store.log({
            action: "telegram.login", userId: loginUserId, result: confirmed ? "started" : "failed", level: confirmed ? "info" : "warn",
            reason: confirmed?.userId ? "Привязка подтверждена в боте, отправляем кнопку и код"
              : confirmed ? "Вход подтверждён в боте, отправляем кнопку и код" : "Ссылка для входа устарела или уже использована",
          });
          if (confirmed) loginMessage = telegramLoginMessage(options.appOrigin, update.chatId, confirmed);
          else botReply = "Эта ссылка уже использована или устарела. Вернитесь на сайт Blizu и начните заново.";
          return;
        }

        if (startToken) {
          const pending = store.get<{ userId: string }>(
            "SELECT userId FROM telegram_link_tokens WHERE tokenHash=? AND consumedAt IS NULL AND expiresAt>?",
            hash(startToken), now(),
          );
          if (!pending || (link && link.userId !== pending.userId)) {
            store.log({
              action: "telegram.connect", result: "failed", level: "warn", userId: pending?.userId ?? link?.userId,
              reason: pending ? "Этот Telegram уже подключён к другому аккаунту Blizu" : "Ссылка для подключения устарела или уже использована",
            });
            return;
          }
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
          store.log({ action: "telegram.connect", userId: pending.userId, reason: "Подключён по ссылке из профиля" });
          botReply = "Telegram подключён к Blizu.\n\nЧтобы выбрать переписку, отправьте /chats.";
          return;
        }
        if (!link) {
          store.log({
            action: "message.received", result: "skipped", level: "warn",
            reason: "Этот Telegram не подключён к аккаунту Blizu, бот не ответил", details: { source: "bot" },
          });
          return;
        }
        linkedUserId = link.userId;
        if (update.unsupportedMedia) {
          botReply = "Этот тип файла пока не поддерживается. Отправьте фотографию как изображение JPG, PNG или WebP размером до 5 МБ.";
          return;
        }
        if (update.photoFileId && (!photoPath || !photoFileName)) {
          botReply = photoFailure ?? "Не удалось принять фото. Попробуйте отправить его ещё раз.";
          return;
        }
        const logCommand = (command: string, result: LogInput["result"] = "ok", reason = "", conversationId?: string) =>
          store.log({
            action: "bot.command", userId: link.userId, result, reason, conversationId,
            level: result === "ok" ? "info" : "warn", details: { source: "bot", command },
          });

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
            logCommand("/chats", "ok", "У пользователя нет переписок");
            botReply = "Пока нет доступных переписок в Blizu.";
            return;
          }
          const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
          chats.forEach((chat, index) => store.run(
            "INSERT INTO telegram_conversation_choices (chatId,choiceNumber,conversationId,expiresAt) VALUES (?,?,?,?)",
            update.chatId, index + 1, chat.id, expiresAt,
          ));
          logCommand("/chats", "ok", `Переписок в списке: ${chats.length}`);
          botReply = "Выберите переписку отдельной командой:\n\n" +
            chats.map((chat, index) => `/use_${index + 1} — ${chat.title} — ${chat.participantName}`).join("\n") +
            "\n\nСписок действует 15 минут. Нажмите нужную команду.";
          return;
        }

        const useMatch = /^\/use(?:_([1-9]\d?)|(?:@\w+)?\s+([1-9]\d?))$/i.exec(update.text);
        if (useMatch) {
          const choice = store.get<{ conversationId: string }>(
            "SELECT conversationId FROM telegram_conversation_choices WHERE chatId=? AND choiceNumber=? AND expiresAt>?",
            update.chatId, Number(useMatch[1] ?? useMatch[2]), now(),
          );
          if (!choice) {
            logCommand(`/use_${useMatch[1] ?? useMatch[2]}`, "failed", "Номера нет в списке или список устарел");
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
          logCommand(`/use_${useMatch[1] ?? useMatch[2]}`, "ok", "Переписка выбрана", choice.conversationId);
          botReply = `Выбрана переписка «${title}». Теперь обычные сообщения будут отправляться туда. Чтобы сменить чат, отправьте /chats. Чтобы отключить выбор, отправьте /stop.`;
          return;
        }

        if (/^\/stop(?:@\w+)?$/i.test(update.text)) {
          store.run("DELETE FROM telegram_active_conversations WHERE chatId=? AND userId=?", update.chatId, link.userId);
          logCommand("/stop", "ok", "Выбор переписки отключён");
          botReply = "Выбор переписки отключён. Отправьте /chats, чтобы выбрать другую.";
          return;
        }

        if (update.text.startsWith("/")) {
          const known = /^\/(use|start|help)(?![a-z0-9_])/i.exec(update.text);
          logCommand(known ? known[0].toLowerCase() : "неизвестная команда", "failed", "Команда не распознана, бот ответил подсказкой");
          botReply = "Команды: /chats — список переписок, /use_1 — выбрать переписку из списка, /stop — отключить выбранную переписку.";
          return;
        }

        const messageId = randomUUID();
        store.log({ action: "message.received", userId: link.userId, messageId, details: { source: "bot" } });
        const notSaved = (reason: string) =>
          store.log({ action: "message.saved", result: "skipped", level: "warn", userId: link.userId, messageId, conversationId, reason });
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
          notSaved(update.replyToMessageId !== null ? "Ответ на сообщение, по которому не найти переписку" : "В боте не выбрана переписка");
          botReply = "Не выбрана переписка. Отправьте /chats, выберите нужную командой /use номер, затем просто пишите сообщения.";
          return;
        }
        const thread = store.get<{ customerId: string; providerId: string }>(
          "SELECT customerId,providerId FROM conversations WHERE id=? AND EXISTS(SELECT 1 FROM conversation_participants WHERE conversationId=? AND userId=?)",
          conversationId, conversationId, link.userId,
        );
        if (!thread) {
          store.run("DELETE FROM telegram_active_conversations WHERE chatId=? AND userId=?", update.chatId, link.userId);
          notSaved("Переписка недоступна пользователю");
          botReply = "Эта переписка больше недоступна. Отправьте /chats и выберите другую.";
          return;
        }
        const recipient = thread.customerId === link.userId ? thread.providerId : thread.customerId;
        const at = now();
        store.run("INSERT INTO conversation_messages (id,conversationId,authorId,text,createdAt,sourceType,sourceId) VALUES (?,?,?,?,?,'internal',?)",
          messageId, conversationId, link.userId, update.text, at, "telegram-update:" + update.updateId);
        if (photoFileName) store.run(
          "INSERT INTO conversation_message_attachments (messageId,fileName,mimeType,createdAt) VALUES (?,?,?,?)",
          messageId, photoFileName, "image/jpeg", at,
        );
        store.run("UPDATE conversations SET updatedAt=? WHERE id=?", at, conversationId);
        recordPm104ConversationMessage(store, conversationId, link.userId);
        store.log({ action: "message.saved", userId: link.userId, messageId, conversationId });
        logRecipient(store, recipient, conversationId, messageId);
        store.notify(recipient, "Новое сообщение в Blizu", "/dashboard/messages/" + conversationId);
        store.refresh(link.userId);
        if (photoPath)
          void sendTelegramConversationPhoto(store, options.botToken, recipient, messageId, conversationId, photoPath, update.text);
        else
          void sendTelegramConversationMessage(store, options.botToken, recipient, messageId, conversationId, update.text);
        replyMessageId = messageId;
        replyConversationId = conversationId;
      });
    } catch (error) {
      if (photoPath) { try { unlinkSync(photoPath); } catch {} }
      store.logError(error, { userId: linkedUserId, details: { source: "bot" } });
      res.sendStatus(200);
      return;
    }

    if (photoPath && !replyConversationId) {
      try { unlinkSync(photoPath); } catch {}
    }
    const reply = (text: string, about: Omit<TelegramSend, "purpose"> = {}) =>
      void callTelegram(store, options.botToken, { chat_id: update.chatId, text }, { userId: linkedUserId, ...about, purpose: "reply" });
    if (!options.botToken) {
      if (loginMessage || botReply || replyConversationId)
        store.log({ action: "telegram.skip", result: "skipped", level: "warn", userId: linkedUserId, reason: "На сервере не задан токен бота" });
    } else if (loginMessage) {
      void callTelegram(store, options.botToken, loginMessage, { userId: loginUserId, purpose: "login" });
    } else if (linkedUserId && replyConversationId) {
      // A short acknowledgement avoids sending the same text back as a duplicate Telegram message.
      reply("Сообщение отправлено в выбранную переписку Blizu.", { conversationId: replyConversationId, messageId: replyMessageId });
    } else if (botReply) {
      reply(botReply);
    }
    res.sendStatus(200);
  });
}

export async function sendTelegramConversationPhoto(
  store: Store,
  botToken: string,
  recipientUserId: string,
  internalMessageId: string,
  conversationId: string,
  filePath: string,
  caption: string,
) {
  const about = { userId: recipientUserId, conversationId, messageId: internalMessageId };
  const skip = (reason: string) => store.log({ ...about, action: "telegram.skip", result: "skipped", reason });
  if (!botToken) return skip("На сервере не задан токен бота");
  const link = store.get<{ chatId: string }>(
    "SELECT chatId FROM telegram_chat_links WHERE userId=? AND revokedAt IS NULL",
    recipientUserId,
  );
  if (!link) return skip("У получателя не подключён Telegram");
  const at = now();
  const claim = store.run(
    "INSERT OR IGNORE INTO telegram_outbound_deliveries (messageId,chatId,conversationId,status,createdAt,updatedAt) VALUES (?,?,?,'sending',?,?)",
    internalMessageId, link.chatId, conversationId, at, at,
  );
  if (!claim.changes) return skip("Это сообщение уже отправлялось");
  const startedAt = performance.now();
  try {
    const form = new FormData();
    form.set("chat_id", link.chatId);
    form.set("caption", (caption ? "Новое изображение в Blizu:\n" + caption : "Новое изображение в Blizu.").slice(0, 1024));
    form.set("photo", new Blob([new Uint8Array(readFileSync(filePath))], { type: "image/jpeg" }), "image.jpg");
    store.log({ ...about, action: "telegram.request", result: "started", details: { purpose: "message" } });
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
      method: "POST", body: form, signal: AbortSignal.timeout(10_000),
    });
    const answer = await response.json().catch(() => null) as
      { ok?: boolean; description?: string; result?: { message_id?: number } } | null;
    const outcome = !response.ok || answer?.ok === false ? "refused" : answer ? "ok" : "unknown";
    store.log({
      ...about, action: "telegram.response",
      result: outcome === "refused" ? "failed" : outcome,
      reason: answer?.description ?? "", durationMs: performance.now() - startedAt,
      details: { purpose: "message", status: response.status },
    });
    if (outcome === "ok" && Number.isSafeInteger(answer?.result?.message_id)) {
      store.transaction(() => {
        store.run(
          "INSERT OR IGNORE INTO telegram_message_routes (chatId,telegramMessageId,conversationId,createdAt) VALUES (?,?,?,?)",
          link.chatId, answer!.result!.message_id!, conversationId, now(),
        );
        store.run(
          "UPDATE telegram_outbound_deliveries SET status='sent',telegramMessageId=?,updatedAt=? WHERE messageId=? AND status='sending'",
          answer!.result!.message_id!, now(), internalMessageId,
        );
      });
      return;
    }
    if (botMayNotWrite({ outcome: "refused", status: response.status, reason: answer?.description ?? "" })) {
      store.run("DELETE FROM telegram_chat_links WHERE userId=? AND chatId=?", recipientUserId, link.chatId);
      store.log({ ...about, action: "telegram.disconnect", level: "warn", reason: "Бот не может писать этому пользователю, поэтому Telegram отключён" });
    }
    store.run(
      "UPDATE telegram_outbound_deliveries SET status=?,updatedAt=? WHERE messageId=? AND status='sending'",
      outcome === "unknown" ? "unknown" : "failed", now(), internalMessageId,
    );
  } catch (error) {
    store.logError(error, { ...about, action: "telegram.response", result: "unknown", durationMs: performance.now() - startedAt, details: { purpose: "message" } });
    store.run(
      "UPDATE telegram_outbound_deliveries SET status='unknown',updatedAt=? WHERE messageId=? AND status='sending'",
      now(), internalMessageId,
    );
  }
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
    const answer = await callTelegram(store, botToken, {
        chat_id: chatId,
        text: "Telegram подключён к Blizu.\n\nСюда будут приходить новые сообщения из ваших переписок. Чтобы ответить, используйте «Ответить» на сообщении. Список переписок: /chats.\n\nОтключить можно в профиле на сайте.",
    }, { userId, purpose: "greeting" });
    if (answer.outcome !== "ok") {
      store.log({
        action: "telegram.connect", result: "failed", level: "warn", userId,
        reason: "Приветствие бота не доставлено, поэтому Telegram не подключён",
      });
      if (botMayNotWrite(answer))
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
      store.log({ action: "telegram.connect", userId, reason: "Подключён после входа через Telegram" });
    });
  } catch (error) {
    store.logError(error, { action: "telegram.connect", userId });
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
    await withTrace(newTraceId(), () => linkTelegramChatOnLogin(store, botToken, user.userId, user.chatId, ""));
}

export async function sendTelegramConversationMessage(
  store: Store,
  botToken: string,
  recipientUserId: string,
  internalMessageId: string,
  conversationId: string,
  messageText: string,
) {
  const about = { userId: recipientUserId, conversationId, messageId: internalMessageId };
  const skip = (reason: string) => store.log({ ...about, action: "telegram.skip", result: "skipped", reason });
  if (!botToken) return skip("На сервере не задан токен бота");
  if (!conversationId || !internalMessageId) return skip("Не указана переписка или сообщение");
  const link = store.get<{ chatId: string }>(
    "SELECT chatId FROM telegram_chat_links WHERE userId=? AND revokedAt IS NULL",
    recipientUserId,
  );
  if (!link) return skip("У получателя не подключён Telegram");

  // Telegram sendMessage has no idempotency-key support. Claim each internal
  // message before the network call and never send it twice, even after an
  // ambiguous timeout/crash. This is at-most-once, best-effort delivery.
  const at = now();
  const claim = store.run(
    "INSERT OR IGNORE INTO telegram_outbound_deliveries (messageId,chatId,conversationId,status,createdAt,updatedAt) VALUES (?,?,?,'sending',?,?)",
    internalMessageId, link.chatId, conversationId, at, at,
  );
  if (!claim.changes) return skip("Это сообщение уже отправлялось");

  try {
    const answer = await callTelegram(store, botToken, {
      chat_id: link.chatId,
      text: `Новое сообщение в Blizu:\n${messageText}\n\nОтветьте на это сообщение, чтобы продолжить диалог.`,
    }, { ...about, purpose: "message" });
    if (answer.outcome === "ok" && Number.isSafeInteger(answer.messageId)) {
      store.transaction(() => {
        store.run(
          "INSERT OR IGNORE INTO telegram_message_routes (chatId,telegramMessageId,conversationId,createdAt) VALUES (?,?,?,?)",
          link.chatId, answer.messageId!, conversationId, now(),
        );
        store.run(
          "UPDATE telegram_outbound_deliveries SET status='sent',telegramMessageId=?,updatedAt=? WHERE messageId=? AND status='sending'",
          answer.messageId!, now(), internalMessageId,
        );
      });
      return;
    }
    // The bot may not write to this user (blocked, or never allowed), so the profile must
    // say that Telegram is not connected.
    if (botMayNotWrite(answer)) {
      store.run("DELETE FROM telegram_chat_links WHERE userId=? AND chatId=?", recipientUserId, link.chatId);
      store.log({
        ...about, action: "telegram.disconnect", level: "warn",
        reason: "Бот не может писать этому пользователю, поэтому Telegram отключён",
      });
    }
    // "unknown": Telegram could have accepted the message before the timeout. It is not sent
    // again, because a replay must not risk a duplicate.
    store.run(
      "UPDATE telegram_outbound_deliveries SET status=?,updatedAt=? WHERE messageId=? AND status='sending'",
      answer.outcome === "unknown" ? "unknown" : "failed", now(), internalMessageId,
    );
  } catch (error) {
    // Runs without anyone waiting for it, so an error here must not stop the server.
    store.logError(error, about);
  }
}
