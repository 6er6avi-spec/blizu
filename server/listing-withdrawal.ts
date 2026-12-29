import { Store, now } from "./db.js";
import { HttpError } from "./errors.js";
import { VISIBLE_LISTING_SQL } from "./moderation.js";

/**
 * Снимает объявление с витрины или возвращает его по решению автора.
 * Скрытие оператором и снятие за пропуски ответов хранятся отдельно, поэтому
 * возврат их не отменяет: visible показывает, попало ли объявление в каталог.
 */
export function setListingWithdrawn(
  store: Store,
  listingId: string,
  userId: string,
  withdrawn: boolean,
) {
  const listing = store.get<{ providerId: string }>(
    "SELECT providerId FROM listings WHERE id=?",
    listingId,
  );
  if (!listing) throw new HttpError(404, "Предложение не найдено.");
  if (listing.providerId !== userId)
    throw new HttpError(403, "Снять или вернуть объявление может только его автор.");
  if (withdrawn)
    store.run(
      "INSERT OR IGNORE INTO listing_withdrawals (listingId,withdrawnAt) VALUES (?,?)",
      listingId,
      now(),
    );
  else store.run("DELETE FROM listing_withdrawals WHERE listingId=?", listingId);
  const visible = !!store.get(
    `SELECT l.id FROM listings l JOIN users u ON u.id=l.providerId WHERE l.id=? AND ${VISIBLE_LISTING_SQL}`,
    listingId,
  );
  return { withdrawn, visible };
}
