import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { randomUUID, randomBytes, scryptSync } from "node:crypto";
import { createCatalogMatcher } from "./catalog-keywords.js";
import { migrateUnifiedConversations } from "./conversation-migration.js";
import { initializePm104 } from "./pm104-response-timeout.js";
import { describeError, LogStore, toRecord, type LogInput, type LogRecord } from "./logs.js";

export type NotificationEventType = "request_match" | "executor_selected" | "executor_not_selected" | "deal_status";

export class Store {
  db: DatabaseSync;
  logs: LogStore;
  // Records made inside an open transaction: written only if it is committed.
  private pendingLogs: LogRecord[] | null = null;
  private notificationListeners = new Set<(userId: string, text: string, href: string, notificationId: string, eventType?: NotificationEventType) => void>();
  private refreshListeners = new Set<(userId: string) => void>();
  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.logs = new LogStore(path === ":memory:" ? path : resolve(dirname(path), "logs.sqlite"));
    this.db.exec(
      "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;",
    );
    this.db.function("casefold", { deterministic: true }, (value) =>
      String(value ?? "").toLocaleLowerCase("ru"),
    );
    const catalogMatch = createCatalogMatcher();
    this.db.function("catalog_match", { deterministic: true }, (text, query) =>
      catalogMatch(String(text ?? ""), String(query ?? "")),
    );
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password TEXT NOT NULL, city TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('customer','provider','arbiter')),
        contact TEXT NOT NULL DEFAULT '', rating REAL NOT NULL DEFAULT 0, verified INTEGER NOT NULL DEFAULT 0,
        createdAt TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expiresAt TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS charter_acceptances (userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, version TEXT NOT NULL, acceptedAt TEXT NOT NULL, PRIMARY KEY(userId, version));
      CREATE TABLE IF NOT EXISTS email_login_codes (email TEXT PRIMARY KEY COLLATE NOCASE, codeHash TEXT NOT NULL, expiresAt TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS auth_identities (
        provider TEXT NOT NULL CHECK(provider IN ('telegram','google')),
        providerUserId TEXT NOT NULL,
        userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        createdAt TEXT NOT NULL,
        PRIMARY KEY(provider,providerUserId)
      );
      CREATE INDEX IF NOT EXISTS auth_identities_user ON auth_identities(userId);
      CREATE UNIQUE INDEX IF NOT EXISTS auth_identities_user_provider ON auth_identities(userId,provider);
      CREATE TABLE IF NOT EXISTS oauth_states (
        stateHash TEXT PRIMARY KEY,
        provider TEXT NOT NULL CHECK(provider IN ('telegram','google')),
        nonce TEXT NOT NULL,
        verifier TEXT NOT NULL,
        userId TEXT REFERENCES users(id) ON DELETE CASCADE,
        expiresAt TEXT NOT NULL,
        createdAt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS oauth_states_expiry ON oauth_states(expiresAt);
      CREATE INDEX IF NOT EXISTS email_login_codes_expiry ON email_login_codes(expiresAt);
      CREATE INDEX IF NOT EXISTS charter_acceptances_version ON charter_acceptances(version);
      CREATE TABLE IF NOT EXISTS listings (
        id TEXT PRIMARY KEY, providerId TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL, description TEXT NOT NULL,
        category TEXT NOT NULL, city TEXT NOT NULL, price REAL NOT NULL CHECK(price>=0), negotiablePrice INTEGER NOT NULL DEFAULT 0 CHECK(negotiablePrice IN (0,1)), exchange INTEGER NOT NULL DEFAULT 0 CHECK(exchange IN (0,1)), unit TEXT NOT NULL,
        image TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', reviewCount INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS requests (
        id TEXT PRIMARY KEY, customerId TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL, description TEXT NOT NULL,
        category TEXT NOT NULL, city TEXT NOT NULL, budget REAL NOT NULL CHECK(budget>=0), kind TEXT NOT NULL,
        productUrl TEXT NOT NULL DEFAULT '', origin TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open', createdAt TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS listing_service_cities (
        listingId TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
        city TEXT NOT NULL,
        PRIMARY KEY(listingId,city)
      );
      CREATE INDEX IF NOT EXISTS listing_service_cities_city ON listing_service_cities(city,listingId);
      CREATE TABLE IF NOT EXISTS request_service_cities (
        requestId TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
        city TEXT NOT NULL,
        PRIMARY KEY(requestId,city)
      );
      CREATE INDEX IF NOT EXISTS request_service_cities_city ON request_service_cities(city,requestId);
            CREATE TABLE IF NOT EXISTS offers (
        id TEXT PRIMARY KEY, requestId TEXT NOT NULL REFERENCES requests(id), providerId TEXT NOT NULL REFERENCES users(id),
        price REAL NOT NULL CHECK(price>0), message TEXT NOT NULL, eta TEXT NOT NULL, createdAt TEXT NOT NULL,
        UNIQUE(requestId, providerId)
      );
      CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY, customerId TEXT NOT NULL REFERENCES users(id), providerId TEXT NOT NULL REFERENCES users(id),
        requestId TEXT UNIQUE REFERENCES requests(id), title TEXT NOT NULL, kind TEXT NOT NULL, city TEXT NOT NULL,
        price REAL NOT NULL CHECK(price>0), status TEXT NOT NULL DEFAULT 'confirmed', createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, orderId TEXT NOT NULL REFERENCES orders(id), status TEXT NOT NULL, note TEXT NOT NULL, createdAt TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, orderId TEXT NOT NULL REFERENCES orders(id), authorId TEXT NOT NULL REFERENCES users(id), text TEXT NOT NULL, createdAt TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS order_reviews (
        id TEXT PRIMARY KEY,
        orderId TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        reviewerId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        revieweeId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
        text TEXT NOT NULL DEFAULT '',
        createdAt TEXT NOT NULL,
        UNIQUE(orderId,reviewerId),
        CHECK(reviewerId<>revieweeId)
      );
      CREATE INDEX IF NOT EXISTS order_reviews_reviewee ON order_reviews(revieweeId,createdAt);
      CREATE TABLE IF NOT EXISTS incidents (
        id TEXT PRIMARY KEY, orderId TEXT NOT NULL UNIQUE REFERENCES orders(id), description TEXT NOT NULL, evidence TEXT NOT NULL DEFAULT '',
        previousStatus TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', resolution TEXT NOT NULL DEFAULT '',
        decision TEXT NOT NULL DEFAULT '', refundAmount REAL NOT NULL DEFAULT 0, createdAt TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS favorites (userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, listingId TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE, PRIMARY KEY(userId,listingId));
      CREATE TABLE IF NOT EXISTS notifications (id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id), text TEXT NOT NULL, href TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS push_subscriptions (id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, createdAt TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS push_subscriptions_user ON push_subscriptions(userId);
      CREATE INDEX IF NOT EXISTS listings_filter ON listings(category,city);
      CREATE INDEX IF NOT EXISTS listings_provider ON listings(providerId,createdAt);
      CREATE INDEX IF NOT EXISTS requests_filter ON requests(status,city);
      CREATE INDEX IF NOT EXISTS orders_parties ON orders(customerId,providerId);
      CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expiresAt);
    `);
    const requestColumns = this.db.prepare("PRAGMA table_info(requests)").all() as { name: string }[];
    if (!requestColumns.some((column) => column.name === "requestedPerformers"))
      this.db.exec("ALTER TABLE requests ADD COLUMN requestedPerformers INTEGER NOT NULL DEFAULT 1 CHECK(requestedPerformers BETWEEN 1 AND 100)");
    const ordersSql = (this.db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='orders'").get() as { sql: string } | undefined)?.sql ?? "";
    // Перестраиваем таблицу, если в ней остались старые ограничения: одна сделка на заявку (PM-96) и цена только больше нуля (PM-87).
    if (/requestId TEXT UNIQUE|CHECK\(price>0\)/i.test(ordersSql)) {
      this.db.exec("PRAGMA foreign_keys=OFF");
      try {
        this.db.exec(`
          BEGIN;
          CREATE TABLE orders_rebuilt (
            id TEXT PRIMARY KEY, customerId TEXT NOT NULL REFERENCES users(id), providerId TEXT NOT NULL REFERENCES users(id),
            requestId TEXT REFERENCES requests(id), title TEXT NOT NULL, kind TEXT NOT NULL, city TEXT NOT NULL,
            price REAL NOT NULL CHECK(price>=0), status TEXT NOT NULL DEFAULT 'confirmed', createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
          );
          INSERT INTO orders_rebuilt SELECT id,customerId,providerId,requestId,title,kind,city,price,status,createdAt,updatedAt FROM orders;
          DROP TABLE orders;
          ALTER TABLE orders_rebuilt RENAME TO orders;
          CREATE INDEX IF NOT EXISTS orders_parties ON orders(customerId,providerId);
          COMMIT;
        `);
      } finally {
        this.db.exec("PRAGMA foreign_keys=ON");
      }
    }
    this.db.exec(`
      UPDATE users
      SET rating = COALESCE((
        SELECT ROUND(AVG(r.rating), 1)
        FROM order_reviews r
        WHERE r.revieweeId = users.id
      ), 0)
    `);
    const listingColumns = this.db.prepare("PRAGMA table_info(listings)").all() as { name: string }[];
    if (!listingColumns.some((column) => column.name === "negotiablePrice"))
      this.db.exec("ALTER TABLE listings ADD COLUMN negotiablePrice INTEGER NOT NULL DEFAULT 0 CHECK(negotiablePrice IN (0,1))");
    if (!listingColumns.some((column) => column.name === "exchange"))
      this.db.exec("ALTER TABLE listings ADD COLUMN exchange INTEGER NOT NULL DEFAULT 0 CHECK(exchange IN (0,1))");
    this.transaction(() =>
      this.db.exec(`
      CREATE TABLE IF NOT EXISTS operator_access (userId TEXT PRIMARY KEY REFERENCES users(id), createdAt TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS account_restrictions (userId TEXT PRIMARY KEY REFERENCES users(id), operatorId TEXT NOT NULL REFERENCES users(id), reason TEXT NOT NULL, createdAt TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS listing_moderation (listingId TEXT PRIMARY KEY REFERENCES listings(id), operatorId TEXT NOT NULL REFERENCES users(id), reason TEXT NOT NULL, createdAt TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reports (
        id TEXT PRIMARY KEY, targetType TEXT NOT NULL CHECK(targetType IN ('listing','user')), targetId TEXT NOT NULL,
        reporterId TEXT NOT NULL REFERENCES users(id), category TEXT NOT NULL, description TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved','dismissed')), resolution TEXT NOT NULL DEFAULT '',
        resolvedBy TEXT REFERENCES users(id), createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS reports_open_unique ON reports(reporterId,targetType,targetId) WHERE status='open';
      CREATE INDEX IF NOT EXISTS reports_queue ON reports(status,createdAt);
      CREATE TABLE IF NOT EXISTS operator_audit (
        id TEXT PRIMARY KEY, actorId TEXT NOT NULL REFERENCES users(id), action TEXT NOT NULL, targetType TEXT NOT NULL,
        targetId TEXT NOT NULL, targetLabel TEXT NOT NULL, reason TEXT NOT NULL,
        before TEXT NOT NULL, after TEXT NOT NULL, createdAt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS operator_audit_time ON operator_audit(createdAt);
      CREATE TABLE IF NOT EXISTS listing_sources (
        listingId TEXT PRIMARY KEY REFERENCES listings(id) ON DELETE CASCADE,
        channel TEXT NOT NULL, messageId INTEGER NOT NULL, authorName TEXT NOT NULL,
        postedAt TEXT NOT NULL, importedAt TEXT NOT NULL, url TEXT NOT NULL UNIQUE,
        priceLabel TEXT NOT NULL, priceKnown INTEGER NOT NULL, photos TEXT NOT NULL,
        contentHash TEXT NOT NULL, UNIQUE(channel,contentHash)
      );
      CREATE TABLE IF NOT EXISTS listing_contacts (
        listingId TEXT PRIMARY KEY REFERENCES listings(id) ON DELETE CASCADE,
        telegram TEXT NOT NULL DEFAULT '', viber TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS listing_edits (
        listingId TEXT PRIMARY KEY REFERENCES listings(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL CHECK(revision>0), photos TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS user_profiles (
        userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        bio TEXT NOT NULL DEFAULT '', telegram TEXT NOT NULL DEFAULT '',
        viber TEXT NOT NULL DEFAULT '', showListingContacts INTEGER NOT NULL DEFAULT 0
          CHECK(showListingContacts IN (0,1))
      );
      CREATE TABLE IF NOT EXISTS user_notification_preferences (
        userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        emailMessages INTEGER NOT NULL DEFAULT 1 CHECK(emailMessages IN (0,1)),
        emailUpdates INTEGER NOT NULL DEFAULT 1 CHECK(emailUpdates IN (0,1))
      );
      CREATE TABLE IF NOT EXISTS listing_conversations (
        id TEXT PRIMARY KEY, listingId TEXT NOT NULL REFERENCES listings(id),
        customerId TEXT NOT NULL REFERENCES users(id), providerId TEXT NOT NULL REFERENCES users(id),
        updatedAt TEXT NOT NULL, UNIQUE(listingId, customerId), CHECK(customerId<>providerId)
      );
      CREATE INDEX IF NOT EXISTS listing_conversations_customer ON listing_conversations(customerId,updatedAt);
      CREATE INDEX IF NOT EXISTS listing_conversations_provider ON listing_conversations(providerId,updatedAt);
      CREATE TABLE IF NOT EXISTS listing_messages (
        id TEXT PRIMARY KEY, conversationId TEXT NOT NULL REFERENCES listing_conversations(id) ON DELETE CASCADE,
        authorId TEXT NOT NULL REFERENCES users(id), text TEXT NOT NULL, createdAt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS listing_messages_thread ON listing_messages(conversationId,createdAt);
    `),
    );
    const notificationPreferenceColumns = this.db.prepare("PRAGMA table_info(user_notification_preferences)").all() as { name: string }[];
    if (!notificationPreferenceColumns.some((column) => column.name === "emailUpdates"))
      this.db.exec("ALTER TABLE user_notification_preferences ADD COLUMN emailUpdates INTEGER NOT NULL DEFAULT 1 CHECK(emailUpdates IN (0,1))");
    migrateUnifiedConversations(this.db);
    initializePm104(this);
  }
  all<T>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.db.prepare(sql).all(...params) as T[];
  }
  get<T>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.db.prepare(sql).get(...params) as T | undefined;
  }
  run(sql: string, ...params: SQLInputValue[]) {
    return this.db.prepare(sql).run(...params);
  }
  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    const logs: LogRecord[] = (this.pendingLogs = []);
    try {
      const result = fn();
      this.db.exec("COMMIT");
      this.pendingLogs = null;
      for (const record of logs) this.logs.write(record);
      return result;
    } catch (error) {
      this.pendingLogs = null;
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  log(input: LogInput) {
    const record = toRecord(input);
    if (this.pendingLogs) this.pendingLogs.push(record);
    else this.logs.write(record);
  }
  logError(error: unknown, input: Partial<LogInput> = {}) {
    const { reason, place } = describeError(error);
    this.log({ action: "server.error", result: "failed", ...input, reason, details: { ...input.details, ...(place ? { place } : {}) } });
  }
  subscribeNotifications(listener: (userId: string, text: string, href: string, notificationId: string, eventType?: NotificationEventType) => void) {
    this.notificationListeners.add(listener);
    return () => this.notificationListeners.delete(listener);
  }
  subscribeRefresh(listener: (userId: string) => void) {
    this.refreshListeners.add(listener);
    return () => this.refreshListeners.delete(listener);
  }
  refresh(userId: string) {
    queueMicrotask(() => {
      for (const listener of this.refreshListeners) listener(userId);
    });
  }
  notify(userId: string, text: string, href: string, eventType?: NotificationEventType) {
    const notificationId = randomUUID();
    this.run(
      "INSERT INTO notifications VALUES (?,?,?,?,0,?)",
      notificationId, userId, text, href, now(),
    );
    queueMicrotask(() => {
      for (const listener of this.notificationListeners)
        listener(userId, text, href, notificationId, eventType);
    });
  }
  event(orderId: string, status: string, note: string) {
    this.run(
      "INSERT INTO events VALUES (?,?,?,?,?)",
      randomUUID(),
      orderId,
      status,
      note,
      now(),
    );
  }
  close() {
    this.logs.close();
    this.db.close();
  }
}
export const now = () => new Date().toISOString();
export function hashPasswordSync(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}
export function seedDemoOperator(store: Store) {
  store.transaction(() => {
    if (!store.get("SELECT id FROM users WHERE id='demo-operator'"))
      store.run(
        "INSERT INTO users (id,name,email,password,city,role,contact,rating,createdAt) VALUES (?,?,?,?,?,?,?,0,?)",
        "demo-operator",
        "Оператор blizu",
        "operator@demo.blizu.local",
        hashPasswordSync("demo-blizu-2026"),
        "Будва",
        "customer",
        "Демонстрационный оператор",
        now(),
      );
    store.run(
      "INSERT OR IGNORE INTO operator_access VALUES (?,?)",
      "demo-operator",
      now(),
    );
  });
}
export function seedDemo(store: Store) {
  if (store.get("SELECT id FROM users WHERE id=?", "demo-customer")) return;
  const password = hashPasswordSync("demo-blizu-2026");
  const users = [
    [
      "demo-customer",
      "Анастасия",
      "customer@demo.blizu.local",
      "Будва",
      "customer",
      "@anastasia_demo",
      0,
      0,
    ],
    [
      "demo-provider",
      "Сергей М.",
      "provider@demo.blizu.local",
      "Бар",
      "provider",
      "@sergey_demo",
      0,
      1,
    ],
    [
      "demo-arbiter",
      "Команда заботы blizu",
      "arbiter@demo.blizu.local",
      "Будва",
      "arbiter",
      "@blizu_demo",
      0,
      1,
    ],
    [
      "demo-elena",
      "Елена К.",
      "elena@demo.blizu.local",
      "Будва",
      "provider",
      "@elena_demo",
      0,
      1,
    ],
    [
      "demo-alex",
      "Александр П.",
      "alex@demo.blizu.local",
      "Тиват",
      "provider",
      "@alex_demo",
      0,
      1,
    ],
    [
      "demo-marina",
      "Марина В.",
      "marina@demo.blizu.local",
      "Будва",
      "provider",
      "@marina_demo",
      0,
      1,
    ],
    [
      "demo-legal",
      "Adriatic Consulting",
      "legal@demo.blizu.local",
      "Подгорица",
      "provider",
      "@adriatic_demo",
      0,
      1,
    ],
    [
      "demo-market",
      "MaxMarkt",
      "market@demo.blizu.local",
      "Бар",
      "provider",
      "@maxmarkt_demo",
      0,
      1,
    ],
    [
      "demo-logistic",
      "Balkan Express",
      "logistic@demo.blizu.local",
      "Бар",
      "provider",
      "@balkan_demo",
      0,
      1,
    ],
  ];
  store.transaction(() => {
    for (const [
      id,
      name,
      email,
      city,
      role,
      contact,
      rating,
      verified,
    ] of users)
      store.run(
        "INSERT INTO users VALUES (?,?,?,?,?,?,?,?,?,?)",
        id,
        name,
        email,
        password,
        city,
        role,
        contact,
        rating,
        verified,
        now(),
      );
    const listings = [
      [
        "l-repair",
        "demo-provider",
        "Кондиционер снова как новый",
        "Чистка, диагностика и ремонт кондиционеров. Приезжаю со своим инструментом. Сначала согласуем стоимость, затем приступаю к работе. Работаю в Баре, Шушани и Сутоморе.",
        "repair",
        "Бар",
        35,
        "услуга",
        "repair.jpg",
        ["Выезд на дом", "Говорю по-русски"],
        38,
      ],
      [
        "l-food",
        "demo-elena",
        "Домашняя еда с заботой о вас",
        "Пельмени ручной лепки, сырники и домашние обеды из свежих продуктов. Готовлю под заказ. Состав и аллергены уточняйте перед заказом. Доставка по Будве и Бечичи.",
        "food",
        "Будва",
        12,
        "порция",
        "food.jpg",
        ["Под заказ", "Доставка"],
        56,
      ],
      [
        "l-auto",
        "demo-alex",
        "Ваш автомобиль в надёжных руках",
        "Диагностика, замена масла и расходников, помощь с подбором запчастей. Обсудим вашу задачу и договоримся об удобном времени.",
        "auto",
        "Тиват",
        25,
        "услуга",
        "auto.jpg",
        ["Диагностика", "Без выходных"],
        24,
      ],
      [
        "l-beauty",
        "demo-marina",
        "Время позаботиться о себе",
        "Расслабляющий массаж в уютной студии в Будве. Индивидуальный подход и спокойная атмосфера. Перед записью сообщите о противопоказаниях.",
        "beauty",
        "Будва",
        40,
        "сеанс",
        "wellness.jpg",
        ["Уютная студия", "По записи"],
        42,
      ],
      [
        "l-legal",
        "demo-legal",
        "Документы без лишних хлопот",
        "Бухгалтерское сопровождение компаний, подготовка документов для ВНЖ и консультации по открытию бизнеса. Условия обсуждаем на первой встрече.",
        "business",
        "Подгорица",
        50,
        "консультация",
        "business.jpg",
        ["Бухгалтерия", "ВНЖ"],
        19,
      ],
      [
        "l-market",
        "demo-market",
        "Знакомые продукты рядом",
        "Продукты и товары для дома в MaxMarkt. Поможем собрать заказ и организуем доставку по Бару. Наличие и итоговую стоимость подтверждаем перед покупкой.",
        "goods",
        "Бар",
        5,
        "товар",
        "market.jpg",
        ["Продукты", "Доставка"],
        31,
      ],
      [
        "l-delivery",
        "demo-logistic",
        "Из-за границы — прямо к вам",
        "Доставка покупок из Европы, РФ и Китая. До подтверждения заказа предоставим расчёт товара, перевозки и сроков. Статусы посылки — в личном кабинете.",
        "delivery",
        "Бар",
        15,
        "кг",
        "delivery.jpg",
        ["РФ · Китай · Европа", "Отслеживание"],
        27,
      ],
      [
        "l-plumber",
        "demo-provider",
        "Мастер для вашего дома",
        "Сантехника, мелкий ремонт, установка техники и сборка мебели. Помогу решить бытовые задачи аккуратно и в согласованное время.",
        "repair",
        "Будва",
        30,
        "час",
        "home.jpg",
        ["Свой инструмент", "Сантехника"],
        38,
      ],
    ];
    for (const [
      id,
      provider,
      title,
      description,
      category,
      city,
      price,
      unit,
      image,
      tags,
      reviews,
    ] of listings)
      store.run(
        "INSERT INTO listings (id,providerId,title,description,category,city,price,unit,image,tags,reviewCount,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        String(id),
        String(provider),
        String(title),
        String(description),
        String(category),
        String(city),
        Number(price),
        String(unit),
        `/images/${image}`,
        JSON.stringify(tags),
        Number(reviews),
        now(),
      );
    const requests = [
      [
        "r-ac",
        "Починить кондиционер в Шушани",
        "Кондиционер включается, но не охлаждает. Нужны диагностика и ремонт, желательно на этой неделе.",
        "repair",
        "Бар",
        60,
        "service",
        "",
        "",
      ],
      [
        "r-food",
        "Домашние обеды на рабочую неделю",
        "Ищу человека, который готовит вкусные домашние обеды на двоих. Обсудим меню и доставку.",
        "food",
        "Будва",
        80,
        "service",
        "",
        "",
      ],
      [
        "r-parcel",
        "Доставить посылку из Москвы в Будву",
        "Небольшая коробка с личными вещами, около 4 кг. Нужен расчёт и ориентировочный срок.",
        "delivery",
        "Будва",
        70,
        "delivery",
        "https://example.com/product",
        "Россия",
      ],
    ];
    for (const [
      id,
      title,
      description,
      category,
      city,
      budget,
      kind,
      url,
      origin,
    ] of requests)
      store.run(
        "INSERT INTO requests (id,customerId,title,description,category,city,budget,kind,productUrl,origin,status,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        id,
        "demo-customer",
        title,
        description,
        category,
        city,
        budget,
        kind,
        url,
        origin,
        "open",
        now(),
      );
    store.run(
      "INSERT INTO offers VALUES (?,?,?,?,?,?,?)",
      "offer-demo",
      "r-ac",
      "demo-provider",
      45,
      "Проведу диагностику и чистку. Если нужны запчасти, согласуем их стоимость отдельно.",
      "Завтра, после 14:00",
      now(),
    );
    store.run(
      "INSERT INTO orders VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      "order-demo",
      "demo-customer",
      "demo-logistic",
      null,
      "Посылка из Европы в Будву",
      "delivery",
      "Будва",
      48,
      "in_transit",
      now(),
      now(),
    );
    store.event(
      "order-demo",
      "confirmed",
      "Согласовали доставку до Будвы. Оплата наличными при встрече.",
    );
    store.event(
      "order-demo",
      "in_progress",
      "Покупка получена на складе отправления.",
    );
    store.event(
      "order-demo",
      "in_transit",
      "Посылка отправилась в Черногорию. Ориентировочный срок — 5–7 дней.",
    );
    store.notify(
      "demo-customer",
      "Ваша посылка уже в пути. Следите за доставкой в заказе.",
      "/orders/order-demo",
    );
  });
}
