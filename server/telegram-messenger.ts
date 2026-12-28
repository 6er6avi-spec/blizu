import { timingSafeEqual } from "node:crypto";

export type TelegramPrivateTextUpdate = {
  updateId: number;
  chatId: string;
  fromId: string;
  text: string;
  replyToMessageId: number | null;
  photoFileId?: string;
  photoFileSize?: number;
  unsupportedMedia?: string;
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
  if (!Number.isSafeInteger(update.update_id) || Number(update.update_id) < 0) return null;
  const message = update.message;
  if (!message || typeof message !== "object") return null;
  const item = message as Record<string, unknown>;
  const chat = item.chat;
  const from = item.from;
  if (!chat || typeof chat !== "object" || !from || typeof from !== "object") return null;
  const chatData = chat as Record<string, unknown>;
  const fromData = from as Record<string, unknown>;
  if (chatData.type !== "private" || !Number.isSafeInteger(chatData.id) ||
      !Number.isSafeInteger(fromData.id) || fromData.is_bot === true) return null;

  const text = (typeof item.text === "string" ? item.text : typeof item.caption === "string" ? item.caption : "").trim();
  if (text.length > 4096) return null;
  const photos = Array.isArray(item.photo) ? item.photo : [];
  const photo = photos.filter((value): value is Record<string, unknown> =>
    Boolean(value) && typeof value === "object" &&
    typeof (value as Record<string, unknown>).file_id === "string")
    .sort((left, right) => Number(right.file_size ?? 0) - Number(left.file_size ?? 0))[0];
  const mediaKeys = ["document", "video", "animation", "audio", "voice", "video_note", "sticker"];
  const unsupportedMedia = mediaKeys.find((key) => item[key] !== undefined) ?? undefined;
  if (!text && !photo && !unsupportedMedia) return null;

  const reply = item.reply_to_message && typeof item.reply_to_message === "object"
    ? (item.reply_to_message as Record<string, unknown>).message_id : null;
  return {
    updateId: Number(update.update_id),
    chatId: String(chatData.id),
    fromId: String(fromData.id),
    text: text || (photo ? "Фото из Telegram" : ""),
    replyToMessageId: Number.isSafeInteger(reply) ? Number(reply) : null,
    ...(photo ? {
      photoFileId: String(photo.file_id),
      ...(Number.isSafeInteger(photo.file_size) ? { photoFileSize: Number(photo.file_size) } : {}),
    } : {}),
    ...(unsupportedMedia ? { unsupportedMedia } : {}),
  };
}

export function parseTelegramStartToken(text: string) {
  const match = /^\/start(?:\s+([A-Za-z0-9_-]{20,128}))?\s*$/.exec(text);
  return match?.[1] ?? null;
}
