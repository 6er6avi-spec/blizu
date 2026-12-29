import { listingPriceType, priceTypeLabel } from "../shared/listing-price";
import type { Listing } from "../shared/types";
import { euro, preferredLanguage } from "./lib";
import { translateUi } from "./ui-translations";

/** «Бесплатно», «Обмен» или «По договорённости». У объявлений с суммой — null. */
export const listingPriceLabel = (listing: Listing) => priceTypeLabel[listingPriceType(listing)];
export const listingPrice = (listing: Listing) => {
  const language = preferredLanguage();
  const label = listingPriceLabel(listing);
  return label
    ? translateUi(language, label)
    : listing.source
      ? translateUi(language, listing.source.priceLabel)
      : `${translateUi(language, "от {0}", euro(listing.price, language))} / ${translateUi(language, listing.unit)}`;
};
export const listingAuthor = (listing: Listing) =>
  listing.source?.authorName ?? listing.providerName;
export const listingCity = (
  listing: Listing,
  unknown = "Город уточните у автора",
) =>
  listing.source && listing.city === "Вся Черногория" ? unknown : listing.city;
