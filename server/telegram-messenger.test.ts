import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseTelegramPrivateTextUpdate,
  parseTelegramStartToken,
  verifyTelegramWebhookSecret,
} from "./telegram-messenger.js";

test("Telegram webhook secret comparison requires a configured matching secret", () => {
  assert.equal(verifyTelegramWebhookSecret("secret-value", "secret-value"), true);
  assert.equal(verifyTelegramWebhookSecret("wrong", "secret-value"), false);
  assert.equal(verifyTelegramWebhookSecret(undefined, "secret-value"), false);
  assert.equal(verifyTelegramWebhookSecret("secret-value", ""), false);
});

test("only private human text messages are normalized", () => {
  const valid = parseTelegramPrivateTextUpdate({
    update_id: 123,
    message: {
      chat: { id: 456, type: "private" },
      from: { id: 456, is_bot: false },
      text: "  Привет, Blizu!  ",
    },
  });
  assert.deepEqual(valid, {
    updateId: 123,
    chatId: "456",
    fromId: "456",
    text: "Привет, Blizu!",
    replyToMessageId: null,
  });
  assert.equal(parseTelegramPrivateTextUpdate({ update_id: 1, message: {
    chat: { id: -100, type: "supergroup" }, from: { id: 2 }, text: "hi",
  } }), null);
  assert.equal(parseTelegramPrivateTextUpdate({ update_id: 2, message: {
    chat: { id: 1, type: "private" }, from: { id: 1, is_bot: true }, text: "hi",
  } }), null);
  assert.equal(parseTelegramPrivateTextUpdate({ update_id: 3, message: {
    chat: { id: 1, type: "private" }, from: { id: 1 }, photo: [],
  } }), null);
  assert.equal(parseTelegramPrivateTextUpdate({ update_id: 4, message: {
    chat: { id: 1, type: "private" }, from: { id: 1 }, text: " ".repeat(4),
  } }), null);
});

test("Telegram start command accepts only opaque URL-safe tokens", () => {
  assert.equal(parseTelegramStartToken("/start AbCdEf0123456789_-AbCdEf"), "AbCdEf0123456789_-AbCdEf");
  assert.equal(parseTelegramStartToken("/start"), null);
  assert.equal(parseTelegramStartToken("/start short"), null);
  assert.equal(parseTelegramStartToken("/start token with spaces"), null);
  assert.equal(parseTelegramStartToken("hello"), null);
});
