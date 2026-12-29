import { randomUUID } from "node:crypto";
import type { Express, NextFunction, Response } from "express";
import { z } from "zod";
import type { ListingDeal } from "../shared/types.js";
import type { AuthRequest } from "./app.js";
import { now, type Store } from "./db.js";
import { HttpError } from "./errors.js";
import type { ListingChat } from "./listing-conversations.js";
import { isBlocked } from "./moderation.js";
import { recordPm104ConversationMessage } from "./pm104-response-timeout.js";

type Guard = (req: AuthRequest, res: Response, next: NextFunction) => void;

const dealInput = z.object({
  description: z.string().trim().min(10).max(1500),
  // 0 — без оплаты: вещь отдают даром или меняют.
  price: z.number().finite().min(0).max(1_000_000),
  eta: z.string().trim().min(3).max(120),
});

/** Заказчик предлагает сделку по объявлению, автор подтверждает её, и она становится обычным заказом. */
export function registerListingDealRoutes(
  app: Express,
  store: Store,
  requireUser: Guard,
  requireMarketplaceUser: Guard,
  chat: ListingChat,
) {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS listing_deals (
      id TEXT PRIMARY KEY,
      listingId TEXT NOT NULL REFERENCES listings(id),
      conversationId TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      messageId TEXT NOT NULL UNIQUE REFERENCES conversation_messages(id) ON DELETE CASCADE,
      customerId TEXT NOT NULL REFERENCES users(id),
      providerId TEXT NOT NULL REFERENCES users(id),
      description TEXT NOT NULL,
      price REAL NOT NULL CHECK(price>=0),
      eta TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','declined','withdrawn')),
      orderId TEXT UNIQUE REFERENCES orders(id),
      createdAt TEXT NOT NULL,
      decidedAt TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS listing_deals_pending ON listing_deals(conversationId) WHERE status='pending';
  `);

  /** Закрывает предложение, на которое ещё не ответили. Повторное решение не пройдёт. */
  const settle = (dealId: string, userId: string, by: "customerId" | "providerId", status: ListingDeal["status"]) => {
    const deal = store.get<ListingDeal & { title: string; city: string }>(
      "SELECT d.*,l.title,l.city FROM listing_deals d JOIN listings l ON l.id=d.listingId WHERE d.id=? AND (d.customerId=? OR d.providerId=?)",
      dealId, userId, userId,
    );
    if (!deal) throw new HttpError(404, "Предложение сделки не найдено.");
    if (deal[by] !== userId)
      throw new HttpError(403, by === "providerId"
        ? "На предложение отвечает автор объявления."
        : "Отозвать предложение может только тот, кто его отправил.");
    const at = now();
    const { changes } = store.run(
      "UPDATE listing_deals SET status=?,decidedAt=? WHERE id=? AND status='pending'",
      status, at, deal.id,
    );
    if (!changes) throw new HttpError(409, "По этому предложению уже есть решение. Обновите страницу.");
    store.run("UPDATE conversations SET updatedAt=? WHERE id=?", at, deal.conversationId);
    // Решение автора считается ответом на обращение, как и сообщение в чате.
    if (by === "providerId") recordPm104ConversationMessage(store, deal.conversationId, userId);
    return { deal, at, chatHref: `/dashboard/messages/${deal.conversationId}` };
  };

  app.post("/api/listings/:id/deals", requireMarketplaceUser, (req: AuthRequest, res) => {
    const input = dealInput.parse(req.body);
    const userId = req.user!.id;
    const result = store.transaction(() => {
      const thread = chat.openThread(String(req.params.id), userId);
      if (store.get("SELECT id FROM listing_deals WHERE conversationId=? AND status='pending'", thread.id))
        throw new HttpError(409, "Вы уже предложили сделку. Дождитесь ответа автора или отзовите предложение.");
      const messageId = chat.writeMessage(
        thread, userId,
        `Предлагаю сделку. ${input.description}\n${input.price ? `Цена: ${input.price} €` : "Без оплаты"}\nСрок: ${input.eta}`,
        `Вам предлагают сделку: ${thread.listingTitle}`,
      );
      const id = randomUUID();
      store.run(
        `INSERT INTO listing_deals (id,listingId,conversationId,messageId,customerId,providerId,description,price,eta,createdAt)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        id, thread.listingId, thread.id, messageId, thread.customerId, thread.providerId,
        input.description, input.price, input.eta, now(),
      );
      return { id, conversationId: thread.id };
    });
    res.status(201).json(result);
  });

  app.post("/api/deals/:id/accept", requireMarketplaceUser, (req: AuthRequest, res) => {
    const orderId = randomUUID();
    store.transaction(() => {
      const { deal, at } = settle(String(req.params.id), req.user!.id, "providerId", "accepted");
      if (isBlocked(store, deal.customerId)) throw new HttpError(409, "Заказчик недоступен. Подтвердить сделку нельзя.");
      store.run(
        `INSERT INTO orders (id,customerId,providerId,requestId,title,kind,city,price,status,createdAt,updatedAt)
         VALUES (?,?,?,NULL,?,'service',?,?,'confirmed',?,?)`,
        orderId, deal.customerId, deal.providerId, deal.title, deal.city, deal.price, at, at,
      );
      store.run("UPDATE listing_deals SET orderId=? WHERE id=?", orderId, deal.id);
      store.run("INSERT INTO conversation_contexts VALUES (?,'order',?)", deal.conversationId, orderId);
      store.run("INSERT INTO conversation_orders VALUES (?,?,?)", orderId, deal.conversationId, at);
      store.event(orderId, "confirmed",
        `Условия согласованы. ${deal.eta}. ${deal.description} ${deal.price ? "Оплата между сторонами, наличными при встрече." : "Без оплаты."}`);
      store.notify(deal.customerId, `Автор подтвердил сделку: ${deal.title}`, `/orders/${orderId}`, "deal_status");
    });
    res.status(201).json({ orderId });
  });

  app.post("/api/deals/:id/decline", requireUser, (req: AuthRequest, res) => {
    store.transaction(() => {
      const { deal, chatHref } = settle(String(req.params.id), req.user!.id, "providerId", "declined");
      store.notify(deal.customerId, `Автор отказался от сделки: ${deal.title}`, chatHref, "deal_status");
    });
    res.json({ ok: true });
  });

  app.post("/api/deals/:id/withdraw", requireUser, (req: AuthRequest, res) => {
    store.transaction(() => {
      const { deal, chatHref } = settle(String(req.params.id), req.user!.id, "customerId", "withdrawn");
      store.notify(deal.providerId, `Заказчик отозвал предложение сделки: ${deal.title}`, chatHref);
    });
    res.json({ ok: true });
  });
}
