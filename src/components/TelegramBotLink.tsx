import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MessageCircle, QrCode, Send } from "lucide-react";
import { encode } from "uqr";
import { api, json, useUiText } from "../lib";
import { FormError } from "./ui";
import { useTelegramChatStatus, useTelegramConnect } from "./ProfileEditor";
import { isPhoneOrTablet } from "./TelegramAppLogin";

function QrImage({ value, label }: { value: string; label: string }) {
  const { size, path } = useMemo(() => {
    const code = encode(value, { border: 2 });
    return {
      size: code.size,
      path: code.data
        .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : "")))
        .join(""),
    };
  }, [value]);
  return (
    <svg className="telegram-bot-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#111" />
    </svg>
  );
}

// Telegram is live; Viber and WhatsApp are visible placeholders until their
// official provider credentials and webhook endpoints are configured.
export function TelegramBotLink() {
  const tr = useUiText();
  const [qrOpen, setQrOpen] = useState(false);
  const status = useTelegramChatStatus({ watch: qrOpen });
  const { connect, pending } = useTelegramConnect();
  const connected = !!status.data?.connected;
  const personal = useQuery({
    queryKey: ["telegram-personal-link"],
    queryFn: () => api<{ url: string }>("/messaging/telegram/link", { method: "POST", body: json({}) }),
    enabled: qrOpen && !!status.data && !connected,
    // The server keeps the link for 10 minutes.
    refetchInterval: 9 * 60_000,
    refetchOnWindowFocus: false,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const botUrl = status.data?.botUrl;
  const qrUrl = connected ? botUrl : personal.data?.url;
  return (
    <>
      {botUrl && (
        <aside className="telegram-bot-link glass-panel">
          <div className="telegram-bot-link-text">
            <strong>{tr("Сообщения в Telegram")}</strong>
            <span>
              {connected
                ? tr("Бот присылает новые сообщения в Telegram. Там же можно ответить.")
                : tr("Откройте бота и нажмите «Начать», чтобы получать сообщения в Telegram.")}
            </span>
          </div>
          <div className="telegram-bot-link-actions">
            {connected ? (
              <a className="button secondary" href={botUrl} target="_blank" rel="noopener noreferrer">
                <Send size={16} /> {tr("Открыть бота")}
              </a>
            ) : (
              <button type="button" className="button secondary" disabled={pending} onClick={connect}>
                <Send size={16} /> {pending ? tr("Создаём ссылку…") : tr("Подключить Telegram")}
              </button>
            )}
            {!isPhoneOrTablet() && (
              <button type="button" className="button secondary" aria-expanded={qrOpen} onClick={() => setQrOpen((open) => !open)}>
                <QrCode size={16} /> {qrOpen ? tr("Скрыть QR-код") : tr("QR-код для телефона")}
              </button>
            )}
          </div>
          {qrOpen && (
            <div className="telegram-bot-link-qr">
              {qrUrl && <QrImage value={qrUrl} label={tr("QR-код для входа в бота")} />}
              <strong>@{new URL(botUrl).pathname.slice(1)}</strong>
              <span>{tr("Наведите камеру телефона, и откроется бот Blizu.")}</span>
              <FormError message={connected ? "" : personal.error?.message} />
            </div>
          )}
        </aside>
      )}
      <section className="telegram-bot-link glass-panel" aria-label={tr("Другие мессенджеры")}>
        <div className="telegram-bot-link-text">
          <strong>{tr("Другие мессенджеры")}</strong>
          <span>{tr("Подготовили места для подключения. Сейчас эти каналы ещё не передают сообщения.")}</span>
        </div>
        <div className="telegram-bot-link-actions">
          <div className="telegram-bot-link-text">
            <strong><MessageCircle size={16} aria-hidden="true" /> Viber</strong>
            <span>{tr("Подключение будет доступно после настройки интеграции.")}</span>
            <button type="button" className="button secondary" disabled aria-disabled="true">
              {tr("Скоро")}
            </button>
          </div>
          <div className="telegram-bot-link-text">
            <strong><MessageCircle size={16} aria-hidden="true" /> WhatsApp</strong>
            <span>{tr("Подключение через официальный WhatsApp Business API — позже.")}</span>
            <button type="button" className="button secondary" disabled aria-disabled="true">
              {tr("Скоро")}
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
