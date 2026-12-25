import { randomUUID } from "node:crypto";
import type { Express, NextFunction, Response } from "express";
import { rateLimit } from "express-rate-limit";
import type { AuthRequest } from "./app.js";
import type { Store } from "./db.js";
import { now } from "./db.js";
import { HttpError } from "./errors.js";

type EmailSender = (to: string, subject: string, text: string) => Promise<void>;

export function registerMessengerInterestRoutes(
  app: Express,
  store: Store,
  requireUser: (req: AuthRequest, res: Response, next: NextFunction) => void,
  options: { sendEmail?: EmailSender; adminEmail: string },
) {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS messenger_interest_requests (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      channel TEXT NOT NULL CHECK(channel IN ('viber','whatsapp')),
      userName TEXT NOT NULL,
      userEmail TEXT NOT NULL,
      userContact TEXT NOT NULL,
      userMessage TEXT NOT NULL DEFAULT '',
      consentAt TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      notifiedAt TEXT,
      UNIQUE(userId,channel)
    );
    CREATE INDEX IF NOT EXISTS messenger_interest_created ON messenger_interest_requests(createdAt);
  `);

  store.db.exec(`
    CREATE TABLE IF NOT EXISTS messenger_interest_visitors (
      id TEXT PRIMARY KEY,
      channel TEXT NOT NULL CHECK(channel IN ('viber','whatsapp')),
      visitorName TEXT NOT NULL,
      visitorContact TEXT NOT NULL,
      visitorMessage TEXT NOT NULL DEFAULT '',
      consentAt TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      notifiedAt TEXT
    );
    CREATE INDEX IF NOT EXISTS messenger_interest_visitors_created ON messenger_interest_visitors(createdAt);
  `);

  try {
    store.db.exec("ALTER TABLE messenger_interest_visitors ADD COLUMN visitorMessage TEXT NOT NULL DEFAULT ''");
  } catch {
    // The column already exists on databases created with the updated schema.
  }

  try {
    store.db.exec("ALTER TABLE messenger_interest_requests ADD COLUMN userMessage TEXT NOT NULL DEFAULT ''");
  } catch {
    // Existing databases already have the column.
  }

  const visitorLimiter = rateLimit({
    windowMs: 60 * 60_000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Слишком много запросов. Попробуйте позже." },
  });

  app.post("/api/messaging/interest/visitor", visitorLimiter, async (req, res) => {
    const body = req.body as {
      channel?: unknown;
      name?: unknown;
      contact?: unknown;
      message?: unknown;
      consent?: unknown;
    };
    if (body?.channel !== "viber" && body?.channel !== "whatsapp")
      throw new HttpError(400, "Выберите Viber или WhatsApp.");
    if (typeof body.name !== "string" || body.name.trim().length < 2 || body.name.trim().length > 80)
      throw new HttpError(400, "Укажите, как к вам обращаться (от 2 до 80 символов).");
    if (typeof body.contact !== "string" || body.contact.trim().length < 3 || body.contact.trim().length > 150)
      throw new HttpError(400, "Укажите контакт для связи: телефон, email или Telegram.");
    if (typeof body.message !== "string" || body.message.trim().length < 2 || body.message.trim().length > 1000)
      throw new HttpError(400, "Добавьте сообщение администратору (от 2 до 1000 символов).");
    if (body.consent !== true)
      throw new HttpError(400, "Необходимо согласие на передачу данных администратору и отправку письма.");

    const visitorName = body.name.trim();
    const visitorContact = body.contact.trim();
    const visitorMessage = body.message.trim();
    const channel = body.channel === "viber" ? "Viber" : "WhatsApp";
    const at = now();
    const id = randomUUID();
    store.run(
      "INSERT INTO messenger_interest_visitors (id,channel,visitorName,visitorContact,visitorMessage,consentAt,createdAt) VALUES (?,?,?,?,?,?,?)",
      id, body.channel, visitorName, visitorContact, visitorMessage, at, at,
    );

    if (!options.sendEmail || !options.adminEmail) {
      res.status(503).json({ error: "Запрос сохранён, но уведомление администратору не настроено." });
      return;
    }

    try {
      await options.sendEmail(
        options.adminEmail,
        `Blizu: запрос подключения ${channel}`,
        [
          `Посетитель запросил подключение ${channel} на экране входа Blizu.`,
          "",
          `Имя: ${visitorName}`,
          `Контакт для связи: ${visitorContact}`,
          `Сообщение: ${visitorMessage}`,
          `Канал: ${channel}`,
          `Дата и время: ${at}`,
          "",
          "Посетитель дал согласие на передачу этих контактных данных администратору Blizu и отправку этого уведомления.",
        ].join("\n"),
      );
      store.run("UPDATE messenger_interest_visitors SET notifiedAt=? WHERE id=?", now(), id);
      res.status(201).json({
        ok: true,
        message: `Заявка на подключение ${channel} отправлена администратору Blizu.`,
      });
    } catch (error) {
      store.logError(error, {
        result: "failed",
        reason: "Заявка сохранена, но уведомление администратору не отправлено",
      });
      res.status(503).json({ error: "Не удалось отправить уведомление. Попробуйте позже." });
    }
  });

  const limiter = rateLimit({
    windowMs: 60 * 60_000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Слишком много заявок. Попробуйте позже." },
  });

  app.post("/api/messaging/interest", limiter, requireUser, async (req: AuthRequest, res) => {
    const body = req.body as { channel?: unknown; message?: unknown; consent?: unknown };
    if (body?.channel !== "viber" && body?.channel !== "whatsapp")
      throw new HttpError(400, "Выберите Viber или WhatsApp.");
    if (typeof body.message !== "string" || body.message.trim().length < 2 || body.message.trim().length > 1000)
      throw new HttpError(400, "Добавьте сообщение администратору (от 2 до 1000 символов).");
    if (body.consent !== true)
      throw new HttpError(400, "Для отправки заявки необходимо согласие на передачу данных администратору.");

    const user = store.get<{ name: string; email: string; contact: string }>(
      "SELECT name,email,contact FROM users WHERE id=?",
      req.user!.id,
    );
    if (!user) throw new HttpError(401, "Не удалось определить аккаунт.");
    const email = user.email.trim();
    const contact = user.contact.trim() || email;
    if (!contact || /@(telegram\.invalid|[^@]+\.invalid|[^@]+\.local)$/i.test(contact) && contact === email)
      throw new HttpError(400, "Добавьте контакт в профиле Blizu, чтобы администратор мог с вами связаться.");

    const userMessage = body.message.trim();
    const at = now();
    const id = randomUUID();
    const inserted = store.run(
      `INSERT OR IGNORE INTO messenger_interest_requests
       (id,userId,channel,userName,userEmail,userContact,userMessage,consentAt,createdAt)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      id, req.user!.id, body.channel, user.name, email, contact, userMessage, at, at,
    );
    const request = store.get<{ id: string; notifiedAt: string | null }>(
      "SELECT id,notifiedAt FROM messenger_interest_requests WHERE userId=? AND channel=?",
      req.user!.id, body.channel,
    );
    if (!request) throw new HttpError(500, "Не удалось сохранить заявку. Попробуйте ещё раз.");

    let notificationSent = !!request.notifiedAt;
    if (!request.notifiedAt && options.sendEmail && options.adminEmail) {
      const channel = body.channel === "viber" ? "Viber" : "WhatsApp";
      const subject = `Blizu: запрос подключения ${channel}`;
      const message = [
        `Пользователь заинтересован в подключении ${channel} к Blizu.`,
        "",
        `Имя: ${user.name}`,
        `Email аккаунта: ${email}`,
        `Контакт для связи: ${contact}`,
        `Сообщение: ${userMessage}`, 
        `Канал: ${channel}`,
        `Дата: ${at}`,
        "",
        "Пользователь дал согласие на передачу контакта администраторам Blizu для связи по этому запросу.",
      ].join("\n");
      try {
        await options.sendEmail(options.adminEmail, subject, message);
        store.run("UPDATE messenger_interest_requests SET notifiedAt=? WHERE id=?", now(), request.id);
        notificationSent = true;
      } catch (error) {
        store.logError(error, {
          userId: req.user!.id,
          action: "email.response",
          result: "failed",
          reason: "Заявка сохранена, но уведомление администраторам не отправлено",
        });
      }
    } else if (!request.notifiedAt) {
      store.log({
        userId: req.user!.id,
        action: "email.skip",
        result: "skipped",
        reason: "Почта администратора не настроена",
      });
    }

    res.status(inserted.changes ? 201 : 200).json({
      ok: true,
      duplicate: !inserted.changes,
      notificationSent,
      message: notificationSent
        ? "Заявка принята. Администратор получил ваш контакт и сможет связаться с вами."
        : "Заявка сохранена. Уведомление администратору ожидает отправки.",
    });
  });
  const authProviderLimiter = rateLimit({
    windowMs: 60 * 60_000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Слишком много запросов. Попробуйте позже." },
  });
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS auth_provider_interest_requests (
      id TEXT PRIMARY KEY,
      userId TEXT REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL CHECK(provider IN ('whatsapp','viber','apple')),
      visitorName TEXT NOT NULL,
      visitorContact TEXT NOT NULL,
      userMessage TEXT NOT NULL DEFAULT '',
      consentAt TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      notifiedAt TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS auth_provider_interest_user_provider
      ON auth_provider_interest_requests(userId, provider) WHERE userId IS NOT NULL;
    CREATE INDEX IF NOT EXISTS auth_provider_interest_created
      ON auth_provider_interest_requests(createdAt);
  `);
  app.post("/api/auth/provider-interest", authProviderLimiter, async (req: AuthRequest, res) => {
    const body = req.body as { provider?: unknown; name?: unknown; contact?: unknown; message?: unknown; consent?: unknown };
    if (body.provider !== "whatsapp" && body.provider !== "viber" && body.provider !== "apple")
      throw new HttpError(400, "Выберите доступного провайдера авторизации.");
    if (body.consent !== true)
      throw new HttpError(400, "Необходимо согласие на передачу данных администратору.");
    const account = req.user ? store.get<{ name: string; email: string; contact: string }>(
      "SELECT name,email,contact FROM users WHERE id=?", req.user.id,
    ) : null;
    const visitorName = account?.name ?? (typeof body.name === "string" ? body.name.trim() : "");
    const visitorContact = account ? (account.contact || account.email) : (typeof body.contact === "string" ? body.contact.trim() : "");
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (visitorName.length < 2 || visitorName.length > 80)
      throw new HttpError(400, "Укажите имя (от 2 до 80 символов).");
    if (visitorContact.length < 3 || visitorContact.length > 150)
      throw new HttpError(400, "Укажите контакт для связи.");
    if (message.length > 1000)
      throw new HttpError(400, "Сообщение слишком длинное.");
    const labels = { whatsapp: "WhatsApp", viber: "Viber", apple: "Apple ID" } as const;
    const provider = body.provider;
    const at = now();
    const id = randomUUID();
    const inserted = store.run(
      `INSERT OR IGNORE INTO auth_provider_interest_requests
       (id,userId,provider,visitorName,visitorContact,userMessage,consentAt,createdAt)
       VALUES (?,?,?,?,?,?,?,?)`,
      id, req.user?.id ?? null, provider, visitorName, visitorContact, message, at, at,
    );
    const saved = store.get<{ id: string; notifiedAt: string | null }>(
      req.user
        ? "SELECT id,notifiedAt FROM auth_provider_interest_requests WHERE userId=? AND provider=?"
        : "SELECT id,notifiedAt FROM auth_provider_interest_requests WHERE id=?",
      ...(req.user ? [req.user.id, provider] : [id]),
    );
    if (!saved) throw new HttpError(500, "Не удалось сохранить запрос.");
    let notificationSent = Boolean(saved.notifiedAt);
    if (!saved.notifiedAt && options.sendEmail) {
      try {
        await options.sendEmail(
          options.adminEmail,
          `Blizu: запрос провайдера авторизации ${labels[provider]}`,
          [
            `Запрос на добавление провайдера авторизации: ${labels[provider]}.`,
            "",
            `Имя: ${visitorName}`,
            `Контакт: ${visitorContact}`,
            account ? `Email аккаунта: ${account.email}` : "Запрос отправлен со страницы входа.",
            `Сообщение: ${message || "Без дополнительного сообщения"}`,
            `Дата: ${at}`,
            "",
            "Пользователь дал согласие на передачу данных администратору и отправку письма.",
          ].join("\\n"),
        );
        store.run("UPDATE auth_provider_interest_requests SET notifiedAt=? WHERE id=?", now(), saved.id);
        notificationSent = true;
      } catch (error) {
        store.logError(error, { action: "auth.provider-interest.email", result: "failed" });
      }
    }
    res.status(inserted.changes ? 201 : 200).json({
      ok: true,
      duplicate: !inserted.changes,
      notificationSent,
      message: notificationSent
        ? "Запрос отправлен администратору Blizu."
        : "Запрос сохранён; уведомление администратору ожидает отправки.",
    });
  });

}
