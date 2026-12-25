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
      consentAt TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      notifiedAt TEXT,
      UNIQUE(userId,channel)
    );
    CREATE INDEX IF NOT EXISTS messenger_interest_created ON messenger_interest_requests(createdAt);
  `);

  const limiter = rateLimit({
    windowMs: 60 * 60_000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Слишком много заявок. Попробуйте позже." },
  });

  app.post("/api/messaging/interest", limiter, requireUser, async (req: AuthRequest, res) => {
    const body = req.body as { channel?: unknown; consent?: unknown };
    if (body?.channel !== "viber" && body?.channel !== "whatsapp")
      throw new HttpError(400, "Выберите Viber или WhatsApp.");
    if (body.consent !== true)
      throw new HttpError(400, "Для отправки заявки необходимо согласие на передачу контакта.");

    const user = store.get<{ name: string; email: string; contact: string }>(
      "SELECT name,email,contact FROM users WHERE id=?",
      req.user!.id,
    );
    if (!user) throw new HttpError(401, "Не удалось определить аккаунт.");
    const email = user.email.trim();
    const contact = user.contact.trim() || email;
    if (!contact || /@(telegram\.invalid|[^@]+\.invalid|[^@]+\.local)$/i.test(contact) && contact === email)
      throw new HttpError(400, "Добавьте контакт в профиле Blizu, чтобы администратор мог с вами связаться.");

    const at = now();
    const id = randomUUID();
    const inserted = store.run(
      `INSERT OR IGNORE INTO messenger_interest_requests
       (id,userId,channel,userName,userEmail,userContact,consentAt,createdAt)
       VALUES (?,?,?,?,?,?,?,?)`,
      id, req.user!.id, body.channel, user.name, email, contact, at, at,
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
          action: "messenger_interest.email",
          result: "failed",
          reason: "Заявка сохранена, но уведомление администраторам не отправлено",
        });
      }
    } else if (!request.notifiedAt) {
      store.log({
        userId: req.user!.id,
        action: "messenger_interest.email",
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
}
