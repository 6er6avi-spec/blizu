import express, {
  type Request,
  type Response,
  type NextFunction,
} from "express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import {
  CATEGORIES,
  CITIES,
  STATUS_LABELS,
  isMarketplaceUser,
  type AccountProfile,
  type User,
  type Listing,
  type Order,
  type OrderStatus,
  type ServiceRequest,
  type Offer,
  type Incident,
} from "../shared/types.js";
import { Store, now, seedDemo, seedDemoOperator } from "./db.js";
import { seedDemoCatalog } from "./demo-catalog.js";
import { HttpError } from "./errors.js";
export { HttpError } from "./errors.js";
import {
  isBlocked,
  operatorAccessSql,
  VISIBLE_LISTING_SQL,
} from "./moderation.js";
import { registerOperatorRoutes } from "./operator.js";
import { attachListingSources } from "./listing-sources.js";
import { createListingEditor, isListingImageFile } from "./listing-editor.js";
import { maxListingPhotoBytes, maxListingPhotos } from "../shared/listing-edit.js";
import { createListingPreviews } from "./listing-previews.js";
import { registerListingDealRoutes } from "./listing-deals.js";
import { registerConversationRoutes } from "./listing-conversations.js";
import { closeRequest, requestUpdate, updateRequest } from "./request-author.js";
import { linkEarlierTelegramUsers, linkTelegramChatOnLogin, registerTelegramBridge, logRecipient, sendTelegramConversationMessage } from "./telegram-bridge.js";
import {
  createTelegramLoginUrl,
  previewTelegramLogin,
  takeTelegramLoginByCode,
  takeTelegramLoginByLink,
} from "./telegram-app-login.js";
import { safeTextEqual, verifyGoogleIdToken, verifyTelegramLoginData, type TelegramIdentity } from "./social-auth.js";
import { registerClientErrors, registerRequestLog } from "./request-log.js";
import { registerAssistant, type AssistantConfig } from "./assistant.js";
import { ONLINE, expandServiceArea } from "../shared/service-area.js";
import { markConversationActive } from "./conversation-presence.js";
import { registerMessengerInterestRoutes } from "./messenger-interest.js";
import { registerListingDescriptionRoute } from "./perplexity-listing.js";

const scryptAsync = promisify(scrypt);
const userSelect = "id,name,email,city,role,contact,rating,verified";
const listingsSelect = `SELECT l.*,u.name providerName,u.rating providerRating,(SELECT COUNT(*) FROM order_reviews r WHERE r.revieweeId=u.id) providerReviewCount,u.verified providerVerified,EXISTS(SELECT 1 FROM listing_response_suspensions rs WHERE rs.listingId=l.id AND rs.providerId=l.providerId) responseSuspended,CASE WHEN EXISTS(SELECT 1 FROM listing_service_cities sc WHERE sc.listingId=l.id) THEN (SELECT json_group_array(city) FROM listing_service_cities sc WHERE sc.listingId=l.id) ELSE json_array(l.city) END serviceCities FROM listings l JOIN users u ON u.id=l.providerId`;
const requestsSelect = `SELECT r.*,u.name customerName,(SELECT COUNT(*) FROM offers o WHERE o.requestId=r.id) offerCount,(SELECT COUNT(*) FROM orders d WHERE d.requestId=r.id) selectedPerformers,CASE WHEN EXISTS(SELECT 1 FROM request_service_cities sc WHERE sc.requestId=r.id) THEN (SELECT json_group_array(city) FROM request_service_cities sc WHERE sc.requestId=r.id) ELSE json_array(r.city) END serviceCities FROM requests r JOIN users u ON u.id=r.customerId`;
const offersSelect = `SELECT o.*,u.name providerName,u.rating providerRating,(SELECT COUNT(*) FROM order_reviews r WHERE r.revieweeId=u.id) providerReviewCount FROM offers o JOIN users u ON u.id=o.providerId`;
const ordersSelect = `SELECT o.*,c.name customerName,p.name providerName,c.contact customerContact,p.contact providerContact,c.rating customerRating,p.rating providerRating,(SELECT COUNT(*) FROM order_reviews r WHERE r.revieweeId=c.id) customerReviewCount,(SELECT COUNT(*) FROM order_reviews r WHERE r.revieweeId=p.id) providerReviewCount FROM orders o JOIN users c ON c.id=o.customerId JOIN users p ON p.id=o.providerId`;
const incidentsSelect = `SELECT i.*,o.title,c.name customerName,p.name providerName FROM incidents i JOIN orders o ON o.id=i.orderId JOIN users c ON c.id=o.customerId JOIN users p ON p.id=o.providerId`;
const category = z.enum(
  CATEGORIES.filter((c) => c.id !== "all").map((c) => c.id),
);
const city = z.enum(CITIES);
const serviceAreaType = z.enum(["selected", "coast", "country"]).default("selected");
const listingCity = z.enum([...CITIES, ONLINE]);
const jsonList = (value: unknown) => {
  if (typeof value === "string") { try { return JSON.parse(value); } catch { return []; } }
  return value;
};
const serviceCities = z.preprocess(jsonList, z.array(city).max(CITIES.length).default([]));
const listingServiceCities = z.preprocess(jsonList, z.array(listingCity).max(CITIES.length).default([]));
const cityList = z
  .string()
  .max(240)
  .transform((value) => [...new Set(value.split(",").filter(Boolean))])
  .pipe(
    z
      .array(listingCity)
      .max(CITIES.length)
      .refine((items) => !items.includes("Вся Черногория")),
  )
  .optional();
const text = (min = 1, max = 3000) => z.string().trim().min(min).max(max);
const money = z.number().finite().positive().max(1000000);
// Цена 0 означает «Бесплатно».
const listingPrice = z.number().finite().min(0).max(1000000);
const singlePriceType = (value: { negotiablePrice: boolean; exchange: boolean }) =>
  !(value.negotiablePrice && value.exchange);
const singlePriceTypeError = { message: "Выберите что-то одно: договорную цену или обмен." };
// Объявления, у которых есть точная цена, в том числе 0.
const exactPrice = `l.negotiablePrice=0 AND l.exchange=0 AND NOT EXISTS (SELECT 1 FROM listing_sources ls WHERE ls.listingId=l.id AND ls.priceKnown=0)`;
const telegramUsername = z
  .string()
  .trim()
  .max(64)
  .regex(
    /^(?:(?:@|(?:https?:\/\/)?t\.me\/)?[a-z][a-z0-9_]{3,31}\/?)?$/i,
    "Укажите имя пользователя Telegram, например @username.",
  )
  .transform((value) =>
    value.replace(/^(?:@|(?:https?:\/\/)?t\.me\/)|\/$/gi, ""),
  );
const viberNumber = z
  .string()
  .trim()
  .max(32)
  .transform((value) => value.replace(/[\s()-]/g, ""))
  .pipe(
    z
      .string()
      .regex(
        /^(?:\+[1-9]\d{7,14})?$/,
        "Укажите номер Viber с кодом страны, например +382…",
      ),
  );
const listingFields = z.object({
  title: text(5, 120),
  description: text(20, 5000),
  category,
  city: listingCity,
  serviceAreaType: z.enum(["selected", "coast", "country", "online"]).default("selected"),
  serviceCities: listingServiceCities,
  unit: text(1, 40),
  telegram: telegramUsername.default(""),
  viber: viberNumber.default(""),
});
const listingUpdate = listingFields.extend({
  title: text(1, 120),
  description: text(1, 5000),
  price: listingPrice.nullable(),
  negotiablePrice: z.boolean().default(false),
  exchange: z.boolean().default(false),
  revision: z.number().int().nonnegative(),
  photos: z.array(z.union([
    z.strictObject({ keep: z.string().min(1).max(300) }),
    z.strictObject({ upload: z.number().int().nonnegative() }),
  ])).max(maxListingPhotos),
}).strict().refine(singlePriceType, singlePriceTypeError);
const accountProfile = z.strictObject({
  name: text(2, 80),
  city,
  contact: text(0, 150),
  bio: text(0, 500),
  telegram: telegramUsername,
  viber: viberNumber,
  showListingContacts: z.boolean(),
});
type ProfileDetails = Pick<AccountProfile, "bio" | "telegram" | "viber"> & {
  showListingContacts: number;
};
const link = z
  .string()
  .url()
  .max(2000)
  .refine(
    (value) => /^https?:\/\//i.test(value),
    "Используйте ссылку http или https",
  );
export type AuthRequest = Request & { user?: User };
export type AppOptions = {
  store?: Store;
  demo?: boolean;
  production?: boolean;
  origin?: string;
  dataDir?: string;
  staleHours?: number;
  deliveryEnabled?: boolean;
  assistant?: AssistantConfig;
  perplexityApiKey?: string;
  requireCharter?: boolean;
  charterVersion?: string;
  emailCodePepper?: string;
  sendEmailCode?: (email: string, code: string) => Promise<void>;
  sendMessengerInterestEmail?: (to: string, subject: string, text: string) => Promise<void>;
  messengerInterestEmail?: string;
  telegramBotToken?: string;
  telegramBotUsername?: string;
  telegramWebhookSecret?: string;
  googleClientId?: string;
  googleClientSecret?: string;
  googleRedirectUri?: string;
};

export async function passwordHash(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${((await scryptAsync(password, salt, 64)) as Buffer).toString("hex")}`;
}
async function passwordMatches(password: string, hash: string) {
  const [salt, key] = hash.split(":");
  if (!salt || !key) return false;
  const calculated = (await scryptAsync(password, salt, 64)) as Buffer;
  const original = Buffer.from(key, "hex");
  return (
    calculated.length === original.length &&
    timingSafeEqual(calculated, original)
  );
}
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

export function createApp(options: AppOptions = {}) {
  const dataDir = resolve(options.dataDir ?? "data");
  const store = options.store ?? new Store(resolve(dataDir, "blizu.sqlite"));
  const demo = options.demo ?? false;
  const production = options.production ?? false;
  const deliveryEnabled = options.deliveryEnabled ?? false;
  const requireCharter = options.requireCharter ?? false;
  const charterVersion = options.charterVersion ?? "2026-12-15";
  const emailCodePepper = options.emailCodePepper ?? "";
  const sendEmailCode = options.sendEmailCode;
  const telegramBotToken = options.telegramBotToken ?? "";
  const telegramBotUsername = (options.telegramBotUsername ?? "").replace(/^@/, "");
  const googleClientId = options.googleClientId ?? "";
  const googleClientSecret = options.googleClientSecret ?? "";
  const appOrigin = options.origin ?? "http://localhost:5173";
  const googleRedirectUri = options.googleRedirectUri ?? (appOrigin + "/api/auth/google/callback");
  const publicListings = deliveryEnabled
    ? VISIBLE_LISTING_SQL
    : `${VISIBLE_LISTING_SQL} AND NOT (l.id='l-delivery' AND u.id='demo-logistic')`;
  if (
    production &&
    !demo &&
    store.get("SELECT id FROM users WHERE id LIKE 'demo-%'")
  )
    throw new Error(
      "A database with demo accounts cannot be used in production with ENABLE_DEMO=false. Use a clean production volume.",
    );
  if (demo) {
    seedDemo(store);
    seedDemoCatalog(store);
    seedDemoOperator(store);
  }
  const uploadDir = resolve(dataDir, "uploads");
  mkdirSync(uploadDir, { recursive: true });
  const listingPreview = createListingPreviews(uploadDir);
  const listingEditor = createListingEditor(store, uploadDir);
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", production ? 2 : 1);
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: "same-origin" },
    }),
  );
  registerRequestLog(app, store);
  app.use(express.json({ limit: "64kb" }));
  app.use(cookieParser());
  app.use(
    "/api",
    rateLimit({
      windowMs: 60_000,
      limit: 180,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      message: { error: "Слишком много запросов. Попробуйте через минуту." },
    }),
  );
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const origin = req.get("origin");
      const expected = options.origin ?? "http://localhost:5173";
      const devOrigins = ["http://localhost:5173", "http://127.0.0.1:5173"];
      if (
        req.get("sec-fetch-site") === "cross-site" ||
        (origin &&
          origin !== expected &&
          (production || !devOrigins.includes(origin)))
      )
        return next(new HttpError(403, "Запрос с другого сайта отклонён."));
      if (
        production &&
        !origin &&
        !req.is("application/json") &&
        req.method !== "GET"
      )
        return next(new HttpError(403, "Для этого запроса требуется Origin."));
    }
    next();
  });
  const hasAcceptedCharter = (userId: string) =>
    !requireCharter ||
    !!store.get(
      "SELECT userId FROM charter_acceptances WHERE userId=? AND version=?",
      userId,
      charterVersion,
    );
  app.use("/api", (req: AuthRequest, _res, next) => {
    const token = req.cookies.blizu_session;
    if (typeof token === "string") {
      const user = store.get<User>(
        `SELECT ${userSelect
          .split(",")
          .map((c) => `u.${c}`)
          .join(
            ",",
          )},(SELECT COUNT(*) FROM order_reviews r WHERE r.revieweeId=u.id) reviewCount,${operatorAccessSql("u")} isOperator FROM sessions s JOIN users u ON u.id=s.userId WHERE s.token=? AND s.expiresAt>? AND NOT EXISTS(SELECT 1 FROM account_restrictions ar WHERE ar.userId=u.id)`,
        digest(token),
        now(),
      );
      if (user)
        req.user = {
          ...user,
          verified: Boolean(user.verified),
          isOperator: Boolean(user.isOperator),
          charterAccepted: hasAcceptedCharter(user.id),
        };
    }
    next();
  });
  const requireAuthenticated = (req: AuthRequest, _res: Response, next: NextFunction) =>
    req.user
      ? next()
      : next(new HttpError(401, "Войдите в аккаунт, чтобы продолжить."));
  const requireUser = (req: AuthRequest, _res: Response, next: NextFunction) =>
    !req.user
      ? next(new HttpError(401, "Войдите в аккаунт, чтобы продолжить."))
      : !hasAcceptedCharter(req.user.id)
        ? next(new HttpError(428, "Для продолжения примите правила использования Blizu."))
        : next();
  const role =
    (required: string) =>
    (req: AuthRequest, _res: Response, next: NextFunction) =>
      !req.user
        ? next(new HttpError(401, "Войдите в аккаунт, чтобы продолжить."))
        : !hasAcceptedCharter(req.user.id)
          ? next(new HttpError(428, "Для продолжения примите правила использования Blizu."))
          : req.user.role === required
            ? next()
            : next(new HttpError(403, "Недостаточно прав для этого действия."));
  const requireMarketplaceUser = (
    req: AuthRequest,
    _res: Response,
    next: NextFunction,
  ) =>
    !req.user
      ? next(new HttpError(401, "Войдите в аккаунт, чтобы продолжить."))
      : !hasAcceptedCharter(req.user.id)
        ? next(new HttpError(428, "Для продолжения примите правила использования Blizu."))
        : isMarketplaceUser(req.user.role)
          ? next()
          : next(new HttpError(403, "Недостаточно прав для этого действия."));
  const authLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 30,
    message: { error: "Слишком много попыток. Попробуйте через 15 минут." },
  });
  const emailCodeLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Слишком много запросов кода. Попробуйте позже." },
  });
  function startSession(res: Response, userId: string) {
    res.locals.logUserId = userId;
    const restriction = store.get<{ reason: string }>(
      "SELECT reason FROM account_restrictions WHERE userId=?",
      userId,
    );
    if (restriction)
      throw new HttpError(
        403,
        `Аккаунт заблокирован. Причина: ${restriction.reason}`,
      );
    const token = randomBytes(32).toString("hex");
    store.run("DELETE FROM sessions WHERE expiresAt<?", now());
    store.run(
      "INSERT INTO sessions VALUES (?,?,?)",
      digest(token),
      userId,
      new Date(Date.now() + 7 * 86400000).toISOString(),
    );
    res.cookie("blizu_session", token, {
      httpOnly: true,
      secure: production,
      sameSite: "lax",
      maxAge: 7 * 86400000,
      path: "/",
    });
    const user = store.get<User>(
      `SELECT ${userSelect},(SELECT COUNT(*) FROM order_reviews r WHERE r.revieweeId=users.id) reviewCount,${operatorAccessSql("users")} isOperator FROM users WHERE id=?`,
      userId,
    )!;
    store.log({ action: "auth.login", userId, details: { path: res.req.path } });
    return {
      ...user,
      verified: Boolean(user.verified),
      isOperator: Boolean(user.isOperator),
      charterAccepted: hasAcceptedCharter(userId),
    };
  }
  function startAppealSession(res: Response, userId: string) {
    const restriction = store.get<{ reason: string }>(
      "SELECT reason FROM account_restrictions WHERE userId=?",
      userId,
    );
    if (!restriction) throw new HttpError(409, "Для этого аккаунта апелляция не требуется.");
    const token = randomBytes(32).toString("hex");
    store.run("DELETE FROM sessions WHERE expiresAt<?", now());
    store.run(
      "INSERT INTO sessions VALUES (?,?,?)",
      digest(token),
      userId,
      new Date(Date.now() + 15 * 60_000).toISOString(),
    );
    res.cookie("blizu_session", token, {
      httpOnly: true,
      secure: production,
      sameSite: "lax",
      maxAge: 15 * 60_000,
      path: "/",
    });
    return restriction.reason;
  }
  function getAppealSessionUser(req: AuthRequest) {
    const token = req.cookies.blizu_session;
    if (typeof token !== "string") return null;
    return store.get<User>(
      `SELECT u.* FROM sessions s
       JOIN users u ON u.id=s.userId
       WHERE s.token=? AND s.expiresAt>?`,
      digest(token),
      now(),
    );
  }
  function accessibleOrder(id: string, user: User): Order {
    const order = store.get<Order>(`${ordersSelect} WHERE o.id=?`, id);
    if (!order) throw new HttpError(404, "Заказ не найден.");
    if (
      user.role !== "arbiter" &&
      order.customerId !== user.id &&
      order.providerId !== user.id
    )
      throw new HttpError(403, "У вас нет доступа к этому заказу.");
    return order;
  }
  function openIncident(order: Order, description: string, evidence = "") {
    if (store.get("SELECT id FROM incidents WHERE orderId=?", order.id))
      throw new HttpError(409, "Инцидент по этому заказу уже существует.");
    const id = randomUUID();
    store.run(
      "INSERT INTO incidents (id,orderId,description,evidence,previousStatus,createdAt) VALUES (?,?,?,?,?,?)",
      id,
      order.id,
      description,
      evidence,
      order.status,
      now(),
    );
    store.run(
      "UPDATE orders SET status=?,updatedAt=? WHERE id=?",
      "disputed",
      now(),
      order.id,
    );
    store.event(order.id, "disputed", description);
    for (const userId of new Set([
      order.customerId,
      order.providerId,
      ...store
        .all<{ id: string }>("SELECT id FROM users WHERE role='arbiter'")
        .map((u) => u.id),
    ]))
      store.notify(
        userId,
        `Открыт спор: ${order.title}`,
        `/orders/${order.id}`,
      );
    return id;
  }
  function checkStaleOrders() {
    const threshold = new Date(
      Date.now() - (options.staleHours ?? 72) * 3600000,
    ).toISOString();
    const stale = store.all<Order>(
      `${ordersSelect} WHERE o.kind='delivery' AND o.status IN ('in_progress','in_transit') AND o.updatedAt<? AND NOT EXISTS (SELECT 1 FROM incidents WHERE orderId=o.id)`,
      threshold,
    );
    for (const order of stale)
      store.transaction(() =>
        openIncident(
          order,
          "Статус доставки долго не обновлялся. Создан автоматический инцидент для проверки арбитром.",
        ),
      );
    return stale.length;
  }

  app.get("/api/health", (_req, res) => {
    store.get("SELECT 1");
    res.json({ status: "ok" });
  });
  app.get("/api/meta", (_req, res) =>
    res.json({
      demo,
      deliveryEnabled,
      assistantEnabled: !!options.assistant,
      listingAiEnabled: !!options.perplexityApiKey,
      categories: CATEGORIES,
      cities: CITIES,
      stats: {
        imported:
          store.get<{ n: number }>(
            `SELECT COUNT(*) n FROM listing_sources ls JOIN listings l ON l.id=ls.listingId JOIN users u ON u.id=l.providerId WHERE ${VISIBLE_LISTING_SQL}`,
          )?.n ?? 0,
        listings: store.get<{ n: number }>(
          `SELECT COUNT(*) n FROM listings l JOIN users u ON u.id=l.providerId WHERE ${publicListings}`,
        )?.n,
        providers: store.get<{ n: number }>(
          "SELECT COUNT(*) n FROM users u WHERE (u.role='provider' OR EXISTS(SELECT 1 FROM listings l WHERE l.providerId=u.id)) AND u.id NOT LIKE 'source-%' AND u.id NOT IN (SELECT userId FROM account_restrictions)",
        )?.n,
        requests: store.get<{ n: number }>(
          `SELECT COUNT(*) n FROM requests WHERE status='open' AND customerId NOT IN (SELECT userId FROM account_restrictions)${deliveryEnabled ? "" : " AND kind='service'"}`,
        )?.n,
      },
    }),
  );
  app.get("/api/auth/me", (req: AuthRequest, res) =>
    res.json({ user: req.user ?? null }),
  );
  app.get("/api/auth/providers", (_req, res) =>
    res.json({
      emailCode: Boolean(sendEmailCode && emailCodePepper),
      telegram: Boolean(telegramBotToken && telegramBotUsername),
      telegramBotUsername: telegramBotToken && telegramBotUsername ? telegramBotUsername : null,
      google: Boolean(googleClientId && googleClientSecret),
    }),
  );
  app.get("/api/auth/identities", requireUser, (req: AuthRequest, res) =>
    res.json({
      providers: store
        .all<{ provider: string }>("SELECT provider FROM auth_identities WHERE userId=?", req.user!.id)
        .map((item) => item.provider),
    }),
  );
  function createOAuthState(provider: "telegram" | "google", nonce: string, verifier: string, userId?: string) {
    const state = randomBytes(32).toString("base64url");
    store.run("DELETE FROM oauth_states WHERE expiresAt<?", now());
    store.run(
      "INSERT INTO oauth_states (stateHash,provider,nonce,verifier,userId,expiresAt,createdAt) VALUES (?,?,?,?,?,?,?)",
      digest(state),
      provider,
      nonce,
      verifier,
      userId ?? null,
      new Date(Date.now() + 10 * 60_000).toISOString(),
      now(),
    );
    return state;
  }
  app.post("/api/auth/telegram/prepare", authLimiter, (req: AuthRequest, res) => {
    if (!telegramBotToken || !telegramBotUsername)
      throw new HttpError(404, "Вход через Telegram пока не настроен.");
    if (req.user && !hasAcceptedCharter(req.user.id))
      throw new HttpError(428, "Сначала примите правила использования Blizu.");
    const state = createOAuthState("telegram", "", "", req.user?.id);
    res.cookie("blizu_telegram_state", state, {
      httpOnly: true,
      secure: production,
      sameSite: "lax",
      maxAge: 10 * 60_000,
      path: "/api/auth/telegram",
    });
    res.json({
      botUsername: telegramBotUsername,
      authUrl: appOrigin + "/api/auth/telegram/callback?state=" + encodeURIComponent(state),
      // Needs the bot webhook, because the bot answers in the chat.
      appUrl: options.telegramWebhookSecret
        ? createTelegramLoginUrl(store, telegramBotUsername, state, req.user?.id)
        : null,
    });
  });
  app.get("/api/auth/telegram/callback", async (req: AuthRequest, res) => {
    const state = String(req.query.state ?? "");
    const cookieState = req.cookies.blizu_telegram_state;
    res.clearCookie("blizu_telegram_state", {
      httpOnly: true,
      secure: production,
      sameSite: "lax",
      path: "/api/auth/telegram",
    });
    if (!state || typeof cookieState !== "string" || !safeTextEqual(state, cookieState))
      throw new HttpError(400, "Проверка входа Telegram не пройдена. Повторите попытку.");
    const pending = store.get<{ provider: string; userId: string | null; expiresAt: string }>(
      "SELECT provider,userId,expiresAt FROM oauth_states WHERE stateHash=?",
      digest(state),
    );
    if (!pending || pending.provider !== "telegram" || pending.expiresAt <= now())
      throw new HttpError(401, "Сеанс входа Telegram истёк. Повторите попытку.");
    store.run("DELETE FROM oauth_states WHERE stateHash=?", digest(state));
    let identity;
    try {
      identity = verifyTelegramLoginData(req.query as Record<string, unknown>, telegramBotToken);
    } catch (error) {
      throw new HttpError(401, "Не удалось подтвердить аккаунт Telegram.", error);
    }
    if (pending.userId) {
      if (!req.user || req.user.id !== pending.userId || !hasAcceptedCharter(req.user.id))
        throw new HttpError(401, "Для привязки Telegram войдите в исходный аккаунт.");
      await addTelegramToAccount(pending.userId, identity);
      return res.redirect(appOrigin + "/dashboard/profile?auth=linked");
    }
    const result = await signInWithTelegram(res, identity);
    if ("blocked" in result && result.blocked)
      return res.redirect(appOrigin + "/?auth_error=account_blocked");
    res.redirect(appOrigin);
  });
  // Adds Telegram as one more way to sign in to an existing account.
  async function addTelegramToAccount(userId: string, identity: TelegramIdentity) {
    const linked = store.get<{ userId: string }>(
      "SELECT userId FROM auth_identities WHERE provider='telegram' AND providerUserId=?",
      identity.id,
    );
    if (linked && linked.userId !== userId)
      throw new HttpError(409, "Этот Telegram уже привязан к другому аккаунту.");
    const currentTelegram = store.get<{ providerUserId: string }>(
      "SELECT providerUserId FROM auth_identities WHERE userId=? AND provider='telegram'",
      userId,
    );
    if (currentTelegram && currentTelegram.providerUserId !== identity.id)
      throw new HttpError(409, "К аккаунту уже привязан другой Telegram.");
    store.run(
      "INSERT OR IGNORE INTO auth_identities (provider,providerUserId,userId,createdAt) VALUES ('telegram',?,?,?)",
      identity.id,
      userId,
      now(),
    );
    store.log({ action: "telegram.login", userId, reason: "Telegram привязан к аккаунту как способ входа" });
    // The profile opened next shows the connection, so wait for the result here.
    await linkTelegramChatOnLogin(store, telegramBotToken, userId, identity.id, identity.username);
  }
  // Both Telegram logins end here, so the same Telegram account always opens the same Blizu account.
  async function signInWithTelegram(res: Response, identity: TelegramIdentity) {
    const linked = store.get<{ userId: string }>(
      "SELECT userId FROM auth_identities WHERE provider='telegram' AND providerUserId=?",
      identity.id,
    );
    if (linked) {
      void linkTelegramChatOnLogin(store, telegramBotToken, linked.userId, identity.id, identity.username);
      const restriction = store.get<{ reason: string }>("SELECT reason FROM account_restrictions WHERE userId=?", linked.userId);
      if (restriction) {
        const reason = startAppealSession(res, linked.userId);
        const appeal = store.get<{ status: string; resolution: string; updatedAt: string }>(
          "SELECT status,resolution,updatedAt FROM reports WHERE reporterId=? AND targetType='user' AND targetId=? AND category='appeal' ORDER BY createdAt DESC LIMIT 1",
          linked.userId, linked.userId,
        );
        return { blocked: true, reason, appeal };
      }
      return { user: startSession(res, linked.userId) };
    }
    const email = "telegram-" + identity.id + "@telegram.blizu.invalid";
    const existingEmail = store.get<{ id: string }>("SELECT id FROM users WHERE email=?", email);
    if (existingEmail)
      throw new HttpError(409, "Не удалось создать аккаунт Telegram. Обратитесь в поддержку.");
    const id = randomUUID();
    const password = await passwordHash(randomBytes(32).toString("hex"));
    store.transaction(() => {
      store.run(
        "INSERT INTO users (id,name,email,password,city,role,contact,rating,verified,createdAt) VALUES (?,?,?,?,?,?,?,0,?,?)",
        id,
        identity.name || "Пользователь Telegram",
        email,
        password,
        "Будва",
        "customer",
        "",
        1,
        now(),
      );
      store.run(
        "INSERT INTO auth_identities (provider,providerUserId,userId,createdAt) VALUES ('telegram',?,?,?)",
        identity.id,
        id,
        now(),
      );
    });
    void linkTelegramChatOnLogin(store, telegramBotToken, id, identity.id, identity.username);
    return { user: startSession(res, id) };
  }
  const telegramLoginToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
  const telegramLoginExpired = "Ссылка для входа устарела или уже использована. Начните вход заново.";
  app.post("/api/auth/telegram/app/preview", authLimiter, (req: AuthRequest, res) => {
    const token = telegramLoginToken.safeParse(req.body?.token);
    const preview = token.success && previewTelegramLogin(store, token.data, req.cookies.blizu_telegram_state, req.user?.id);
    if (!preview) throw new HttpError(401, telegramLoginExpired);
    res.json(preview);
  });
  app.post("/api/auth/telegram/app/finish", authLimiter, async (req: AuthRequest, res) => {
    const token = telegramLoginToken.safeParse(req.body?.token);
    const code = z.string().regex(/^\d{6}$/).safeParse(req.body?.code);
    const confirmed = token.success
      ? takeTelegramLoginByLink(store, token.data, req.user?.id)
      : code.success
        ? takeTelegramLoginByCode(store, code.data, req.cookies.blizu_telegram_state, req.user?.id)
        : null;
    if (!confirmed)
      throw new HttpError(401, token.success ? telegramLoginExpired : "Код не подошёл или устарел. Проверьте код или начните вход заново.");
    if (confirmed.linkUserId) {
      if (!hasAcceptedCharter(confirmed.linkUserId))
        throw new HttpError(428, "Сначала примите правила использования Blizu.");
      await addTelegramToAccount(confirmed.linkUserId, confirmed.identity);
      return res.json({ user: req.user });
    }
    const result = await signInWithTelegram(res, confirmed.identity);
    res.json(result);
  });
  function googleAuthorizeUrl(state: string, nonce: string, verifier: string) {
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const params = new URLSearchParams({
      client_id: googleClientId,
      redirect_uri: googleRedirectUri,
      response_type: "code",
      scope: "openid email profile",
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    return "https://accounts.google.com/o/oauth2/v2/auth?" + params.toString();
  }
  function beginGoogleLogin(res: Response) {
    if (!googleClientId || !googleClientSecret)
      throw new HttpError(404, "Вход через Google пока не настроен.");
    const nonce = randomBytes(32).toString("base64url");
    const verifier = randomBytes(32).toString("base64url");
    const state = createOAuthState("google", nonce, verifier);
    res.cookie("blizu_google_state", state, {
      httpOnly: true,
      secure: production,
      sameSite: "lax",
      maxAge: 10 * 60_000,
      path: "/api/auth/google",
    });
    res.redirect(googleAuthorizeUrl(state, nonce, verifier));
  }
  app.get("/api/auth/google/start", authLimiter, (_req, res) => beginGoogleLogin(res));
  app.post("/api/auth/google/link", authLimiter, requireUser, (req: AuthRequest, res) => {
    if (!googleClientId || !googleClientSecret)
      throw new HttpError(404, "Вход через Google пока не настроен.");
    const nonce = randomBytes(32).toString("base64url");
    const verifier = randomBytes(32).toString("base64url");
    const state = createOAuthState("google", nonce, verifier, req.user!.id);
    res.cookie("blizu_google_state", state, {
      httpOnly: true,
      secure: production,
      sameSite: "lax",
      maxAge: 10 * 60_000,
      path: "/api/auth/google",
    });
    res.json({ url: googleAuthorizeUrl(state, nonce, verifier) });
  });
  app.get("/api/auth/google/callback", async (req: AuthRequest, res) => {
    const state = String(req.query.state ?? "");
    res.clearCookie("blizu_google_state", {
      httpOnly: true,
      secure: production,
      sameSite: "lax",
      path: "/api/auth/google",
    });
    if (!state)
      throw new HttpError(400, "Проверка входа Google не пройдена. Повторите попытку.");
    const pending = store.get<{ nonce: string; verifier: string; userId: string | null; expiresAt: string }>(
      "SELECT nonce,verifier,userId,expiresAt FROM oauth_states WHERE stateHash=? AND provider='google'",
      digest(state),
    );
    if (!pending || pending.expiresAt <= now())
      throw new HttpError(401, "Сеанс входа Google истёк. Повторите попытку.");
    store.run("DELETE FROM oauth_states WHERE stateHash=?", digest(state));
    if (req.query.error || typeof req.query.code !== "string")
      throw new HttpError(401, "Вход через Google был отменён или не завершён.");
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: req.query.code,
        client_id: googleClientId,
        client_secret: googleClientSecret,
        redirect_uri: googleRedirectUri,
        grant_type: "authorization_code",
        code_verifier: pending.verifier,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!tokenResponse.ok)
      throw new HttpError(401, "Google не подтвердил вход. Повторите попытку.", new Error(`Google ответил ${tokenResponse.status}`));
    const tokenData = await tokenResponse.json() as { id_token?: string };
    if (!tokenData.id_token)
      throw new HttpError(401, "Google не вернул подтверждение личности.");
    let identity;
    try {
      identity = await verifyGoogleIdToken(tokenData.id_token, googleClientId, pending.nonce);
    } catch (error) {
      throw new HttpError(401, "Не удалось проверить данные аккаунта Google.", error);
    }
    const linked = store.get<{ userId: string }>(
      "SELECT userId FROM auth_identities WHERE provider='google' AND providerUserId=?",
      identity.sub,
    );
    if (pending.userId) {
      if (!req.user || req.user.id !== pending.userId || !hasAcceptedCharter(req.user.id))
        throw new HttpError(401, "Для привязки Google войдите в исходный аккаунт.");
      if (linked && linked.userId !== pending.userId)
        throw new HttpError(409, "Этот Google уже привязан к другому аккаунту.");
      const currentGoogle = store.get<{ providerUserId: string }>(
        "SELECT providerUserId FROM auth_identities WHERE userId=? AND provider='google'",
        pending.userId,
      );
      if (currentGoogle && currentGoogle.providerUserId !== identity.sub)
        throw new HttpError(409, "К аккаунту уже привязан другой Google.");
      const emailOwner = store.get<{ id: string }>("SELECT id FROM users WHERE email=?", identity.email);
      if (emailOwner && emailOwner.id !== pending.userId)
        throw new HttpError(409, "Этот Google email уже используется другим аккаунтом. Автоматическое объединение запрещено.");
      store.run(
        "INSERT OR IGNORE INTO auth_identities (provider,providerUserId,userId,createdAt) VALUES ('google',?,?,?)",
        identity.sub,
        pending.userId,
        now(),
      );
      return res.redirect(appOrigin + "/dashboard/profile?auth=linked");
    }
    if (linked) {
      const restriction = store.get<{ reason: string }>("SELECT reason FROM account_restrictions WHERE userId=?", linked.userId);
      if (restriction) {
        startAppealSession(res, linked.userId);
        return res.redirect(appOrigin + "/?auth_error=account_blocked");
      }
      startSession(res, linked.userId);
      return res.redirect(appOrigin);
    }
    if (store.get("SELECT id FROM users WHERE email=?", identity.email))
      return res.redirect(appOrigin + "/?auth_error=google_email_exists");
    const id = randomUUID();
    const password = await passwordHash(randomBytes(32).toString("hex"));
    store.transaction(() => {
      store.run(
        "INSERT INTO users (id,name,email,password,city,role,contact,rating,verified,createdAt) VALUES (?,?,?,?,?,?,?,0,?,?)",
        id,
        identity.name,
        identity.email,
        password,
        "Будва",
        "customer",
        "",
        1,
        now(),
      );
      store.run(
        "INSERT INTO auth_identities (provider,providerUserId,userId,createdAt) VALUES ('google',?,?,?)",
        identity.sub,
        id,
        now(),
      );
    });
    startSession(res, id);
    res.redirect(appOrigin);
  });
  app.get("/api/auth/charter", (_req, res) =>
    res.json({
      version: charterVersion,
      title: "Правила использования Blizu",
      summary: [
        "Blizu помогает пользователям находить местные товары и услуги и связываться друг с другом.",
        "Пользователи самостоятельно проверяют исполнителей, согласуют условия и отвечают за свои договорённости.",
        "Оплата и возвраты происходят напрямую между сторонами; Blizu не принимает и не переводит деньги.",
        "Нельзя размещать незаконный, вводящий в заблуждение или нарушающий права других людей контент.",
        "Команда Blizu может ограничивать доступ и скрывать материалы при нарушении правил.",
      ],
      notice: "Это краткое описание для тестирования механизма согласия, а не утверждённый юридический документ. Полный текст правил и политики конфиденциальности необходимо согласовать до Production.",
    }),
  );
  app.post("/api/auth/charter/accept", requireAuthenticated, (req: AuthRequest, res) => {
    const input = z.object({ version: z.string().min(1).max(40) }).parse(req.body);
    if (input.version !== charterVersion)
      throw new HttpError(409, "Версия правил изменилась. Обновите страницу и повторите попытку.");
    store.run(
      "INSERT OR IGNORE INTO charter_acceptances (userId,version,acceptedAt) VALUES (?,?,?)",
      req.user!.id,
      charterVersion,
      now(),
    );
    res.json({ ok: true, version: charterVersion, accepted: true });
  });
  const profileDetails = (userId: string) =>
    store.get<ProfileDetails>(
      "SELECT bio,telegram,viber,showListingContacts FROM user_profiles WHERE userId=?",
      userId,
    );
  app.get("/api/notification-preferences", requireUser, (req: AuthRequest, res) => {
    const preferences = store.get<{ emailMessages: number; emailUpdates: number }>(
      "SELECT emailMessages,emailUpdates FROM user_notification_preferences WHERE userId=?",
      req.user!.id,
    );
    res.json({ emailMessages: preferences?.emailMessages !== 0, emailUpdates: preferences?.emailUpdates !== 0 });
  });
  app.patch("/api/notification-preferences", requireUser, (req: AuthRequest, res) => {
    const input = z.object({ emailMessages: z.boolean().optional(), emailUpdates: z.boolean().optional() })
      .strict().refine((value) => Object.keys(value).length > 0).parse(req.body);
    const current = store.get<{ emailMessages: number; emailUpdates: number }>(
      "SELECT emailMessages,emailUpdates FROM user_notification_preferences WHERE userId=?", req.user!.id,
    );
    const emailMessages = input.emailMessages ?? (current?.emailMessages !== 0);
    const emailUpdates = input.emailUpdates ?? (current?.emailUpdates !== 0);
    store.run(
      `INSERT INTO user_notification_preferences(userId,emailMessages,emailUpdates) VALUES (?,?,?)
       ON CONFLICT(userId) DO UPDATE SET emailMessages=excluded.emailMessages,emailUpdates=excluded.emailUpdates`,
      req.user!.id, Number(emailMessages), Number(emailUpdates),
    );
    res.json({ emailMessages, emailUpdates });
  });
  app.get("/api/profile", requireUser, (req: AuthRequest, res) => {
    const { id, name, city, contact } = req.user!;
    const details = profileDetails(id);
    const profile: AccountProfile = {
      name,
      city,
      contact,
      bio: details?.bio ?? "",
      telegram: details?.telegram ?? "",
      viber: details?.viber ?? "",
      showListingContacts: !!details?.showListingContacts,
    };
    res.json({
      profile,
      rating: req.user!.rating,
      reviewCount: store.get<{ n: number }>("SELECT COUNT(*) n FROM order_reviews WHERE revieweeId=?", id)?.n ?? 0,
      reviews: store.all("SELECT r.id,r.orderId,r.rating,r.text,r.createdAt,u.name reviewerName,u.rating reviewerRating,(SELECT COUNT(*) FROM order_reviews rr WHERE rr.revieweeId=u.id) reviewerReviewCount,o.title orderTitle FROM order_reviews r JOIN users u ON u.id=r.reviewerId JOIN orders o ON o.id=r.orderId WHERE r.revieweeId=? ORDER BY r.createdAt DESC", id),
    });
  });
  app.patch("/api/profile", requireUser, (req: AuthRequest, res) => {
    const profile = accountProfile.parse(req.body);
    const user = req.user!;
    store.transaction(() => {
      store.run(
        "UPDATE users SET name=?,city=?,contact=? WHERE id=?",
        profile.name,
        profile.city,
        profile.contact,
        user.id,
      );
      store.run(
        `INSERT INTO user_profiles(userId,bio,telegram,viber,showListingContacts)
        VALUES (?,?,?,?,?)
        ON CONFLICT(userId) DO UPDATE SET bio=excluded.bio,telegram=excluded.telegram,
          viber=excluded.viber,showListingContacts=excluded.showListingContacts`,
        user.id,
        profile.bio,
        profile.telegram,
        profile.viber,
        Number(profile.showListingContacts),
      );
    });
    res.json({
      profile,
      user: {
        ...user,
        name: profile.name,
        city: profile.city,
        contact: profile.contact,
      },
    });
  });
  app.post("/api/auth/register", authLimiter, async (req, res) => {
    const input = z
      .object({
        name: text(2, 80),
        email: z
          .email()
          .max(254)
          .transform((v) => v.toLowerCase()),
        password: z.string().min(10).max(128),
        city,
        role: z.enum(["customer", "provider"]).default("customer"),
        contact: text(3, 150),
      })
      .parse(req.body);
    if (store.get("SELECT id FROM users WHERE email=?", input.email))
      throw new HttpError(409, "Этот email уже зарегистрирован.");
    const id = randomUUID();
    const password = await passwordHash(input.password);
    store.run(
      "INSERT INTO users (id,name,email,password,city,role,contact,rating,createdAt) VALUES (?,?,?,?,?,?,?,0,?)",
      id,
      input.name,
      input.email,
      password,
      input.city,
      input.role,
      input.contact,
      now(),
    );
    res.status(201).json({ user: startSession(res, id) });
  });
  app.post("/api/auth/email/start", emailCodeLimiter, async (req, res) => {
    if (!sendEmailCode || !emailCodePepper)
      throw new HttpError(503, "Вход по email временно не настроен.");
    const input = z.object({
      email: z.email().max(254).transform((value) => value.toLowerCase()),
    }).parse(req.body);
    const previous = store.get<{ createdAt: string }>(
      "SELECT createdAt FROM email_login_codes WHERE email=?",
      input.email,
    );
    if (previous && Date.now() - Date.parse(previous.createdAt) < 60_000)
      throw new HttpError(429, "Подождите минуту перед повторной отправкой кода.");
    const code = String(randomInt(100000, 1000000));
    const codeHash = createHmac("sha256", emailCodePepper)
      .update(`${input.email}:${code}`)
      .digest("hex");
    store.run("DELETE FROM email_login_codes WHERE email=? OR expiresAt<?", input.email, now());
    store.run(
      "INSERT INTO email_login_codes (email,codeHash,expiresAt,attempts,createdAt) VALUES (?,?,?,?,?)",
      input.email,
      codeHash,
      new Date(Date.now() + 10 * 60_000).toISOString(),
      0,
      now(),
    );
    const about = {
      userId: store.get<{ id: string }>("SELECT id FROM users WHERE email=?", input.email)?.id,
      details: { purpose: "code" as const },
    };
    store.log({ ...about, action: "email.request", result: "started" });
    const startedAt = performance.now();
    try {
      await sendEmailCode(input.email, code);
      store.log({ ...about, action: "email.response", durationMs: performance.now() - startedAt });
    } catch (error) {
      store.logError(error, { ...about, action: "email.response", durationMs: performance.now() - startedAt });
      store.run("DELETE FROM email_login_codes WHERE email=?", input.email);
      throw new HttpError(503, "Не удалось отправить код. Попробуйте позже.");
    }
    res.json({ ok: true, message: "Если адрес доступен, код отправлен." });
  });
  app.post("/api/auth/email/verify", authLimiter, async (req, res) => {
    if (!emailCodePepper)
      throw new HttpError(503, "Вход по email временно не настроен.");
    const input = z.object({
      email: z.email().max(254).transform((value) => value.toLowerCase()),
      code: z.string().regex(/^\d{6}$/),
    }).parse(req.body);
    res.locals.logUserId = store.get<{ id: string }>("SELECT id FROM users WHERE email=?", input.email)?.id;
    const record = store.get<{ codeHash: string; expiresAt: string; attempts: number }>(
      "SELECT codeHash,expiresAt,attempts FROM email_login_codes WHERE email=?",
      input.email,
    );
    if (!record || record.expiresAt <= now() || record.attempts >= 5) {
      store.run("DELETE FROM email_login_codes WHERE email=?", input.email);
      throw new HttpError(401, "Код недействителен или истёк. Запросите новый.");
    }
    const expected = Buffer.from(record.codeHash, "hex");
    const actual = Buffer.from(
      createHmac("sha256", emailCodePepper).update(`${input.email}:${input.code}`).digest("hex"),
      "hex",
    );
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      const attempts = record.attempts + 1;
      if (attempts >= 5)
        store.run("DELETE FROM email_login_codes WHERE email=?", input.email);
      else
        store.run("UPDATE email_login_codes SET attempts=? WHERE email=?", attempts, input.email);
      throw new HttpError(401, "Код недействителен или истёк. Запросите новый.");
    }
    let user = store.get<User>("SELECT * FROM users WHERE email=?", input.email);
    store.transaction(() => {
      store.run("DELETE FROM email_login_codes WHERE email=?", input.email);
      if (!user) {
        const id = randomUUID();
        store.run(
          "INSERT INTO users (id,name,email,password,city,role,contact,rating,verified,createdAt) VALUES (?,?,?,?,?,?,?,0,?,?)",
          id,
          "Пользователь",
          input.email,
          `${randomBytes(16).toString("hex")}:${randomBytes(64).toString("hex")}`,
          "Будва",
          "customer",
          "",
          1,
          now(),
        );
        user = store.get<User>("SELECT * FROM users WHERE id=?", id);
      } else {
        store.run("UPDATE users SET verified=1 WHERE id=?", user.id);
      }
    });
    if (!user) throw new HttpError(500, "Не удалось создать аккаунт.");
    const restriction = store.get<{ reason: string }>("SELECT reason FROM account_restrictions WHERE userId=?", user.id);
    if (restriction) {
      const reason = startAppealSession(res, user.id);
      const appeal = store.get<{ status: string; resolution: string; updatedAt: string }>(
        "SELECT status,resolution,updatedAt FROM reports WHERE reporterId=? AND targetType='user' AND targetId=? AND category='appeal' ORDER BY createdAt DESC LIMIT 1",
        user.id, user.id,
      );
      return res.json({ blocked: true, reason, appeal });
    }
    res.json({ user: startSession(res, user.id) });
  });
  app.post("/api/profile/password", authLimiter, requireUser, async (req: AuthRequest, res) => {
    const input = z.object({ password: z.string().min(10).max(128) }).parse(req.body);
    const password = await passwordHash(input.password);
    store.run("UPDATE users SET password=? WHERE id=?", password, req.user!.id);
    res.json({ ok: true });
  });
  app.post("/api/auth/appeals/status", authLimiter, async (req, res) => {
    let userId = getAppealSessionUser(req)?.id;
    if (!userId) {
      const input = z.object({
        email: z.email().max(254).transform((value) => value.toLowerCase()),
        password: z.string().min(1).max(128),
      }).strict().parse(req.body);
      const user = store.get<User & { password: string }>("SELECT * FROM users WHERE email=?", input.email);
      const valid = await passwordMatches(input.password, user?.password ?? `${"0".repeat(32)}:${"0".repeat(128)}`);
      if (!user || !valid) throw new HttpError(401, "Неверный email или пароль.");
      userId = user.id;
    }
    const restriction = store.get<{ reason: string }>("SELECT reason FROM account_restrictions WHERE userId=?", userId);
    const appeal = store.get<{ status: string; resolution: string; updatedAt: string }>(
      "SELECT status,resolution,updatedAt FROM reports WHERE reporterId=? AND targetType='user' AND targetId=? AND category='appeal' ORDER BY createdAt DESC LIMIT 1",
      userId, userId,
    );
    res.json({ blocked: !!restriction, reason: restriction?.reason ?? "", appeal: appeal ?? null });
  });
  app.post("/api/auth/appeals", authLimiter, async (req, res) => {
    const input = z.object({
      description: text(10, 2000),
      email: z.email().max(254).transform((value) => value.toLowerCase()).optional(),
      password: z.string().min(1).max(128).optional(),
    }).strict().parse(req.body);
    let userId = getAppealSessionUser(req)?.id;
    if (!userId && input.email && input.password) {
      const user = store.get<User & { password: string }>("SELECT * FROM users WHERE email=?", input.email);
      const valid = await passwordMatches(input.password, user?.password ?? `${"0".repeat(32)}:${"0".repeat(128)}`);
      if (!user || !valid) throw new HttpError(401, "Неверный email или пароль.");
      userId = user.id;
    }
    if (!userId) throw new HttpError(401, "Подтвердите вход через email, Google или Telegram.");
    const restriction = store.get<{ reason: string }>("SELECT reason FROM account_restrictions WHERE userId=?", userId);
    if (!restriction) throw new HttpError(409, "Для этого аккаунта апелляция не требуется.");
    const existing = store.get<{ id: string }>(
      "SELECT id FROM reports WHERE reporterId=? AND targetType='user' AND targetId=? AND category='appeal' AND status='open'",
      userId, userId,
    );
    if (existing) throw new HttpError(409, "Ваша апелляция уже отправлена. Дождитесь ответа оператора.");
    const id = randomUUID();
    store.transaction(() => {
      store.run(
        "INSERT INTO reports (id,targetType,targetId,reporterId,category,description,createdAt,updatedAt) VALUES (?,'user',?,?,'appeal',?,?,?)",
        id, userId, userId, input.description, now(), now(),
      );
      for (const operator of store.all<{ userId: string }>(
        "SELECT userId FROM operator_access WHERE userId NOT IN (SELECT userId FROM account_restrictions)",
      ))
        store.notify(operator.userId, "Новая апелляция по блокировке аккаунта", "/operator?tab=reports&state=open");
    });
    res.status(201).json({ id, message: "Апелляция отправлена. Повторно отправить её можно будет после ответа оператора." });
  });
  app.post("/api/auth/login", authLimiter, async (req, res) => {
    const input = z
      .object({
        email: z.email().max(254),
        password: z.string().min(1).max(128),
      })
      .parse(req.body);
    const user = store.get<User & { password: string }>(
      "SELECT * FROM users WHERE email=?",
      input.email,
    );
    res.locals.logUserId = user?.id;
    // Run scrypt even for unknown emails to avoid a fast account enumeration path.
    const valid = await passwordMatches(
      input.password,
      user?.password ?? `${"0".repeat(32)}:${"0".repeat(128)}`,
    );
    if (!user || !valid) throw new HttpError(401, "Неверный email или пароль.");
    res.json({ user: startSession(res, user.id) });
  });
  if (demo)
    app.post("/api/auth/demo", authLimiter, (req, res) => {
      const { role } = z
        .object({
          role: z.enum(["customer", "provider", "arbiter", "operator"]),
        })
        .parse(req.body);
      res.json({ user: startSession(res, `demo-${role}`) });
    });
  app.post("/api/auth/logout", (req: AuthRequest, res) => {
    if (typeof req.cookies.blizu_session === "string")
      store.run(
        "DELETE FROM sessions WHERE token=?",
        digest(req.cookies.blizu_session),
      );
    res.clearCookie("blizu_session", {
      path: "/",
      httpOnly: true,
      secure: production,
      sameSite: "lax",
    });
    res.json({ ok: true });
  });
  const listingChat = registerConversationRoutes(app, store, requireUser, publicListings, telegramBotToken, uploadDir);
  registerListingDealRoutes(app, store, requireUser, requireMarketplaceUser, listingChat);
  registerMessengerInterestRoutes(app, store, requireUser, {
    sendEmail: options.sendMessengerInterestEmail,
    adminEmail: options.messengerInterestEmail ?? "cap7goo@gmail.com",
  });
  registerTelegramBridge(app, store, requireUser, {
    botToken: telegramBotToken,
    botUsername: telegramBotUsername,
    webhookSecret: options.telegramWebhookSecret ?? "",
    appOrigin,
    uploadDir,
  });
  void linkEarlierTelegramUsers(store, telegramBotToken);

  function findListings(query: unknown) {
    const input = z
      .object({
        q: z.string().max(200).optional(),
        ids: z.string().max(11000).optional(),
        source: z.enum(["telegram", "demo"]).optional(),
        category: z.string().max(40).optional(),
        city: z.string().max(80).optional(),
        cities: cityList,
        sort: z
          .enum(["recommended", "newest", "price", "price_desc", "rating"])
          .default("recommended"),
        minPrice: z.coerce.number().min(0).max(1000000).optional(),
        maxPrice: z.coerce.number().min(0).max(1000000).optional(),
        minRating: z.coerce.number().min(0).max(5).optional(),
        verified: z.enum(["1"]).optional(),
        free: z.enum(["1"]).optional(),
        exchange: z.enum(["1"]).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(60),
        offset: z.coerce.number().int().min(0).max(100000).default(0),
      })
      .refine(
        (value) =>
          value.minPrice === undefined ||
          value.maxPrice === undefined ||
          value.minPrice <= value.maxPrice,
        { message: "Минимальная цена не должна быть выше максимальной" },
      )
      .parse(query);
    const where = [publicListings];
    const params: (string | number)[] = [];
    if (input.source === "telegram")
      where.push(
        "EXISTS (SELECT 1 FROM listing_sources ls WHERE ls.listingId=l.id)",
      );
    if (input.source === "demo")
      where.push(demo ? "u.id LIKE 'demo-%'" : "0=1");
    if (input.ids !== undefined) {
      const ids = z
        .array(z.string().min(1).max(100))
        .min(1)
        .max(100)
        .parse(input.ids.split(","));
      where.push(`l.id IN (${ids.map(() => "?").join(",")})`);
      params.push(...ids);
    }
    if (input.category && input.category !== "all") {
      where.push("l.category=?");
      params.push(input.category);
    }
    const cities = input.cities?.length
      ? input.cities
      : input.city && input.city !== "Вся Черногория" ? [input.city] : [];
    if (cities.length) {
      // Онлайн-услуга доступна из любого города, поэтому подходит к любому выбору.
      const areas = [...new Set([...cities, ONLINE])];
      const marks = areas.map(() => "?").join(",");
      where.push(`(l.city IN (${marks}) OR EXISTS(SELECT 1 FROM listing_service_cities sc WHERE sc.listingId=l.id AND sc.city IN (${marks})))`);
      params.push(...areas, ...areas);
    }
    const search = input.q?.trim();
    if (search) {
      where.push(
        "catalog_match(l.title || ' ' || l.description || ' ' || u.name || ' ' || COALESCE((SELECT ls.authorName FROM listing_sources ls WHERE ls.listingId=l.id),''),?)>0",
      );
      params.push(search);
    }
    if (input.minPrice !== undefined) {
      where.push(exactPrice);
      where.push("l.price>=?");
      params.push(input.minPrice);
    }
    if (input.maxPrice !== undefined) {
      where.push(exactPrice);
      where.push("l.price<=?");
      params.push(input.maxPrice);
    }
    if (input.minRating !== undefined) {
      where.push("u.rating>=?");
      params.push(input.minRating);
    }
    if (input.verified) where.push("u.verified=1");
    const withoutPayment = [
      ...(input.free ? [`(l.price=0 AND ${exactPrice})`] : []),
      ...(input.exchange ? ["l.exchange=1"] : []),
    ];
    if (withoutPayment.length) where.push(`(${withoutPayment.join(" OR ")})`);
    const total =
      store.get<{ count: number }>(
        `SELECT COUNT(*) AS count FROM listings l JOIN users u ON u.id=l.providerId WHERE ${where.join(" AND ")}`,
        ...params,
      )?.count ?? 0;
    const titleSearch = search && input.sort === "recommended" ? search : undefined;
    const relevance = titleSearch ? "catalog_match(l.title,?) DESC," : "";
    const ordering =
      input.sort === "price"
        ? "(l.negotiablePrice OR l.exchange) ASC,EXISTS(SELECT 1 FROM listing_sources ls WHERE ls.listingId=l.id AND ls.priceKnown=0) ASC,l.price ASC,l.id ASC"
        : input.sort === "price_desc"
          ? "(l.negotiablePrice OR l.exchange) ASC,EXISTS(SELECT 1 FROM listing_sources ls WHERE ls.listingId=l.id AND ls.priceKnown=0) ASC,l.price DESC,l.id ASC"
          : input.sort === "newest"
            ? "l.createdAt DESC,COALESCE((SELECT ls.messageId FROM listing_sources ls WHERE ls.listingId=l.id),0) DESC,l.id ASC"
            : input.sort === "rating"
              ? "u.rating DESC,l.reviewCount DESC,l.id ASC"
              : `${demo ? "CASE WHEN u.id LIKE 'demo-%' THEN 1 ELSE 0 END ASC," : ""}u.rating DESC,l.reviewCount DESC,l.createdAt DESC,l.id ASC`;
    const items = store
      .all<
        Omit<Listing, "tags" | "providerVerified"> & {
          tags: string;
          providerVerified: number;
        }
      >(
        `${listingsSelect} WHERE ${where.join(" AND ")} ORDER BY ${relevance}${ordering} LIMIT ? OFFSET ?`,
        ...params,
        ...(titleSearch ? [titleSearch] : []),
        input.limit,
        input.offset,
      )
      .map((l) => ({
        ...l,
        serviceCities: JSON.parse(String((l as any).serviceCities ?? "[]")),
        tags: JSON.parse(String(l.tags)),
        providerVerified: Boolean(l.providerVerified),
        negotiablePrice: Boolean(l.negotiablePrice),
        exchange: Boolean(l.exchange),
      }));
    return { items: attachListingSources(store, items), total };
  }
  if (options.assistant) registerAssistant(app, options.assistant, findListings, store);
  if (options.perplexityApiKey)
    registerListingDescriptionRoute(app, options.perplexityApiKey, requireUser);
  app.get("/api/listings", (req, res) => {
    res.json(findListings(req.query));
  });
  app.get("/api/listings/:id", (req: AuthRequest, res) => {
    const member = req.user && hasAcceptedCharter(req.user.id) ? req.user : undefined;
    const item = store.get<Record<string, unknown>>(
      `${listingsSelect} WHERE l.id=?`,
      String(req.params.id),
    );
    if (!item) throw new HttpError(404, "Предложение не найдено.");
    const hidden = store.get<{ reason: string }>(
      "SELECT reason FROM listing_moderation WHERE listingId=?",
      String(item.id),
    );
    const ownerBlocked = isBlocked(store, String(item.providerId));
    if (
      (hidden || ownerBlocked) &&
      member?.id !== item.providerId &&
      !member?.isOperator
    )
      throw new HttpError(404, "Предложение не найдено.");
    const listingContact =
      !hidden && !ownerBlocked
        ? store.get<{ telegram: string; viber: string }>(
            "SELECT telegram,viber FROM listing_contacts WHERE listingId=?",
            String(item.id),
          )
        : undefined;
    const providerProfile =
      !hidden && !ownerBlocked
        ? profileDetails(String(item.providerId))
        : undefined;
    const publicContact =
      listingContact ??
      (providerProfile?.showListingContacts &&
      (providerProfile.telegram || providerProfile.viber)
        ? { telegram: providerProfile.telegram, viber: providerProfile.viber }
        : undefined);
    res.json({
      item: attachListingSources(store, [
        {
          ...item,
          ...(publicContact && { publicContact }),
          ...(providerProfile?.bio && { providerBio: providerProfile.bio }),
          tags: JSON.parse(String(item.tags)),
          serviceCities: JSON.parse(String(item.serviceCities ?? "[]")),
          providerVerified: Boolean(item.providerVerified),
          negotiablePrice: Boolean(item.negotiablePrice),
        exchange: Boolean(item.exchange),
          ...(member?.id === item.providerId || member?.isOperator
            ? {
                hidden: !!hidden,
                ownerBlocked,
                moderationReason: hidden?.reason ?? "",
              }
            : {}),
        },
      ])[0],
    });
  });
  app.get("/api/listings/:id/edit", requireUser, (req: AuthRequest, res) => {
    res.set("Cache-Control", "no-store");
    res.json(listingEditor.read(String(req.params.id), req.user!.id));
  });
  const receiveListingPhotos = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxListingPhotoBytes, files: maxListingPhotos, fields: 1, fieldSize: 64 * 1024 },
  }).array("photos", maxListingPhotos);
  app.post("/api/listings/:id/resume", requireUser, (req: AuthRequest, res) => {
    const id = String(req.params.id);
    const listing = store.get<{ id: string; providerId: string; title: string }>(
      "SELECT id,providerId,title FROM listings WHERE id=?",
      id,
    );
    if (!listing) throw new HttpError(404, "Объявление не найдено.");
    if (listing.providerId !== req.user!.id)
      throw new HttpError(403, "Возобновить объявление может только его автор.");
    if (store.get("SELECT listingId FROM listing_moderation WHERE listingId=?", id))
      throw new HttpError(403, "Объявление скрыто модератором. Обратитесь в поддержку.");
    if (store.get("SELECT userId FROM account_restrictions WHERE userId=?", req.user!.id))
      throw new HttpError(403, "Для аккаунта действуют ограничения.");
    const resumed = store.run(
      "DELETE FROM listing_response_suspensions WHERE listingId=? AND providerId=?",
      id,
      req.user!.id,
    );
    if (!resumed.changes)
      throw new HttpError(409, "Объявление уже активно или не находится на паузе.");
    store.notify(
      req.user!.id,
      `Объявление «${listing.title}» снова доступно на витрине. Вы возобновили приём заказов.`,
      "/dashboard?tab=listings",
    );
    res.json({ id, resumed: true });
  });
  app.patch(
    "/api/listings/:id",
    requireUser,
    (req: AuthRequest, _res, next) => {
      listingEditor.read(String(req.params.id), req.user!.id);
      if (Number(req.get("content-length")) > maxListingPhotoBytes + 128 * 1024)
        throw new HttpError(413, "Общий размер новых фотографий превышает 5 МБ.");
      next();
    },
    receiveListingPhotos,
    async (req: AuthRequest, res) => {
      let body: unknown = req.body;
      if (req.is("multipart/form-data")) {
        try {
          body = JSON.parse(req.body.data);
        } catch (error) {
          throw new HttpError(400, "Некорректные данные объявления.", error);
        }
      }
      const id = String(req.params.id);
      await listingEditor.update(id, req.user!.id, listingUpdate.parse(body),
        (req.files as Express.Multer.File[] | undefined) ?? []);
      res.json({ id });
    },
  );
  app.get("/api/providers/:id", (req, res) => {
    const id = String(req.params.id);
    const provider = store.get<{
      id: string;
      name: string;
      city: string;
      verified: number;
      bio: string;
      rating: number;
      reviewCount: number;
    }>(
      `SELECT u.id,u.name,u.city,u.verified,u.rating,(SELECT COUNT(*) FROM order_reviews r WHERE r.revieweeId=u.id) reviewCount,COALESCE(p.bio,'') bio FROM users u
       LEFT JOIN user_profiles p ON p.userId=u.id
       WHERE u.id=? AND u.id NOT LIKE 'source-%'
       AND EXISTS(SELECT 1 FROM listings l WHERE l.providerId=u.id AND ${publicListings})
       AND NOT EXISTS(SELECT 1 FROM account_restrictions ar WHERE ar.userId=u.id)`,
      id,
    );
    if (!provider) throw new HttpError(404, "Профиль не найден.");
    const items = store
      .all<
        Record<string, unknown>
      >(`${listingsSelect} WHERE l.providerId=? AND ${publicListings} ORDER BY l.createdAt DESC,l.id DESC LIMIT 100`, id)
      .map((item) => ({
        ...item,
        tags: JSON.parse(String(item.tags)),
        serviceCities: JSON.parse(String(item.serviceCities ?? "[]")),
        providerVerified: Boolean(item.providerVerified),
        negotiablePrice: Boolean(item.negotiablePrice),
        exchange: Boolean(item.exchange),
      }));
    res.json({
      provider: { ...provider, verified: Boolean(provider.verified) },
      reviews: store.all("SELECT r.id,r.rating,r.text,r.createdAt,u.name reviewerName,u.rating reviewerRating,(SELECT COUNT(*) FROM order_reviews rr WHERE rr.revieweeId=u.id) reviewerReviewCount,o.title orderTitle FROM order_reviews r JOIN users u ON u.id=r.reviewerId JOIN orders o ON o.id=r.orderId WHERE r.revieweeId=? ORDER BY r.createdAt DESC LIMIT 50", id),
      items: attachListingSources(store, items),
    });
  });
  app.get("/api/listing-images/:id/:file", async (req: AuthRequest, res) => {
    const member = req.user && hasAcceptedCharter(req.user.id) ? req.user : undefined;
    const id = String(req.params.id),
      file = String(req.params.file);
    if (!isListingImageFile(file))
      throw new HttpError(404, "Фото не найдено.");
    const item = store.get<{
      providerId: string;
      photos: string;
      visible: number;
    }>(
      `SELECT l.providerId,COALESCE(e.photos,ls.photos,'[]') photos,(${VISIBLE_LISTING_SQL}) visible
       FROM listings l JOIN users u ON u.id=l.providerId
       LEFT JOIN listing_sources ls ON ls.listingId=l.id
       LEFT JOIN listing_edits e ON e.listingId=l.id WHERE l.id=?`,
      id,
    );
    if (
      !item ||
      (!item.visible &&
        !member?.isOperator &&
        member?.id !== item.providerId) ||
      !(JSON.parse(item.photos) as string[]).includes(
        `/api/listing-images/${id}/${file}`,
      )
    )
      throw new HttpError(404, "Фото не найдено.");
    const preview =
      req.query.variant === "card"
        ? await listingPreview(file).catch(() => null)
        : null;
    if (preview && item.visible) res.set("Cache-Control", "private, no-cache");
    res.sendFile(preview ?? resolve(uploadDir, "listings", file));
  });
  app.post(
    "/api/listings",
    requireUser,
    (req: AuthRequest, _res, next) => {
      if (Number(req.get("content-length")) > maxListingPhotoBytes + 128 * 1024)
        throw new HttpError(413, "Размер фотографии превышает 5 МБ.");
      next();
    },
    receiveListingPhotos,
    async (req: AuthRequest, res) => {
      let body: unknown = req.body;
      if (req.is("multipart/form-data")) {
        try {
          body = JSON.parse(req.body.data);
        } catch (error) {
          throw new HttpError(400, "Некорректные данные объявления.", error);
        }
      }
      const input = listingFields
        .extend({
          price: listingPrice.nullable(),
          negotiablePrice: z.boolean().default(false),
          exchange: z.boolean().default(false),
          image: z
            .enum([
              "repair",
              "food",
              "auto",
              "wellness",
              "business",
              "education",
              "market",
              "delivery",
              "home",
            ])
            .default("home"),
        })
        .refine(singlePriceType, singlePriceTypeError)
        .refine((value) => value.negotiablePrice || value.exchange || value.price !== null, {
          message: "Укажите цену или выберите «По договорённости», «Бесплатно» или «Обмен».",
        })
        .parse(body);
      const id = randomUUID();
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.reduce((total, file) => total + file.size, 0) > maxListingPhotoBytes)
        throw new HttpError(413, "Общий размер фотографий превышает 5 МБ.");
      store.transaction(() => {
        store.run(
          "INSERT INTO listings (id,providerId,title,description,category,city,price,negotiablePrice,exchange,unit,image,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
          id,
          req.user!.id,
          input.title,
          input.description,
          input.category,
          expandServiceArea(input.serviceAreaType, input.serviceCities ?? [input.city])[0] ?? input.city,
          input.exchange ? 0 : (input.price ?? 0),
          Number(input.negotiablePrice),
          Number(input.exchange),
          input.unit,
          `/images/${input.image}.jpg`,
          now(),
        );
        for (const serviceCity of expandServiceArea(input.serviceAreaType, input.serviceCities ?? [input.city]))
          store.run("INSERT OR IGNORE INTO listing_service_cities (listingId,city) VALUES (?,?)", id, serviceCity);
        if (input.telegram || input.viber) {
          store.run(
            "INSERT INTO listing_contacts (listingId,telegram,viber) VALUES (?,?,?)",
            id,
            input.telegram,
            input.viber,
          );
        }
      });
      try {
        if (files.length) {
          await listingEditor.update(
            id,
            req.user!.id,
            {
              ...input,
              revision: 0,
              photos: files.map((_, upload) => ({ upload })),
            },
            files,
          );
        }
      } catch (error) {
        store.run("DELETE FROM listings WHERE id=?", id);
        throw error;
      }
      res.status(201).json({ id });
    },
  );
  app.get("/api/favorites", requireUser, (req: AuthRequest, res) =>
    res.json({
      ids: store
        .all<{
          listingId: string;
        }>(
          `SELECT f.listingId FROM favorites f JOIN listings l ON l.id=f.listingId JOIN users u ON u.id=l.providerId WHERE f.userId=? AND ${VISIBLE_LISTING_SQL}`,
          req.user!.id,
        )
        .map((r) => r.listingId),
      items: attachListingSources(
        store,
        store
          .all<
            Record<string, unknown>
          >(`${listingsSelect} JOIN favorites f ON f.listingId=l.id WHERE f.userId=? AND ${VISIBLE_LISTING_SQL} ORDER BY l.createdAt DESC`, req.user!.id)
          .map((l) => ({
            ...l,
            tags: JSON.parse(String(l.tags)),
            serviceCities: JSON.parse(String(l.serviceCities ?? "[]")),
            providerVerified: Boolean(l.providerVerified),
            negotiablePrice: Boolean(l.negotiablePrice),
        exchange: Boolean(l.exchange),
          })),
      ),
    }),
  );
  app.put("/api/favorites/:id", requireUser, (req: AuthRequest, res) => {
    const { saved } = z.object({ saved: z.boolean() }).parse(req.body);
    if (!store.get("SELECT id FROM listings WHERE id=?", String(req.params.id)))
      throw new HttpError(404, "Предложение не найдено.");
    if (
      saved &&
      !store.get(
        `SELECT l.id FROM listings l JOIN users u ON u.id=l.providerId WHERE l.id=? AND ${VISIBLE_LISTING_SQL}`,
        String(req.params.id),
      )
    )
      throw new HttpError(404, "Предложение недоступно.");
    if (saved)
      store.run(
        "INSERT OR IGNORE INTO favorites VALUES (?,?)",
        req.user!.id,
        String(req.params.id),
      );
    else
      store.run(
        "DELETE FROM favorites WHERE userId=? AND listingId=?",
        req.user!.id,
        String(req.params.id),
      );
    res.json({ saved });
  });

  app.get("/api/requests", (req, res) => {
    const input = z
      .object({
        city: z.string().max(80).optional(),
        cities: cityList,
        q: z.string().trim().max(200).optional(),
        category: z.string().max(40).optional(),
        kind: z.enum(["service", "delivery"]).optional(),
      })
      .parse(req.query);
    const where = [
      "r.status='open'",
      "NOT EXISTS(SELECT 1 FROM account_restrictions ar WHERE ar.userId=r.customerId)",
    ];
    if (!deliveryEnabled) where.push("r.kind='service'");
    const params: string[] = [];
    if (input.cities?.length) {
      where.push(`(r.city IN (${input.cities.map(() => "?").join(",")}) OR EXISTS(SELECT 1 FROM request_service_cities sc WHERE sc.requestId=r.id AND sc.city IN (${input.cities.map(() => "?").join(",")})))`);
      params.push(...input.cities, ...input.cities);
    } else if (input.city && input.city !== "Вся Черногория") {
      where.push("(r.city=? OR EXISTS(SELECT 1 FROM request_service_cities sc WHERE sc.requestId=r.id AND sc.city=?))");
      params.push(input.city, input.city);
    }
    if (input.category && input.category !== "all") {
      where.push("r.category=?");
      params.push(input.category);
    }
    if (input.kind) {
      where.push("r.kind=?");
      params.push(input.kind);
    }
    if (input.q) {
      where.push("instr(casefold(r.title || ' ' || r.description),?)>0");
      params.push(input.q.toLocaleLowerCase("ru"));
    }
    const items = store.all<Record<string, unknown>>(
      `${requestsSelect} WHERE ${where.join(" AND ")} ORDER BY r.createdAt DESC LIMIT 100`,
      ...params,
    ).map((item) => ({ ...item, serviceCities: JSON.parse(String(item.serviceCities ?? "[]")) }));
    res.json({ items });
  });
  app.post("/api/requests", requireUser, (req: AuthRequest, res) => {
    const input = z
      .object({
        title: text(5, 120),
        description: text(15, 5000),
        category,
        city,
        serviceAreaType,
        serviceCities,
        budget: z.number().finite().min(0).max(1000000),
        kind: z.enum(["service", "delivery"]),
        productUrl: z.union([link, z.literal("")]).default(""),
        origin: text(0, 80).default(""),
        requestedPerformers: z.number().int().min(1).max(100).default(1),
      })
      .refine(
        (v) =>
          v.kind !== "delivery" || (v.productUrl !== "" && v.origin.length > 0),
        {
          message: "Для доставки укажите ссылку на товар и страну отправления.",
        },
      )
      .parse(req.body);
    if (!deliveryEnabled && input.kind === "delivery") {
      throw new HttpError(
        403,
        "В каталоге доступна помощь с заказами. Заявки на международную доставку отключены.",
      );
    }
    const id = randomUUID();
    store.transaction(() => {
      store.run(
        "INSERT INTO requests (id,customerId,title,description,category,city,budget,kind,productUrl,origin,status,createdAt,requestedPerformers) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        id,
        req.user!.id,
        input.title,
        input.description,
        input.kind === "delivery" ? "delivery" : input.category,
        expandServiceArea(input.serviceAreaType, input.serviceCities ?? [input.city])[0] ?? input.city,
        input.budget,
        input.kind,
        input.productUrl,
        input.origin,
        "open",
        now(),
        input.requestedPerformers,
      );
      for (const serviceCity of expandServiceArea(input.serviceAreaType, input.serviceCities ?? [input.city]))
        store.run("INSERT OR IGNORE INTO request_service_cities (requestId,city) VALUES (?,?)", id, serviceCity);
      const requestedCities = [...expandServiceArea(input.serviceAreaType, input.serviceCities.length ? input.serviceCities : [input.city]), ONLINE];
      const providers = store.all<{ id: string }>(
        `SELECT DISTINCT u.id FROM users u JOIN listings l ON l.providerId=u.id
         WHERE u.role IN ('customer','provider') AND u.id NOT LIKE 'source-%'
         AND l.category=?
         AND (l.city IN (${requestedCities.map(() => "?").join(",")})
           OR EXISTS(SELECT 1 FROM listing_service_cities sc WHERE sc.listingId=l.id AND sc.city IN (${requestedCities.map(() => "?").join(",")}))
           OR ?=?)
         AND u.id<>? AND ${VISIBLE_LISTING_SQL}`,
        input.kind === "delivery" ? "delivery" : input.category,
        ...requestedCities,
        ...requestedCities,
        input.kind,
        "delivery",
        req.user!.id,
      );
      for (const p of providers)
        store.notify(p.id, `Новая заявка: ${input.title}`, `/requests/${id}`, "request_match");
    });
    res.status(201).json({ id });
  });
  app.get("/api/requests/:id", (req: AuthRequest, res) => {
    const member = req.user && hasAcceptedCharter(req.user.id) ? req.user : undefined;
    const item = store.get<ServiceRequest>(
      `${requestsSelect} WHERE r.id=?`,
      String(req.params.id),
    );
    if (!item) throw new HttpError(404, "Заявка не найдена.");
    if (
      isBlocked(store, item.customerId) &&
      member?.role !== "arbiter" &&
      !member?.isOperator
    )
      throw new HttpError(404, "Заявка недоступна.");
    const canSeeAll =
      member?.id === item.customerId || member?.role === "arbiter";
    const offers = member
      ? store.all<Offer>(
          `${offersSelect} WHERE o.requestId=?${canSeeAll ? "" : " AND o.providerId=?"}${member!.role === "arbiter" ? "" : " AND NOT EXISTS(SELECT 1 FROM account_restrictions ar WHERE ar.userId=o.providerId)"} ORDER BY o.createdAt DESC`,
          ...(canSeeAll ? [item.id] : [item.id, member!.id]),
        )
      : [];
    res.json({ item: { ...item, serviceCities: JSON.parse(String((item as any).serviceCities ?? "[]")) }, offers });
  });
  app.post(
    "/api/requests/:id/offers",
    requireUser,
    requireMarketplaceUser,
    (req: AuthRequest, res) => {
      const input = z
        .object({ price: money, message: text(10, 2000), eta: text(3, 120) })
        .parse(req.body);
      const item = store.get<ServiceRequest>(
        "SELECT * FROM requests WHERE id=?",
        String(req.params.id),
      );
      if (!item) throw new HttpError(404, "Заявка не найдена.");
      if (isBlocked(store, item.customerId))
        throw new HttpError(
          409,
          "Автор заявки недоступен. Отклик отправить нельзя.",
        );
      if (item.status !== "open" || Number((store.get<{ selected: number }>("SELECT COUNT(*) selected FROM orders WHERE requestId=?", item.id)?.selected ?? 0)) >= Number((item as any).requestedPerformers ?? 1))
        throw new HttpError(409, "Набор исполнителей по этой заявке уже закрыт.");
      if (item.customerId === req.user!.id)
        throw new HttpError(400, "Нельзя откликнуться на собственную заявку.");
      if (
        store.get(
          "SELECT id FROM offers WHERE requestId=? AND providerId=?",
          item.id,
          req.user!.id,
        )
      )
        throw new HttpError(409, "Вы уже откликнулись на эту заявку.");
      const id = randomUUID();
      store.transaction(() => {
        const at = now();
        store.run(
          "INSERT INTO offers VALUES (?,?,?,?,?,?,?)",
          id,
          item.id,
          req.user!.id,
          input.price,
          input.message,
          input.eta,
          at,
        );
        const conversationId = `request:${item.id}:${req.user!.id}`;
        store.run(
          `INSERT OR IGNORE INTO conversations
            (id,kind,contextId,customerId,providerId,createdAt,updatedAt)
           VALUES (?,'request',?,?,?,?,?)`,
          conversationId,item.id,item.customerId,req.user!.id,at,at,
        );
        store.run(
          "INSERT OR IGNORE INTO conversation_participants VALUES (?,?,?),(?,?,?)",
          conversationId,item.customerId,at,conversationId,req.user!.id,at,
        );
        store.run(
          "INSERT OR IGNORE INTO conversation_contexts VALUES (?,'request',?), (?,'offer',?)",
          conversationId,item.id,conversationId,id,
        );
        store.run(
          `INSERT INTO conversation_messages
            (id,conversationId,authorId,text,createdAt,sourceType,sourceId)
           VALUES (?,?,?,?,?,'offer_message',?)`,
          `offer-message:${id}`,conversationId,req.user!.id,input.message,at,id,
        );
        const about = { messageId: `offer-message:${id}`, conversationId };
        store.log({ ...about, action: "message.received", userId: req.user!.id, details: { source: "site" } });
        store.log({ ...about, action: "message.saved", userId: req.user!.id, reason: "Сообщение в отклике на заявку" });
        logRecipient(store, item.customerId, conversationId, about.messageId);
        void sendTelegramConversationMessage(store, telegramBotToken, item.customerId, about.messageId, conversationId, input.message);
        store.notify(
          item.customerId,
          `${req.user!.name} откликнулся на «${item.title}»`,
          `/requests/${item.id}`,
        );
      });
      res.status(201).json({ id });
    },
  );
  app.post("/api/requests/:id/close", requireUser, (req: AuthRequest, res) => {
    closeRequest(store, String(req.params.id), req.user!.id);
    res.json({ ok: true });
  });
  app.patch("/api/requests/:id", requireUser, (req: AuthRequest, res) => {
    const id = String(req.params.id);
    updateRequest(store, id, req.user!.id, requestUpdate.parse(req.body));
    res.json({ id });
  });
  app.post("/api/offers/:id/accept", requireUser, (req: AuthRequest, res) => {
    const offer = store.get<Offer>(
      "SELECT * FROM offers WHERE id=?",
      String(req.params.id),
    );
    if (!offer) throw new HttpError(404, "Отклик не найден.");
    const item = store.get<ServiceRequest>(
      "SELECT * FROM requests WHERE id=?",
      offer.requestId,
    )!;
    if (item.customerId !== req.user!.id)
      throw new HttpError(
        403,
        "Выбрать исполнителя может только автор заявки.",
      );
    const id = randomUUID();
    store.transaction(() => {
      const current = store.get<{ status: string; requestedPerformers: number }>("SELECT status,requestedPerformers FROM requests WHERE id=?", item.id);
      const selected = store.get<{ count: number }>("SELECT COUNT(*) count FROM orders WHERE requestId=?", item.id)?.count ?? 0;
      if (!current || current.status !== "open" || selected >= current.requestedPerformers)
        throw new HttpError(409, "Все места уже заняты или набор закрыт.");
      if (store.get("SELECT id FROM orders WHERE requestId=? AND providerId=?", item.id, offer.providerId))
        throw new HttpError(409, "Этот исполнитель уже выбран.");
      if (isBlocked(store, offer.providerId))
        throw new HttpError(
          409,
          "Исполнитель недоступен. Выберите другой отклик.",
        );
      const at = now();
      store.run(
        "INSERT INTO orders VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        id,
        item.customerId,
        offer.providerId,
        item.id,
        item.title,
        item.kind,
        item.city,
        offer.price,
        "confirmed",
        at,
        at,
      );
      const conversationId = `request:${item.id}:${offer.providerId}`;
      const hasOfferConversation = !!store.get(
        "SELECT id FROM conversations WHERE id=?",
        conversationId,
      );
      if (!hasOfferConversation) {
        store.run(
          `INSERT INTO conversations
            (id,kind,contextId,customerId,providerId,createdAt,updatedAt)
           VALUES (?,'order',?,?,?,?,?)`,
          `order:${id}`,id,item.customerId,offer.providerId,at,at,
        );
        store.run(
          "INSERT INTO conversation_participants VALUES (?,?,?),(?,?,?)",
          `order:${id}`,item.customerId,at,`order:${id}`,offer.providerId,at,
        );
      }
      store.run(
        "INSERT OR IGNORE INTO conversation_contexts VALUES (?,'order',?)",
        hasOfferConversation ? conversationId : `order:${id}`,id,
      );
      store.run(
        "INSERT INTO conversation_orders VALUES (?,?,?)",
        id,hasOfferConversation ? conversationId : `order:${id}`,at,
      );
      store.event(
        id,
        "confirmed",
        `Условия согласованы. ${offer.eta}. ${offer.message} Оплата между сторонами, наличными при встрече.`,
      );
      const filled = selected + 1 >= current.requestedPerformers;
      if (filled) store.run("UPDATE requests SET status='closed' WHERE id=? AND status='open'", item.id);
      store.notify(
        offer.providerId,
        `Вас выбрали исполнителем: ${item.title}`,
        `/orders/${id}`,
        "executor_selected",
      );
      // Пока есть свободные места, остальных ещё могут выбрать.
      if (filled) {
        const notSelected = store.all<{ providerId: string }>(
          `SELECT providerId FROM offers WHERE requestId=?
           AND providerId NOT IN (SELECT providerId FROM orders WHERE requestId=?)`,
          item.id,
          item.id,
        );
        for (const { providerId } of notSelected)
          store.notify(
            providerId,
            `По заявке «${item.title}» выбрали другого исполнителя.`,
            `/requests/${item.id}`,
            "executor_not_selected",
          );
      }
    });
    res.status(201).json({ id });
  });

  app.get("/api/dashboard", requireUser, (req: AuthRequest, res) => {
    const u = req.user!;
    res.json({
      orders: store.all(
        `${ordersSelect} WHERE o.customerId=? OR o.providerId=? ORDER BY o.updatedAt DESC`,
        u.id,
        u.id,
      ),
      requests: store.all(
        `${requestsSelect} WHERE r.customerId=? ORDER BY r.createdAt DESC`,
        u.id,
      ),
      listings: attachListingSources(store, store
        .all(
          `SELECT l.*,u.name providerName,u.rating providerRating,(SELECT COUNT(*) FROM order_reviews r WHERE r.revieweeId=u.id) providerReviewCount,u.verified providerVerified,EXISTS(SELECT 1 FROM listing_response_suspensions rs WHERE rs.listingId=l.id AND rs.providerId=l.providerId) responseSuspended,CASE WHEN EXISTS(SELECT 1 FROM listing_service_cities sc WHERE sc.listingId=l.id) THEN (SELECT json_group_array(city) FROM listing_service_cities sc WHERE sc.listingId=l.id) ELSE json_array(l.city) END serviceCities,EXISTS(SELECT 1 FROM listing_moderation lm WHERE lm.listingId=l.id) hidden,COALESCE((SELECT reason FROM listing_moderation lm WHERE lm.listingId=l.id),'') moderationReason FROM listings l JOIN users u ON u.id=l.providerId WHERE l.providerId=? ORDER BY l.createdAt DESC`,
          u.id,
        )
        .map((l: any) => ({
          ...l,
          tags: JSON.parse(l.tags),
          serviceCities: JSON.parse(String(l.serviceCities ?? "[]")),
          hidden: !!l.hidden,
          responseSuspended: !!l.responseSuspended,
          providerVerified: !!l.providerVerified,
          negotiablePrice: !!l.negotiablePrice,
          exchange: !!l.exchange,
        }))),
      incidents:
        u.role === "arbiter"
          ? store.all(
              `${incidentsSelect} ORDER BY i.status DESC,i.createdAt DESC`,
            )
          : [],
    });
  });
  app.get("/api/orders/:id", requireUser, (req: AuthRequest, res) => {
    const order = accessibleOrder(String(req.params.id), req.user!);
    res.json({
      order,
      reviews: store.all("SELECT r.id,r.orderId,r.reviewerId,r.revieweeId,r.rating,r.text,r.createdAt,reviewer.name reviewerName,reviewer.rating reviewerRating,(SELECT COUNT(*) FROM order_reviews rr WHERE rr.revieweeId=reviewer.id) reviewerReviewCount,reviewee.name revieweeName FROM order_reviews r JOIN users reviewer ON reviewer.id=r.reviewerId JOIN users reviewee ON reviewee.id=r.revieweeId WHERE r.orderId=? ORDER BY r.createdAt,r.id", order.id),
      myReview: store.get("SELECT id,rating,text,createdAt FROM order_reviews WHERE orderId=? AND reviewerId=?", order.id, req.user!.id) ?? null,
      events: store.all(
        "SELECT * FROM events WHERE orderId=? ORDER BY createdAt,rowid",
        order.id,
      ),
      messages: store.all(
        `SELECT m.id,m.orderId,m.authorId,m.text,m.createdAt,u.name authorName
         FROM conversation_messages m JOIN users u ON u.id=m.authorId
         JOIN conversation_orders co ON co.conversationId=m.conversationId
         WHERE co.orderId=? ORDER BY m.createdAt,m.id`,
        order.id,
      ),
      incident:
        store.get(`${incidentsSelect} WHERE i.orderId=?`, order.id) ?? null,
    });
  });
  app.post("/api/orders/:id/review", requireUser, (req: AuthRequest, res) => {
    const input = z.object({ rating: z.number().int().min(1).max(5), text: text(0, 1500).default("") }).strict().parse(req.body);
    const order = accessibleOrder(String(req.params.id), req.user!);
    if (order.status !== "completed") throw new HttpError(409, "Оставить отзыв можно только после завершения сделки.");
    const revieweeId = order.customerId === req.user!.id ? order.providerId : order.providerId === req.user!.id ? order.customerId : "";
    if (!revieweeId) throw new HttpError(403, "Отзыв могут оставить только участники сделки.");
    if (store.get("SELECT id FROM order_reviews WHERE orderId=? AND reviewerId=?", order.id, req.user!.id)) throw new HttpError(409, "Вы уже оставили отзыв по этой сделке.");
    const id = randomUUID();
    store.transaction(() => {
      store.run("INSERT INTO order_reviews (id,orderId,reviewerId,revieweeId,rating,text,createdAt) VALUES (?,?,?,?,?,?,?)", id, order.id, req.user!.id, revieweeId, input.rating, input.text, now());
      store.run("UPDATE users SET rating=COALESCE((SELECT ROUND(AVG(r.rating),1) FROM order_reviews r WHERE r.revieweeId=?),0) WHERE id=?", revieweeId, revieweeId);
      store.notify(revieweeId, "Получен новый отзыв: " + order.title, "/orders/" + order.id);
    });
    res.status(201).json({ id, rating: input.rating });
  });
  app.patch("/api/orders/:id/status", requireUser, (req: AuthRequest, res) => {
    const input = z
      .object({
        status: z.enum(["in_progress", "in_transit", "arrived", "completed"]),
        note: text(0, 1000).default(""),
      })
      .parse(req.body);
    const order = accessibleOrder(String(req.params.id), req.user!);
    const provider = order.providerId === req.user!.id;
    const customer = order.customerId === req.user!.id;
    const allowed: Partial<Record<OrderStatus, OrderStatus[]>> =
      order.kind === "delivery"
        ? {
            confirmed: ["in_progress"],
            in_progress: ["in_transit"],
            in_transit: ["arrived"],
            arrived: ["completed"],
          }
        : { confirmed: ["completed"], in_progress: ["completed"] };
    if (!allowed[order.status]?.includes(input.status))
      throw new HttpError(
        409,
        "Такой переход статуса недоступен. Обновите страницу.",
      );
    const serviceCompletion = order.kind === "service" && input.status === "completed";
    if (input.status === "completed"
      ? serviceCompletion ? !(customer || provider) : !customer
      : !provider)
      throw new HttpError(
        403,
        input.status === "completed"
          ? serviceCompletion
            ? "Завершение сделки доступно только её участникам."
            : "Получение подтверждает заказчик."
          : "Этот статус обновляет исполнитель.",
      );
    store.transaction(() => {
      store.run(
        "UPDATE orders SET status=?,updatedAt=? WHERE id=?",
        input.status,
        now(),
        order.id,
      );
      store.event(
        order.id,
        input.status,
        input.note || STATUS_LABELS[input.status],
      );
      // Recruitment closes when all requested places are filled, not when an individual deal completes.
      store.notify(
        provider ? order.customerId : order.providerId,
        `${order.title}: ${STATUS_LABELS[input.status]}`,
        `/orders/${order.id}`,
        "deal_status",
      );
    });
    res.json({ ok: true });
  });
  app.post("/api/orders/:id/messages", requireUser, (req: AuthRequest, res) => {
    const { text: message } = z.object({ text: text(1, 2000) }).parse(req.body);
    const order = accessibleOrder(String(req.params.id), req.user!);
    const id = randomUUID();
    const at = now();
    store.log({ action: "message.received", userId: req.user!.id, messageId: id, details: { source: "site" } });
    store.transaction(() => {
      store.run(
        "INSERT INTO messages VALUES (?,?,?,?,?)",
        id,
        order.id,
        req.user!.id,
        message,
        at,
      );
      const link = store.get<{conversationId:string}>(
        "SELECT conversationId FROM conversation_orders WHERE orderId=?",
        order.id,
      );
      if (link) {
        store.run(
          `INSERT INTO conversation_messages
            (id,conversationId,authorId,text,createdAt,sourceType,sourceId,orderId)
           VALUES (?,?,?,?,?,'order_message',?,?)`,
          `order-message:${id}`,link.conversationId,req.user!.id,message,at,id,order.id,
        );
        store.run("UPDATE conversations SET updatedAt=? WHERE id=?",at,link.conversationId);
      }
      const recipient = req.user!.id === order.customerId ? order.providerId : order.customerId;
      const about = { messageId: id, conversationId: link?.conversationId };
      store.log({ ...about, action: "message.saved", userId: req.user!.id, reason: "Сообщение в заказе" });
      logRecipient(store, recipient, link?.conversationId ?? null, id);
      if (link) void sendTelegramConversationMessage(store, telegramBotToken, recipient, `order-message:${id}`, link.conversationId, message);
      store.notify(recipient, "Новое сообщение: " + order.title, link ? "/dashboard/messages/" + link.conversationId : "/orders/" + order.id);
    });
    res.status(201).json({ id });
  });
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 3 },
  });
  app.post(
    "/api/orders/:id/incident",
    requireUser,
    upload.single("evidence"),
    (req: AuthRequest, res) => {
      const { description } = z
        .object({ description: text(15, 5000) })
        .parse(req.body);
      const order = accessibleOrder(String(req.params.id), req.user!);
      if (order.customerId !== req.user!.id)
        throw new HttpError(403, "Претензию открывает заказчик.");
      if (
        ![
          "confirmed",
          "in_progress",
          "in_transit",
          "arrived",
          "completed",
        ].includes(order.status)
      )
        throw new HttpError(409, "По этому заказу нельзя открыть новый спор.");
      let evidence = "";
      if (req.file) {
        const b = req.file.buffer;
        const extension = b
          .subarray(0, 8)
          .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          ? "png"
          : b[0] === 255 && b[1] === 216 && b[2] === 255
            ? "jpg"
            : b.subarray(0, 4).toString() === "RIFF" &&
                b.subarray(8, 12).toString() === "WEBP"
              ? "webp"
              : null;
        if (!extension)
          throw new HttpError(
            400,
            "Прикрепите изображение JPG, PNG или WebP до 5 МБ.",
          );
        evidence = `${randomUUID()}.${extension}`;
        // A unique orderId prevents concurrent duplicate incident submissions.
        if (store.get("SELECT id FROM incidents WHERE orderId=?", order.id))
          throw new HttpError(409, "Инцидент уже существует.");
        writeFileSync(resolve(uploadDir, evidence), b);
      }
      const id = store.transaction(() =>
        openIncident(order, description, evidence),
      );
      res.status(201).json({ id });
    },
  );
  app.get(
    "/api/incidents/:id/evidence",
    requireUser,
    (req: AuthRequest, res) => {
      const incident = store.get<Incident>(
        "SELECT * FROM incidents WHERE id=?",
        String(req.params.id),
      );
      if (!incident || !incident.evidence)
        throw new HttpError(404, "Фото не найдено.");
      accessibleOrder(incident.orderId, req.user!);
      res.set("Cache-Control", "private, no-store");
      res.sendFile(resolve(uploadDir, incident.evidence));
    },
  );
  app.post(
    "/api/incidents/:id/resolve",
    requireUser,
    role("arbiter"),
    (req: AuthRequest, res) => {
      const input = z
        .object({
          decision: z.enum(["refund", "partial", "rejected"]),
          resolution: text(15, 3000),
          refundAmount: z.number().min(0).max(1000000),
          guilty: z.enum(["provider", "customer", "none"]),
        })
        .parse(req.body);
      const incident = store.get<Incident>(
        "SELECT * FROM incidents WHERE id=?",
        String(req.params.id),
      );
      if (!incident) throw new HttpError(404, "Инцидент не найден.");
      const order = accessibleOrder(incident.orderId, req.user!);
      if (incident.status !== "open")
        throw new HttpError(409, "По этому спору уже принято решение.");
      if (
        input.refundAmount > order.price ||
        (input.decision === "refund" && input.refundAmount !== order.price) ||
        (input.decision === "rejected" && input.refundAmount !== 0) ||
        (input.decision === "partial" &&
          (input.refundAmount <= 0 || input.refundAmount >= order.price))
      )
        throw new HttpError(
          400,
          "Сумма должна соответствовать решению и стоимости заказа.",
        );
      store.transaction(() => {
        store.run(
          "UPDATE incidents SET status='closed',resolution=?,decision=?,refundAmount=? WHERE id=?",
          input.resolution,
          input.decision,
          input.refundAmount,
          incident.id,
        );
        store.run(
          "UPDATE orders SET status='resolved',updatedAt=? WHERE id=?",
          now(),
          order.id,
        );
        if (order.requestId)
          store.run(
            "UPDATE requests SET status='closed' WHERE id=?",
            order.requestId,
          );
        store.event(
          order.id,
          "resolved",
          `${input.resolution} Согласован возврат: ${input.refundAmount} €. Возврат выполняется сторонами вне платформы.`,
        );
        for (const id of [order.customerId, order.providerId])
          store.notify(
            id,
            `Арбитр принял решение: ${order.title}`,
            `/orders/${order.id}`,
          );
      });
      res.json({ ok: true });
    },
  );
  app.get("/api/push/status", requireUser, (req: AuthRequest, res) => {
    const subscribed = Boolean(
      store.get(
        "SELECT 1 AS active FROM push_subscriptions WHERE userId=? LIMIT 1",
        req.user!.id,
      ),
    );
    res.json({
      publicKey: process.env.VAPID_PUBLIC_KEY || null,
      subscribed,
    });
  });
  app.post("/api/push/subscribe", requireUser, (req: AuthRequest, res) => {
    if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY)
      throw new HttpError(503, "Push-уведомления пока не настроены на сервере.");
    const input = z.object({
      endpoint: z.string().url().refine((value) => { const host = new URL(value).hostname.toLowerCase(); return new URL(value).protocol === "https:" && (host === "fcm.googleapis.com" || host === "updates.push.services.mozilla.com" || host === "web.push.apple.com" || host.endsWith(".push.apple.com") || host.endsWith(".notify.windows.com")); }, "Неподдерживаемый Push endpoint."),
      keys: z.object({ p256dh: z.string().min(40).max(200), auth: z.string().min(16).max(100) }),
    }).parse(req.body);
    store.run(
      `INSERT INTO push_subscriptions (id,userId,endpoint,p256dh,auth,createdAt)
       VALUES (?,?,?,?,?,?)
       ON CONFLICT(endpoint) DO UPDATE SET userId=excluded.userId,p256dh=excluded.p256dh,auth=excluded.auth,createdAt=excluded.createdAt`,
      randomUUID(), req.user!.id, input.endpoint, input.keys.p256dh, input.keys.auth, now(),
    );
    res.status(201).json({ ok: true });
  });
  app.delete("/api/push/subscribe", requireUser, (req: AuthRequest, res) => {
    const input = z.object({ endpoint: z.string().url() }).parse(req.body);
    store.run("DELETE FROM push_subscriptions WHERE userId=? AND endpoint=?", req.user!.id, input.endpoint);
    res.json({ ok: true });
  });
  app.post("/api/conversations/:id/active", requireUser, (req: AuthRequest, res) => {
    const input = z.object({ active: z.boolean() }).strict().parse(req.body);
    const conversationId = String(req.params.id);
    const participant = store.get<{ id: string }>(
      "SELECT c.id FROM conversations c JOIN conversation_participants cp ON cp.conversationId=c.id WHERE c.id=? AND cp.userId=?",
      conversationId,
      req.user!.id,
    );
    if (!participant) throw new HttpError(404, "Диалог не найден.");
    markConversationActive(req.user!.id, conversationId, input.active);
    res.json({ ok: true });
  });
  app.get("/api/notifications", requireUser, (req: AuthRequest, res) =>
    res.json({
      items: store.all(
        "SELECT * FROM notifications WHERE userId=? ORDER BY createdAt DESC LIMIT 50",
        req.user!.id,
      ),
    }),
  );
  app.post("/api/notifications/read", requireUser, (req: AuthRequest, res) => {
    store.run("UPDATE notifications SET read=1 WHERE userId=?", req.user!.id);
    res.json({ ok: true });
  });
  app.delete("/api/notifications", requireUser, (req: AuthRequest, res) => {
    store.run("DELETE FROM notifications WHERE userId=?", req.user!.id);
    res.json({ ok: true });
  });
  registerClientErrors(app, store);
  registerOperatorRoutes(app, store, requireUser);
  app.use("/api", (_req, _res, next) =>
    next(new HttpError(404, "Маршрут не найден.")),
  );
  app.use(
    (error: unknown, _req: Request, res: Response, _next: NextFunction) => {
      res.locals.logError = error;
      if (error instanceof z.ZodError) {
        res.status(400).json({
          error: error.issues
            .map((i) => `${i.path.join(".")}: ${i.message}`)
            .join("; "),
        });
        return;
      }
      if (error instanceof multer.MulterError) {
        res.status(400).json({
          error: "Не удалось загрузить фото. Максимальный размер — 5 МБ.",
        });
        return;
      }
      if (error instanceof HttpError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      if (error instanceof SyntaxError && "body" in error) {
        res.status(400).json({ error: "Некорректный JSON." });
        return;
      }
      res
        .status(500)
        .json({ error: "Не удалось выполнить запрос. Попробуйте ещё раз." });
    },
  );
  return { app, store, checkStaleOrders };
}
