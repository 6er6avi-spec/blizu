import type { Store, NotificationEventType } from "./db.js";
import { now } from "./db.js";

type EmailSender = (to: string, subject: string, text: string) => Promise<void>;
type Fetcher = typeof fetch;
type Options = { botToken: string; sendEmail?: EmailSender; origin: string; fetcher?: Fetcher };

const eventTitles: Record<NotificationEventType, string> = {
  request_match: "Новая подходящая заявка в Blizu",
  executor_selected: "Вас выбрали исполнителем в Blizu",
  executor_not_selected: "По заявке в Blizu выбрали другого исполнителя",
  deal_status: "Изменился статус сделки в Blizu",
};

export function attachMarketplaceEventNotifications(store: Store, options: Options) {
  const origin = options.origin.replace(/\/$/, "");
  const fetcher = options.fetcher ?? fetch;
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS marketplace_notification_deliveries (
      notificationId TEXT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
      channel TEXT NOT NULL CHECK(channel IN ('telegram','email')),
      status TEXT NOT NULL CHECK(status IN ('sending','sent','failed','unknown','skipped')),
      createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL,
      PRIMARY KEY(notificationId,channel)
    );
  `);

  const deliver = async (notificationId: string, userId: string, message: string, href: string,
    channel: "telegram" | "email", eventType: NotificationEventType) => {
    const at = now();
    const claim = store.run(
      "INSERT OR IGNORE INTO marketplace_notification_deliveries (notificationId,channel,status,createdAt,updatedAt) VALUES (?,?,'sending',?,?)",
      notificationId, channel, at, at,
    );
    if (!claim.changes) return;
    const about = { userId, messageId: notificationId };
    const mark = (status: "sent" | "failed" | "unknown" | "skipped") =>
      store.run("UPDATE marketplace_notification_deliveries SET status=?,updatedAt=? WHERE notificationId=? AND channel=? AND status='sending'",
        status, now(), notificationId, channel);
    const url = /^https?:\/\//i.test(href) ? href : origin + (href.startsWith("/") ? href : "/" + href);
    const title = eventTitles[eventType];
    if (channel === "telegram") {
      const link = store.get<{ chatId: string }>(
        "SELECT chatId FROM telegram_chat_links WHERE userId=? AND revokedAt IS NULL", userId,
      );
      if (!options.botToken || !link) {
        mark("skipped");
        store.log({ action: "telegram.skip", result: "skipped", ...about, reason: !options.botToken ? "На сервере не задан токен бота" : "Telegram не подключён" });
        return;
      }
      try {
        const response = await fetcher(`https://api.telegram.org/bot${options.botToken}/sendMessage`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: link.chatId, text: `${title}\n\n${message}\n\nОткрыть: ${url}`, disable_web_page_preview: true }),
          signal: AbortSignal.timeout(10_000),
        });
        const result = await response.json().catch(() => null) as { ok?: boolean; description?: string } | null;
        if (response.ok && result?.ok === true) {
          mark("sent");
          store.log({ action: "telegram.response", userId, messageId: notificationId, result: "ok", details: { purpose: "marketplace_event" } });
        } else {
          mark("failed");
          store.log({ action: "telegram.response", userId, messageId: notificationId, result: "failed", reason: result?.description ?? `HTTP ${response.status}`, details: { purpose: "marketplace_event" } });
        }
      } catch (error) {
        mark("unknown");
        store.logError(error, { action: "telegram.response", ...about, result: "unknown" });
      }
      return;
    }
    if (!options.sendEmail) {
      mark("skipped");
      store.log({ action: "email.skip", result: "skipped", ...about, reason: "Почта не настроена на сервере" });
      return;
    }
    const preferences = store.get<{ emailUpdates: number }>(
      "SELECT emailUpdates FROM user_notification_preferences WHERE userId=?", userId,
    );
    if (preferences?.emailUpdates === 0) {
      mark("skipped");
      store.log({ action: "email.skip", result: "skipped", ...about, reason: "Получатель отключил уведомления о заявках и сделках" });
      return;
    }
    const user = store.get<{ email: string; name: string; verified: number }>(
      "SELECT email,name,verified FROM users WHERE id=?", userId,
    );
    if (!user?.verified || /@(telegram\.invalid|[^@]+\.invalid|[^@]+\.local)$/i.test(user.email)) {
      mark("skipped");
      store.log({ action: "email.skip", result: "skipped", ...about, reason: "У получателя нет подтверждённого email" });
      return;
    }
    try {
      await options.sendEmail(user.email, title, `Здравствуйте, ${user.name}!\n\n${message}\n\nОткрыть в Blizu: ${url}`);
      mark("sent");
      store.log({ action: "email.response", userId, messageId: notificationId, result: "ok", details: { purpose: "marketplace_event" } });
    } catch (error) {
      mark("failed");
      store.logError(error, { action: "email.response", ...about });
    }
  };

  const unsubscribe = store.subscribeNotifications((userId, message, href, notificationId, eventType) => {
    if (!eventType) return;
    void deliver(notificationId, userId, message, href, "telegram", eventType).catch((error) =>
      store.logError(error, { action: "telegram.response", userId, messageId: notificationId }));
    void deliver(notificationId, userId, message, href, "email", eventType).catch((error) =>
      store.logError(error, { action: "email.response", userId, messageId: notificationId }));
  });
  return unsubscribe;
}
