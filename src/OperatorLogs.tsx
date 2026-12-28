import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, ChevronDown, Search, X } from "lucide-react";
import {
  LOG_ACTIONS, LOG_GROUPS, LOG_RESULTS,
  type LogChain, type LogDetails, type LogEntry, type LogResult,
} from "../shared/logs";
import type { OperatorPageResult } from "../shared/operator";
import { api, preferredLanguage, useAuth, useUiText } from "./lib";
import { Empty, ErrorState, Loading } from "./components/ui";

type Tr = ReturnType<typeof useUiText>;
const PAGE_SIZE = 30;
const HOUR = 60 * 60_000;
const filterNames = ["q", "period", "from", "to", "action", "result"] as const;
type Filters = Record<(typeof filterNames)[number], string>;
const periods: [string, string, number][] = [
  ["1h", "Последний час", HOUR],
  ["", "Последние сутки", 24 * HOUR],
  ["7d", "Последние 7 дней", 7 * 24 * HOUR],
  ["all", "Всё время", 0],
];
const locales = { ru: "ru-RU", en: "en-IE", me: "sr-Latn-ME" } as const;
const purposes: Record<NonNullable<LogDetails["purpose"]>, string> = {
  message: "Сообщение из переписки",
  reply: "Ответ бота",
  login: "Кнопка и код для входа",
  greeting: "Приветствие бота",
  code: "Код для входа",
  marketplace_event: "Уведомление о заявке или сделке",
};
const channels = [
  ["telegram", "Telegram"],
  ["site", "Сайт"],
  ["push", "Push"],
  ["email", "Почта"],
] as const;
const delivery: Record<LogResult, string> = {
  ok: "отправлено", skipped: "не отправлено", failed: "ошибка", unknown: "неизвестно", started: "ждём ответа",
};

const format = (at: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locales[preferredLanguage()], { hour: "2-digit", minute: "2-digit", second: "2-digit", ...options }).format(new Date(at));
const tone = (step: LogEntry) => (step.level !== "info" ? "attention" : step.result === "ok" ? "good" : "neutral");
const severity = (step: LogEntry) => ["info", "warn", "error"].indexOf(step.level);
const personOf = (step?: LogEntry) => step?.userName ?? step?.userId ?? "";

// What happened, to whom, and how it ended: everything needed to recognise a complaint.
function summarize(steps: LogEntry[], tr: Tr) {
  const first = (...actions: string[]) => steps.find((step) => actions.includes(step.action));
  const message = first("message.received", "message.saved");
  const recipient = first("message.recipient");
  if (message && recipient) {
    const outcomes = channels.flatMap(([group, label]) => {
      // The bot's own "message sent" reply is not a delivery to the recipient.
      const last = steps.filter((step) => step.action.startsWith(`${group}.`) && step.action !== "telegram.disconnect" && step.details.purpose !== "reply").at(-1);
      return last ? [{ step: last, label: `${label === "Telegram" || label === "Push" ? label : tr(label)}: ${tr(delivery[last.result])}` }] : [];
    });
    const telegram = outcomes.find(({ step }) => step.action.startsWith("telegram."))?.step;
    return {
      title: tr(message.details.source === "bot" ? "Сообщение из бота" : "Сообщение с сайта"),
      people: `${personOf(message)} → ${personOf(recipient)}`,
      reason: telegram && telegram.result !== "ok" ? `Telegram: ${telegram.reason || tr(delivery[telegram.result])}` : "",
      // Telegram is always shown; other channels only if something was sent, the rest is in the steps.
      badges: outcomes.filter(({ step }) => step.action.startsWith("telegram.") || step.result !== "skipped").map(({ step, label }) => ({ label, tone: tone(step) })),
    };
  }
  const main =
    message ?? first("bot.command", "telegram.login", "telegram.connect", "telegram.disconnect", "auth.login", "client.error") ??
    steps.find((step) => step.action !== "http.request") ?? steps[0];
  const worst = steps.reduce((a, b) => (severity(b) > severity(a) ? b : a), main);
  const { method, path, command } = main.details;
  return {
    title: main.action === "http.request" && method ? `${method} ${path}` : `${tr(LOG_ACTIONS[main.action] ?? main.action)}${command ? ` ${command}` : ""}`,
    people: personOf(steps.find((step) => step.userId)),
    reason: worst.reason || main.reason,
    badges: [{ label: tr(LOG_RESULTS[worst.result] ?? worst.result), tone: tone(worst) }],
  };
}

function Step({ step }: { step: LogEntry }) {
  const tr = useUiText();
  const d = step.details;
  const facts = [
    personOf(step),
    d.source && tr(d.source === "bot" ? "Из бота" : "С сайта"),
    d.purpose && tr(purposes[d.purpose]),
    d.command,
    d.telegramConnected !== undefined && tr(d.telegramConnected ? "Telegram подключён" : "Telegram не подключён"),
    d.method ? `${d.method} ${d.path ?? ""}` : d.path,
    d.status !== undefined && tr("Код ответа: {0}", d.status),
    step.durationMs !== null && tr("{0} мс", step.durationMs),
    d.tabs !== undefined && tr("Открытых вкладок: {0}", d.tabs),
    d.dropped !== undefined && tr("Пропущено: {0}", d.dropped),
    !!d.delaySeconds && tr("Отправлено с опозданием, с: {0}", d.delaySeconds),
    d.kind,
    d.place,
    d.browser,
  ].filter(Boolean);
  return (
    <li>
      <time dateTime={step.at}>{format(step.at, { fractionalSecondDigits: 3 })}</time>
      <div>
        <strong>{tr(LOG_ACTIONS[step.action] ?? step.action)}</strong>
        {step.reason && <p>{step.reason}</p>}
        {facts.length > 0 && <small>{facts.join(" · ")}</small>}
      </div>
      <div><span className={`operator-badge is-${tone(step)}`}>{tr(LOG_RESULTS[step.result] ?? step.result)}</span></div>
    </li>
  );
}

function Chain({ chain, open, onToggle }: { chain: LogChain; open: boolean; onToggle: () => void }) {
  const tr = useUiText();
  const { title, people, reason, badges } = summarize(chain.steps, tr);
  const id = (name: "conversationId" | "messageId") => chain.steps.find((step) => step[name])?.[name];
  const users = new Map(chain.steps.filter((step) => step.userId).map((step) => [step.userId, step.userName]));
  return (
    <li>
      <button className="operator-logs-row" aria-expanded={open} onClick={onToggle}>
        <time dateTime={chain.steps[0].at}>{format(chain.steps[0].at, { day: "2-digit", month: "2-digit" })}</time>
        <span>
          <strong>{title}</strong>
          {people && <small>{people}</small>}
          {reason && <span>{reason}</span>}
        </span>
        <span className="operator-logs-badges">
          {badges.map((badge) => <span key={badge.label} className={`operator-badge is-${badge.tone}`}>{badge.label}</span>)}
        </span>
        <ChevronDown size={16} />
      </button>
      {open && (
        <div className="operator-logs-chain">
          <ol>{chain.steps.map((step) => <Step key={step.id} step={step} />)}</ol>
          <div className="operator-logs-ids">
            {[...users].map(([userId, name]) => <span key={userId}>{name ?? tr("Пользователь")}: {userId}</span>)}
            {id("conversationId") && <span>{tr("Переписка: {0}", id("conversationId")!)}</span>}
            {id("messageId") && <span>{tr("Сообщение: {0}", id("messageId")!)}</span>}
            <Link to={`/operator?tab=logs&trace=${chain.traceId}`}>{tr("Ссылка на цепочку {0}", chain.traceId)}</Link>
          </div>
        </div>
      )}
    </li>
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
  const [opened, setOpened] = useState<string | null>(null);
  const appliedKey = JSON.stringify(applied);
  useEffect(() => setDraft(JSON.parse(appliedKey)), [appliedKey]);

  function show(filters: Partial<Filters>, page = 1) {
    const next = new URLSearchParams({ tab: "logs" });
    for (const [name, value] of Object.entries(filters)) if (value) next.set(name, value);
    if (page > 1) next.set("page", String(page));
    setParams(next, { preventScrollReset: true });
  }
  const { data, isPending, isFetching, error, refetch } = useQuery({
    queryKey: ["operator", "logs", appliedKey, trace, page, user?.id],
    queryFn: () => {
      const query = new URLSearchParams({ view: "chains", page: String(page), pageSize: String(PAGE_SIZE) });
      const { q, period, action, result } = applied;
      const time = (value: string, plus = 0) => {
        const date = new Date(value);
        return value && !Number.isNaN(date.getTime()) ? new Date(date.getTime() + plus).toISOString() : "";
      };
      const length = periods.find(([id]) => id === period)?.[2] ?? 0;
      const entries = trace
        ? { trace }
        : {
            q, action,
            ...(result === "problem" ? { level: result } : { result }),
            ...(period === "custom"
              // The field has whole minutes, and the last minute is included.
              ? { from: time(applied.from), to: time(applied.to, 59_999) }
              : { from: length ? new Date(Date.now() - length).toISOString() : "" }),
          };
      for (const [name, value] of Object.entries(entries)) if (value) query.set(name, value);
      return api<OperatorPageResult<LogChain>>(`/operator/logs?${query}`);
    },
    staleTime: 0,
  });
  const change = (name: keyof Filters) => (event: { target: { value: string } }) => setDraft({ ...draft, [name]: event.target.value });
  // A choice from a list is applied at once; a text and dates wait for the button.
  const choose = (name: keyof Filters) => (event: { target: { value: string } }) => {
    const next = { ...draft, [name]: event.target.value };
    if (name === "period" && next.period !== "custom") next.from = next.to = "";
    setDraft(next);
    if (next.period !== "custom" || name !== "period") show({ ...next, q: next.q.trim() });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next = { ...draft, q: draft.q.trim() };
    if (!trace && JSON.stringify(next) === appliedKey) void refetch();
    else show(next);
  };

  return (
    <>
      <form className="operator-logs-filters glass-panel" role="search" aria-label={tr("Поиск по логам")} onSubmit={submit}>
        <label className="is-wide">
          {tr("Пользователь или id")}
          <input type="search" maxLength={200} placeholder={tr("Имя, email или любой id")} value={draft.q} onChange={change("q")} />
        </label>
        <label>
          {tr("Когда")}
          <select value={draft.period} onChange={choose("period")}>
            {periods.map(([id, label]) => <option key={id} value={id}>{tr(label)}</option>)}
            <option value="custom">{tr("Свой период")}</option>
          </select>
        </label>
        <label>
          {tr("Что искать")}
          <select value={draft.action} onChange={choose("action")}>
            <option value="">{tr("Всё подряд")}</option>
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
          <select value={draft.result} onChange={choose("result")}>
            <option value="">{tr("Любой результат")}</option>
            <option value="problem">{tr("Есть проблема")}</option>
            {Object.entries(LOG_RESULTS).map(([result, label]) => <option key={result} value={result}>{tr(label)}</option>)}
          </select>
        </label>
        <button className="button primary" type="submit"><Search size={16} />{tr("Найти")}</button>
        {draft.period === "custom" && (
          <div className="operator-logs-period">
            <label>{tr("С какого времени")}<input type="datetime-local" value={draft.from} onChange={change("from")} /></label>
            <label>{tr("По какое время")}<input type="datetime-local" value={draft.to} onChange={change("to")} /></label>
          </div>
        )}
      </form>
      <div className="operator-results">
        <span role="status">{isFetching ? tr("Обновляем данные…") : trace ? tr("Цепочка {0}", trace) : tr("Событий: {0}", data?.total ?? 0)}</span>
        {(trace || Object.values(applied).some(Boolean)) && (
          <button onClick={() => show({})}>{tr(trace ? "Показать все события" : "Сбросить фильтры")}<X size={13} /></button>
        )}
      </div>
      <section className="operator-content" aria-label={tr("Логи")} aria-busy={isFetching}>
        {isPending ? <Loading /> : error ? <ErrorState error={error} retry={refetch} /> : !data?.items.length ? (
          <Empty
            illustration="search"
            title={tr("По этим условиям ничего нет")}
            description={tr("Попробуйте «Всё время» или другое имя. Записи хранятся 30 дней.")}
          />
        ) : (
          <ul className="operator-logs">
            {data.items.map((chain) => (
              <Chain
                key={chain.traceId}
                chain={chain}
                open={!!trace || opened === chain.traceId}
                onToggle={() => setOpened(opened === chain.traceId ? null : chain.traceId)}
              />
            ))}
          </ul>
        )}
      </section>
      {data && data.total > PAGE_SIZE && (
        <nav className="operator-pagination" aria-label={tr("Страницы панели")}>
          <button className="button secondary" disabled={page === 1 || isFetching} onClick={() => show(applied, page - 1)}>
            <ArrowLeft size={16} />{tr("Назад")}
          </button>
          <span>{page} / {Math.ceil(data.total / PAGE_SIZE)}</span>
          <button className="button secondary" disabled={page * PAGE_SIZE >= data.total || isFetching} onClick={() => show(applied, page + 1)}>
            {tr("Дальше")}<ArrowRight size={16} />
          </button>
        </nav>
      )}
    </>
  );
}
