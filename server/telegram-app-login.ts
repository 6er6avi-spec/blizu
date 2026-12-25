import { createHash, randomBytes, randomInt } from "node:crypto";
import type { Store } from "./db.js";
import { now } from "./db.js";
import { HttpError } from "./errors.js";
import type { TelegramIdentity } from "./social-auth.js";

// Login through the installed Telegram app (PM-83).
//
// 1. The site gives the browser a one-time bot link. The link alone signs nobody in.
// 2. The person presses Start. Only then the bot sends a login button and a code, and it
//    sends them to that person's own chat.
// 3. The button signs in the browser that opens it. The code works only in the browser that
//    started the login.
//
// So whoever sends a bot link to someone else gets nothing back: the button and the code
// arrive in the chat of the person who confirmed.
//
// A signed-in user gets the same link to add Telegram to their account (PM-86). Such a request
// remembers the account and can be finished only by a browser signed in to it. Otherwise a link
// sent to someone else would add that person's Telegram to the sender's account.

const START_PREFIX = "login-";
const START_MINUTES = 10;
const CONFIRMED_MINUTES = 5;
const MAX_CODE_ATTEMPTS = 5;

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

type LoginRequest = {
  startHash: string;
  browserHash: string;
  userId: string | null;
  telegramUserId: string;
  name: string;
  username: string;
  codeHash: string;
  attempts: number;
};

export function createTelegramLoginTable(store: Store) {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS telegram_login_requests (
      startHash TEXT PRIMARY KEY,
      browserHash TEXT NOT NULL,
      telegramUserId TEXT,
      name TEXT NOT NULL DEFAULT '',
      username TEXT NOT NULL DEFAULT '',
      linkHash TEXT UNIQUE,
      codeHash TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      expiresAt TEXT NOT NULL,
      createdAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS telegram_login_requests_expiry ON telegram_login_requests(expiresAt);
    CREATE INDEX IF NOT EXISTS telegram_login_requests_browser ON telegram_login_requests(browserHash);
  `);
  // The account Telegram is being added to; empty for a login.
  if (!store.all<{ name: string }>("PRAGMA table_info(telegram_login_requests)").some((column) => column.name === "userId"))
    store.db.exec("ALTER TABLE telegram_login_requests ADD COLUMN userId TEXT");
}

export const isTelegramLoginStart = (token: string) => token.startsWith(START_PREFIX);

export function createTelegramLoginUrl(store: Store, botUsername: string, browserState: string, userId?: string) {
  const token = START_PREFIX + randomBytes(32).toString("base64url");
  store.run("DELETE FROM telegram_login_requests WHERE expiresAt<=?", now());
  store.run(
    "INSERT INTO telegram_login_requests (startHash,browserHash,userId,expiresAt,createdAt) VALUES (?,?,?,?,?)",
    hash(token), hash(browserState), userId ?? null, inMinutes(START_MINUTES), now(),
  );
  return `https://t.me/${botUsername}?start=${token}`;
}

// Start was pressed. Returns null if the link has expired or was already used.
export function confirmTelegramLogin(store: Store, startToken: string, identity: TelegramIdentity) {
  const linkToken = randomBytes(32).toString("base64url");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const confirmed = store.run(
    `UPDATE telegram_login_requests SET telegramUserId=?,name=?,username=?,linkHash=?,codeHash=?,expiresAt=?
     WHERE startHash=? AND telegramUserId IS NULL AND expiresAt>?`,
    identity.id, identity.name, identity.username, hash(linkToken), hash(code), inMinutes(CONFIRMED_MINUTES),
    hash(startToken), now(),
  );
  if (!confirmed.changes) return null;
  const request = store.get<{ userId: string | null }>("SELECT userId FROM telegram_login_requests WHERE startHash=?", hash(startToken));
  return { linkToken, code, userId: request?.userId ?? null };
}

export function telegramLoginMessage(
  appOrigin: string,
  chatId: string,
  { linkToken, code, userId }: { linkToken: string; code: string; userId: string | null },
) {
  const url = `${appOrigin}/login/telegram#${linkToken}`;
  if (userId)
    return {
      chat_id: chatId,
      text:
        "Привязка Telegram к Blizu\n\nНажмите «Привязать Telegram», и вы сможете входить в свой аккаунт Blizu через Telegram.\n\n" +
        `Если сайт открыт в другом браузере, введите там код: ${code}\n\n` +
        `Кнопка и код действуют ${CONFIRMED_MINUTES} минут. Никому их не передавайте. Если вы не начинали привязку, ничего не нажимайте.`,
      reply_markup: { inline_keyboard: [[{ text: "Привязать Telegram", url }]] },
    };
  return {
    chat_id: chatId,
    text:
      "Вход в Blizu\n\nНажмите «Войти в Blizu», и сайт откроется уже с вашим аккаунтом.\n\n" +
      `Если страница входа открыта в другом браузере, введите там код: ${code}\n\n` +
      `Кнопка и код действуют ${CONFIRMED_MINUTES} минут. Никому их не передавайте. Если вы не начинали вход, ничего не нажимайте.`,
    // The token is in the fragment, so it does not get into server logs.
    reply_markup: {
      inline_keyboard: [[{ text: "Войти в Blizu", url }]],
    },
  };
}

function findByLink(store: Store, linkToken: string) {
  return store.get<LoginRequest>(
    "SELECT * FROM telegram_login_requests WHERE linkHash=? AND telegramUserId IS NOT NULL AND expiresAt>?",
    hash(linkToken), now(),
  );
}

// Lets the site show whose account is about to open. Does not use the link up.
export function previewTelegramLogin(store: Store, linkToken: string, browserState: unknown, currentUserId?: string) {
  const request = findByLink(store, linkToken);
  if (request) checkAccount(request, currentUserId);
  return request
    ? {
        name: request.name,
        linking: !!request.userId,
        sameBrowser: typeof browserState === "string" && hash(browserState) === request.browserHash,
      }
    : null;
}

// Checked before the request is used up, so it can still be finished in the right browser.
function checkAccount(request: LoginRequest, currentUserId?: string) {
  if (request.userId && request.userId !== currentUserId)
    throw new HttpError(403, "Чтобы привязать Telegram, откройте ссылку в браузере, где вы вошли в свой аккаунт Blizu, или введите там код от бота.");
}

// linkUserId: the account to add this Telegram to; null for a login.
function take(store: Store, request: LoginRequest, currentUserId?: string): { identity: TelegramIdentity; linkUserId: string | null } {
  checkAccount(request, currentUserId);
  store.run("DELETE FROM telegram_login_requests WHERE startHash=?", request.startHash);
  return {
    identity: { id: request.telegramUserId, name: request.name, username: request.username },
    linkUserId: request.userId,
  };
}

export function takeTelegramLoginByLink(store: Store, linkToken: string, currentUserId?: string) {
  const request = findByLink(store, linkToken);
  return request ? take(store, request, currentUserId) : null;
}

export function takeTelegramLoginByCode(store: Store, code: string, browserState: unknown, currentUserId?: string) {
  if (typeof browserState !== "string" || !browserState) return null;
  const request = store.get<LoginRequest>(
    `SELECT * FROM telegram_login_requests
     WHERE browserHash=? AND telegramUserId IS NOT NULL AND attempts<? AND expiresAt>?`,
    hash(browserState), MAX_CODE_ATTEMPTS, now(),
  );
  if (!request) return null;
  if (request.codeHash !== hash(code)) {
    store.run("UPDATE telegram_login_requests SET attempts=attempts+1 WHERE startHash=?", request.startHash);
    return null;
  }
  return take(store, request, currentUserId);
}
