import { z } from "zod";
import { expandServiceArea } from "../shared/service-area.js";
import { Store } from "./db.js";
import { HttpError } from "./errors.js";

export const requestUpdate = z
  .object({
    title: z.string().trim().min(5).max(120),
    description: z.string().trim().min(15).max(5000),
    budget: z.number().finite().min(0).max(1000000),
    serviceAreaType: z.enum(["selected", "coast", "country"]),
    serviceCities: z.array(z.string().max(80)).max(50),
  })
  .strict();

function ownOpenRequest(store: Store, id: string, userId: string) {
  const item = store.get<{ id: string; customerId: string; title: string; status: string }>(
    "SELECT id,customerId,title,status FROM requests WHERE id=?",
    id,
  );
  if (!item) throw new HttpError(404, "Заявка не найдена.");
  if (item.customerId !== userId)
    throw new HttpError(403, "Изменить или закрыть заявку может только её автор.");
  if (item.status !== "open") throw new HttpError(409, "Заявка уже закрыта.");
  return item;
}

/** Пишет тем, кто откликнулся, но ещё не выбран. */
function notifyWaiting(store: Store, id: string, text: string) {
  const waiting = store.all<{ providerId: string }>(
    `SELECT providerId FROM offers WHERE requestId=?
     AND providerId NOT IN (SELECT providerId FROM orders WHERE requestId=?)`,
    id,
    id,
  );
  for (const { providerId } of waiting) store.notify(providerId, text, `/requests/${id}`);
}

/** Меняет заявку. Откликнувшиеся узнают об этом: их отклик дан на прежние условия. */
export function updateRequest(
  store: Store,
  id: string,
  userId: string,
  input: z.infer<typeof requestUpdate>,
) {
  store.transaction(() => {
    ownOpenRequest(store, id, userId);
    const cities = expandServiceArea(input.serviceAreaType, input.serviceCities);
    if (!cities.length) throw new HttpError(400, "Выберите хотя бы один город.");
    store.run(
      "UPDATE requests SET title=?,description=?,budget=?,city=? WHERE id=?",
      input.title,
      input.description,
      input.budget,
      cities[0],
      id,
    );
    store.run("DELETE FROM request_service_cities WHERE requestId=?", id);
    for (const city of cities)
      store.run("INSERT INTO request_service_cities (requestId,city) VALUES (?,?)", id, city);
    notifyWaiting(
      store,
      id,
      `Автор изменил заявку «${input.title}». Проверьте, подходят ли вам новые условия.`,
    );
  });
}

/** Закрывает заявку и сообщает об этом тем, кто откликнулся, но не был выбран. */
export function closeRequest(store: Store, id: string, userId: string) {
  store.transaction(() => {
    const item = ownOpenRequest(store, id, userId);
    store.run("UPDATE requests SET status='closed' WHERE id=?", id);
    notifyWaiting(
      store,
      id,
      `Автор закрыл заявку «${item.title}». Исполнителя по ней больше не ищут.`,
    );
  });
}
