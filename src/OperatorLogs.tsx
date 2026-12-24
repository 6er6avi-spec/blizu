import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Link2, Search, X } from "lucide-react";
import { LOG_ACTIONS, LOG_GROUPS, LOG_RESULTS, type LogDetails, type LogEntry } from "../shared/logs";
import type { OperatorPageResult } from "../shared/operator";
import { api, preferredLanguage, useAuth, useUiText } from "./lib";
import { Empty, ErrorState, Loading } from "./components/ui";

const PAGE_SIZE = 50;
const filterNames = ["q", "from", "to", "action", "result", "level"] as const;
type Filters = Record<(typeof filterNames)[number], string>;
const locales = { ru: "ru-RU", en: "en-IE", me: "sr-Latn-ME" } as const;
const purposes: Record<NonNullable<LogDetails["purpose"]>, string> = {
  message: "Сообщение из переписки",
  reply: "Ответ бота",
  login: "Кнопка и код для входа",
  greeting: "Приветствие бота",
  code: "Код для входа",
};
const exactTime = (at: string) =>
  new Intl.DateTimeFormat(locales[preferredLanguage()], {
    day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3,
  }).format(new Date(at));

function Details({ item }: { item: LogEntry }) {
  const tr = useUiText();
  const d = item.details;
  const facts = [
    d.source && tr(d.source === "bot" ? "Из бота" : "С сайта"),
    d.purpose && tr(purposes[d.purpose]),
    d.command,
    d.telegramConnected !== undefined && tr(d.telegramConnected ? "Telegram подключён" : "Telegram не подключён"),
    d.method ? `${d.method} ${d.path ?? ""}` : d.path,
    d.status !== undefined && tr("Код ответа: {0}", d.status),
    item.durationMs !== null && tr("{0} мс", item.durationMs),
    d.tabs !== undefined && tr("Открытых вкладок: {0}", d.tabs),
    d.dropped !== undefined && tr("Пропущено: {0}", d.dropped),
    !!d.delaySeconds && tr("Отправлено с опозданием, с: {0}", d.delaySeconds),
    d.kind,
    d.place,
  ].filter(Boolean);
  return (
    <>
      {item.reason && <p>{item.reason}</p>}
      {facts.length > 0 && <small>{facts.join(" · ")}</small>}
      {d.browser && <small>{d.browser}</small>}
    </>
  );
}

export function OperatorLogs() {
  const tr = useUiText();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const trace = params.get("trace") ?? "";
  const page = Math.max(1, Math.floor(Number(params.get("page")) || 1));
  const applied = Object.fromEntries(filterNames.map((name) => [name, params.get(name) ?? ""])) as Filters;
  const [draft, setDraft] = useState(applied);
  const appliedKey = JSON.stringify(applied);
  useEffect(() => setDraft(JSON.parse(appliedKey)), [appliedKey]);

  function show(filters: Partial<Filters>, extra: Record<string, string> = {}) {
    const next = new URLSearchParams({ tab: "logs" });
    for (const [name, value] of Object.entries({ ...filters, ...extra })) if (value) next.set(name, value);
    setParams(next, { preventScrollReset: true });
  }
  const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (trace) query.set("trace", trace);
  else
    for (const name of filterNames) {
      const value = applied[name];
      const time = name === "from" || name === "to" ? new Date(value) : null;
      if (!value || (time && Number.isNaN(time.getTime()))) continue;
      // The field has whole minutes, and the last minute is included.
      query.set(name, time ? new Date(time.getTime() + (name === "to" ? 59_999 : 0)).toISOString() : value);
    }
  const { data, isPending, isFetching, error, refetch } = useQuery({
    queryKey: ["operator", "logs", query.toString(), user?.id],
    queryFn: () => api<OperatorPageResult<LogEntry>>(`/operator/logs?${query}`),
    staleTime: 0,
  });
  const field = (name: keyof Filters) => ({
    value: draft[name],
    onChange: (event: { target: { value: string } }) => setDraft({ ...draft, [name]: event.target.value }),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    show({ ...draft, q: draft.q.trim() });
    void refetch();
  };
  const filtered = Object.values(applied).some(Boolean);

  return (
    <>
      <form className="operator-logs-filters glass-panel" role="search" aria-label={tr("Поиск по логам")} onSubmit={submit}>
        <label className="is-wide">
          {tr("Пользователь или id")}
          <input type="search" maxLength={200} placeholder={tr("Имя, email, id пользователя, переписки, сообщения или номер цепочки")} {...field("q")} />
        </label>
        <label>
          {tr("С какого времени")}
          <input type="datetime-local" {...field("from")} />
        </label>
        <label>
          {tr("По какое время")}
          <input type="datetime-local" {...field("to")} />
        </label>
        <label>
          {tr("Действие")}
          <select {...field("action")}>
            <option value="">{tr("Все действия")}</option>
            {Object.entries(LOG_GROUPS).map(([group, label]) => (
              <optgroup key={group} label={tr(label)}>
                <option value={group}>{tr("Всё: {0}", tr(label))}</option>
                {Object.entries(LOG_ACTIONS)
                  .filter(([action]) => action.startsWith(`${group}.`))
                  .map(([action, text]) => <option key={action} value={action}>{tr(text)}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label>
          {tr("Результат")}
          <select {...field("result")}>
            <option value="">{tr("Любой результат")}</option>
            {Object.entries(LOG_RESULTS).map(([result, label]) => <option key={result} value={result}>{tr(label)}</option>)}
          </select>
        </label>
        <label>
          {tr("Важность")}
          <select {...field("level")}>
            <option value="">{tr("Все записи")}</option>
            <option value="problem">{tr("Предупреждения и ошибки")}</option>
            <option value="error">{tr("Только ошибки")}</option>
          </select>
        </label>
        <button className="button primary" type="submit"><Search size={16} />{tr("Найти")}</button>
      </form>
      <div className="operator-results">
        <span role="status">{isFetching ? tr("Обновляем данные…") : tr("Записей: {0}", data?.total ?? 0)}</span>
        {trace ? (
          <button onClick={() => window.history.length > 1 ? window.history.back() : show({})}>
            <ArrowLeft size={13} />{tr("Назад к поиску")}
          </button>
        ) : filtered && (
          <button onClick={() => show({})}>{tr("Сбросить фильтры")}<X size={13} /></button>
        )}
      </div>
      {trace && <h2 className="operator-logs-chain">{tr("Цепочка {0}", trace)}</h2>}
      <section className="operator-content" aria-label={tr("Логи")} aria-busy={isFetching}>
        {isPending ? <Loading /> : error ? <ErrorState error={error} retry={refetch} /> : !data?.items.length ? (
          <Empty
            illustration="search"
            title={tr("По этим условиям ничего нет")}
            description={tr("Записи хранятся 30 дней. Измените время или фильтры.")}
          />
        ) : (
          <div className="operator-table-scroll">
            <table className="operator-table operator-logs-table" role="table">
              <caption className="visually-hidden">{tr("Логи")}</caption>
              <thead>
                <tr>
                  <th scope="col">{tr("Время")}</th>
                  <th scope="col">{tr("Действие")}</th>
                  <th scope="col">{tr("Пользователь")}</th>
                  <th scope="col">{tr("Подробности")}</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.id} className={`is-${item.level}`}>
                    <td data-label={tr("Время")}>
                      <time dateTime={item.at}>{exactTime(item.at)}</time>
                      {!trace && (
                        <button className="operator-logs-link" onClick={() => show({}, { trace: item.traceId })}>
                          <Link2 size={13} />{tr("Вся цепочка")}
                        </button>
                      )}
                    </td>
                    <td className="operator-main-cell" data-label={tr("Действие")}>
                      <strong>{tr(LOG_ACTIONS[item.action] ?? item.action)}</strong>
                      <span className={`operator-badge is-${item.level === "info" ? (item.result === "ok" ? "good" : "neutral") : "attention"}`}>
                        {tr(LOG_RESULTS[item.result] ?? item.result)}
                      </span>
                    </td>
                    <td data-label={tr("Пользователь")}>
                      {item.userId ? (
                        <>
                          <button className="operator-logs-link" onClick={() => show({ q: item.userId! })}>{item.userName ?? item.userId}</button>
                          <small>{item.userId}</small>
                        </>
                      ) : "—"}
                    </td>
                    <td className="operator-logs-details" data-label={tr("Подробности")}>
                      <Details item={item} />
                      {item.conversationId && <small>{tr("Переписка: {0}", item.conversationId)}</small>}
                      {item.messageId && <small>{tr("Сообщение: {0}", item.messageId)}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {data && data.total > PAGE_SIZE && (
        <nav className="operator-pagination" aria-label={tr("Страницы панели")}>
          <button className="button secondary" disabled={page === 1 || isFetching} onClick={() => show(trace ? {} : applied, { trace, page: String(page - 1) })}>
            <ArrowLeft size={16} />{tr("Назад")}
          </button>
          <span>{page} / {Math.ceil(data.total / PAGE_SIZE)}</span>
          <button className="button secondary" disabled={page * PAGE_SIZE >= data.total || isFetching} onClick={() => show(trace ? {} : applied, { trace, page: String(page + 1) })}>
            {tr("Дальше")}<ArrowRight size={16} />
          </button>
        </nav>
      )}
    </>
  );
}
