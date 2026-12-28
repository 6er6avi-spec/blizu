export const LOG_RESULTS = {
  started: "Начато",
  ok: "Успешно",
  skipped: "Не отправлено",
  failed: "Ошибка",
  unknown: "Неизвестно",
} as const;
export const LOG_ACTIONS = {
  "message.received": "Сообщение получено сервером",
  "message.saved": "Сообщение сохранено в переписку",
  "message.recipient": "Определён получатель",
  "telegram.request": "Запрос в Telegram",
  "telegram.response": "Ответ Telegram",
  "telegram.skip": "В Telegram не отправлено",
  "bot.command": "Команда боту",
  "telegram.connect": "Подключение Telegram",
  "telegram.disconnect": "Отключение Telegram",
  "telegram.login": "Вход через Telegram",
  "auth.login": "Вход на сайт",
  "email.request": "Запрос на отправку письма",
  "email.response": "Ответ почтового сервиса",
  "email.skip": "Письмо не отправлено",
  "push.request": "Запрос на отправку push",
  "push.response": "Ответ push-сервиса",
  "push.skip": "Push не отправлен",
  "site.refresh": "Обновление открытого сайта",
  "client.error": "Ошибка в браузере",
  "http.request": "Запрос к серверу",
  "server.error": "Ошибка сервера",
  "server.start": "Запуск сервера",
  "server.stop": "Остановка сервера",
  "log.dropped": "Часть записей пропущена",
} as const;
export const LOG_GROUPS = {
  message: "Сообщения",
  telegram: "Telegram",
  bot: "Бот",
  auth: "Вход",
  email: "Письма",
  push: "Push",
  site: "Открытый сайт",
  client: "Браузер",
  http: "Запросы",
  server: "Сервер",
} as const;
export type LogLevel = "info" | "warn" | "error";
export type LogResult = keyof typeof LOG_RESULTS;
export type LogAction = keyof typeof LOG_ACTIONS;
// Only these fields can be written. There is deliberately no field for a message text.
export type LogDetails = {
  source?: "site" | "bot";
  purpose?: "message" | "reply" | "login" | "greeting" | "code" | "marketplace_event";
  command?: string;
  telegramConnected?: boolean;
  status?: number;
  method?: string;
  path?: string;
  kind?: string;
  place?: string;
  browser?: string;
  tabs?: number;
  delaySeconds?: number;
  dropped?: number;
};
export type LogEntry = {
  id: number;
  at: string;
  level: LogLevel;
  action: LogAction;
  result: LogResult;
  userId: string | null;
  userName: string | null;
  conversationId: string | null;
  messageId: string | null;
  traceId: string;
  reason: string;
  durationMs: number | null;
  details: LogDetails;
};
// Everything that happened because of one action: a sent message, a bot command, a login.
export type LogChain = { traceId: string; steps: LogEntry[] };
