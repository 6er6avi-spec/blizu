import { useUiText, api, json } from "../lib";
import { useEffect, useRef, useState } from "react";
import { FormError } from "./ui";

export function TelegramLoginWidget({ botUsername }: { botUsername: string }) {
  const tr = useUiText();
  const container = useRef<HTMLDivElement>(null);
  const [authUrl, setAuthUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let script: HTMLScriptElement | null = null;
    api<{ authUrl: string; botUsername: string }>("/auth/telegram/prepare", { method: "POST", body: json({}) })
      .then((result) => {
        if (!active) return;
        setAuthUrl(result.authUrl);
        if (!container.current) return;
        script = document.createElement("script");
        script.async = true;
        script.src = "https://telegram.org/js/telegram-widget.js?22";
        script.setAttribute("data-telegram-login", botUsername || result.botUsername);
        script.setAttribute("data-size", "large");
        script.setAttribute("data-userpic", "false");
        script.setAttribute("data-auth-url", result.authUrl);
        container.current.replaceChildren(script);
      })
      .catch((e) => setError((e as Error).message));
    return () => {
      active = false;
      script?.remove();
    };
  }, [botUsername]);
  return (
    <div className="telegram-login-widget">
      {authUrl && (
        <a className="button secondary full" href={authUrl}>
          {tr("Продолжить с Telegram")}
        </a>
      )}
      <div ref={container} />
      {error && <FormError message={tr(error)} />}
    </div>
  );
}
