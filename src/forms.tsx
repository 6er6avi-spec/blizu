import { useUiText } from "./lib";
import { useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Check,
  ChevronDown,
  BriefcaseBusiness,
  Link2,
  Package,
  Plus,
  ShieldCheck,
  UserRound,
  Wrench,
} from "lucide-react";
import { CATEGORIES, CITIES, type Listing } from "../shared/types";
import { api, json, useAuth, useI18n, useToast } from "./lib";
import { Field, FormError, Modal } from "./components/ui";
import { TelegramLoginWidget } from "./components/TelegramLoginWidget";
import { ServiceAreaPicker } from "./components/ServiceAreaPicker";
import { categoryName, cityName } from "./market-copy";
import { chatStreamType, readJsonLines, type RequestDraft } from "../shared/assistant-stream";

export type CreateKind = "request" | "delivery" | "listing";
export type CreatePreset = Partial<Listing> & {
  productUrl?: string;
  origin?: string;
  request?: Pick<RequestDraft, "description" | "budget">;
};
function savedServiceCities(value: string | undefined, fallback: string) {
  try {
    const parsed = JSON.parse(value ?? "[]");
    return Array.isArray(parsed) && parsed.length ? parsed.filter((city): city is string => typeof city === "string") : [fallback];
  } catch {
    return [fallback];
  }
}

const categoryImage: Record<string, string> = {
  repair: "repair",
  food: "food",
  auto: "auto",
  beauty: "wellness",
  business: "business",
  goods: "market",
  delivery: "delivery",
};

export function AuthModal({
  demo,
  onClose,
  onSuccess,
  googleEmailExists = false,
}: {
  demo: boolean;
  onClose: () => void;
  onSuccess: () => void;
  googleEmailExists?: boolean;
}) {
  const tr = useUiText();
  const toast = useToast();
  const { language } = useI18n();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [emailCodeMode, setEmailCodeMode] = useState(false);
  const [emailForCode, setEmailForCode] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const providers = useQuery({
    queryKey: ["auth-providers"],
    queryFn: () => api<{
      emailCode: boolean;
      telegram: boolean;
      telegramBotUsername: string | null;
      google: boolean;
    }>("/auth/providers"),
    retry: false,
  });
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [visitorInterestChannel, setVisitorInterestChannel] = useState<"viber" | "whatsapp" | null>(null);
  const [visitorName, setVisitorName] = useState("");
  const [visitorContact, setVisitorContact] = useState("");
  const [visitorMessage, setVisitorMessage] = useState("");
  const [visitorConsent, setVisitorConsent] = useState(false);
  const [visitorInterestPending, setVisitorInterestPending] = useState(false);
  const [visitorInterestSent, setVisitorInterestSent] = useState(false);
  const auth = useAuth();
  const qc = useQueryClient();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setPending(true);
    const f = new FormData(e.currentTarget);
    try {
      if (mode === "login")
        await auth.login(String(f.get("email")), String(f.get("password")));
      else {
        const result = await api("/auth/register", {
          method: "POST",
          body: json(Object.fromEntries(f)),
        });
        await qc.cancelQueries();
        qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
        qc.setQueryData(["me"], result);
      }
      onSuccess();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  if (visitorInterestChannel) {
    const channelLabel = visitorInterestChannel === "viber" ? "Viber" : "WhatsApp";
    return (
      <Modal title={`Заявка на подключение ${channelLabel}`} onClose={() => {
        if (!visitorInterestPending) setVisitorInterestChannel(null);
      }}>
        {visitorInterestSent ? (
          <div className="form-stack" role="status">
            <p className="modal-description">Заявка на подключение {channelLabel} принята. Администратор получит ваши данные и сможет связаться с вами.</p>
            <button type="button" className="button primary full" onClick={onClose}>Закрыть</button>
          </div>
        ) : (
          <form className="form-stack" onSubmit={async (event) => {
            event.preventDefault();
            if (visitorInterestPending) return;
            setVisitorInterestPending(true);
            setError("");
            try {
              const result = await api<{ message: string }>("/messaging/interest/visitor", {
                method: "POST",
                body: json({
                  channel: visitorInterestChannel,
                  name: visitorName,
                  contact: visitorContact,
                  message: visitorMessage,
                  consent: visitorConsent,
                }),
              });
              setVisitorInterestSent(true);
              toast(tr(result.message), "success");
            } catch (submitError) {
              setError((submitError as Error).message);
            } finally {
              setVisitorInterestPending(false);
            }
          }}>
            <p className="modal-description">Оставьте контакты и сообщение. Это пока заявка администратору — подключение бота не выполняется автоматически.</p>
            <Field label={tr("Как к вам обращаться?")}>
              <input value={visitorName} onChange={(event) => setVisitorName(event.target.value)} required minLength={2} maxLength={80} autoComplete="name" placeholder={tr("Ваше имя")} />
            </Field>
            <Field label={tr("Телефон или другой контакт")}>
              <input value={visitorContact} onChange={(event) => setVisitorContact(event.target.value)} required minLength={3} maxLength={150} autoComplete="off" placeholder="+382… / email / @username" />
            </Field>
            <Field label={tr("Сообщение администратору")}>
              <textarea value={visitorMessage} onChange={(event) => setVisitorMessage(event.target.value)} required minLength={2} maxLength={1000} rows={4} placeholder={tr("Напишите, чем мы можем помочь…")} />
            </Field>
            <label className="profile-publication">
              <input type="checkbox" checked={visitorConsent} onChange={(event) => setVisitorConsent(event.target.checked)} required />
              <span><small>{tr("Я согласен(на) передать указанные данные администратору Blizu и отправить ему письмо с этой заявкой.")}</small></span>
            </label>
            <FormError message={error} />
            <button type="submit" className="button primary full" disabled={visitorInterestPending || !visitorConsent}>
              {visitorInterestPending ? tr("Отправляем…") : tr("Отправить заявку")}
              <ArrowRight size={17} />
            </button>
            <button type="button" className="button secondary full" disabled={visitorInterestPending} onClick={() => setVisitorInterestChannel(null)}>
              {tr("Назад")}
            </button>
          </form>
        )}
      </Modal>
    );
  }
  return (
    <Modal
      title={mode === "login" ? tr("С возвращением") : tr("Будем ближе")}
      onClose={onClose}
    >
      <p className="modal-description">
        {mode === "login"
          ? tr("Ваши заказы, любимые мастера и полезные находки — здесь.")
          : tr("Присоединяйтесь к своим людям в Черногории.")}
      </p>
      {googleEmailExists && mode === "login" && (
        <div className="form-error" role="alert">
          {tr("Этот email уже зарегистрирован. Войдите по паролю или по коду из письма, затем привяжите Google в профиле.")}
        </div>
      )}
      {!emailCodeMode && <div className="segmented">
        <button
          className={mode === "login" ? "active" : ""}
          aria-pressed={mode === "login"}
          onClick={() => {
            setMode("login");
            setError("");
          }}
        >
          {tr("Войти")}
        </button>
        <button
          className={mode === "register" ? "active" : ""}
          aria-pressed={mode === "register"}
          onClick={() => {
            setMode("register");
            setError("");
          }}
        >
          {tr("Создать аккаунт")}
        </button>
      </div>}
      {emailCodeMode ? (
        <form
          className="form-stack"
          onSubmit={async (event) => {
            event.preventDefault();
            setError("");
            setPending(true);
            try {
              await auth.emailCodeLogin(emailForCode, emailCode);
              onSuccess();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setPending(false);
            }
          }}
        >
          <Field label="Email">
            <input
              type="email"
              required
              maxLength={254}
              autoComplete="email"
              value={emailForCode}
              onChange={(event) => setEmailForCode(event.target.value)}
              placeholder="you@example.com"
            />
          </Field>
          {codeSent && (
            <Field label={tr("Код из письма")}>
              <input
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                minLength={6}
                maxLength={6}
                value={emailCode}
                onChange={(event) => setEmailCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="000000"
              />
            </Field>
          )}
          <FormError message={error} />
          {!codeSent ? (
            <button
              type="button"
              className="button primary full"
              disabled={pending || !emailForCode}
              onClick={async () => {
                setPending(true);
                setError("");
                try {
                  await api("/auth/email/start", {
                    method: "POST",
                    body: json({ email: emailForCode }),
                  });
                  setCodeSent(true);
                  toast(tr("Если адрес доступен, код отправлен на почту."));
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setPending(false);
                }
              }}
            >
              {pending ? tr("Отправляем…") : tr("Получить код")}
              <ArrowRight size={17} />
            </button>
          ) : (
            <>
              <button className="button primary full" disabled={pending || emailCode.length !== 6}>
                {pending ? tr("Проверяем…") : tr("Войти по коду")}
                <ArrowRight size={17} />
              </button>
              <button
                type="button"
                className="button secondary full"
                disabled={pending}
                onClick={async () => {
                  setPending(true);
                  setError("");
                  try {
                    await api("/auth/email/start", {
                      method: "POST",
                      body: json({ email: emailForCode }),
                    });
                    setEmailCode("");
                    toast(tr("Если адрес доступен, новый код отправлен."));
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setPending(false);
                  }
                }}
              >
                {tr("Отправить код ещё раз")}
              </button>
            </>
          )}
          <button
            type="button"
            className="button secondary full"
            disabled={pending}
            onClick={() => {
              setEmailCodeMode(false);
              setCodeSent(false);
              setEmailCode("");
              setError("");
            }}
          >
            {tr("Назад ко входу с паролем")}
          </button>
        </form>
      ) : (
      <form className="form-stack" onSubmit={submit}>
        {mode === "register" && (
          <>
            <Field label={tr("Как к вам обращаться")}>
              <input
                name="name"
                required
                minLength={2}
                maxLength={80}
                autoComplete="name"
                placeholder={tr("Ваше имя")}
              />
            </Field>
            <div className="form-row">
              <Field label={tr("Ваш город")}>
                <select name="city" defaultValue="Будва">
                  {CITIES.map((c) => (
                    <option key={c} value={c}>
                      {cityName(c, language)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Field
              label={tr("Контакт для связи")}
              hint={tr(
                "Будет доступен только второй стороне после согласования заказа.",
              )}
            >
              <input
                name="contact"
                required
                minLength={3}
                maxLength={150}
                placeholder={tr("Телефон или @telegram")}
                autoComplete="tel"
              />
            </Field>
          </>
        )}
        <Field label="Email">
          <input
            name="email"
            type="email"
            required
            maxLength={254}
            autoComplete="email"
            placeholder="you@example.com"
          />
        </Field>
        <Field
          label={tr("Пароль")}
          hint={mode === "register" ? tr("Не меньше 10 символов.") : undefined}
        >
          <input
            name="password"
            type="password"
            required
            minLength={mode === "register" ? 10 : 1}
            maxLength={128}
            autoComplete={
              mode === "register" ? "new-password" : "current-password"
            }
            placeholder={tr("Ваш пароль")}
          />
        </Field>
        <FormError message={error} />
        <button className="button primary full" disabled={pending}>
          {pending
            ? tr("Подождите…")
            : mode === "login"
              ? tr("Войти в аккаунт")
              : tr("Создать аккаунт")}
          <ArrowRight size={17} />
        </button>
      </form>
      )}
      {!emailCodeMode && mode === "login" && providers.data && (
        <div className="social-auth-options">
          {providers.data.emailCode && (
            <button
              type="button"
              className="button secondary full"
              onClick={() => {
                setEmailCodeMode(true);
                setError("");
              }}
            >
              {tr("Забыли пароль?")}
            </button>
          )}
          {providers.data.google && (
            <a className="button secondary full" href="/api/auth/google/start">
              {tr("Продолжить с Google")}
            </a>
          )}
          {providers.data.telegram && providers.data.telegramBotUsername && (
            <TelegramLoginWidget
              botUsername={providers.data.telegramBotUsername}
              onSuccess={onSuccess}
            />
          )}
        </div>
      )}
      <section className="telegram-bot-link glass-panel auth-messenger-placeholders" aria-label={tr("Другие мессенджеры")}>
        <div className="telegram-bot-link-text">
          <strong>{tr("Другие мессенджеры")}</strong>
          <span>{tr("Выберите мессенджер и заполните отдельную заявку для администратора.")}</span>
        </div>
        <div className="telegram-bot-link-actions">
          {(["viber", "whatsapp"] as const).map((channel) => {
            const label = channel === "viber" ? "Viber" : "WhatsApp";
            return (
              <div className="telegram-bot-link-text auth-messenger-placeholder" key={channel}>
                <strong>{label}</strong>
                <span>{tr("Пока доступна только заявка администратору")}</span>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => {
                    setVisitorName("");
                    setVisitorContact("");
                    setVisitorMessage("");
                    setVisitorConsent(false);
                    setVisitorInterestSent(false);
                    setError("");
                    setVisitorInterestChannel(channel);
                  }}
                >
                  {tr("Оставить заявку")}
                </button>
              </div>
            );
          })}
        </div>
      </section>ction>
      {demo && !emailCodeMode && (
        <div className="demo-login">
          <span>{tr("ПОЗНАКОМИТЬСЯ БЕЗ РЕГИСТРАЦИИ")}</span>
          <div>
            {[
              ["customer", tr("Заказчик"), UserRound],
              ["provider", tr("Мастер"), Wrench],
              ["arbiter", tr("Арбитр"), ShieldCheck],
              ["operator", tr("Оператор"), BriefcaseBusiness],
            ].map(([role, name, Icon]) => {
              const I = Icon as typeof UserRound;
              return (
                <button
                  disabled={pending}
                  key={String(role)}
                  onClick={async () => {
                    setPending(true);
                    setError("");
                    try {
                      await auth.demoLogin(String(role));
                      onSuccess();
                    } catch (e) {
                      setError((e as Error).message);
                    } finally {
                      setPending(false);
                    }
                  }}
                >
                  <I size={17} />
                  {String(name)}
                </button>
              );
            })}
          </div>
          <small>{tr("Демонстрационные аккаунты и вымышленные данные.")}</small>
        </div>
      )}
    </Modal>
  );
}

export function CharterConsent() {
  const tr = useUiText();
  const auth = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [accepted, setAccepted] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const charter = useQuery({
    queryKey: ["charter"],
    queryFn: () => api<{
      version: string;
      title: string;
      summary: string[];
      notice: string;
    }>("/auth/charter"),
    retry: false,
  });
  async function decline() {
    if (pending) return;
    setPending(true);
    try {
      await auth.logout();
      navigate("/", { replace: true });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  async function submit() {
    if (!charter.data || !accepted || pending) return;
    setPending(true);
    setError("");
    try {
      await api("/auth/charter/accept", {
        method: "POST",
        body: json({ version: charter.data.version }),
      });
      await auth.refresh();
      await qc.invalidateQueries();
      toast(tr("Правила приняты"), "success");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal title={tr("Правила использования Blizu")} onClose={() => void decline()} className="charter-modal">
      <div className="form-stack">
        <p className="modal-description">
          {tr("Перед использованием аккаунта ознакомьтесь с основными правилами и подтвердите согласие.")}
        </p>
        {charter.isPending ? (
          <p>{tr("Загружаем правила…")}</p>
        ) : charter.error || !charter.data ? (
          <FormError message={(charter.error as Error | null)?.message ?? tr("Не удалось загрузить правила.")} />
        ) : (
          <>
            <h3>{tr(charter.data.title)}</h3>
            <ul className="charter-summary">
              {charter.data.summary.map((item) => <li key={item}>{tr(item)}</li>)}
            </ul>
            <p className="form-hint">{tr(charter.data.notice)}</p>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={accepted}
                onChange={(event) => setAccepted(event.target.checked)}
              />
              <span>{tr("Я ознакомился(-ась) с правилами использования Blizu и принимаю их.")}</span>
            </label>
          </>
        )}
        <FormError message={error} />
        <button type="button" className="button secondary full" disabled={pending} onClick={() => void decline()}>
          {tr("Не принимаю и выйти")}
        </button>
        <button className="button primary full" disabled={!charter.data || !accepted || pending} onClick={() => void submit()}>
          {pending ? tr("Сохраняем…") : tr("Принять и продолжить")}
          <ArrowRight size={17} />
        </button>
      </div>
    </Modal>
  );
}

export function CreateModal({
  kind: initialKind,
  preset,
  onClose,
  deliveryEnabled,
}: {
  kind: CreateKind;
  preset?: CreatePreset;
  onClose: () => void;
  deliveryEnabled: boolean;
}) {
  const tr = useUiText();
  const { language } = useI18n();
  const { user } = useAuth();
  const [kind, setKind] = useState(initialKind);
  const draftKey = `blizu.draft.${user?.id}.${preset?.id ?? preset?.productUrl ?? "new"}`;
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>(
    () => {
      try {
        const value = JSON.parse(sessionStorage.getItem(draftKey) || "{}");
        return value && typeof value === "object" && !Array.isArray(value)
          ? value
          : {};
      } catch {
        return {};
      }
    },
  );
  const draft = drafts[kind] || {};
  const requestPreset = kind === "request" ? preset?.request : undefined;
  const [selectedCategory, setSelectedCategory] = useState(
    drafts[initialKind]?.category ?? preset?.category ?? "repair",
  );
  const [listingPhotos, setListingPhotos] = useState<File[]>([]);
  const [listingStep, setListingStep] = useState(0);
  const [draftRevision, setDraftRevision] = useState(0);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const aiStatus = useQuery({
    queryKey: ["meta"],
    queryFn: () => api<{ assistantEnabled?: boolean }>("/meta"),
  });
  const listingForm = useRef<HTMLFormElement>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const mutation = useMutation({
    mutationFn: async (f: FormData) => {
      const values: Record<string, string> = {
        ...(kind === "listing"
          ? {
              title: preset?.title ?? "",
              description: preset?.description ?? "",
              category: preset?.category ?? selectedCategory,
              city: preset?.city ?? user?.city ?? "Будва",
              price: String(preset?.price ?? ""),
              unit: preset?.unit ?? "услуга",
              telegram: "",
              viber: "",
            }
          : {}),
        ...draft,
        ...Object.fromEntries(f),
      };
      const body = {
        ...values,
        kind: kind === "delivery" ? "delivery" : "service",
        category: kind === "delivery" ? "delivery" : selectedCategory,
      };
      if (kind === "listing") {
        const listing = {
          ...body,
          price: values.negotiablePrice === "on" || values.price === "" ? null : Number(values.price),
          negotiablePrice: values.negotiablePrice === "on",
          image: categoryImage[selectedCategory] ?? "home",
        };
        if (!listingPhotos.length) {
          return api<{ id: string }>("/listings", {
            method: "POST",
            body: json(listing),
          });
        }
        const payload = new FormData();
        payload.append("data", JSON.stringify(listing));
        for (const photo of listingPhotos) payload.append("photos", photo);
        return api<{ id: string }>("/listings", {
          method: "POST",
          body: payload,
        });
      }
      return api<{ id: string }>("/requests", {
        method: "POST",
        body: json({ ...body, budget: Number(values.budget || 0) }),
      });
    },
    onSuccess: (result) => {
      try {
        const next = { ...drafts };
        delete next[kind];
        sessionStorage.setItem(draftKey, JSON.stringify(next));
      } catch {}
      qc.invalidateQueries();
      onClose();
      navigate(
        kind === "listing"
          ? `/listings/${result.id}`
          : `/requests/${result.id}`,
      );
      toast(
        kind === "listing"
          ? tr("Предложение опубликовано")
          : tr("Заявка создана. Ждём первые отклики!"),
      );
    },
  });
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    mutation.mutate(new FormData(e.currentTarget));
  }
  return (
    <Modal
      title={
        kind === "delivery"
          ? tr("Доставим то, чего не хватает")
          : kind === "listing"
            ? tr("Ваше предложение")
            : tr("Что нужно сделать?")
      }
      onClose={onClose}
      className="publication-modal"
    >
      <p className="modal-description">
        {kind === "delivery"
          ? tr(
              "Добавьте ссылку — логисты рассчитают итоговую стоимость и сроки.",
            )
          : tr("Расскажите чуть подробнее, чтобы быстрее найти своих людей.")}
      </p>
      <div className="create-tabs">
        <button
          disabled={mutation.isPending}
          className={kind === "request" ? "active" : ""}
          aria-pressed={kind === "request"}
          onClick={() => {
            setKind("request");
            setSelectedCategory(
              drafts.request?.category ?? preset?.category ?? "repair",
            );
            mutation.reset();
          }}
        >
          <Wrench size={16} />
          {tr("Заявка")}
        </button>
        {deliveryEnabled && (
          <button
            disabled={mutation.isPending}
            className={kind === "delivery" ? "active" : ""}
            aria-pressed={kind === "delivery"}
            onClick={() => {
              setKind("delivery");
              mutation.reset();
            }}
          >
            <Package size={16} />
            {tr("Доставка")}
          </button>
        )}
        <button
          disabled={mutation.isPending}
          className={kind === "listing" ? "active" : ""}
          aria-pressed={kind === "listing"}
          onClick={() => {
            setKind("listing");
            setSelectedCategory(
              drafts.listing?.category ?? preset?.category ?? "repair",
            );
            mutation.reset();
          }}
        >
          <BriefcaseBusiness size={16} />
          {tr("Предложение")}
        </button>
      </div>
      <form
        ref={listingForm}
        key={`${kind}-${draftRevision}`}
        className="form-stack"
        onSubmit={submit}
        onChange={(event) => {
          const values = Object.fromEntries(
            new FormData(event.currentTarget),
          ) as Record<string, string>;
          const currentDraft = { ...drafts[kind], ...values };
          if (kind === "listing" && !("negotiablePrice" in values))
            delete currentDraft.negotiablePrice;
          const next = { ...drafts, [kind]: currentDraft };
          setDrafts(next);
          try {
            sessionStorage.setItem(draftKey, JSON.stringify(next));
          } catch {}
        }}
      >
        {drafts[kind] && (
          <p className="draft-note">
            <Check size={15} />
            {tr("Черновик сохранён в этой вкладке")}
          </p>
        )}
        {(kind !== "listing" || listingStep === 0) && (
          <>
        <Field
          label={
            kind === "listing"
              ? tr("Название предложения")
              : tr("Коротко о задаче")
          }
        >
          <input
            name="title"
            required
            minLength={5}
            maxLength={120}
            defaultValue={draft.title ?? preset?.title ?? ""}
            placeholder={
              kind === "delivery"
                ? tr("Например, доставить кофемашину из Европы")
                : tr("Например, починить кондиционер в Шушани")
            }
          />
        </Field>
        {kind === "delivery" && (
          <>
            <Field label={tr("Ссылка на товар")}>
              <div className="input-with-icon">
                <Link2 size={17} />
                <input
                  name="productUrl"
                  defaultValue={draft.productUrl ?? preset?.productUrl ?? ""}
                  required
                  type="url"
                  pattern="https?://.*"
                  maxLength={2000}
                  placeholder="https://магазин.ру/товар"
                />
              </div>
            </Field>
            <Field label={tr("Откуда доставить")}>
              <select
                name="origin"
                defaultValue={draft.origin ?? preset?.origin ?? "Россия"}
              >
                {["Россия", "Китай", "Европа", "Другая страна"].map(
                  (origin) => (
                    <option key={origin} value={origin}>
                      {tr(origin)}
                    </option>
                  ),
                )}
              </select>
            </Field>
          </>
        )}
        <Field
          label={
            kind === "listing"
              ? tr("Расскажите о своём предложении")
              : tr("Подробности")
          }
        >
          <textarea
            name="description"
            defaultValue={
              draft.description ??
              (kind === "listing" ? preset?.description : requestPreset?.description) ??
              ""
            }
            required={kind !== "listing" || !aiStatus.data?.assistantEnabled}
            minLength={kind === "listing" ? 20 : 15}
            maxLength={5000}
            rows={4}
            placeholder={
              kind === "delivery"
                ? tr("Что за товар, вес и размеры, удобный способ получения…")
                : tr("Что нужно сделать, когда удобно, что важно учесть…")
            }
          />
        </Field>
        {kind === "listing" && (
          <div className="form-stack">
            {aiStatus.data?.assistantEnabled ? (
              <button
                type="button"
                className="button secondary full"
                disabled={aiBusy}
                onClick={async () => {
                  const formValues: Record<string, string> = {};
                  for (const [key, value] of new FormData(listingForm.current ?? undefined)) {
                    formValues[key] = String(value);
                  }
                  const values = { ...draft, ...formValues };
                  const title = String(values.title ?? "").trim();
                  if (title.length < 5) {
                    setAiError(tr("Сначала укажите название предложения."));
                    return;
                  }
                  setAiBusy(true);
                  setAiError("");
                  try {
                    const response = await fetch("/api/assistant/chat", {
                      method: "POST",
                      headers: {
                        "Content-Type": "application/json",
                        Accept: chatStreamType,
                      },
                      credentials: "same-origin",
                      body: json({
                        language,
                        history: [],
                        message: [
                          "Напиши только текст описания для объявления на маркетплейсе Blizu.",
                          "Не создавай черновик, не публикуй объявление и не вызывай инструменты.",
                          "Используй исключительно указанные факты. Не придумывай опыт, гарантии, сроки, материалы, характеристики или условия.",
                          "Если данных мало, сформулируй короткое нейтральное описание без новых фактов.",
                          "Верни 2–4 предложения без заголовка и пояснений.",
                          `Название: ${title}`,
                          `Категория: ${String(values.category ?? selectedCategory)}`,
                          `Город: ${String(values.city ?? user?.city ?? "Будва")}`,
                          `Цена: ${String(values.price ?? "")} EUR`,
                          `Единица цены: ${String(values.unit ?? "услуга")}`,
                          `Черновые заметки автора: ${String(values.description ?? "")}`,
                        ].join("\n"),
                      }),
                    });
                    if (!response.ok || !response.body) {
                      throw new Error(tr("Не удалось связаться с ИИ-помощником."));
                    }
                    let answer = "";
                    let done = false;
                    for await (const chunk of readJsonLines(response.body)) {
                      if (!chunk || typeof chunk !== "object" || "error" in chunk) {
                        throw new Error(tr("Ошибка ответа ИИ-помощника."));
                      }
                      if ("delta" in chunk && typeof chunk.delta === "string") {
                        answer += chunk.delta;
                      }
                      if ("result" in chunk && chunk.result && typeof chunk.result === "object") {
                        const result = chunk.result as { answer?: string; action?: unknown };
                        if (result.action) {
                          throw new Error(tr("ИИ вернул не текст описания. Попробуйте уточнить исходные данные."));
                        }
                        if (typeof result.answer === "string") answer = result.answer;
                      }
                      if ("done" in chunk && chunk.done === true) {
                        done = true;
                        break;
                      }
                    }
                    if (!done) throw new Error(tr("ИИ не завершил подготовку описания."));
                    const description = answer.trim();
                    if (!description || description.length < 20) {
                      throw new Error(tr("ИИ не смог подготовить описание. Добавьте несколько подробностей вручную."));
                    }
                    const next = { ...drafts, listing: { ...values, description } };
                    setDrafts(next);
                    try {
                      sessionStorage.setItem(draftKey, JSON.stringify(next));
                    } catch {}
                    setDraftRevision((version) => version + 1);
                  } catch (error) {
                    setAiError((error as Error).message);
                  } finally {
                    setAiBusy(false);
                  }
                }}
              >
                {aiBusy ? tr("ИИ готовит описание…") : tr("Составить описание с ИИ")}
              </button>
            ) : (
              <p className="form-hint">
                {tr("ИИ-помощник пока не подключён на сервере. Можно заполнить описание самостоятельно.")}
              </p>
            )}
            {aiError && <FormError message={aiError} />}
          </div>
        )}
          </>
        )}
        {(kind !== "listing" || listingStep === 1) && (
          <>
        <div className="form-row">
          {kind !== "delivery" && (
            <Field label={tr("Категория")}>
              <select
                name="category"
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
              >
                {CATEGORIES.filter((c) => c.id !== "all").map((c) => (
                  <option key={c.id} value={c.id}>
                    {categoryName(c.id, language)}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <ServiceAreaPicker
            defaultCities={savedServiceCities(draft.serviceCities, draft.city ?? preset?.city ?? user?.city ?? "Будва")}
            defaultType={(draft.serviceAreaType as "selected" | "coast" | "country") ?? "selected"}
          />
        </div>
          </>
        )}
        {(kind !== "listing" || listingStep === 2) && (
          <>
        <div className="form-row">
          <div className="price-field-with-toggle">
            <Field
              label={kind === "listing" ? tr("Стоимость от, €") : tr("Бюджет, €")}
              hint={
                kind === "listing"
                  ? undefined
                  : tr("Можно оставить 0 — обсудите в откликах.")
              }
            >
              <input
                name={kind === "listing" ? "price" : "budget"}
                type="number"
                min={kind === "listing" ? 1 : 0}
                max={1000000}
                step="0.01"
                defaultValue={
                  draft[kind === "listing" ? "price" : "budget"] ??
                  requestPreset?.budget ??
                  preset?.price ??
                  ""
                }
                required={kind === "listing" && draft.negotiablePrice !== "on"}
                placeholder={tr("По договорённости")}
              />
            </Field>
            {kind === "listing" && (
              <label className="negotiable-price-toggle">
                <input
                  type="checkbox"
                  name="negotiablePrice"
                  defaultChecked={draft.negotiablePrice === "on"}
                  aria-label={tr("Договорная цена")}
                  onChange={(event) => {
                    const priceInput = listingForm.current?.elements.namedItem("price") as HTMLInputElement | null;
                    if (priceInput) {
                      priceInput.required = !event.currentTarget.checked;
                      if (event.currentTarget.checked) priceInput.value = "";
                    }
                  }}
                />
                <span>{tr("Договорная цена")}</span>
              </label>
            )}
          </div>
          {kind === "listing" && (
            <Field label={tr("За что")}>
              <select
                name="unit"
                defaultValue={draft.unit ?? preset?.unit ?? "услуга"}
              >
                <option value="услуга">{tr("За услугу")}</option>
                <option value="час">{tr("За час")}</option>
                <option value="порция">{tr("За порцию")}</option>
                <option value="товар">{tr("За товар")}</option>
                <option value="кг">{tr("За кг")}</option>
                <option value="консультация">{tr("За консультацию")}</option>
              </select>
            </Field>
          )}
        </div>
        {kind === "listing" && (
          <Field
            label={tr("Фотографии объявления")}
            hint={tr("Можно выбрать до 12 фотографий. Если их нет, останется стандартная иллюстрация категории.")}
          >
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              onChange={(event) => {
                const selected = Array.from(event.target.files ?? []);
                setListingPhotos((current) => [...current, ...selected].slice(0, 12));
                event.target.value = "";
              }}
            />
            {listingPhotos.map((photo, index) => (
              <p className="form-hint" key={`${photo.name}-${photo.lastModified}-${index}`}>
                {photo.name} · {Math.ceil(photo.size / 1024)} КБ
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => setListingPhotos((current) => current.filter((_, i) => i !== index))}
                >
                  {tr("Убрать фото")}
                </button>
              </p>
            ))}
          </Field>
        )}
        {kind === "listing" && (
          <details
            className="listing-contact-fields"
            open={!!(draft.telegram || draft.viber)}
          >
            <summary>
              {tr("Контакты в объявлении")}{" "}
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <p>
              {tr(
                "Указывайте только те контакты, которые хотите показать всем посетителям.",
              )}
            </p>
            <div className="form-row">
              <Field label="Telegram">
                <input
                  name="telegram"
                  placeholder="@username"
                  defaultValue={draft.telegram ?? ""}
                  maxLength={33}
                  autoCapitalize="none"
                  spellCheck={false}
                />
              </Field>
              <Field label="Viber">
                <input
                  type="tel"
                  name="viber"
                  placeholder="+382…"
                  defaultValue={draft.viber ?? ""}
                  maxLength={32}
                />
              </Field>
            </div>
          </details>
        )}
          </>
        )}
        {kind === "listing" && (
          <div className="form-hint">
            {tr("Шаг")} {listingStep + 1} {tr("из")} 3
            <div className="create-tabs" aria-label={tr("Этапы публикации")}>
              {[
                tr("Описание"),
                tr("Категория и город"),
                tr("Цена и фото"),
              ].map((label, index) => (
                <button
                  key={label}
                  type="button"
                  className={listingStep === index ? "active" : ""}
                  aria-current={listingStep === index ? "step" : undefined}
                  disabled={mutation.isPending || index > listingStep}
                  onClick={() => setListingStep(index)}
                >
                  {index + 1}. {label}
                </button>
              ))}
            </div>
            {listingStep < 2 ? (
              <button
                type="button"
                className="button primary full"
                onClick={() => {
                  if (listingForm.current?.reportValidity()) {
                    setListingStep((step) => Math.min(2, step + 1));
                  }
                }}
              >
                {tr("Продолжить")}
              </button>
            ) : (
              <button
                type="button"
                className="button secondary full"
                onClick={() => setListingStep(0)}
              >
                {tr("Вернуться к описанию")}
              </button>
            )}
          </div>
        )}
        <div className="form-note">
          <ShieldCheck size={19} />
          <p>
            {tr(
              "Цена и сроки согласовываются до начала работы. Оплата — напрямую между сторонами, наличными при встрече.",
            )}
          </p>
        </div>
        <FormError message={mutation.error?.message} />
        {(kind !== "listing" || listingStep === 2) && (
          <button
            className="button primary full publication-submit"
            disabled={mutation.isPending}
          >
            {mutation.isPending
              ? tr("Публикуем…")
              : kind === "listing"
                ? tr("Опубликовать предложение")
                : tr("Создать заявку")}
            <Plus size={18} />
          </button>
        )}
      </form>
    </Modal>
  );
}
