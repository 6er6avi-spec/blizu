export const CITIES = [
  "Бар",
  "Будва",
  "Котор",
  "Тиват",
  "Подгорица",
  "Херцег-Нови",
  "Бечичи",
  "Петровац",
  "Сутоморе",
  "Ульцинь",
  "Цетине",
  "Никшич",
  "Вся Черногория",
] as const;
export const CATEGORIES = [
  {
    id: "all",
    name: "Все категории",
    en: "All categories",
    sr: "Sve kategorije",
    icon: "grid",
  },
  {
    id: "repair",
    name: "Дом и ремонт",
    en: "Home & repairs",
    sr: "Dom i popravke",
    icon: "wrench",
  },
  {
    id: "food",
    name: "Домашняя еда",
    en: "Homemade food",
    sr: "Domaća hrana",
    icon: "chef",
  },
  {
    id: "auto",
    name: "Авто и транспорт",
    en: "Auto & transport",
    sr: "Auto i prevoz",
    icon: "car",
  },
  {
    id: "beauty",
    name: "Красота и здоровье",
    en: "Beauty & wellness",
    sr: "Ljepota i zdravlje",
    icon: "sparkles",
  },
  {
    id: "business",
    name: "Бизнес и документы",
    en: "Business & documents",
    sr: "Posao i dokumenta",
    icon: "briefcase",
  },
  {
    id: "education",
    name: "Обучение и курсы",
    en: "Learning & courses",
    sr: "Obrazovanje i kursevi",
    icon: "graduation",
  },
  {
    id: "goods",
    name: "Товары и магазины",
    en: "Goods & shops",
    sr: "Roba i prodavnice",
    icon: "bag",
  },
  {
    id: "delivery",
    name: "Помощь с заказами",
    en: "Help with orders",
    sr: "Pomoć pri naručivanju",
    icon: "package",
  },
] as const;
export type Role = "customer" | "provider" | "arbiter";
export const isMarketplaceUser = (role?: Role) =>
  role === "customer" || role === "provider";
export type User = {
  id: string;
  name: string;
  email: string;
  city: string;
  role: Role;
  contact: string;
  rating: number;
  reviewCount?: number;
  verified: boolean;
  isOperator: boolean;
  charterAccepted?: boolean;
};
export type AccountProfile = Pick<User, "name" | "city" | "contact"> & {
  bio: string;
  telegram: string;
  viber: string;
  showListingContacts: boolean;
};
export type Listing = {
  id: string;
  providerId: string;
  title: string;
  description: string;
  category: string;
  city: string;
  serviceCities?: string[];
  serviceAreaType?: "selected" | "coast" | "country" | "online";
  price: number;
  negotiablePrice: boolean;
  exchange: boolean;
  unit: string;
  image: string;
  tags: string[];
  providerName: string;
  providerRating: number;
  providerReviewCount?: number;
  providerVerified: boolean;
  providerBio?: string;
  reviewCount: number;
  createdAt: string;
  hidden?: boolean;
  responseSuspended?: boolean;
  moderationReason?: string;
  ownerBlocked?: boolean;
  photos?: string[];
  source?: ListingSource;
  publicContact?: { telegram: string; viber: string };
};
export type ListingSource = {
  kind: "telegram";
  channel: string;
  messageId: number;
  authorName: string;
  postedAt: string;
  importedAt: string;
  url: string;
  priceLabel: string;
  priceKnown: boolean;
  photos: string[];
};
export type ServiceRequest = {
  id: string;
  customerId: string;
  customerName: string;
  title: string;
  description: string;
  category: string;
  city: string;
  serviceCities?: string[];
  serviceAreaType?: "selected" | "coast" | "country";
  budget: number;
  kind: "service" | "delivery";
  productUrl: string;
  origin: string;
  status: "open" | "assigned" | "closed";
  createdAt: string;
  offerCount: number;
  requestedPerformers: number;
  selectedPerformers: number;
};
export type Offer = {
  id: string;
  requestId: string;
  providerId: string;
  providerName: string;
  providerRating: number;
  providerReviewCount?: number;
  price: number;
  message: string;
  eta: string;
  createdAt: string;
};
export type OrderStatus =
  | "confirmed"
  | "in_progress"
  | "in_transit"
  | "arrived"
  | "completed"
  | "disputed"
  | "resolved";
export const STATUS_LABELS: Record<OrderStatus, string> = {
  confirmed: "Условия согласованы",
  in_progress: "В работе",
  in_transit: "В пути",
  arrived: "Готов к получению",
  completed: "Завершён",
  disputed: "Открыт спор",
  resolved: "Спор разрешён",
};
export type Order = {
  id: string;
  customerId: string;
  providerId: string;
  title: string;
  kind: "service" | "delivery";
  city: string;
  price: number;
  status: OrderStatus;
  customerName: string;
  providerName: string;
  customerContact: string;
  providerContact: string;
  updatedAt: string;
  createdAt: string;
  requestId: string | null;
  customerRating?: number;
  providerRating?: number;
  customerReviewCount?: number;
  providerReviewCount?: number;
};
export type OrderEvent = {
  id: string;
  orderId: string;
  status: OrderStatus;
  note: string;
  createdAt: string;
};
export type Message = {
  id: string;
  orderId: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: string;
};
export type Incident = {
  id: string;
  orderId: string;
  title: string;
  description: string;
  evidence: string;
  status: "open" | "closed";
  resolution: string;
  decision: string;
  refundAmount: number;
  createdAt: string;
  customerName: string;
  providerName: string;
};
export type Notification = {
  id: string;
  userId: string;
  text: string;
  href: string;
  read: boolean;
  createdAt: string;
};
export type ListingConversation = {
  id: string;
  listingId: string;
  listingTitle: string;
  participantName: string;
  updatedAt: string;
};
export type ListingMessage = {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: string;
  attachmentUrl?: string | null;
};
/** Предложение сделки по объявлению. В чате стоит на месте сообщения messageId. */
export type ListingDeal = {
  id: string;
  listingId: string;
  conversationId: string;
  messageId: string;
  customerId: string;
  providerId: string;
  description: string;
  price: number;
  eta: string;
  status: "pending" | "accepted" | "declined" | "withdrawn";
  orderId: string | null;
};
export type OrderDetail = {
  order: Order;
  events: OrderEvent[];
  messages: Message[];
  incident: Incident | null;
  reviews?: OrderReview[];
  myReview?: OrderReview | null;
};
export type OrderReview = { id: string; orderId: string; reviewerId?: string; revieweeId?: string; rating: number; text: string; createdAt: string; reviewerName?: string; reviewerRating?: number; reviewerReviewCount?: number; revieweeName?: string };
