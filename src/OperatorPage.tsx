import { useUiText } from "./lib";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  BookOpen,
  Check,
  Eye,
  EyeOff,
  Flag,
  ScrollText,
  Search,
  ShieldCheck,
  UserRound,
  Users,
  X,
} from "lucide-react";
import {
  AUDIT_ACTIONS,
  REPORT_CATEGORIES,
  type OperatorAudit,
  type OperatorListing,
  type OperatorPageResult,
  type OperatorReport,
  type OperatorSummary,
  type OperatorUser,
} from "../shared/operator";
import { api, date, json, useAuth, useToast } from "./lib";
import { OperatorLogs } from "./OperatorLogs";
import { listingPrice, listingCity } from "./listing-format";
import {
  Empty,
  ErrorState,
  Field,
  FormError,
  Loading,
  Modal,
} from "./components/ui";

type Tab = "reports" | "users" | "listings" | "audit" | "logs";
type Row = OperatorUser | OperatorListing | OperatorReport | OperatorAudit;
type Change = {
  resource: "users" | "listings";
  id: string;
  title: string;
  action: "block" | "unblock" | "verify" | "unverify" | "hide" | "restore";
};
const tabs: { id: Tab; label: string; icon: typeof Flag }[] = [
  { id: "reports", label: "Обращения", icon: Flag },
  { id: "users", label: "Пользователи", icon: Users },
  { id: "listings", label: "Предложения", icon: Eye },
  { id: "audit", label: "Журнал действий", icon: BookOpen },
  { id: "logs", label: "Логи", icon: ScrollText },
];
const states: Record<Tab, [string, string][]> = {
  users: [
    ["all", "Все пользователи"],
    ["active", "Активные"],
    ["blocked", "Заблокированные"],
    ["verified", "С отметкой профиля"],
  ],
  listings: [
    ["all", "Все предложения"],
    ["published", "В каталоге"],
    ["hidden", "Скрытые оператором"],
    ["owner_blocked", "Автор заблокирован"],
  ],
  reports: [
    ["open", "Ждут рассмотрения"],
    ["all", "Все обращения"],
    ["resolved", "Рассмотренные"],
    ["dismissed", "Отклонённые"],
  ],
  audit: [["all", "Все действия"]],
  logs: [["all", "Все записи"]],
};
const changeLabels = {
  block: "Блокировать",
  unblock: "Снять блокировку",
  verify: "Добавить отметку",
  unverify: "Снять отметку",
  hide: "Скрыть предложение",
  restore: "Снять скрытие",
};
const changeDescriptions = {
  block:
    "Действующие сессии будут завершены. Предложения и открытые заявки участника исчезнут из публичной выдачи. История заказов сохранится.",
  unblock:
    "Участник снова сможет войти. Предложения, отдельно скрытые оператором, останутся скрытыми.",
  verify:
    "У профиля появится отметка, установленная командой сервиса. Укажите основание вашего решения.",
  unverify: "Отметка будет снята с профиля и предложений исполнителя.",
  hide: "Предложение исчезнет из каталога, избранного и публичного просмотра. Автор увидит причину в кабинете. Действующие заказы сохранятся.",
  restore:
    "Отдельное скрытие будет снято. Если автор заблокирован, предложение останется недоступным в каталоге.",
};
const roleLabel = {
  customer: "Заказчик",
  provider: "Исполнитель",
  arbiter: "Арбитр",
};
const reportCategoryLabel = (category: OperatorReport["category"]) =>
  category === "appeal" ? "Апелляция по блокировке" : REPORT_CATEGORIES[category];
const reportLabel = {
  open: "Ждёт рассмотрения",
  resolved: "Рассмотрено",
  dismissed: "Отклонено",
};
const valueLabels: Record<string, string> = {
  open: "Ждёт рассмотрения",
  resolved: "Рассмотрено",
  dismissed: "Отклонено",
  none: "Без изменения состояния",
  hide: "Скрыть предложение",
  block: "Заблокировать аккаунт",
};
const booleanLabel = (value: unknown) =>
  typeof value === "boolean"
    ? value
      ? "да"
      : "нет"
    : (valueLabels[String(value)] ?? String(value));
const stateLabel: Record<string, string> = {
  blocked: "Блокировка",
  verified: "Отметка",
  hidden: "Скрытие",
  isOperator: "Доступ оператора",
  status: "Состояние",
  action: "Действие",
};
function Snapshot({ value }: { value: Record<string, unknown> }) {
  const tr = useUiText();
  return (
    <span>
      {Object.entries(value)
        .map(
          ([key, value]) =>
            `${tr(stateLabel[key] || key)}: ${tr(booleanLabel(value))}`,
        )
        .join(" · ")}
    </span>
  );
}
function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "good" | "attention";
}) {
  return <span className={`operator-badge is-${tone}`}>{children}</span>;
}

export function OperatorPage({ requireLogin }: { requireLogin: () => void }) {
  const tr = useUiText();
  const { user, loading } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = (
    tabs.some((t) => t.id === params.get("tab"))
      ? params.get("tab")!
      : "reports"
  ) as Tab;
  const state = states[tab].some((s) => s[0] === params.get("state"))
    ? params.get("state")!
    : states[tab][0][0];
  const q = (params.get("q") || "").slice(0, 200);
  const page = Math.max(
    1,
    Math.min(100000, Math.floor(Number(params.get("page")) || 1)),
  );
  const [search, setSearch] = useState(q);
  const [change, setChange] = useState<Change | null>(null);
  const [report, setReport] = useState<OperatorReport | null>(null);
  useEffect(() => setSearch(q), [q]);
  const summary = useQuery({
    queryKey: ["operator", "summary", user?.id],
    queryFn: () => api<OperatorSummary>("/operator/summary"),
    enabled: !!user?.isOperator,
    refetchInterval: 30000,
  });
  const query = new URLSearchParams({
    q,
    state,
    page: String(page),
    pageSize: "20",
  });
  const { data, isPending, isFetching, error, refetch } = useQuery({
    queryKey: ["operator", tab, query.toString(), user?.id],
    queryFn: () => api<OperatorPageResult<Row>>(`/operator/${tab}?${query}`),
    enabled: !!user?.isOperator && tab !== "logs",
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === tab &&
      previousQuery.queryKey[3] === user?.id
        ? previous
        : undefined,
    refetchInterval: 30000,
  });
  function selectTab(tab: Tab, state?: string) {
    setParams({ tab, ...(state ? { state } : {}) });
  }
  function update(values: Record<string, string>) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.set("tab", tab);
        next.delete("page");
        Object.entries(values).forEach(([key, value]) =>
          value ? next.set(key, value) : next.delete(key),
        );
        return next;
      },
      { preventScrollReset: true },
    );
  }
  useEffect(() => {
    if (
      data &&
      !isFetching &&
      data.total > 0 &&
      page > Math.ceil(data.total / data.pageSize)
    )
      update({ page: String(Math.ceil(data.total / data.pageSize)) });
  }, [data, isFetching, page]);
  if (loading)
    return (
      <div className="page-shell">
        <Loading />
      </div>
    );
  if (!user)
    return (
      <div className="page-shell refined-page">
        <Empty
          title={tr("Пространство команды")}
          description={tr("Войдите в учётную запись с разрешением оператора.")}
        >
          <button className="button primary" onClick={requireLogin}>
            <UserRound size={17} />
            {tr("Войти в аккаунт")}
          </button>
        </Empty>
      </div>
    );
  if (!user.isOperator)
    return (
      <div className="page-shell refined-page">
        <Empty
          title={tr("Доступ ограничен")}
          description={tr(
            "Панель доступна сотрудникам, которым выдано разрешение оператора.",
          )}
        >
          <Link className="button secondary" to="/dashboard">
            {tr("В личный кабинет")}
            <ArrowRight size={16} />
          </Link>
        </Empty>
      </div>
    );
  const total = data?.total ?? 0;
  const reset = () => {
    setSearch("");
    selectTab(tab);
  };
  return (
    <div className="page-shell refined-page operator-page">
      <div className="page-breadcrumb">
        <Link to="/dashboard">{tr("Личный кабинет")}</Link>
        <span>/</span>
        <span>{tr("Оператор")}</span>
      </div>
      {tab === "logs" ? <h1 className="operator-logs-title">{tr("Логи")}</h1> : <>
      <div className="workspace-heading operator-heading">
        <div>
          <span className="section-kicker">{tr("КОМАНДА BLIZU")}</span>
          <h1>
            {tr("Всё под")} <em>{tr("вниманием.")}</em>
          </h1>
          <p>
            {tr("Панель оператора · пользователи, предложения и обращения.")}
          </p>
        </div>
        <span className="operator-access-note">
          <ShieldCheck size={19} />
          {user.name}
          <small>{tr("Действия сохраняются в журнале")}</small>
        </span>
      </div>
      <div className="operator-metrics" aria-label={tr("Сводка сервиса")}>
        <button onClick={() => selectTab("reports", "open")}>
          <span>
            <Flag size={17} />
            {tr("Ждут ответа")}
          </span>
          <strong>{summary.data?.openReports ?? "—"}</strong>
          <small>
            {tr("Обращения пользователей")}
            <ArrowUpRight size={15} />
          </small>
        </button>
        <button onClick={() => selectTab("users")}>
          <span>
            <Users size={17} />
            {tr("Пользователи")}
          </span>
          <strong>{summary.data?.users ?? "—"}</strong>
          <small>
            {summary.data
              ? tr("Заблокировано: {0}", summary.data.blockedUsers)
              : tr("Загружаем сводку")}
            <ArrowUpRight size={15} />
          </small>
        </button>
        <button onClick={() => selectTab("listings", "published")}>
          <span>
            <Eye size={17} />
            {tr("В каталоге")}
          </span>
          <strong>{summary.data?.publishedListings ?? "—"}</strong>
          <small>
            {tr("Доступные предложения")}
            <ArrowUpRight size={15} />
          </small>
        </button>
        <button onClick={() => selectTab("listings", "hidden")}>
          <span>
            <EyeOff size={17} />
            {tr("Скрыто")}
          </span>
          <strong>{summary.data?.hiddenListings ?? "—"}</strong>
          <small>
            {tr("Решения модерации")}
            <ArrowUpRight size={15} />
          </small>
        </button>
      </div>
      {summary.error && (
        <p className="form-error" role="alert">
          {tr("Не удалось обновить сводку:")} {summary.error.message}
        </p>
      )}
      </>}
      <nav
        className="workspace-tabs operator-tabs"
        aria-label={tr("Разделы панели")}
      >
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            aria-pressed={tab === id}
            onClick={() => selectTab(id)}
          >
            <Icon size={16} />
            {tr(label)}
            {id === "reports" && !!summary.data?.openReports && (
              <span>{summary.data.openReports}</span>
            )}
          </button>
        ))}
      </nav>
      {tab === "logs" ? <OperatorLogs /> : <>
      <div className="operator-toolbar glass-panel">
        <form
          role="search"
          aria-label={tr("Поиск в панели")}
          onSubmit={(event) => {
            event.preventDefault();
            update({ q: search.trim() });
          }}
        >
          <Search size={18} />
          <label className="visually-hidden" htmlFor="operator-search">
            {tr("Поиск в панели")}
          </label>
          <input
            id="operator-search"
            type="search"
            maxLength={200}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              tab === "users"
                ? tr("Имя, email или город")
                : tab === "audit"
                  ? tr("Участник, действие или причина")
                  : tr("Название, участник или текст")
            }
          />
          <button className="button secondary" type="submit">
            {tr("Найти")}
          </button>
        </form>
        {tab !== "audit" && (
          <label>
            <span className="visually-hidden">{tr("Фильтр панели")}</span>
            <select
              aria-label={tr("Фильтр панели")}
              value={state}
              onChange={(e) => update({ state: e.target.value })}
            >
              {states[tab].map(([value, text]) => (
                <option key={value} value={value}>
                  {tr(text)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="operator-results">
        <span role="status">
          {isFetching ? tr("Обновляем данные…") : tr("Записей: {0}", total)}
        </span>
        {(q || state !== states[tab][0][0]) && (
          <button onClick={reset}>
            {tr("Сбросить фильтры")}
            <X size={13} />
          </button>
        )}
      </div>
      <section
        className="operator-content"
        aria-label={tr(tabs.find((t) => t.id === tab)!.label)}
        aria-busy={isFetching}
      >
        {isPending ? (
          <Loading />
        ) : error ? (
          <ErrorState error={error} retry={refetch} />
        ) : !data?.items.length ? (
          <Empty
            illustration={tab === "reports" ? "conversation" : "search"}
            title={
              q || state !== states[tab][0][0]
                ? tr("По этим условиям ничего нет")
                : tab === "reports"
                  ? tr("Пока всё спокойно")
                  : tr("Здесь пока нет записей")
            }
            description={
              tab === "reports"
                ? tr("Новые обращения пользователей появятся в этой очереди.")
                : tab === "audit"
                  ? tr(
                      "Причина и результат каждого действия появятся в журнале.",
                    )
                  : tr("Измените фильтр или поисковый запрос.")
            }
          />
        ) : (
          <div className="operator-table-scroll">
            {tab === "users" && (
              <table className="operator-table" role="table">
                <caption className="visually-hidden">
                  {tr("Пользователи сервиса")}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{tr("Пользователь")}</th>
                    <th scope="col">{tr("Состояние")}</th>
                    <th scope="col">{tr("Активность")}</th>
                    <th scope="col">{tr("Действия")}</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.items as OperatorUser[]).map((item) => (
                    <tr key={item.id}>
                      <td
                        className="operator-main-cell"
                        data-label={tr("Пользователь")}
                      >
                        <strong>{item.name}</strong>
                        <span>{item.email}</span>
                        <small>
                          {tr(roleLabel[item.role])} · {item.city}
                        </small>
                        {item.isOperator && (
                          <Badge>
                            <ShieldCheck size={12} />
                            {tr("Оператор")}
                          </Badge>
                        )}
                      </td>
                      <td data-label={tr("Состояние")}>
                        <div className="operator-badges">
                          <Badge tone={item.blocked ? "attention" : "good"}>
                            {item.blocked ? tr("Заблокирован") : tr("Активен")}
                          </Badge>
                          {item.verified && (
                            <Badge>
                              <BadgeCheck size={12} />
                              {tr("С отметкой")}
                            </Badge>
                          )}
                        </div>
                        {item.blockReason && (
                          <p className="operator-reason">{item.blockReason}</p>
                        )}
                      </td>
                      <td data-label={tr("Активность")}>
                        <span>
                          {tr("Предложений:")} {item.listingCount}
                        </span>
                        <small>
                          {tr("Заказов:")} {item.orderCount}
                        </small>
                      </td>
                      <td
                        className="operator-actions"
                        data-label={tr("Действия")}
                      >
                        <div>
                          {!item.isOperator && (
                            <button
                              className={`button secondary ${item.blocked ? "" : "operator-danger"}`}
                              onClick={() =>
                                setChange({
                                  resource: "users",
                                  id: item.id,
                                  title: item.name,
                                  action: item.blocked ? "unblock" : "block",
                                })
                              }
                            >
                              {item.blocked
                                ? tr("Снять блокировку")
                                : tr("Блокировать")}
                            </button>
                          )}
                          {(item.role === "provider" ||
                            (item.role === "customer" &&
                              item.listingCount > 0)) && (
                            <button
                              className="button secondary"
                              onClick={() =>
                                setChange({
                                  resource: "users",
                                  id: item.id,
                                  title: item.name,
                                  action: item.verified ? "unverify" : "verify",
                                })
                              }
                            >
                              {item.verified
                                ? tr("Снять отметку")
                                : tr("Добавить отметку")}
                            </button>
                          )}
                          {item.isOperator && (
                            <span className="muted small">
                              {tr("Доступ управляется на сервере")}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {tab === "listings" && (
              <table className="operator-table" role="table">
                <caption className="visually-hidden">
                  {tr("Предложения сервиса")}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{tr("Предложение")}</th>
                    <th scope="col">{tr("Автор")}</th>
                    <th scope="col">{tr("Видимость")}</th>
                    <th scope="col">{tr("Действия")}</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.items as OperatorListing[]).map((item) => (
                    <tr key={item.id}>
                      <td
                        className="operator-main-cell"
                        data-label={tr("Предложение")}
                      >
                        <strong>{item.title}</strong>
                        <small>
                          {listingCity(item)} · {listingPrice(item)}
                        </small>
                      </td>
                      <td data-label={tr("Автор")}>
                        <span>{item.providerName}</span>
                      </td>
                      <td data-label={tr("Видимость")}>
                        <div className="operator-badges">
                          {item.ownerBlocked && (
                            <Badge tone="attention">
                              {tr("Автор заблокирован")}
                            </Badge>
                          )}
                          <Badge
                            tone={
                              item.hidden
                                ? "attention"
                                : item.ownerBlocked || item.withdrawn
                                  ? "neutral"
                                  : "good"
                            }
                          >
                            {item.hidden
                              ? tr("Скрыто оператором")
                              : item.ownerBlocked
                                ? tr("Недоступно в каталоге")
                                : item.withdrawn
                                  ? tr("Снято автором")
                                  : tr("В каталоге")}
                          </Badge>
                        </div>
                        {item.moderationReason && (
                          <p className="operator-reason">
                            {item.moderationReason}
                          </p>
                        )}
                      </td>
                      <td
                        className="operator-actions"
                        data-label={tr("Действия")}
                      >
                        <div>
                          <Link
                            className="button secondary"
                            to={`/listings/${item.id}`}
                          >
                            {tr("Просмотреть")}
                            <ArrowUpRight size={14} />
                          </Link>
                          <Link
                            className="button secondary"
                            to={`/listings/${item.id}?edit=1`}
                            state={{ from: `/operator?${params}` }}
                          >
                            {tr("Редактировать")}
                          </Link>
                          <button
                            className="button secondary"
                            onClick={() =>
                              setChange({
                                resource: "listings",
                                id: item.id,
                                title: item.title,
                                action: item.hidden ? "restore" : "hide",
                              })
                            }
                          >
                            {item.hidden ? tr("Снять скрытие") : tr("Скрыть")}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {tab === "reports" && (
              <table className="operator-table" role="table">
                <caption className="visually-hidden">
                  {tr("Обращения пользователей")}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{tr("Обращение")}</th>
                    <th scope="col">{tr("Отправитель")}</th>
                    <th scope="col">{tr("Состояние")}</th>
                    <th scope="col">{tr("Действия")}</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.items as OperatorReport[]).map((item) => (
                    <tr key={item.id}>
                      <td
                        className="operator-main-cell"
                        data-label={tr("Обращение")}
                      >
                        <strong>{tr(reportCategoryLabel(item.category))}</strong>
                        <span>{item.targetLabel}</span>
                        <p className="operator-excerpt">{item.description}</p>
                        <small>{date(item.createdAt)}</small>
                      </td>
                      <td data-label={tr("Отправитель")}>
                        {item.reporterName}
                      </td>
                      <td data-label={tr("Состояние")}>
                        <Badge
                          tone={
                            item.status === "open" ? "attention" : "neutral"
                          }
                        >
                          {tr(reportLabel[item.status])}
                        </Badge>
                      </td>
                      <td
                        className="operator-actions"
                        data-label={tr("Действия")}
                      >
                        <button
                          className={`button ${item.status === "open" ? "primary" : "secondary"}`}
                          onClick={() => setReport(item)}
                        >
                          {item.status === "open"
                            ? tr("Рассмотреть")
                            : tr("Посмотреть решение")}
                          <ArrowUpRight size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {tab === "audit" && (
              <table
                className="operator-table operator-audit-table"
                role="table"
              >
                <caption className="visually-hidden">
                  {tr("Журнал действий оператора")}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{tr("Действие")}</th>
                    <th scope="col">{tr("Участник")}</th>
                    <th scope="col">{tr("Причина")}</th>
                    <th scope="col">{tr("Изменение")}</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.items as OperatorAudit[]).map((item) => (
                    <tr key={item.id}>
                      <td
                        className="operator-main-cell"
                        data-label={tr("Действие")}
                      >
                        <strong>
                          {tr(AUDIT_ACTIONS[item.action] || item.action)}
                        </strong>
                        <span>{item.targetLabel}</span>
                        <small>{date(item.createdAt)}</small>
                      </td>
                      <td data-label={tr("Участник")}>{item.actorName}</td>
                      <td data-label={tr("Причина")}>
                        <p className="preserve-lines">{item.reason}</p>
                      </td>
                      <td
                        className="operator-diff"
                        data-label={tr("Изменение")}
                      >
                        <small>{tr("До")}</small>
                        <Snapshot value={item.before} />
                        <small>{tr("После")}</small>
                        <Snapshot value={item.after} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </section>
      {data && data.total > data.pageSize && (
        <nav className="operator-pagination" aria-label={tr("Страницы панели")}>
          <button
            className="button secondary"
            disabled={page === 1 || isFetching}
            onClick={() => update({ page: String(page - 1) })}
          >
            <ArrowLeft size={16} />
            {tr("Назад")}
          </button>
          <span>
            {page} / {Math.ceil(data.total / data.pageSize)}
          </span>
          <button
            className="button secondary"
            disabled={page * data.pageSize >= data.total || isFetching}
            onClick={() => update({ page: String(page + 1) })}
          >
            {tr("Дальше")}
            <ArrowRight size={16} />
          </button>
        </nav>
      )}
      </>}
      <p className="operator-footnote">
        <ShieldCheck size={15} />
        {tr(
          "Блокировки и скрытие обратимы. Коммерческие споры рассматриваются арбитром в заказе.",
        )}
      </p>
      {change && (
        <ChangeModal change={change} onClose={() => setChange(null)} />
      )}
      {report && (
        <ReportReview report={report} onClose={() => setReport(null)} />
      )}
    </div>
  );
}

function useOperatorChange(onClose: () => void) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) =>
      api(path, { method: "PATCH", body: json(body) }),
    onSuccess: () => {
      qc.invalidateQueries({
        predicate: (q) =>
          [
            "operator",
            "listings",
            "listing",
            "favorites",
            "available-listings",
            "dashboard",
            "meta",
            "request",
            "requests",
            "discovery-requests",
            "notifications",
            "me",
          ].includes(String(q.queryKey[0])),
      });
      onClose();
      toast("Решение сохранено в журнале", "success");
    },
  });
}
function ChangeModal({
  change,
  onClose,
}: {
  change: Change;
  onClose: () => void;
}) {
  const tr = useUiText();
  const mutation = useOperatorChange(onClose);
  const [reason, setReason] = useState("");
  function submit(event: FormEvent) {
    event.preventDefault();
    mutation.mutate({
      path: `/operator/${change.resource}/${change.id}`,
      body: { action: change.action, reason },
    });
  }
  return (
    <Modal
      title={tr(changeLabels[change.action])}
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
    >
      <p className="operator-modal-target">{change.title}</p>
      <p className="modal-description">
        {tr(changeDescriptions[change.action])}
      </p>
      <form className="form-stack" onSubmit={submit}>
        <Field
          label={tr("Причина решения")}
          hint={tr(
            "В журнале сохранятся автор, причина и изменение состояния.",
          )}
        >
          <textarea
            aria-label={tr("Причина решения")}
            required
            minLength={10}
            maxLength={2000}
            rows={4}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            autoFocus
          />
        </Field>
        <FormError message={mutation.error?.message} />
        <div className="operator-modal-actions">
          <button
            type="button"
            className="button secondary"
            disabled={mutation.isPending}
            onClick={onClose}
          >
            {tr("Отмена")}
          </button>
          <button className="button primary" disabled={mutation.isPending}>
            {mutation.isPending
              ? tr("Сохраняем…")
              : changeLabels[change.action]}
            <Check size={16} />
          </button>
        </div>
      </form>
    </Modal>
  );
}
function ReportReview({
  report,
  onClose,
}: {
  report: OperatorReport;
  onClose: () => void;
}) {
  const tr = useUiText();
  const mutation = useOperatorChange(onClose);
  const [status, setStatus] = useState("resolved");
  const [action, setAction] = useState("none");
  const [resolution, setResolution] = useState("");
  return (
    <Modal
      title={tr("Рассмотрение обращения")}
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
    >
      <div className="operator-report-heading">
        <Badge tone={report.status === "open" ? "attention" : "neutral"}>
          {tr(reportLabel[report.status])}
        </Badge>
        <span>{date(report.createdAt)}</span>
      </div>
      <h3 className="operator-modal-target">{report.targetLabel}</h3>
      <p className="muted small">
        {tr(reportCategoryLabel(report.category))} · {report.reporterName}
      </p>
      <p className="operator-report-text">{report.description}</p>
      <Link
        className="quiet-link"
        to={
          report.targetType === "listing"
            ? `/listings/${report.targetId}`
            : `/operator?tab=users&q=${encodeURIComponent(report.targetId)}`
        }
        onClick={onClose}
      >
        {tr("Просмотреть объект обращения")}
        <ArrowUpRight size={15} />
      </Link>
      {report.status !== "open" ? (
        <div className="operator-resolution">
          <strong>{tr("Решение")}</strong>
          <p>{report.resolution}</p>
          <small>
            {report.resolvedByName} · {date(report.updatedAt)}
          </small>
        </div>
      ) : (
        <form
          className="form-stack"
          onSubmit={(event) => {
            event.preventDefault();
            mutation.mutate({
              path: `/operator/reports/${report.id}`,
              body: { status, action, resolution },
            });
          }}
        >
          <Field label={tr("Результат")}>
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setAction("none");
              }}
            >
              <option value="resolved">{tr("Рассмотрено")}</option>
              <option value="dismissed">{tr("Отклонено")}</option>
            </select>
          </Field>
          <Field label={tr(report.category === "appeal" ? "Решение по блокировке" : "Действие над объектом")}>
            <select
              value={action}
              onChange={(e) => setAction(e.target.value)}
              disabled={status === "dismissed"}
            >
              <option value="none">{tr("Оставить текущее состояние")}</option>
              {report.category === "appeal" ? (
                <option value="unblock">{tr("Снять блокировку")}</option>
              ) : report.targetType === "listing" ? (
                <option value="hide">{tr("Скрыть предложение")}</option>
              ) : (
                <option value="block">{tr("Заблокировать аккаунт")}</option>
              )}
            </select>
          </Field>
          <Field
            label={tr(report.category === "appeal" ? "Ответ пользователю" : "Решение и основание")}
            hint={tr("Этот текст получит отправитель обращения.")}
          >
            <textarea
              aria-label={tr("Решение и основание")}
              required
              minLength={10}
              maxLength={2000}
              rows={4}
              value={resolution}
              onChange={(e) => setResolution(e.target.value)}
            />
          </Field>
          <FormError message={mutation.error?.message} />
          <button className="button primary full" disabled={mutation.isPending}>
            {mutation.isPending ? tr("Сохраняем…") : tr("Сохранить решение")}
            <Check size={16} />
          </button>
        </form>
      )}
    </Modal>
  );
}
