import { useUiText, api, json } from "../lib";
import { useEffect, useRef, useState } from "react";
import { FormError } from "./ui";
import { TelegramAppLogin, isPhoneOrTablet } from "./TelegramAppLogin";

// The server keeps a login link for 10 minutes; an unused one is replaced a little earlier.
const REFRESH_MS = 9 * 60_000;

export function TelegramLoginWidget({
  botUsername,
  onSuccess,
}: {
  botUsername: string;
  // Set on the login form: phones then also get a login through the Telegram app.
  onSuccess?: () => void;
}) {
  const tr = useUiText();
  const container = useRef<HTMLDivElement>(null);
  const appOpened = useRef(false);
  const [appUrl, setAppUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  const offerApp = !!onSuccess && isPhoneOrTablet();
  useEffect(() => {
    let active = true;
    let script: HTMLScriptElement | null = null;
    const prepare = () =>
      api<{ authUrl: string; botUsername: string; appUrl: string | null }>("/auth/telegram/prepare", { method: "POST", body: json({}) })
        .then((result) => {
          if (!active || !container.current) return;
          setError("");
          setAppUrl(result.appUrl);
          script = document.createElement("script");
          script.async = true;
          script.src = "https://telegram.org/js/telegram-widget.js?22";
          script.setAttribute("data-telegram-login", botUsername || result.botUsername);
          script.setAttribute("data-size", "large");
          script.setAttribute("data-userpic", "false");
          script.setAttribute("data-auth-url", result.authUrl);
          // Lets the bot message the user about new Blizu messages.
          script.setAttribute("data-request-access", "write");
          container.current.replaceChildren(script);
        })
        .catch((e) => {
          if (active) setError((e as Error).message);
        });
    void prepare();
    // A new link also replaces the browser's login state, so not while the bot is being used.
    const timer = offerApp
      ? setInterval(() => {
          if (!appOpened.current) void prepare();
        }, REFRESH_MS)
      : undefined;
    return () => {
      active = false;
      clearInterval(timer);
      script?.remove();
    };
  }, [botUsername, offerApp]);
  return (
    <>
      {offerApp && appUrl && (
        <TelegramAppLogin
          url={appUrl}
          onOpen={() => {
            appOpened.current = true;
          }}
          onSuccess={onSuccess}
        />
      )}
      <div className="telegram-login-widget">
        <div ref={container} />
        {error && <FormError message={tr(error)} />}
      </div>
    </>
  );
}
