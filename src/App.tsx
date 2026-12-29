import { useUiText } from "./lib";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  Link,
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowUpRight,
  Bell,
  ClipboardList,
  Heart,
  House,
  Leaf,
  LogOut,
  Menu,
  MessageCircle,
  Plus,
  Package,
  ShieldCheck,
  ShoppingBag,
  Truck,
  UserRound,
  X,
  Trash2,
} from "lucide-react";
import { CITIES, type Listing, type Notification } from "../shared/types";
import { api, json, useAuth, useI18n, useToast } from "./lib";
import {
  Brand,
  Empty,
  ErrorState,
  ListingCard,
  Loading,
} from "./components/ui";
import {
  AuthModal,
  CharterConsent,
  CreateModal,
  type CreateKind,
  type CreatePreset,
} from "./forms";





import { LanguagePicker, ThemeToggle } from "./components/AppearanceControls";

import { CompareTray } from "./components/CompareTray";

import { useMarket } from "./market-state";
import { BrandSpark } from "./components/BrandIllustration";

import { useAvailableListings } from "./available-listings";
import { ReportModal, type ReportTarget } from "./components/ReportButton";
import { CityPicker } from "./components/CityPicker";
import { DesktopNavigation } from "./components/DesktopNavigation";

import { ONLINE } from "../shared/service-area";
import { catalogCities, orderHelpPath } from "./market-copy";

const DiscoverPage = lazy(() => import("./DiscoverPage").then((m) => ({ default: m.DiscoverPage })));
const DeliveryPage = lazy(() => import("./DeliveryPage").then((m) => ({ default: m.DeliveryPage })));
const DashboardPage = lazy(() => import("./WorkspacePages").then((m) => ({ default: m.DashboardPage })));
const OrdersPage = lazy(() => import("./WorkspacePages").then((m) => ({ default: m.OrdersPage })));
const ProfilePage = lazy(() => import("./WorkspacePages").then((m) => ({ default: m.ProfilePage })));
const WorkspaceFrame = lazy(() => import("./WorkspacePages").then((m) => ({ default: m.WorkspaceFrame })));
const OrderHelpPage = lazy(() => import("./PublicPages").then((m) => ({ default: m.OrderHelpPage })));
const PublicProviderPage = lazy(() => import("./PublicPages").then((m) => ({ default: m.PublicProviderPage })));
const ConversationsPage = lazy(() => import("./ConversationPages").then((m) => ({ default: m.ConversationsPage })));
const ListingPage = lazy(() => import("./pages").then((m) => ({ default: m.ListingPage })));
const OrderPage = lazy(() => import("./pages").then((m) => ({ default: m.OrderPage })));
const RequestPage = lazy(() => import("./pages").then((m) => ({ default: m.RequestPage })));
const RequestsPage = lazy(() => import("./pages").then((m) => ({ default: m.RequestsPage })));
const TelegramLoginPage = lazy(() => import("./components/TelegramAppLogin").then((m) => ({ default: m.TelegramLoginPage })));
const OperatorPage = lazy(() => import("./OperatorPage").then((m) => ({ default: m.OperatorPage })));
const AssistantWidget = lazy(() => import("./AssistantPage").then((m) => ({ default: m.AssistantWidget })));
export type CreateAction = (kind: CreateKind, preset?: CreatePreset) => void;

export default function App() {
  const tr = useUiText();
  const { user, loading: authLoading, logout } = useAuth();
  const { t } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const [authOpen, setAuthOpen] = useState(false);
  const [googleEmailExists, setGoogleEmailExists] = useState(false);
  const [googleAccountBlocked, setGoogleAccountBlocked] = useState(false);
  const [report, setReport] = useState<ReportTarget | null>(null);
  const [create, setCreate] = useState<{
    kind: CreateKind;
    preset?: CreatePreset;
  } | null>(null);
  const [userMenu, setUserMenu] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [city, setCityState] = useState("Вся Черногория");
  const activeCatalogCities =
    location.pathname === "/"
      ? catalogCities(new URLSearchParams(location.search))
      : [];
  const setCity = (value: string) => {
    setCityState(value);
    if (location.pathname === "/") {
      const search = new URLSearchParams(location.search);
      search.delete("cities");
      search.set("city", value);
      search.delete("page");
      navigate(
        { pathname: "/", search: search.toString() },
        { preventScrollReset: true },
      );
    }
  };
  useEffect(() => {
    if (location.pathname !== "/") return;
    const [selected] = catalogCities(new URLSearchParams(location.search));
    setCityState(
      selected && CITIES.some((item) => item === selected)
        ? selected
        : "Вся Черногория",
    );
  }, [location.pathname, location.search]);
  const intent = useRef<(() => void) | null>(null);
  const pendingCreate = useRef<{
    kind: CreateKind;
    preset?: CreatePreset;
  } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const mobileNotificationsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (authLoading || !pendingCreate.current) return;
    const pending = pendingCreate.current;
    pendingCreate.current = null;
    if (user) setCreate(pending);
    else {
      intent.current = () => setCreate(pending);
      setAuthOpen(true);
    }
  }, [authLoading, user]);
  const { data: meta, isPending: metaPending } = useQuery({
    queryKey: ["meta"],
    queryFn: () =>
      api<{
        demo: boolean;
        deliveryEnabled: boolean;
        assistantEnabled?: boolean;
        stats: {
          listings: number;
          providers: number;
          requests: number;
          imported?: number;
        };
      }>("/meta"),
  });
  const deliveryEnabled = meta?.deliveryEnabled === true;
  const { data: notifications } = useQuery({
    queryKey: ["notifications", user?.id],
    queryFn: () => api<{ items: Notification[] }>("/notifications"),
    enabled: !!user,
  });
  const { data: pushStatus } = useQuery({
    queryKey: ["push-status", user?.id],
    queryFn: () => api<{ publicKey: string | null; subscribed?: boolean }>("/push/status"),
    enabled: !!user,
  });
  useEffect(() => {
    if (!user || typeof WebSocket === "undefined") return;
    let stopped = false;
    let retry = 0;
    let timer: number | undefined;
    let socket: WebSocket;
    const refresh = () => {
      void qc.invalidateQueries({ queryKey: ["notifications", user.id] });
      void qc.invalidateQueries({ queryKey: ["conversations"] });
      void qc.invalidateQueries({ queryKey: ["conversation"] });
    };
    const connect = () => {
      const url = new URL("/api/realtime", window.location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(url);
      socket.onopen = () => {
        retry = 0;
        refresh();
      };
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(String(event.data));
          if (message?.type === "refresh") refresh();
        } catch {
          // Ignore malformed or unknown realtime events.
        }
      };
      socket.onclose = () => {
        if (!stopped)
          timer = window.setTimeout(connect, Math.min(30000, 1000 * 2 ** retry++));
      };
      // The browser emits `close` after a failed connection; let that handler reconnect.
      // Calling close() from `error` can recursively dispatch errors in test runtimes.
    };
    connect();
    return () => {
      stopped = true;
      if (timer !== undefined) window.clearTimeout(timer);
      socket?.close();
    };
  }, [user?.id, qc]);
  const unreadCount = notifications?.items.filter((n) => !n.read).length ?? 0;
  const clearNotifications = useMutation({
    mutationFn: () =>
      api("/notifications", { method: "DELETE", body: json({}) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["notifications", user?.id] });
    },
    onError: (error) => toast(error.message, "error"),
  });
  const enablePush = async () => {
    let stage = "Проверка поддержки браузера";
    setPushBusy(true);
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window))
        throw new Error("Этот браузер не поддерживает push-уведомления.");

      stage = "Получение VAPID-ключа";
      const status = await api<{ publicKey: string | null }>("/push/status");
      if (!status.publicKey) throw new Error("Push-уведомления ещё не настроены на сервере.");

      stage = "Проверка разрешения уведомлений";
      let permission = Notification.permission;
      if (permission === "default") {
        permission = await Notification.requestPermission(); // webview-safe: reached only after Notification API support is checked
      }
      if (permission !== "granted")
        throw new Error("Уведомления заблокированы. Разрешите их в настройках сайта Chrome.");

      stage = "Регистрация Service Worker";
      await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
      const registration = await navigator.serviceWorker.ready;

      stage = "Подготовка VAPID-ключа";
      const encodedKey = status.publicKey.replace(/-/g, "+").replace(/_/g, "/");
      const paddedKey = encodedKey + "=".repeat((4 - (encodedKey.length % 4)) % 4);
      const applicationServerKey = Uint8Array.from(
        atob(paddedKey),
        (char) => char.charCodeAt(0),
      );
      if (applicationServerKey.length !== 65)
        throw new Error("Сервер передал некорректный публичный VAPID-ключ.");

      stage = "Проверка существующей подписки";
      let subscription = await registration.pushManager.getSubscription();
      if (subscription?.options.applicationServerKey) {
        const existingKey = new Uint8Array(subscription.options.applicationServerKey);
        const sameKey =
          existingKey.length === applicationServerKey.length &&
          existingKey.every((value, index) => value === applicationServerKey[index]);
        if (!sameKey) {
          await subscription.unsubscribe();
          subscription = null;
        }
      }

      if (!subscription) {
        stage = "Создание push-подписки";
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: applicationServerKey as BufferSource,
        });
      }

      stage = "Сохранение подписки на сервере";
      const payload = subscription.toJSON();
      if (!payload.endpoint || !payload.keys?.p256dh || !payload.keys?.auth)
        throw new Error("Браузер вернул неполную push-подписку.");
      await api("/push/subscribe", { method: "POST", body: json(payload) });
      await qc.invalidateQueries({ queryKey: ["push-status", user?.id] });
      toast("Push-уведомления включены на этом устройстве.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Неизвестная ошибка.";
      console.error("[Blizu push]", stage, error);
      toast(stage + ": " + message, "error");
    } finally {
      setPushBusy(false);
    }
  };
  const authorize = (action: () => void) => {
    if (user) action();
    else {
      intent.current = action;
      setAuthOpen(true);
    }
  };
  const createAction: CreateAction = (kind, preset) => {
    if (kind === "delivery" && !deliveryEnabled) return;
    if (authLoading) {
      pendingCreate.current = { kind, preset };
      return;
    }
    if (!user) {
      intent.current = () => setCreate({ kind, preset });
      setAuthOpen(true);
    } else setCreate({ kind, preset });
  };
  const reportAction = (target: ReportTarget) => {
    if (!user) {
      intent.current = () => setReport(target);
      setAuthOpen(true);
    } else setReport(target);
  };
  useEffect(() => {
    if (location.hash !== "#catalog")
      window.scrollTo({ top: 0, behavior: "instant" });
    setUserMenu(false);
    setMobileOpen(false);
    setNotificationsOpen(false);
    setReport(null);
  }, [location.pathname]);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const auth = params.get("auth");
    const authError = params.get("auth_error");
    if (!auth && !authError) return;
    if (auth === "linked")
      toast(tr("Способ входа успешно подключён."), "success");
    if (authError === "google_email_exists") {
      setGoogleEmailExists(true);
      setAuthOpen(true);
    }
    if (authError === "account_blocked") {
      setGoogleAccountBlocked(true);
      setAuthOpen(true);
    }
    params.delete("auth");
    params.delete("auth_error");
    navigate(
      { pathname: location.pathname, search: params.toString() },
      { replace: true },
    );
  }, [location.pathname, location.search]);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      const target = e.target as Node;
      if (mobileNotificationsRef.current?.contains(target)) return;
      if (menuRef.current && !menuRef.current.contains(target)) {
        setUserMenu(false);
        setNotificationsOpen(false);
      }
    };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, []);
  // Shown in the site header and, on phones, in the home page's own header.
  const notificationsButton = user && (
    <button
      className="icon-button notifications-button"
      aria-label={
        unreadCount > 0
          ? `${tr("Уведомления")} (${unreadCount})`
          : tr("Уведомления")
      }
      aria-expanded={notificationsOpen}
      onClick={() => {
        setNotificationsOpen((v) => !v);
        setUserMenu(false);
        if (!notificationsOpen) {
          api("/notifications/read", { method: "POST" })
            .then(() =>
              qc.invalidateQueries({
                queryKey: ["notifications"],
              }),
            )
            .catch((e) => toast(e.message, "error"));
        }
      }}
    >
      <Bell size={19} />
      {unreadCount > 0 && (
        <span className="notification-badge" aria-hidden="true">
          {unreadCount > 9 ? "9+" : unreadCount}
        </span>
      )}
    </button>
  );
  const notificationsPanel = user && notificationsOpen && (
    <div className="dropdown notifications-dropdown">
      <strong>
        <BrandSpark />
        {tr("Уведомления")}
      </strong>
      <button
        type="button"
        className="notification-clear"
        disabled={pushBusy || !pushStatus?.publicKey || pushStatus?.subscribed === true}
        onClick={() => void enablePush()}
      >
        <Bell size={15} />
        {pushBusy
          ? tr("Подключаем…")
          : pushStatus?.subscribed
            ? tr("Push-уведомления включены")
            : tr("Включить push-уведомления")}
      </button>
      {!!notifications?.items.length && (
        <button
          type="button"
          className="notification-clear"
          disabled={clearNotifications.isPending}
          onClick={() => clearNotifications.mutate()}
        >
          <Trash2 size={15} /> {tr("Очистить уведомления")}
        </button>
      )}
      {notifications?.items.length ? (
        notifications.items.map((n) => (
          <Link key={n.id} to={n.href}>
            <span className="notification-symbol">
              <Bell size={15} />
            </span>
            <span>{tr(n.text)}</span>
            <ArrowUpRight size={14} />
          </Link>
        ))
      ) : (
        <p className="muted">
          {tr(
            "Здесь появятся отклики и новости ваших заказов.",
          )}
        </p>
      )}
    </div>
  );
  return (
    <>
      <a className="skip-link" href="#main-content">
        {tr("Перейти к содержимому")}
      </a>
      <header className="site-header">
        <div className="header-inner">
          <Brand />
          <DesktopNavigation deliveryEnabled={deliveryEnabled} />
          <div className="header-actions">
            <CityPicker
              city={city}
              summary={
                activeCatalogCities.length > 1
                  ? `${tr("Выбрано")} ${activeCatalogCities.length}`
                  : activeCatalogCities[0] === ONLINE
                    ? tr(ONLINE)
                    : undefined
              }
              onChange={setCity}
            />
            <LanguagePicker />
            <ThemeToggle />
            <div className="account-controls" ref={menuRef}>
              <Link
                className="header-favorites icon-button"
                to="/favorites"
                aria-label={tr("Избранное")}
              >
                <Heart size={20} />
              </Link>
              {user ? (
                <>
                  {notificationsButton}
                  <button
                    className="avatar-button"
                    aria-label={tr("Меню аккаунта")}
                    aria-expanded={userMenu}
                    onClick={() => {
                      setUserMenu((v) => !v);
                      setNotificationsOpen(false);
                    }}
                  >
                    {user.name[0]}
                  </button>
                  {userMenu && (
                    <div className="dropdown account-dropdown">
                      <strong>{user.name}</strong>
                      <small>
                        {user.isOperator
                          ? tr("Оператор")
                          : user.role === "arbiter"
                            ? tr("Арбитр")
                            : user.role === "provider"
                              ? tr("Исполнитель")
                              : tr("Заказчик")}
                      </small>
                      <Link to="/dashboard">
                        <UserRound size={16} />
                        {tr("Личный кабинет")}
                      </Link>
                      <Link
                        to="/dashboard?tab=listings"
                        onClick={() => setUserMenu(false)}
                      >
                        <ClipboardList size={16} />
                        {tr("Мои объявления")}
                      </Link>
                      {user.isOperator && (
                        <Link to="/operator">
                          <ShieldCheck size={16} />
                          {tr("Панель оператора")}
                        </Link>
                      )}
                      <Link to="/orders">
                        <Package size={16} />
                        {tr("Мои заказы")}
                      </Link>
                      <Link to="/favorites">
                        <Heart size={16} />
                        {t.favorites}
                      </Link>
                      <button
                        onClick={async () => {
                          await logout();
                          setUserMenu(false);
                          navigate("/");
                          toast(tr("Вы вышли из аккаунта"));
                        }}
                      >
                        <LogOut size={16} />
                        {tr("Выйти")}
                      </button>
                    </div>
                  )}
                  {notificationsPanel}
                </>
              ) : (
                <button
                  className="login-button"
                  onClick={() => setAuthOpen(true)}
                >
                  <UserRound size={17} />
                  {t.login}
                </button>
              )}
            </div>
            <button
              className="button primary header-create"
              onClick={() => createAction("listing")}
            >
              <Plus size={18} />
              {t.newListing}
            </button>
            <button
              className="icon-button mobile-toggle"
              aria-label={mobileOpen ? tr("Закрыть меню") : tr("Открыть меню")}
              aria-expanded={mobileOpen}
              aria-controls={mobileOpen ? "mobile-menu" : undefined}
              onClick={() => setMobileOpen((v) => !v)}
            >
              {mobileOpen ? <X /> : <Menu />}
            </button>
          </div>
        </div>
        {mobileOpen && (
          <nav
            className="mobile-nav"
            id="mobile-menu"
            onClick={(e) => {
              if ((e.target as HTMLElement).closest("a, button"))
                setMobileOpen(false);
            }}
          >
            <NavLink to="/" end>
              {t.services}
            </NavLink>
            <NavLink to="/requests">{t.requests}</NavLink>
            {deliveryEnabled ? (
              <NavLink to="/delivery">{t.delivery}</NavLink>
            ) : (
              <NavLink to={orderHelpPath}>{t.orderHelp}</NavLink>
            )}
            <NavLink to="/dashboard">{t.orders}</NavLink>
            <NavLink to="/orders">{t.myOrders}</NavLink>
            {user?.isOperator && (
              <NavLink to="/operator">{tr("Панель оператора")}</NavLink>
            )}
            <button onClick={() => createAction("listing")}>
              {t.newListing}
            </button>
          </nav>
        )}
      </header>
      <main id="main-content" tabIndex={-1}>
        <Suspense fallback={<Loading />}>
        <Routes>
          <Route
            path="/"
            element={
              <DiscoverPage
                create={createAction}
                meta={meta}
                notifications={
                  user && (
                    <div className="mobile-notifications" ref={mobileNotificationsRef}>
                      {notificationsButton}
                      {notificationsPanel}
                    </div>
                  )
                }
              />
            }
          />
          <Route
            path="/requests"
            element={
              <RequestsPage
                city={city}
                setCity={setCity}
                create={createAction}
                deliveryEnabled={deliveryEnabled}
              />
            }
          />
          <Route
            path="/requests/:id"
            element={<RequestPage requireLogin={() => setAuthOpen(true)} />}
          />
          <Route
            path="/delivery"
            element={
              deliveryEnabled ? (
                <DeliveryPage create={createAction} />
              ) : metaPending ? (
                <Loading />
              ) : (
                <Navigate replace to={orderHelpPath} />
              )
            }
          />
          <Route
            path={orderHelpPath}
            element={<OrderHelpPage create={createAction} />}
          />
          <Route path="/providers/:id" element={<PublicProviderPage authorize={authorize} />} />
          <Route
            path="/listings/:id"
            element={
              <ListingPage authorize={authorize} report={reportAction} />
            }
          />
          <Route path="/login/telegram" element={<TelegramLoginPage />} />
          <Route
            path="/dashboard"
            element={
              <DashboardPage
                create={createAction}
                deliveryEnabled={deliveryEnabled}
                requireLogin={() => setAuthOpen(true)}
              />
            }
          />
          <Route
            path="/dashboard/profile"
            element={<ProfilePage requireLogin={() => setAuthOpen(true)} />}
          />
          <Route
            path="/dashboard/messages/:id?"
            element={
              <ConversationsPage requireLogin={() => setAuthOpen(true)} />
            }
          />
          <Route
            path="/operator"
            element={<OperatorPage requireLogin={() => setAuthOpen(true)} />}
          />
          <Route
            path="/orders"
            element={
              <OrdersPage
                create={createAction}
                requireLogin={() => setAuthOpen(true)}
              />
            }
          />
          <Route
            path="/orders/:id"
            element={<OrderPage requireLogin={() => setAuthOpen(true)} />}
          />
          <Route
            path="/favorites"
            element={<Favorites requireLogin={() => setAuthOpen(true)} />}
          />
          {meta?.assistantEnabled && (
            <Route
              path="/assistant"
              element={
                <Navigate to="/" replace state={{ openAssistant: true }} />
              }
            />
          )}
          <Route
            path="*"
            element={
              <div className="page-shell">
                <Empty
                  title={tr("Такой страницы нет")}
                  description={tr(
                    "Но рядом наверняка найдётся что-то полезное.",
                  )}
                >
                  <Link className="button primary" to="/">
                    {tr("На главную")}
                  </Link>
                </Empty>
              </div>
            }
          />
        </Routes>
        </Suspense>
      </main>
      <nav className="bottom-navigation" aria-label={t.mobileNav}>
        <NavLink to="/" end>
          <House size={20} />
          <span>{t.home}</span>
        </NavLink>
        <NavLink to="/requests">
          <MessageCircle size={20} />
          <span>{t.requestsShort}</span>
        </NavLink>
        {deliveryEnabled ? (
          <NavLink to="/delivery">
            <Truck size={20} />
            <span>{t.delivery}</span>
          </NavLink>
        ) : (
          <NavLink to={orderHelpPath}>
            <ShoppingBag size={20} />
            <span>{t.orderHelpShort}</span>
          </NavLink>
        )}
        <NavLink to="/favorites">
          <Heart size={20} />
          <span>{t.favorites}</span>
        </NavLink>
        <NavLink
          to="/dashboard"
          aria-label={
            unreadCount > 0 ? `${t.orders} (${unreadCount})` : undefined
          }
        >
          <span className="bottom-nav-icon">
            <UserRound size={20} />
            {unreadCount > 0 && (
              <span className="notification-badge" aria-hidden="true">
                {unreadCount > 9 ? "9+" : unreadCount}
              </span>
            )}
          </span>
          <span>{t.orders}</span>
        </NavLink>
      </nav>
      <CompareTray />
      {meta?.assistantEnabled && (
        <Suspense fallback={null}>
        <AssistantWidget
          openOnLoad={location.state?.openAssistant === true}
          editDraft={(action) => {
            const preset = { ...action.draft, id: `assistant-${action.id}` };
            if (action.kind === "requestDraft") {
              createAction("request", { ...preset, request: action.draft });
            } else {
              createAction("listing", preset);
            }
          }}
        />
        </Suspense>
      )}
      <footer className="site-footer">
        <div className="footer-main">
          <div>
            <Brand />
            <p>
              {tr("Ближе к людям.")}
              <br />
              {tr("Ближе к дому.")}
            </p>
          </div>
          <div className="footer-links">
            <Link to="/">{tr("Услуги и товары")}</Link>
            <Link to="/requests">{tr("Найти исполнителя")}</Link>
            <Link to={deliveryEnabled ? "/delivery" : orderHelpPath}>
              {deliveryEnabled ? tr("Заказать доставку") : t.orderHelp}
            </Link>
            <Link to="/dashboard">{tr("Личный кабинет")}</Link>
          </div>
          <div className="footer-note">
            <span>
              <Leaf size={16} />
              {tr("Сделано для жизни в Черногории")}
            </span>
            <small>
              {tr("Договаривайтесь, помогайте друг другу,")}
              <br />
              {tr("чувствуйте себя дома.")}
            </small>
          </div>
        </div>
        <div className="footer-bottom">
          <span>
            © {new Date().getFullYear()} blizu ·{" "}
            <a href="/credits.html" target="_blank" rel="noreferrer">
              {tr("Фотографии")}
            </a>
          </span>
          <span>
            {meta?.demo
              ? tr("Карточки с пометкой «Демо» содержат вымышленные данные")
              : tr("Оплата напрямую между сторонами")}
          </span>
          <span className="footer-coordinates">42°25′ N &nbsp; 18°46′ E</span>
        </div>
      </footer>
      {user && user.charterAccepted === false && <CharterConsent />}
      {authOpen && (
        <AuthModal
          demo={!!meta?.demo}
          googleEmailExists={googleEmailExists}
          googleAccountBlocked={googleAccountBlocked}
          onClose={() => {
            setAuthOpen(false);
            setGoogleEmailExists(false);
            setGoogleAccountBlocked(false);
            intent.current = null;
          }}
          onSuccess={() => {
            setAuthOpen(false);
            setGoogleEmailExists(false);
            setGoogleAccountBlocked(false);
            intent.current?.();
            intent.current = null;
          }}
        />
      )}
      {report && user && (
        <ReportModal {...report} onClose={() => setReport(null)} />
      )}
      {create && (
        <CreateModal
          kind={create.kind}
          preset={create.preset}
          deliveryEnabled={deliveryEnabled}
          onClose={() => setCreate(null)}
        />
      )}
    </>
  );
}

function Favorites({ requireLogin }: { requireLogin: () => void }) {
  const tr = useUiText();
  const { user, loading } = useAuth();
  const market = useMarket();
  const qc = useQueryClient();
  const toast = useToast();
  const transfer = useMutation({
    mutationFn: () =>
      Promise.all(
        guestSaved.items.map((item) =>
          api(`/favorites/${item.id}`, {
            method: "PUT",
            body: json({ saved: true }),
          }),
        ),
      ),
    onSuccess: () => {
      market.clearSaved();
      qc.invalidateQueries({ queryKey: ["favorites"] });
      toast(tr("Избранное перенесено в аккаунт"));
    },
    onError: (error) => toast(error.message, "error"),
  });
  const { t } = useI18n();
  const ids = useQuery({
    queryKey: ["favorites", user?.id],
    queryFn: () => api<{ ids: string[]; items: Listing[] }>("/favorites"),
    enabled: !!user,
  });
  const guestSaved = useAvailableListings(market.saved);
  const items = user ? ids.data?.items : guestSaved.items;
  const content = (
    <>
      {user && (
        <Link className="back-link favorites-back" to="/dashboard">
          <ArrowLeft size={16} aria-hidden="true" />
          {tr("В личный кабинет")}
        </Link>
      )}
      <div className="page-heading">
        <span className="section-kicker">{tr("ТО, ЧТО ПОНРАВИЛОСЬ")}</span>
        <h1>
          {t.favorites}
          <span className="heading-dot">.</span>
        </h1>
      </div>
      {user && guestSaved.items.length > 0 && (
        <div className="guest-saved-note">
          <Heart size={18} />
          <p>
            {tr(
              "На этом устройстве есть сохранённые предложения. Перенести их в ваш аккаунт?",
            )}
          </p>
          <button
            className="button primary"
            disabled={transfer.isPending}
            onClick={() => transfer.mutate()}
          >
            {transfer.isPending ? tr("Переносим…") : tr("Перенести избранное")}
          </button>
        </div>
      )}
      {!user && !!items?.length && (
        <div className="guest-saved-note">
          <Heart size={18} />
          <p>
            {tr(
              "Избранное сохранено на этом устройстве. Предложения доступны и без регистрации.",
            )}
          </p>
          <button className="button secondary" onClick={requireLogin}>
            {tr("Войти")}
          </button>
        </div>
      )}
      {loading || guestSaved.loading ? (
        <Loading />
      ) : !user && guestSaved.error ? (
        <ErrorState error={guestSaved.error} retry={guestSaved.refetch} />
      ) : !user && !items?.length ? (
        <Empty
          title={tr("Сохраните полезные контакты")}
          illustration="favorites"
          description={tr(
            "Нажимайте сердечко на карточках. Ваши находки останутся на этом устройстве.",
          )}
        >
          <button className="button primary" onClick={requireLogin}>
            {tr("Войти в аккаунт")}
          </button>
        </Empty>
      ) : user && ids.isPending ? (
        <Loading />
      ) : user && ids.error ? (
        <ErrorState error={ids.error} />
      ) : items?.length ? (
        <div className="listing-grid">
          {items.map((l) => (
            <ListingCard key={l.id} listing={l} />
          ))}
        </div>
      ) : (
        <Empty
          title={tr("Соберите своё избранное")}
          illustration="favorites"
          description={tr(
            "Нажимайте на сердечко у предложений, которые хотите сохранить.",
          )}
        >
          <Link className="button primary" to="/">
            {tr("Найти что-нибудь полезное")}
          </Link>
        </Empty>
      )}
    </>
  );
  return user ? (
    <WorkspaceFrame user={user}>{content}</WorkspaceFrame>
  ) : (
    <div className="page-shell">{content}</div>
  );
}
