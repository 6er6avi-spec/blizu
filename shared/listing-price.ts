export const PRICE_TYPES = ["price", "negotiable", "free", "exchange"] as const;
export type PriceType = (typeof PRICE_TYPES)[number];

type PriceFields = {
  price: number | null;
  negotiablePrice?: boolean;
  exchange?: boolean;
  source?: { priceKnown: boolean };
};

/** Бесплатное объявление хранится как цена 0. У импортированных 0 бывает и при неизвестной цене. */
export function listingPriceType(listing: PriceFields): PriceType {
  if (listing.negotiablePrice) return "negotiable";
  if (listing.exchange) return "exchange";
  if (listing.price === 0 && listing.source?.priceKnown !== false) return "free";
  return "price";
}

/** Подписи вместо суммы. Для обычной цены подписи нет. */
export const priceTypeLabel: Record<PriceType, string | null> = {
  price: null,
  negotiable: "По договорённости",
  free: "Бесплатно",
  exchange: "Обмен",
};

/** Поля цены для API по выбору в форме. */
export function priceFields(type: PriceType, amount: string) {
  return {
    price: type === "free" ? 0 : type === "price" && amount !== "" ? Number(amount) : null,
    negotiablePrice: type === "negotiable",
    exchange: type === "exchange",
  };
}
