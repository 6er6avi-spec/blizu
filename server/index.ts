import { createApp, passwordHash } from "./app.js";
import { now } from "./db.js";
import { randomUUID } from "node:crypto";
import { provisionOperator } from "./provision-operator.js";
import { assistantConfig, preloadAssistant } from "./assistant.js";
import { createResendLoginCodeSender } from "./email-auth.js";
import { attachConversationEmailNotifications, createResendConversationEmailSender } from "./email-notifications.js";
import { attachMarketplaceEventNotifications } from "./marketplace-notifications.js";
import { attachRealtimeNotifications } from "./realtime.js";
import { attachWebPushNotifications } from "./web-push.js";
import { attachPm104NotificationChannels, checkPm104Timeouts } from "./pm104-response-timeout.js";

const production = process.env.NODE_ENV === "production";
const staleHours = Number(process.env.DELIVERY_STALE_HOURS ?? 72);
if (!Number.isFinite(staleHours) || staleHours <= 0)
  throw new Error("DELIVERY_STALE_HOURS must be a positive number.");
if (production && !process.env.APP_ORIGIN)
  throw new Error("Set APP_ORIGIN to the public HTTPS origin.");
if (production && !process.env.APP_ORIGIN?.startsWith("https://"))
  throw new Error("APP_ORIGIN must use HTTPS in production.");
const assistant = assistantConfig(process.env);
if (process.env.RESEND_API_KEY && (!process.env.EMAIL_FROM || !process.env.AUTH_CODE_PEPPER))
  throw new Error("Set EMAIL_FROM and AUTH_CODE_PEPPER when RESEND_API_KEY is configured.");
const sendEmailCode =
  process.env.RESEND_API_KEY && process.env.EMAIL_FROM
    ? createResendLoginCodeSender(process.env.RESEND_API_KEY, process.env.EMAIL_FROM)
    : undefined;
const sendConversationEmail =
  process.env.RESEND_API_KEY && process.env.EMAIL_FROM
    ? createResendConversationEmailSender(process.env.RESEND_API_KEY, process.env.EMAIL_FROM)
    : undefined;
const sendMessengerInterestEmail = sendConversationEmail;
const { app, store, checkStaleOrders } = createApp({
  production,
  demo:
    process.env.ENABLE_DEMO === undefined
      ? !production
      : process.env.ENABLE_DEMO === "true",
  origin: process.env.APP_ORIGIN,
  dataDir: process.env.DATA_DIR,
  staleHours,
  deliveryEnabled: process.env.ENABLE_DELIVERY === "true",
  assistant,
  perplexityApiKey: process.env.PERPLEXITY_API_KEY,
  requireCharter: process.env.REQUIRE_CHARTER !== "false",
  charterVersion: process.env.CHARTER_VERSION ?? "2026-12-15",
  emailCodePepper: process.env.AUTH_CODE_PEPPER,
  sendEmailCode,
  sendMessengerInterestEmail,
  messengerInterestEmail: process.env.MESSENGER_INTEREST_EMAIL || "cap7goo@gmail.com",
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN,
  telegramBotUsername: process.env.TELEGRAM_BOT_USERNAME,
  telegramWebhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET,
  googleClientId: process.env.GOOGLE_CLIENT_ID,
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET,
  googleRedirectUri: process.env.GOOGLE_REDIRECT_URI || undefined,
});
if (
  process.env.ADMIN_EMAIL &&
  process.env.ADMIN_PASSWORD &&
  !store.get("SELECT id FROM users WHERE email=?", process.env.ADMIN_EMAIL)
) {
  if (process.env.ADMIN_PASSWORD.length < 12)
    throw new Error("ADMIN_PASSWORD must have at least 12 characters.");
  store.run(
    "INSERT INTO users (id,name,email,password,city,role,contact,createdAt) VALUES (?,?,?,?,?,?,?,?)",
    randomUUID(),
    "Команда заботы blizu",
    process.env.ADMIN_EMAIL.toLowerCase(),
    await passwordHash(process.env.ADMIN_PASSWORD),
    "Будва",
    "arbiter",
    "Поддержка в диалоге заказа",
    now(),
  );
}
await provisionOperator(store, process.env.OPERATOR_EMAIL, process.env.OPERATOR_PASSWORD);
// A copy of the log in the container output, for when the site itself does not open.
store.logs.print = true;
store.log({ action: "server.start" });
process.on("uncaughtExceptionMonitor", (error) => store.logError(error, { details: { kind: "crash" } }));
const server = app.listen(Number(process.env.PORT ?? 3001), "0.0.0.0", () => {
  console.log(`blizu API http://localhost:${process.env.PORT ?? 3001}`);
  if (assistant?.keepWarm) {
    void preloadAssistant(assistant).catch((error) => {
      store.logError(error, { level: "warn", details: { kind: "assistant preload" } });
    });
  }
});
const closeRealtime = attachRealtimeNotifications(
  server,
  store,
  process.env.APP_ORIGIN ?? "http://localhost:5173",
);
const closeWebPush = attachWebPushNotifications(store, {
  publicKey: process.env.VAPID_PUBLIC_KEY ?? "",
  privateKey: process.env.VAPID_PRIVATE_KEY ?? "",
  subject: process.env.VAPID_SUBJECT ?? "mailto:admin@blizu.club",
});
const closePm104Notifications = attachPm104NotificationChannels(store, {
  botToken: process.env.TELEGRAM_BOT_TOKEN,
  resendApiKey: process.env.RESEND_API_KEY,
  emailFrom: process.env.EMAIL_FROM,
  origin: process.env.APP_ORIGIN ?? "http://localhost:5173",
});
const closeConversationEmails = attachConversationEmailNotifications(
  store,
  sendConversationEmail,
  process.env.APP_ORIGIN ?? "http://localhost:5173",
);
const closeMarketplaceEventNotifications = attachMarketplaceEventNotifications(store, {
  botToken: process.env.TELEGRAM_BOT_TOKEN ?? "",
  sendEmail: sendConversationEmail,
  origin: process.env.APP_ORIGIN ?? "http://localhost:5173",
});
checkStaleOrders();
checkPm104Timeouts(store);
const timer = setInterval(() => {
  try {
    checkStaleOrders();
    checkPm104Timeouts(store);
  } catch (error) {
    store.logError(error, { details: { kind: "delivery watchdog" } });
  }
}, 60_000);
timer.unref();
const shutdown = () => {
  store.log({ action: "server.stop" });
  clearInterval(timer);
  closeRealtime();
  closeWebPush();
  closeConversationEmails();
  closeMarketplaceEventNotifications();
  closePm104Notifications();
  server.close(() => {
    store.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
