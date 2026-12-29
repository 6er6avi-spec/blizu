import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { api, json, useAuth, useUiText } from "../lib";
import { Field, FormError, Loading } from "./ui";

// iPadOS introduces itself as a Mac, so it is recognised by its touch screen.
export function isPhoneOrTablet() {
  return (
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  );
}

export function TelegramAppLogin({
  url,
  linking,
  onOpen,
  onSuccess,
  onBlocked,
  onNoApp,
  children,
}: {
  url: string;
  linking: boolean;
  onOpen: () => void;
  onSuccess: () => void;
  onBlocked?: (result: { blocked: true; reason: string; appeal?: { status: string; resolution: string; updatedAt: string } | null }) => void;
  onNoApp: () => void;
  // The login by phone number, once it was asked for.
  children?: ReactNode;
}) {
  const tr = useUiText();
  const auth = useAuth();
  const [opened, setOpened] = useState(false);
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  // The bot's button opens the site in a new tab. Coming back to this one finds the login done.
  useEffect(() => {
    if (!opened) return;
    let active = true;
    const check = () => {
      if (document.visibilityState === "hidden") return;
      const done = linking
        ? api<{ providers: string[] }>("/auth/identities").then(({ providers }) => providers.includes("telegram"))
        : auth.resume();
      done.then((ok) => {
        if (ok && active) onSuccess();
      }, () => {});
      if (!linking) {
        api<{ blocked: boolean; reason: string; appeal: { status: string; resolution: string; updatedAt: string } | null }>("/auth/appeals/status", { method: "POST", body: json({}) })
          .then((status) => {
            if (active && status.blocked) onBlocked?.({ blocked: true, reason: status.reason, appeal: status.appeal });
          }, () => {});
      }
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      active = false;
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [opened]);
  return (
    <div className="telegram-app-login">
      <a
        className="button secondary full"
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => {
          setOpened(true);
          onOpen();
        }}
      >
        {linking ? tr("Привязать Telegram") : tr("Войти через приложение Telegram")}
      </a>
      {opened && (
        <form
          className="form-stack"
          onSubmit={async (event) => {
            event.preventDefault();
            setPending(true);
            setError("");
            try {
              // Linking keeps the same user, so the rest of the profile stays as it is.
              if (linking) await api("/auth/telegram/app/finish", { method: "POST", body: json({ code }) });
              else {
                const result = await auth.telegramAppLogin({ code });
                if (result?.blocked) {
                  onBlocked?.(result);
                  setPending(false);
                  return;
                }
              }
              onSuccess();
            } catch (e) {
              setError((e as Error).message);
              setPending(false);
            }
          }}
        >
          <p role="status">
            {linking
              ? tr("В боте нажмите «Начать», затем «Привязать Telegram». Если сайт откроется в другом браузере, введите здесь код от бота.")
              : tr("В боте нажмите «Начать», затем «Войти в Blizu». Если сайт откроется в другом браузере, а вы хотите войти здесь, введите код от бота.")}
          </p>
          <Field label={tr("Код от бота")}>
            <input
              required
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              minLength={6}
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="000000"
            />
          </Field>
          <FormError message={error} />
          <button className="button secondary full" disabled={pending || code.length !== 6}>
            {pending ? tr("Проверяем…") : linking ? tr("Привязать по коду") : tr("Войти по коду")}
          </button>
        </form>
      )}
      {children ? (
        <div className="telegram-app-login-fallback">
          <p>
            <strong>{linking ? tr("Подтвердите по номеру телефона.") : tr("Войдите по номеру телефона.")}</strong>
            <span>{tr("Кода не будет. Откройте Telegram и подтвердите вход.")}</span>
          </p>
          {children}
        </div>
      ) : (
        <button type="button" className="telegram-app-login-no-app" onClick={onNoApp}>
          {isPhoneOrTablet() ? tr("Нет Telegram на этом телефоне?") : tr("Нет приложения Telegram?")}
        </button>
      )}
    </div>
  );
}

// Opened by the button in the bot's message. In the browser that started the login it signs in
// at once. In any other browser it first asks, so that a link sent by someone else cannot
// quietly open the sender's account here.
export function TelegramLoginPage() {
  const tr = useUiText();
  const auth = useAuth();
  const navigate = useNavigate();
  const token = useLocation().hash.slice(1);
  const started = useRef(false);
  const [name, setName] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function finish(link = linking) {
    setPending(true);
    try {
      await auth.telegramAppLogin({ token });
      navigate(link ? "/dashboard/profile?auth=linked" : "/", { replace: true });
    } catch (e) {
      setError((e as Error).message);
      setPending(false);
    }
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    api<{ name: string; sameBrowser: boolean; linking: boolean }>("/auth/telegram/app/preview", {
      method: "POST",
      body: json({ token }),
    })
      .then((preview) => {
        setLinking(preview.linking);
        if (preview.sameBrowser) return finish(preview.linking);
        setName(preview.name);
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  if (!error && name === null) return <Loading />;
  return (
    <div className="page-shell telegram-login-page">
      <h1>{linking ? tr("Привязка Telegram") : tr("Вход через Telegram")}</h1>
      {error ? (
        <>
          <FormError message={error} />
          <Link className="button primary" to="/">
            {tr("На главную")}
          </Link>
        </>
      ) : (
        <>
          <p>{linking ? tr("Вы привязываете Telegram к своему аккаунту Blizu: {0}.", name || "Telegram") : name ? tr("Вы входите в Blizu как {0}.", name) : tr("Вы входите в Blizu через Telegram.")}</p>
          <button className="button primary" disabled={pending} onClick={() => finish()}>
            {pending ? tr("Подождите…") : linking ? tr("Привязать Telegram") : tr("Войти")}
            <ArrowRight size={17} />
          </button>
          <small>{tr("Если это не ваше имя, закройте страницу.")}</small>
        </>
      )}
    </div>
  );
}
