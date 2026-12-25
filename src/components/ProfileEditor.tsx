import { useUiText } from "../lib";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe2, Mail, MessageCircle, Save, UserRound, Send, Unlink } from "lucide-react";
import { CITIES, type AccountProfile, type User } from "../../shared/types";
import { api, json, useI18n, useToast, type Language } from "../lib";
import { cityName } from "../market-copy";
import { ErrorState, Field, FormError, Loading } from "./ui";
import { TelegramLoginWidget } from "./TelegramLoginWidget";

export function ProfileEditor({ user }: { user: User }) {
  const tr = useUiText();
  const { language, setLanguage } = useI18n();
  const query = useQuery({
    queryKey: ["account-profile", user.id],
    queryFn: ({ signal }) =>
      api<{ profile: AccountProfile }>("/profile", { signal }),
  });
  return (
    <div className="profile-settings">
      <div className="workspace-heading">
        <div>
          <h1>{tr("Профиль и контакты")}</h1>
          <p>{tr("Укажите, как к вам обращаться и как с вами связаться.")}</p>
        </div>
      </div>
      {query.isPending ? (
        <Loading />
      ) : query.error ? (
        <ErrorState error={query.error} retry={query.refetch} />
      ) : (
        <ProfileForm user={user} profile={query.data.profile} />
      )}
      <section
        className="profile-panel glass-panel"
        aria-labelledby="profile-account"
      >
        <h2 id="profile-account">
          <Globe2 size={19} /> {tr("Аккаунт")}
        </h2>
        <div className="profile-form-grid">
          <div className="profile-email">
            <span>
              <Mail size={15} /> {tr("Почта для входа")}
            </span>
            <strong>{user.email.endsWith("@telegram.blizu.invalid") ? tr("Вход через Telegram") : user.email}</strong>
          </div>
          <LinkedAccounts />
          <MessengerConnectionRequest />
          <TelegramChatLink />
          <PasswordChange />
          <EmailMessagePreferences />
          <Field label={tr("Язык на этом устройстве")}>
            <select
              value={language}
              onChange={(event) => setLanguage(event.target.value as Language)}
            >
              <option value="ru">Русский</option>
              <option value="me">Crnogorski</option>
              <option value="en">English</option>
            </select>
          </Field>
        </div>
      </section>
    </div>
  );
}


function MessengerConnectionRequest() {
  const tr = useUiText();
  const toast = useToast();
  const [channel, setChannel] = useState<"viber" | "whatsapp" | null>(null);
  const [message, setMessage] = useState("");
  const [consent, setConsent] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  if (sent) {
    return (
      <div className="profile-linked-auth" role="status">
        <strong>{tr("Заявка принята")}</strong>
        <span>{tr("Администратор получил вашу заявку и сможет связаться с вами.")}</span>
        <button type="button" className="button secondary" onClick={() => {
          setSent(false);
          setChannel(null);
          setMessage("");
          setConsent(false);
        }}>{tr("Закрыть")}</button>
      </div>
    );
  }

  return (
    <div className="profile-linked-auth">
      <strong>{tr("Подключение Viber и WhatsApp")}</strong>
      <span>{tr("Пока доступна заявка администратору. Реальное подключение мессенджера будет выполнено позже.")}</span>
      {!channel ? (
        <div className="profile-editor-actions">
          <button type="button" className="button secondary" onClick={() => setChannel("viber")}>Viber</button>
          <button type="button" className="button secondary" onClick={() => setChannel("whatsapp")}>WhatsApp</button>
        </div>
      ) : (
        <form className="form-stack" onSubmit={async (event) => {
          event.preventDefault();
          if (pending || !consent) return;
          setPending(true);
          setError("");
          try {
            const result = await api<{ message: string }>("/messaging/interest", {
              method: "POST",
              body: json({ channel, message: message.trim(), consent }),
            });
            setSent(true);
            toast(tr(result.message), "success");
          } catch (submitError) {
            setError((submitError as Error).message);
          } finally {
            setPending(false);
          }
        }}>
          <strong>{tr("Заявка на подключение")} {channel === "viber" ? "Viber" : "WhatsApp"}</strong>
          <Field label={tr("Сообщение администратору")}>
            <textarea value={message} onChange={(event) => setMessage(event.target.value)} rows={3} minLength={2} maxLength={1000} required placeholder={tr("Напишите, что именно вы хотите подключить…")} />
          </Field>
          <label className="profile-publication">
            <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} required />
            <span><small>{tr("Я согласен(на) передать данные моего профиля и сообщение администратору Blizu для связи по этой заявке и отправить ему письмо.")}</small></span>
          </label>
          {error && <FormError message={error} />}
          <div className="profile-editor-actions">
            <button type="submit" className="button primary" disabled={pending || !consent || message.trim().length < 2}>
              {pending ? tr("Отправляем…") : tr("Отправить заявку")}
              <Send size={16} />
            </button>
            <button type="button" className="button secondary" disabled={pending} onClick={() => {
              setChannel(null);
              setMessage("");
              setConsent(false);
              setError("");
            }}>{tr("Назад")}</button>
          </div>
        </form>
      )}
    </div>
  );
}

function EmailMessagePreferences() {
  const tr = useUiText();
  const toast = useToast();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["notification-preferences"],
    queryFn: () => api<{ emailMessages: boolean }>("/notification-preferences"),
  });
  const save = useMutation({
    mutationFn: (emailMessages: boolean) =>
      api<{ emailMessages: boolean }>("/notification-preferences", {
        method: "PATCH",
        body: json({ emailMessages }),
      }),
    onSuccess: (result) => {
      client.setQueryData(["notification-preferences"], result);
      toast(tr("Настройки уведомлений сохранены."), "success");
    },
    onError: (error) => toast(error.message, "error"),
  });
  return (
    <div className="profile-linked-auth">
      <strong>{tr("Уведомления по электронной почте")}</strong>
      {query.isPending ? (
        <span>{tr("Загружаем настройки…")}</span>
      ) : query.error ? (
        <span>{tr("Не удалось загрузить настройки уведомлений.")}</span>
      ) : (
        <label className="profile-publication">
          <input
            type="checkbox"
            checked={query.data.emailMessages}
            disabled={save.isPending}
            onChange={(event) => save.mutate(event.target.checked)}
          />
          <span>
            <strong>{tr("Письма о новых сообщениях")}</strong>
            <small>{tr("Получать email, если вам написали в Blizu. Письма не отправляются, пока вы открыли этот диалог.")}</small>
          </span>
        </label>
      )}
    </div>
  );
}

function LinkedAccounts() {
  const tr = useUiText();
  const toast = useToast();
  const client = useQueryClient();
  const [linkingGoogle, setLinkingGoogle] = useState(false);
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
  const linked = useQuery({
    queryKey: ["auth-identities"],
    queryFn: () => api<{ providers: string[] }>("/auth/identities"),
    retry: false,
  });
  const active = linked.data?.providers ?? [];
  if (!providers.data || linked.isPending || (!providers.data.google && !providers.data.telegram)) return null;
  return (
    <div className="profile-linked-auth">
      <strong>{tr("Способы входа")}</strong>
      {active.includes("google") ? (
        <span>{tr("Google подключён")}</span>
      ) : providers.data.google ? (
        <button
          type="button"
          className="button secondary"
          disabled={linkingGoogle}
          onClick={async () => {
            setLinkingGoogle(true);
            try {
              const result = await api<{ url: string }>("/auth/google/link", {
                method: "POST",
                body: json({}),
              });
              window.location.assign(result.url);
            } catch (error) {
              toast((error as Error).message, "error");
              setLinkingGoogle(false);
            }
          }}
        >
          {linkingGoogle ? tr("Подключаем…") : tr("Привязать Google")}
        </button>
      ) : null}
      {active.includes("telegram") ? (
        <span>{tr("Вход через Telegram включён")}</span>
      ) : providers.data.telegram && providers.data.telegramBotUsername ? (
        <TelegramLoginWidget
          linking
          botUsername={providers.data.telegramBotUsername}
          onSuccess={() => {
            // The connection for messages is made together with the login.
            for (const key of ["auth-identities", "telegram-chat-link"]) void client.invalidateQueries({ queryKey: [key] });
            toast(tr("Способ входа успешно подключён."), "success");
          }}
        />
      ) : null}
    </div>
  );
}


// watch: the user is connecting on another device, so keep checking.
export function useTelegramChatStatus({ watch = false } = {}) {
  return useQuery({
    queryKey: ["telegram-chat-link"],
    queryFn: () => api<{ connected: boolean; username: string | null; linkedAt: string | null; botUrl: string | null }>("/messaging/telegram/status"),
    // The connection is made in Telegram, so check it when the user comes back.
    refetchOnWindowFocus: "always",
    refetchInterval: (query) => (watch && !query.state.data?.connected ? 3000 : false),
    retry: false,
  });
}

export function useTelegramConnect() {
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const connect = async () => {
    setPending(true);
    try {
      const result = await api<{ url: string; expiresInSeconds: number }>("/messaging/telegram/link", {
        method: "POST",
        body: json({}),
      });
      window.location.assign(result.url);
      // A phone opens the Telegram app and leaves this page as it is.
      setTimeout(() => setPending(false), 3000);
    } catch (error) {
      toast((error as Error).message, "error");
      setPending(false);
    }
  };
  return { connect, pending };
}

// Shown in the dashboard to listing authors who would otherwise miss buyer messages.
export function TelegramNotifyHint() {
  const tr = useUiText();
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
  const status = useTelegramChatStatus();
  const { connect, pending } = useTelegramConnect();
  if (!providers.data?.telegram || !status.data || status.data.connected) return null;
  return (
    <div className="profile-telegram-chat-link telegram-notify-hint">
      <strong>{tr("Не пропускайте сообщения покупателей")}</strong>
      <span>{tr("Подключите Telegram, и бот пришлёт сообщение, как только вам напишут по объявлению.")}</span>
      <button type="button" className="button primary" disabled={pending} onClick={connect}>
        <Send size={16} /> {pending ? tr("Создаём ссылку…") : tr("Подключить Telegram")}
      </button>
    </div>
  );
}

function TelegramChatLink() {
  const tr = useUiText();
  const toast = useToast();
  const client = useQueryClient();
  const [pendingAction, setPendingAction] = useState(false);
  const status = useTelegramChatStatus();
  const { connect, pending } = useTelegramConnect();
  const disconnect = async () => {
    setPendingAction(true);
    try {
      await api("/messaging/telegram/link", { method: "DELETE" });
      await client.invalidateQueries({ queryKey: ["telegram-chat-link"] });
      toast(tr("Telegram отключён от переписок Blizu."), "success");
    } catch (error) {
      toast((error as Error).message, "error");
    } finally {
      setPendingAction(false);
    }
  };
  return (
    <div className="profile-linked-auth profile-telegram-chat-link">
      <strong>{tr("Сообщения в Telegram")}</strong>
      {status.isPending ? (
        <span>{tr("Проверяем подключение…")}</span>
      ) : status.error ? (
        <span>{tr("Не удалось проверить подключение Telegram.")}</span>
      ) : status.data?.connected ? (
        <>
          <span>{tr("Подключено: сообщения приходят от бота")}{status.data.username ? ` · @${status.data.username}` : ""}</span>
          <button type="button" className="button secondary" disabled={pendingAction} onClick={disconnect}>
            <Unlink size={16} /> {pendingAction ? tr("Отключаем…") : tr("Отключить сообщения")}
          </button>
        </>
      ) : (
        <>
          <span>{tr("Не подключено: бот не присылает вам сообщения. Откройте бота и нажмите «Начать», чтобы получать сообщения Blizu в Telegram.")}</span>
          <button type="button" className="button secondary" disabled={pending} onClick={connect}>
            <Send size={16} /> {pending ? tr("Создаём ссылку…") : tr("Открыть бота")}
          </button>
        </>
      )}
    </div>
  );
}

function ProfileForm({
  user,
  profile,
}: {
  user: User;
  profile: AccountProfile;
}) {
  const tr = useUiText();
  const [draft, setDraft] = useState(profile);
  const { language } = useI18n();
  const client = useQueryClient();
  const toast = useToast();
  const dirty = (Object.keys(profile) as (keyof AccountProfile)[]).some(
    (field) => draft[field] !== profile[field],
  );
  const save = useMutation({
    mutationFn: () =>
      api<{ profile: AccountProfile; user: User }>("/profile", {
        method: "PATCH",
        body: json(draft),
      }),
    onSuccess: async (result) => {
      await client.cancelQueries({ queryKey: ["me"] });
      if (
        client.getQueryData<{ user: User | null }>(["me"])?.user?.id !== user.id
      )
        return;
      client.setQueryData(["me"], { user: result.user });
      client.setQueryData(["account-profile", user.id], {
        profile: result.profile,
      });
      setDraft(result.profile);
      for (const key of [
        "listings",
        "listing",
        "dashboard",
        "order",
        "favorites",
        "provider",
      ])
        void client.invalidateQueries({ queryKey: [key] });
      toast(tr("Профиль сохранён"), "success");
    },
  });
  const edit = <K extends keyof AccountProfile>(
    field: K,
    value: AccountProfile[K],
  ) => setDraft((current) => ({ ...current, [field]: value }));

  return (
    <form
      className="profile-editor"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty && !save.isPending) save.mutate();
      }}
    >
      <fieldset className="profile-editor-fields" disabled={save.isPending}>
        <section
          className="profile-panel glass-panel"
          aria-labelledby="profile-details-heading"
        >
          <h2 id="profile-details-heading">
            <UserRound size={19} /> {tr("Личные данные")}
          </h2>
          <div className="profile-form-grid">
            <Field label={tr("Имя")}>
              <input
                name="name"
                autoComplete="name"
                minLength={2}
                maxLength={80}
                required
                value={draft.name}
                onChange={(event) => edit("name", event.target.value)}
              />
            </Field>
            <Field label={tr("Город профиля")}>
              <select
                name="city"
                value={draft.city}
                onChange={(event) => edit("city", event.target.value)}
              >
                {CITIES.map((city) => (
                  <option key={city} value={city}>
                    {cityName(city, language)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label={tr("О себе")}>
            <textarea
              name="bio"
              rows={3}
              value={draft.bio}
              maxLength={500}
              aria-describedby="profile-bio-note"
              placeholder={tr("Добавьте короткое описание")}
              onChange={(event) => edit("bio", event.target.value)}
            />
          </Field>
          <div className="profile-bio-meta">
            <small id="profile-bio-note">
              {tr("Описание видно в ваших объявлениях.")}
            </small>
            <small>{draft.bio.length} / 500</small>
          </div>
        </section>
        <section
          className="profile-panel glass-panel"
          aria-labelledby="profile-contacts-heading"
        >
          <h2 id="profile-contacts-heading">
            <MessageCircle size={19} /> {tr("Контакты")}
          </h2>
          <div className="profile-form-grid">
            <Field label="Viber">
              <input
                name="viber"
                type="tel"
                autoComplete="tel"
                maxLength={32}
                placeholder="+382 67 123 456"
                value={draft.viber}
                onChange={(event) => edit("viber", event.target.value)}
              />
            </Field>
            <Field label="Telegram">
              <input
                name="telegram"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={64}
                placeholder="@username"
                value={draft.telegram}
                onChange={(event) => edit("telegram", event.target.value)}
              />
            </Field>
          </div>
          <label className="profile-publication">
            <input
              type="checkbox"
              name="showListingContacts"
              checked={draft.showListingContacts}
              onChange={(event) =>
                edit("showListingContacts", event.target.checked)
              }
            />
            <span>
              <strong>
                {tr("Показывать Viber и Telegram в объявлениях")}
              </strong>
              <small>
                {tr(
                  "Посетители увидят их в объявлениях, где вы не указали отдельные контакты.",
                )}
              </small>
            </span>
          </label>
          <Field label={tr("Контакт для заказов")}>
            <input
              name="contact"
              maxLength={150}
              placeholder={tr("Номер телефона или имя в мессенджере")}
              aria-describedby="profile-order-contact-note"
              value={draft.contact}
              onChange={(event) => edit("contact", event.target.value)}
            />
          </Field>
          <small id="profile-order-contact-note" className="profile-field-note">
            {tr("Виден участникам заказа и арбитру после согласования.")}
          </small>
        </section>
      </fieldset>
      <FormError message={save.error?.message} />
      <div className={`profile-editor-actions${dirty ? " is-dirty" : ""}`}>
        {dirty && (
          <button
            type="button"
            className="button secondary"
            disabled={save.isPending}
            onClick={() => {
              setDraft(profile);
              save.reset();
            }}
          >
            {tr("Отменить")}
          </button>
        )}
        <button
          type="submit"
          className="button primary"
          disabled={!dirty || save.isPending}
        >
          <Save size={17} />
          {save.isPending ? tr("Сохраняем…") : tr("Сохранить профиль")}
        </button>
      </div>
    </form>
  );
}

function PasswordChange() {
  const tr = useUiText();
  const toast = useToast();
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="profile-password-change">
      <strong>{tr("Изменить пароль")}</strong>
      <Field label={tr("Новый пароль")} hint={tr("Не меньше 10 символов.")}>
        <input
          type="password"
          autoComplete="new-password"
          minLength={10}
          maxLength={128}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder={tr("Новый пароль")}
        />
      </Field>
      {error && <FormError message={error} />}
      <button
        type="button"
        className="button secondary"
        disabled={pending || password.length < 10}
        onClick={async () => {
          setPending(true);
          setError("");
          try {
            await api("/profile/password", {
              method: "POST",
              body: json({ password }),
            });
            setPassword("");
            toast(tr("Пароль обновлён."), "success");
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setPending(false);
          }
        }}
      >
        {pending ? tr("Сохраняем…") : tr("Сохранить новый пароль")}
      </button>
    </div>
  );
}
