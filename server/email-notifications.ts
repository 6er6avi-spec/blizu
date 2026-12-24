import type { Store } from "./db.js";
import { conversationOf, currentTraceId, isMessageNotification, newTraceId, withTrace } from "./logs.js";
import { isConversationActive } from "./conversation-presence.js";

type EmailSender = (to: string, subject: string, text: string) => Promise<void>;

type ConversationEmail = {
  messageId: string;
  email: string;
  recipientName: string;
  senderName: string;
  messageText: string;
  listingTitle: string;
};

export function createResendConversationEmailSender(apiKey: string, from: string): EmailSender {
  return async (to, subject, text) => {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from, to: [to], subject, text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Почтовый сервис ответил ${response.status}`);
  };
}

/**
 * Batches bursts of chat messages into one email per conversation.
 * Only verified, non-placeholder email addresses are eligible.
 */
export function attachConversationEmailNotifications(
  store: Store,
  // Not set if email is not configured on the server.
  sendEmail: EmailSender | undefined,
  origin: string,
  delayMs = 30_000,
) {
  const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; traceId: string }>();
  const baseUrl = origin.replace(/\/$/, "");

  const skip = (userId: string, href: string, reason: string) =>
    store.log({ action: "email.skip", result: "skipped", userId, conversationId: conversationOf(href), reason });

  const flush = async (userId: string, href: string, sendEmail: EmailSender) => {
    const match = /^\/dashboard\/messages\/([a-zA-Z0-9_-]+)$/.exec(href);
    if (!match) return skip(userId, href, "Письма для этого вида переписки не отправляются");
    const conversationId = match[1];
    if (isConversationActive(userId, conversationId)) return skip(userId, href, "У получателя открыта эта переписка");
    const preferences = store.get<{ emailMessages: number }>(
      "SELECT emailMessages FROM user_notification_preferences WHERE userId=?",
      userId,
    );
    if (preferences?.emailMessages === 0) return skip(userId, href, "Получатель отключил письма в настройках");
    const data = store.get<ConversationEmail>(
      `SELECT message.id messageId, recipient.email, recipient.name recipientName,
        author.name senderName, message.text messageText,
        COALESCE(listing.title, request.title, orders.title, 'Переписка') listingTitle
       FROM conversation_messages message
       JOIN conversations conversation ON conversation.id=message.conversationId
       JOIN users recipient ON recipient.id=?
       JOIN users author ON author.id=message.authorId
       LEFT JOIN listings listing ON conversation.kind='listing' AND listing.id=conversation.contextId
       LEFT JOIN requests request ON conversation.kind='request' AND request.id=conversation.contextId
       LEFT JOIN orders ON conversation.kind='order' AND orders.id=conversation.contextId
       WHERE conversation.id=? AND message.authorId<>?
       ORDER BY message.createdAt DESC, message.id DESC LIMIT 1`,
      userId, conversationId, userId,
    );
    if (!data) return skip(userId, href, "Сообщение не найдено");
    const eligible = store.get<{ verified: number }>(
      "SELECT verified FROM users WHERE id=? AND email=?",
      userId, data.email,
    );
    if (!eligible?.verified || /@(telegram\.invalid|[^@]+\.invalid|[^@]+\.local)$/i.test(data.email))
      return skip(userId, href, "У получателя нет подтверждённого email");
    const subject = `Новое сообщение в Blizu: ${data.listingTitle}`;
    const text = [
      `Здравствуйте, ${data.recipientName}!`,
      `${data.senderName} отправил(а) вам сообщение в Blizu:`,
      "",
      data.messageText,
      "",
      `Открыть переписку: ${baseUrl}${href}`,
      "",
      "Это автоматическое уведомление. Ответьте в переписке на сайте Blizu.",
    ].join("\n");
    const about = { userId, conversationId, messageId: data.messageId, details: { purpose: "message" as const } };
    store.log({ ...about, action: "email.request", result: "started" });
    const startedAt = performance.now();
    try {
      await sendEmail(data.email, subject, text);
      store.log({ ...about, action: "email.response", durationMs: performance.now() - startedAt });
    } catch (error) {
      store.logError(error, { ...about, action: "email.response", durationMs: performance.now() - startedAt });
    }
  };

  const unsubscribe = store.subscribeNotifications((userId, text, href) => {
    if (!isMessageNotification(text)) return;
    if (!sendEmail) return skip(userId, href, "Почта не настроена на сервере");
    if (!text.startsWith("Новое сообщение: ")) return skip(userId, href, "Для сообщений, написанных через бота, письмо не отправляется");
    if (!href.startsWith("/dashboard/messages/")) return skip(userId, href, "Письма для этого вида переписки не отправляются");
    const key = `${userId}: ${href}`;
    const existing = pending.get(key);
    if (existing) {
      clearTimeout(existing.timer);
      withTrace(existing.traceId, () => skip(userId, href, "Объединено с письмом о следующем сообщении"));
    }
    const timer = setTimeout(() => {
      pending.delete(key);
      void flush(userId, href, sendEmail).catch((error) => {
        store.logError(error, { action: "email.response", userId, conversationId: conversationOf(href) });
      });
    }, delayMs);
    timer.unref?.();
    pending.set(key, { timer, traceId: currentTraceId() ?? newTraceId() });
  });

  return () => {
    unsubscribe();
    for (const [key, { timer, traceId }] of pending) {
      clearTimeout(timer);
      const [userId, href] = key.split(": ");
      withTrace(traceId, () => skip(userId, href, "Сервер перезапускался, пока письмо ждало отправки"));
    }
    pending.clear();
  };
}
