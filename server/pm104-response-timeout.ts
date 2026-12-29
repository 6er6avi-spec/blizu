import type { Store } from "./db.js";

const ZONE = "Europe/Podgorica";
const WORK_START = 8;
const WORK_END = 22;
const RESPONSE_MINUTES = 4 * 60;
const WINDOW_DAYS = 30;

type TimerRow = {
  conversationId: string;
  listingId: string;
  providerId: string;
  dueAt: string;
};

function localParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return { hour: Number(values.hour), minute: Number(values.minute) };
}

/** Add four hours only while Montenegro local time is inside 08:00–22:00. */
export function responseDeadline(openedAt: string | Date): string {
  const start = openedAt instanceof Date ? new Date(openedAt.getTime()) : new Date(openedAt);
  const cursor = new Date(start);
  if (!Number.isFinite(cursor.getTime())) throw new Error("Invalid response timer start.");
  let remaining = RESPONSE_MINUTES;
  cursor.setSeconds(0, 0);
  while (remaining > 0) {
    const { hour } = localParts(cursor);
    if (hour >= WORK_START && hour < WORK_END) remaining--;
    if (remaining > 0) cursor.setTime(cursor.getTime() + 60_000);
    if (cursor.getTime() - start.getTime() > 10 * 24 * 60 * 60_000)
      throw new Error("Could not calculate response deadline.");
  }
  return new Date(cursor.getTime() + 60_000).toISOString();
}

export function initializePm104(store: Store) {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS pm104_response_timers (
      conversationId TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
      listingId TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
      providerId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      openedAt TEXT NOT NULL,
      dueAt TEXT NOT NULL,
      respondedAt TEXT,
      missedAt TEXT,
      createdAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS pm104_due ON pm104_response_timers(missedAt,respondedAt,dueAt);
    CREATE INDEX IF NOT EXISTS pm104_provider_misses ON pm104_response_timers(providerId,missedAt);
    CREATE TABLE IF NOT EXISTS listing_response_suspensions (
      listingId TEXT PRIMARY KEY REFERENCES listings(id) ON DELETE CASCADE,
      providerId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,
      suspendedAt TEXT NOT NULL,
      missCount INTEGER NOT NULL
    );
  `);
}

/** Start the timer on the first customer message, or stop it on the provider's reply. */
export function recordPm104ConversationMessage(store: Store, conversationId: string, authorId: string) {
  const thread = store.get<{ kind: string; contextId: string; customerId: string; providerId: string }>(
    "SELECT kind,contextId,customerId,providerId FROM conversations WHERE id=?",
    conversationId,
  );
  if (!thread || thread.kind !== "listing") return;
  const at = new Date().toISOString();
  if (authorId === thread.providerId) {
    // A real reply means the author is back and ready to accept new requests.
    // Clear only the response-timeout pause; moderation/account restrictions remain.
    const suspension = store.get<{ title: string }>(
      "SELECT l.title FROM listing_response_suspensions rs JOIN listings l ON l.id=rs.listingId WHERE rs.listingId=? AND rs.providerId=?",
      thread.contextId,
      thread.providerId,
    );
    if (suspension) {
      store.run(
        "DELETE FROM listing_response_suspensions WHERE listingId=? AND providerId=?",
        thread.contextId,
        thread.providerId,
      );
      store.notify(
        thread.providerId,
        `Объявление «${suspension.title}» снова доступно на витрине: вы ответили клиенту и возобновили приём заказов.`,
        `/dashboard/messages/${conversationId}`,
      );
    }
    store.run(
      "UPDATE pm104_response_timers SET respondedAt=COALESCE(respondedAt,?) WHERE conversationId=? AND missedAt IS NULL AND dueAt>?",
      at,
      conversationId,
      at,
    );
    return;
  }
  if (authorId !== thread.customerId) return;
  const openedAt = store.get<{ openedAt: string }>(
    "SELECT openedAt FROM pm104_response_timers WHERE conversationId=?",
    conversationId,
  );
  if (openedAt) return;
  store.run(
    "INSERT OR IGNORE INTO pm104_response_timers(conversationId,listingId,providerId,openedAt,dueAt,createdAt) VALUES (?,?,?,?,?,?)",
    conversationId,
    thread.contextId,
    thread.providerId,
    at,
    responseDeadline(at),
    at,
  );
}

/** Run every minute. Each unanswered conversation can count as one missed response. */
export function checkPm104Timeouts(store: Store, at = new Date()) {
  const due = store.all<TimerRow>(
    `SELECT conversationId,listingId,providerId,dueAt FROM pm104_response_timers
     WHERE missedAt IS NULL AND respondedAt IS NULL AND dueAt<=? ORDER BY dueAt,conversationId`,
    at.toISOString(),
  );
  for (const timer of due) {
    store.transaction(() => {
      const claimed = store.run(
        "UPDATE pm104_response_timers SET missedAt=? WHERE conversationId=? AND missedAt IS NULL AND respondedAt IS NULL",
        at.toISOString(),
        timer.conversationId,
      );
      if (!claimed.changes) return;
      const since = new Date(at.getTime() - WINDOW_DAYS * 24 * 60 * 60_000).toISOString();
      const count = store.get<{ count: number }>(
        "SELECT COUNT(*) count FROM pm104_response_timers WHERE providerId=? AND missedAt>=?",
        timer.providerId,
        since,
      )?.count ?? 0;
      if (count < 3) {
        store.notify(
          timer.providerId,
          `Вы пропустили срок ответа на отклик. За 30 дней: ${count} из 3.`,
          `/dashboard/messages/${timer.conversationId}`,
        );
        return;
      }
      const inserted = store.run(
        "INSERT OR IGNORE INTO listing_response_suspensions(listingId,providerId,reason,suspendedAt,missCount) VALUES (?,?,?,?,?)",
        timer.listingId,
        timer.providerId,
        "Три пропуска срока ответа на отклики за 30 дней",
        at.toISOString(),
        count,
      );
      if (inserted.changes) {
        const listing = store.get<{ title: string }>("SELECT title FROM listings WHERE id=?", timer.listingId);
        store.notify(
          timer.providerId,
          `Объявление «${listing?.title ?? "Ваше объявление"}» приостановлено после ${count} пропусков ответа за 30 дней. Возобновите объявление в разделе «Мои объявления», когда будете готовы принимать заказы.`,
          `/dashboard/messages/${timer.conversationId}`,
        );
      }
    });
  }
  return due.length;
}

type EmailSender = (to: string, subject: string, text: string) => Promise<void>;

export function attachPm104NotificationChannels(
  store: Store,
  options: { botToken?: string; resendApiKey?: string; emailFrom?: string; origin: string },
) {
  const origin = options.origin.replace(/\/$/, "");
  const sendEmail: EmailSender | undefined = options.resendApiKey && options.emailFrom
    ? async (to, subject, text) => {
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${options.resendApiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ from: options.emailFrom, to: [to], subject, text }),
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) throw new Error(`Почтовый сервис ответил ${response.status}`);
      }
    : undefined;

  return store.subscribeNotifications((userId, text, href) => {
    if (!/^(Вы пропустили срок ответа на отклик|Объявление «.*» (?:приостановлено после|снова доступно на витрине:))/.test(text)) return;
    const user = store.get<{ email: string; name: string; verified: number }>(
      "SELECT email,name,verified FROM users WHERE id=?",
      userId,
    );
    if (!user) return;
    const preferences = store.get<{ emailMessages: number }>(
      "SELECT emailMessages FROM user_notification_preferences WHERE userId=?",
      userId,
    );
    if (sendEmail && preferences?.emailMessages !== 0 && user.verified &&
        user.email && !/@(telegram\.invalid|[^@]+\.invalid|[^@]+\.local)$/i.test(user.email)) {
      void sendEmail(
        user.email,
        "Уведомление Blizu о сроке ответа",
        `Здравствуйте, ${user.name}!\n\n${text}\n\nОткрыть Blizu: ${origin}${href}`,
      ).catch((error) => store.logError(error, { action: "email.response", userId }));
    }
    if (options.botToken) {
      const link = store.get<{ chatId: string }>(
        "SELECT chatId FROM telegram_chat_links WHERE userId=? AND revokedAt IS NULL",
        userId,
      );
      if (link) {
        void fetch(`https://api.telegram.org/bot${options.botToken}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: link.chatId,
            text: `${text}\n\n${origin}${href}`,
            disable_web_page_preview: true,
          }),
          signal: AbortSignal.timeout(10_000),
        }).then(async (response) => {
          if (!response.ok) throw new Error(`Telegram ответил ${response.status}`);
        }).catch((error) => store.logError(error, { action: "telegram.response", userId }));
      }
    }
  });
}
