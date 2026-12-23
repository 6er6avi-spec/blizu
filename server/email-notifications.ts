import type { Store } from "./db.js";
import { isConversationActive } from "./conversation-presence.js";

type EmailSender = (to: string, subject: string, text: string) => Promise<void>;

type ConversationEmail = {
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
    if (!response.ok) throw new Error("Email provider rejected the notification.");
  };
}

/**
 * Batches bursts of chat messages into one email per conversation.
 * Only verified, non-placeholder email addresses are eligible.
 */
export function attachConversationEmailNotifications(
  store: Store,
  sendEmail: EmailSender,
  origin: string,
  delayMs = 30_000,
) {
  const pending = new Map<string, ReturnType<typeof setTimeout>>();
  const baseUrl = origin.replace(/\/$/, "");

  const flush = async (userId: string, href: string) => {
    const match = /^\/dashboard\/messages\/([a-zA-Z0-9_-]+)$/.exec(href);
    if (!match) return;
    const conversationId = match[1];
    if (isConversationActive(userId, conversationId)) return;
    const preferences = store.get<{ emailMessages: number }>(
      "SELECT emailMessages FROM user_notification_preferences WHERE userId=?",
      userId,
    );
    if (preferences?.emailMessages === 0) return;
    const data = store.get<ConversationEmail>(
      `SELECT recipient.email, recipient.name recipientName,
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
    if (!data) return;
    const eligible = store.get<{ verified: number }>(
      "SELECT verified FROM users WHERE id=? AND email=?",
      userId, data.email,
    );
    if (!eligible?.verified || /@(telegram\.invalid|[^@]+\.invalid|[^@]+\.local)$/i.test(data.email))
      return;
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
    await sendEmail(data.email, subject, text);
  };

  const unsubscribe = store.subscribeNotifications((userId, text, href) => {
    if (!text.startsWith("Новое сообщение: ") || !href.startsWith("/dashboard/messages/"))
      return;
    const key = `${userId}: ${href}`;
    const existing = pending.get(key);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      pending.delete(key);
      void flush(userId, href).catch((error) => {
        console.error("Conversation email notification failed", error);
      });
    }, delayMs);
    timer.unref?.();
    pending.set(key, timer);
  });

  return () => {
    unsubscribe();
    for (const timer of pending.values()) clearTimeout(timer);
    pending.clear();
  };
}
