import { useUiText, api, json } from "../lib";
import { useCallback, useEffect, useRef, useState } from "react";
import { FormError } from "./ui";
import { TelegramAppLogin } from "./TelegramAppLogin";

// The server keeps a login link for 10 minutes; an unused one is replaced a little earlier.
const REFRESH_MS = 9 * 60_000;

type Prepared = { authUrl: string; botUsername: string; appUrl: string | null };

// Telegram's own button, which asks for a phone number.
function NumberLogin({ botUsername, authUrl }: { botUsername: string; authUrl: string }) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://telegram.org/js/telegram-widget.js?22";
    script.setAttribute("data-telegram-login", botUsername);
    script.setAttribute("data-size", "large");
    script.setAttribute("data-userpic", "false");
    script.setAttribute("data-auth-url", authUrl);
    // Lets the bot message the user about new Blizu messages.
    script.setAttribute("data-request-access", "write");
    container.current?.replaceChildren(script);
    return () => script.remove();
  }, [botUsername, authUrl]);
  return (
    <div className="telegram-login-widget">
      <div ref={container} />
    </div>
  );
}

export function TelegramLoginWidget({
  botUsername,
  onSuccess,
  onBlocked,
  linking = false,
}: {
  botUsername: string;
  onSuccess: () => void;
  onBlocked?: (result: { blocked: true; reason: string; appeal?: { status: string; resolution: string; updatedAt: string } | null }) => void;
  // Adds Telegram to the account that is already signed in.
  linking?: boolean;
}) {
  const tr = useUiText();
  const active = useRef(true);
  const appOpened = useRef(false);
  const preparedAt = useRef(0);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [byNumber, setByNumber] = useState(false);
  const [error, setError] = useState("");
  const prepare = useCallback(
    () =>
      api<Prepared>("/auth/telegram/prepare", { method: "POST", body: json({}) })
        .then((result) => {
          if (!active.current) return;
          preparedAt.current = Date.now();
          setError("");
          setPrepared(result);
        })
        .catch((e) => {
          if (active.current) setError((e as Error).message);
        }),
    [],
  );
  useEffect(() => {
    active.current = true;
    void prepare();
    // A new link also replaces the browser's login state, so not while the bot is being used.
    const timer = setInterval(() => {
      if (!appOpened.current) void prepare();
    }, REFRESH_MS);
    return () => {
      active.current = false;
      clearInterval(timer);
    };
  }, [prepare]);

  const numberLogin = prepared && (
    <NumberLogin botUsername={botUsername || prepared.botUsername} authUrl={prepared.authUrl} />
  );
  return (
    <>
      {prepared?.appUrl ? (
        <TelegramAppLogin
          url={prepared.appUrl}
          linking={linking}
          onOpen={() => {
            appOpened.current = true;
          }}
          onSuccess={onSuccess}
          onBlocked={onBlocked}
          onNoApp={() => {
            appOpened.current = false;
            if (Date.now() - preparedAt.current > REFRESH_MS) void prepare();
            setByNumber(true);
          }}
        >
          {byNumber && numberLogin}
        </TelegramAppLogin>
      ) : (
        numberLogin
      )}
      {error && <FormError message={tr(error)} />}
    </>
  );
}
