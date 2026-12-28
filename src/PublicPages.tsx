import { useUiText } from "./lib";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, MapPin, MessageCircle, Package, Plus } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import type { Listing } from "../shared/types";
import type { CreateAction } from "./App";
import { Empty, ErrorState, ListingCard, Loading } from "./components/ui";
import { api, useAuth, useI18n } from "./lib";
import { ListingConversationForm } from "./components/ListingConversationForm";
import { cityName } from "./market-copy";

export function OrderHelpPage({ create }: { create: CreateAction }) {
  const tr = useUiText();
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ["listings", "order-help"],
    queryFn: ({ signal }) =>
      api<{ items: Listing[] }>("/listings?category=delivery&limit=100", {
        signal,
      }),
  });
  return (
    <div className="page-shell">
      <div className="page-heading heading-with-action">
        <div>
          <h1>
            {t.orderHelp}
            <span className="heading-dot">.</span>
          </h1>
          <p>
            {tr(
              "Найдите человека, который поможет оформить заказ или разобраться с получением покупки.",
            )}
          </p>
        </div>
        <button
          type="button"
          className="button primary"
          onClick={() => create("request", { category: "delivery" })}
        >
          <Plus size={18} /> {t.newRequest}
        </button>
      </div>
      {query.isPending ? (
        <Loading />
      ) : query.error ? (
        <ErrorState error={query.error} retry={query.refetch} />
      ) : query.data.items.length ? (
        <div className="listing-grid">
          {query.data.items.map((listing) => (
            <ListingCard key={listing.id} listing={listing} />
          ))}
        </div>
      ) : (
        <Empty
          title={tr("Пока нет предложений")}
          description={tr(
            "Опишите, с каким заказом нужна помощь. На заявку смогут откликнуться исполнители.",
          )}
          illustration="route"
        />
      )}
    </div>
  );
}

type Provider = {
  id: string;
  name: string;
  city: string;
  verified: boolean;
  bio: string;
  rating: number;
  reviewCount: number;
};
type PublicReview = { id: string; rating: number; text: string; createdAt: string; reviewerName: string; reviewerRating: number; reviewerReviewCount: number; orderTitle: string };

export function PublicProviderPage({
  authorize,
}: {
  authorize: (action: () => void) => void;
}) {
  const tr = useUiText();
  const { id } = useParams();
  const { language, t } = useI18n();
  const { user } = useAuth();
  const [messageOpen, setMessageOpen] = useState(false);
  const query = useQuery({
    queryKey: ["provider", id],
    queryFn: ({ signal }) =>
      api<{ provider: Provider; items: Listing[]; reviews: PublicReview[] }>(`/providers/${id}`, {
        signal,
      }),
  });
  return (
    <div className="page-shell">
      <Link to="/" className="back-link">
        {t.backToList}
      </Link>
      {query.isPending ? (
        <Loading />
      ) : query.error ? (
        <ErrorState error={query.error} retry={query.refetch} />
      ) : (
        <>
          <section className="public-provider-head glass-panel">
            <span className="profile-monogram" aria-hidden="true">
              {query.data.provider.name[0]}
            </span>
            <div>
              <h1>
                {query.data.provider.name} · {query.data.provider.reviewCount > 0 ? `⭐ ${query.data.provider.rating.toFixed(1)} (${query.data.provider.reviewCount})` : tr("Нет отзывов")}
                {query.data.provider.verified && (
                  <BadgeCheck size={22} aria-label={tr("Профиль с отметкой")} />
                )}
              </h1>
              <p>
                <MapPin size={15} />{" "}
                {cityName(query.data.provider.city, language)}
              </p>
              {query.data.provider.bio && (
                <p className="preserve-lines">{query.data.provider.bio}</p>
              )}
            </div>
            {query.data.items.length > 0 && user?.id !== id && (
              <button
                type="button"
                className="button primary public-provider-message"
                onClick={() => authorize(() => setMessageOpen(true))}
              >
                <MessageCircle size={17} /> {tr("Написать")}
              </button>
            )}
          </section>
          {messageOpen && (
            <ListingConversationForm
              listing={query.data.items[0]}
              choices={query.data.items}
              onClose={() => setMessageOpen(false)}
            />
          )}
          <section className="profile-panel glass-panel" aria-labelledby="public-reviews-title">
            <h2 id="public-reviews-title">{tr("Отзывы")}</h2>
            {query.data.reviews.length ? query.data.reviews.map((review) => (
              <article className="profile-review" key={review.id}>
                <strong>{review.reviewerName} · ⭐ {review.rating}</strong>
                <p>{review.orderTitle}</p>
                {review.text && <p className="preserve-lines">{review.text}</p>}
              </article>
            )) : <p className="muted">{tr("Нет отзывов")}</p>}
          </section>
          {!!query.data.reviews.length && (
            <section className="profile-panel glass-panel" aria-labelledby="public-provider-reviews">
              <h2 id="public-provider-reviews">{tr("Отзывы")}</h2>
              {query.data.reviews.map((review) => (
                <article className="profile-review" key={review.id}>
                  <strong>{review.reviewerName} {review.reviewerReviewCount ? `· ⭐ ${review.reviewerRating.toFixed(1)} (${review.reviewerReviewCount})` : `· ${tr("Нет отзывов")}`} · {tr("оценка")} ⭐ {review.rating}</strong>
                  <p>{review.orderTitle}</p>
                  {review.text && <p className="preserve-lines">{review.text}</p>}
                </article>
              ))}
            </section>
          )}
          <h2 className="public-provider-list-title">
            <Package size={20} /> {tr("Объявления автора")}
          </h2>
          {query.data.items.length ? (
            <div className="listing-grid">
              {query.data.items.map((listing) => (
                <ListingCard key={listing.id} listing={listing} />
              ))}
            </div>
          ) : (
            <Empty
              title={tr("Пока нет объявлений")}
              description={tr("Здесь будут видны активные предложения автора.")}
            />
          )}
        </>
      )}
    </div>
  );
}
