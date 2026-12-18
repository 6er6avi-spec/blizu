import { timingSafeEqual } from "node:crypto";

export type TelegramPrivateTextUpdate = {
  updateId: number;
  chatId: string;
  fromId: string;
  text: string;
  replyToMessageId: number | null;
};

function constantTimeTextEqual(actual: string, expected: string) {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyTelegramWebhookSecret(
  actual: string | undefined,
  expected: string,
) {
  return Boolean(expected) && Boolean(actual) && constantTimeTextEqual(actual!, expected);
}

export function parseTelegramPrivateTextUpdate(
  input: unknown,
): TelegramPrivateTextUpdate | null {
  if (!input || typeof input !== "object") return null;
  const update = input as Record<string, unknown>;
  if (!Number.isSafeInteger(update.update_id) || Number(update.update_id) < 0)
    return null;
  const message = update.message;
  if (!message || typeof message !== "object") return null;
  const item = message as Record<string, unknown>;
  const chat = item.chat;
  const from = item.from;
  if (!chat || typeof chat !== "object" || !from || typeof from !== "object")
    return null;
  const chatData = chat as Record<string, unknown>;
  const fromData = from as Record<string, unknown>;
  if (
    chatData.type !== "private" ||
    !Number.isSafeInteger(chatData.id) ||
    !Number.isSafeInteger(fromData.id) ||
    fromData.is_bot === true ||
    typeof item.text !== "string"
  ) return null;
  const text = item.text.trim();
  if (!text || text.length > 4096) return null;
  return {
    updateId: Number(update.update_id),
    chatId: String(chatData.id),
    fromId: String(fromData.id),
    text,
    replyToMessageId: item.reply_to_message && typeof item.reply_to_message === "object" && Number.isSafeInteger((item.reply_to_message as Record<string, unknown>).message_id)
      ? Number((item.reply_to_message as Record<string, unknown>).message_id)
      : null,
  };
}

export function parseTelegramStartToken(text: string) {
  const match = /^\/start(?:\s+([A-Za-z0-9_-]{20,128}))?\s*$/.exec(text);
  return match?.[1] ?? null;
}
