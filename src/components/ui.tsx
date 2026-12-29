import { useUiText } from "../lib";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useId,
  useState,
  type KeyboardEventHandler,
  type ReactNode,
} from "react";
import {
  X,
  LoaderCircle,
  CircleAlert,
  ArrowUpRight,
  MapPin,
  Star,
  Heart,
  BadgeCheck,
  Columns3,
  Check,
  ChevronLeft,
  ChevronRight,
  Images,
  Pencil,
  Send,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import type { Listing } from "../../shared/types";
import { LinkifiedText } from "./LinkifiedText";
import { date, euro, useI18n } from "../lib";
import { ListingWithdrawButton } from "./ListingWithdrawButton";
const ParticleScene = lazy(() => import("./Particles"));
import { BrandIllustration, type IllustrationKind } from "./BrandIllustration";
import { listingAuthor, listingCity } from "../listing-format";
import { categoryName, serviceAreaName } from "../market-copy";
import { useListingFavorite } from "../listing-favorite";
import { ListingPhoto, listingPhotos } from "./ListingPhoto";

export function Brand() {
  const tr = useUiText();
  return (
    <Link className="brand" to="/" aria-label={tr("blizu — на главную")}>
      <svg width="31" height="31" viewBox="0 0 32 32" aria-hidden="true">
        <path
          d="M16 3v26M4.75 9.5l22.5 13M4.75 22.5l22.5-13"
          stroke="currentColor"
          strokeWidth="6"
          strokeLinecap="round"
        />
      </svg>
      blizu<span className="brand-dot">.</span>
    </Link>
  );
}
export function Loading() {
  const tr = useUiText();
  return (
    <div className="state-message" role="status">
      <LoaderCircle className="spin" size={26} />
      <p>{tr("Загружаем…")}</p>
    </div>
  );
}
export function ErrorState({
  error,
  retry,
}: {
  error: Error | null;
  retry?: () => void;
}) {
  const tr = useUiText();
  return (
    <div className="state-message" role="alert">
      <CircleAlert size={28} />
      <h3>{tr("Не удалось загрузить данные")}</h3>
      <p>{error?.message && tr(error.message)}</p>
      {retry && (
        <button className="button secondary" onClick={retry}>
          {tr("Попробовать снова")}
        </button>
      )}
    </div>
  );
}
export function Empty({
  title,
  description,
  children,
  illustration = "search",
}: {
  title: string;
  description?: string;
  children?: ReactNode;
  illustration?: IllustrationKind;
}) {
  return (
    <div className="state-message empty">
      <BrandIllustration kind={illustration} />
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {children}
    </div>
  );
}
export function Modal({
  title,
  children,
  onClose,
  className,
  onKeyDown,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  className?: string;
  onKeyDown?: KeyboardEventHandler<HTMLDialogElement>;
}) {
  const tr = useUiText();
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      d?.close();
      document.body.style.overflow = overflow;
    };
  }, []);
  return (
    <dialog
      className={className ? `modal ${className}` : "modal"}
      ref={ref}
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="modal-inner">
        <div className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <button
            className="icon-button"
            aria-label={tr("Закрыть")}
            onClick={onClose}
          >
            <X size={21} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function ListingCard({
  listing,
  immersive = false,
  onCompare,
  compared = false,
  leadPhoto = false,
  editable = false,
  labelIllustration = false,
}: {
  listing: Listing;
  immersive?: boolean;
  onCompare?: () => void;
  compared?: boolean;
  leadPhoto?: boolean;
  editable?: boolean;
  labelIllustration?: boolean;
}) {
  const tr = useUiText();
  const location = useLocation();
  const card = useRef<HTMLElement>(null);
  const listingPath = `/listings/${listing.id}`;
  const listingState = {
    from: `${location.pathname}${location.search}${location.hash}`,
  };
  useEffect(() => {
    if (location.state?.restoreListing !== listing.id) return;
    const timer = window.setTimeout(
      () => card.current?.scrollIntoView({ block: "start" }),
      0,
    );
    return () => window.clearTimeout(timer);
  }, [listing.id, location.state]);
  const [photoActive, setPhotoActive] = useState(false);
  const [photoIndex, setPhotoIndex] = useState(0);
  const photos = listingPhotos(listing);
  const activeIndex = Math.min(photoIndex, photos.length - 1);
  const image = photos[activeIndex];
  const author = listingAuthor(listing);
  const initial =
    [...author].find((character) => /[\p{L}\p{N}]/u.test(character)) ?? "·";
  const { language, t } = useI18n();
  const category = categoryName(listing.category, language) ?? t.all;
  const { saved, busy, toggle } = useListingFavorite(listing);
  return (
    <article
      ref={card}
      className={`listing-card${immersive ? " listing-card--immersive" : ""}`}
      data-category={listing.category}
      onFocusCapture={() => {
        if (immersive) setPhotoActive(true);
      }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setPhotoActive(false);
      }}
    >
      <div
        className={`listing-image listing-photo-frame${photoActive ? " listing-image--active" : ""}`}
        onPointerEnter={(event) => {
          if (immersive && event.pointerType === "mouse") setPhotoActive(true);
        }}
        onPointerLeave={(event) => {
          if (
            !event.currentTarget
              .closest("article")
              ?.contains(document.activeElement)
          )
            setPhotoActive(false);
        }}
      >
        <Link
          to={listingPath}
          state={listingState}
          tabIndex={-1}
          aria-hidden="true"
        >
          <ListingPhoto
            src={image}
            alt=""
            preview
            loading={leadPhoto ? "eager" : "lazy"}
            fetchPriority={leadPhoto && activeIndex === 0 ? "high" : undefined}
          />
        </Link>
        {labelIllustration &&
          !listing.source &&
          !listing.photos?.length &&
          image.startsWith("/images/") && (
            <span className="catalog-photo-credit">{tr("Иллюстрация")}</span>
          )}
        {immersive && photoActive && (
          <Suspense fallback={null}>
            <ParticleScene variant="photo" imageUrl={image} />
          </Suspense>
        )}
        {photos.length > 1 && (
          <div
            className="listing-photo-navigation"
            role="group"
            aria-label={tr("Фотографии: {0}", listing.title)}
          >
            <span className="listing-photo-count">
              <Images size={12} />
              <span aria-live="polite">
                {activeIndex + 1} / {photos.length}
              </span>
            </span>
            <div>
              <button
                type="button"
                aria-label={tr("Предыдущее фото: {0}", listing.title)}
                onClick={() =>
                  setPhotoIndex(
                    (activeIndex - 1 + photos.length) % photos.length,
                  )
                }
              >
                <ChevronLeft size={15} />
              </button>
              <button
                type="button"
                aria-label={tr("Следующее фото: {0}", listing.title)}
                onClick={() => setPhotoIndex((activeIndex + 1) % photos.length)}
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
        <button
          className={`save-button ${saved ? "saved" : ""}`}
          aria-label={saved ? tr("Убрать из избранного") : tr("В избранное")}
          aria-pressed={saved}
          aria-busy={busy}
          disabled={busy}
          onClick={toggle}
        >
          <Heart size={15} fill={saved ? "currentColor" : "none"} />
        </button>
      </div>
      <div className="listing-body">
        <div className="listing-eyebrow">
          <span className="listing-category">{category}</span>
          {listing.source && (
            <span className="listing-source-label">
              <Send size={12} />
              Telegram
            </span>
          )}
          {!listing.source && listing.providerId.startsWith("demo-") && (
            <span className="listing-demo-label">{t.demoLabel}</span>
          )}
        </div>
        <h3 className="listing-heading">
          <Link className="listing-title" to={listingPath} state={listingState}>
            {listing.title}
          </Link>
        </h3>
        <div className="listing-bottom">
          <div>
            {listing.source ? (
              <>
                <strong
                  className={`source-price${listing.source.priceKnown ? "" : " source-price-unlisted"}`}
                >
                  {tr(listing.source.priceLabel)}
                </strong>
                {!listing.source.priceKnown && (
                  <span className="mobile-source-price">
                    {listing.source.priceLabel === "Цены в объявлении"
                      ? t.pricesInDescription
                      : t.askPrice}
                  </span>
                )}
              </>
            ) : (
              <>
                <span className="muted small">{t.from} </span>
                <strong>{euro(listing.price)}</strong>
                <span className="muted small"> / {tr(listing.unit)}</span>
              </>
            )}
          </div>
        </div>
        <LinkifiedText className="listing-excerpt">{listing.description}</LinkifiedText>
        <div
          className={
            listing.source && listing.city === "Вся Черногория"
              ? "listing-location listing-location-undisclosed"
              : "listing-location"
          }
        >
          <span>
            <MapPin size={13} />
            {serviceAreaName(listing.serviceCities, listingCity(listing, t.searchCityUnknown), language)}
          </span>
          {listing.source && (
            <time
              dateTime={listing.source.postedAt}
              title={date(listing.source.postedAt, "long")}
            >
              {date(listing.source.postedAt, "short")}
            </time>
          )}
        </div>
        {(listing.hidden || listing.withdrawn) && (
          <span className="listing-moderation-label">
            {listing.hidden ? tr("Скрыто оператором") : tr("Снято с витрины")}
          </span>
        )}
        <div className="provider-line">
          <span className="mini-avatar">{initial}</span>
          <span className="listing-provider-name">{author}</span>
          {!listing.source && listing.providerVerified && (
            <BadgeCheck
              size={14}
              className="green"
              aria-label={tr("Профиль с отметкой")}
            />
          )}
          {!listing.source && (listing.providerReviewCount ?? 0) > 0 && (
            <span
              className="listing-provider-rating"
              aria-label={tr(
                "Рейтинг {0}, отзывов: {1}",
                listing.providerRating.toFixed(1),
                listing.providerReviewCount ?? 0,
              )}
            >
              <Star size={12} fill="currentColor" />
              {listing.providerRating.toFixed(1)}
              <span>({listing.providerReviewCount ?? 0})</span>
            </span>
          )}
          {!listing.source && (listing.providerReviewCount ?? 0) === 0 && (
            <span className="listing-no-reviews">{tr("Нет отзывов")}</span>
          )}
        </div>
      </div>
      <div className="listing-card-actions">
        <Link
          className="listing-open"
          aria-label={`${t.details}: ${listing.title}`}
          to={listingPath}
          state={listingState}
        >
          {t.details}
          <ArrowUpRight size={16} />
        </Link>
        {editable && (
          <Link
            className="listing-open listing-card-edit"
            to={`${listingPath}?edit=1`}
            state={listingState}
            aria-label={`${tr("Редактировать")}: ${listing.title}`}
          >
            <Pencil size={15} /> {tr("Редактировать")}
          </Link>
        )}
        {editable && (
          <ListingWithdrawButton listing={listing} className="listing-open listing-card-withdraw" />
        )}
        {onCompare && (
          <button
            className={`compare-choice ${compared ? "is-selected" : ""}`}
            aria-pressed={compared}
            onClick={onCompare}
            aria-label={`${compared ? tr("Убрать из сравнения") : tr("Сравнить")}: ${listing.title}`}
          >
            {compared ? <Check size={15} /> : <Columns3 size={15} />}
            <span>{compared ? tr("Выбрано") : tr("Сравнить")}</span>
          </button>
        )}
      </div>
    </article>
  );
}
export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function FormError({ message }: { message?: string }) {
  const tr = useUiText();
  return message ? (
    <div className="form-error" role="alert">
      <CircleAlert size={16} />
      {tr(message)}
    </div>
  ) : null;
}
