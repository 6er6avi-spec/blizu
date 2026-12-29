import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, json, useToast, useUiText } from "../lib";
import { Field, FormError } from "./ui";
import { TelegramLoginWidget } from "./TelegramLoginWidget";

type Provider = "whatsapp" | "viber" | "apple";
type Props = { mode: "login" | "profile"; onSuccess?: () => void; onBlocked?: (result: { blocked: true; reason: string; appeal?: { status: string; resolution: string; updatedAt: string } | null }) => void };

export function AuthProviders({ mode, onSuccess, onBlocked }: Props) {
  const tr = useUiText();
  const toast = useToast();
  const client = useQueryClient();
  const [selected, setSelected] = useState<Provider | null>(null);
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [message, setMessage] = useState("");
  const [consent, setConsent] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [linkingGoogle, setLinkingGoogle] = useState(false);
  const providers = useQuery({
    queryKey: ["auth-providers"],
    queryFn: () => api<{ emailCode: boolean; telegram: boolean; telegramBotUsername: string | null; google: boolean }>("/auth/providers"),
    retry: false,
  });
  const linked = useQuery({
    queryKey: ["auth-identities"],
    queryFn: () => api<{ providers: string[] }>("/auth/identities"),
    enabled: mode === "profile",
    retry: false,
  });
  const active = linked.data?.providers ?? [];
  const items: { id: Provider; label: string }[] = [
    { id: "whatsapp", label: "WhatsApp" },
    { id: "viber", label: "Viber" },
    { id: "apple", label: "Apple ID" },
  ];
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!selected || !consent || pending) return;
    setPending(true);
    setError("");
    try {
      const result = await api<{ message: string }>("/auth/provider-interest", {
        method: "POST",
        body: json({ provider: selected, name, contact, message, consent }),
      });
      setSent(true);
      toast(tr(result.message), "success");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  if (selected) return (
    <div className="profile-linked-auth">
      <strong>{sent ? tr("Заявка принята") : tr("Запрос на авторизацию") + " · " + items.find((item) => item.id === selected)?.label}</strong>
      {sent ? (
        <>
          <span>{tr("Администратор получил запрос на добавление этого способа входа.")}</span>
          <button type="button" className="button secondary" onClick={() => { setSelected(null); setSent(false); setConsent(false); setMessage(""); }}>{tr("Готово")}</button>
        </>
      ) : (
        <form className="form-stack" onSubmit={submit}>
          {mode === "login" && <>
            <Field label={tr("Как к вам обращаться?")}><input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} autoComplete="name" /></Field>
            <Field label={tr("Телефон или другой контакт")}><input value={contact} onChange={(e) => setContact(e.target.value)} required minLength={3} maxLength={150} /></Field>
          </>}
          <Field label={tr("Сообщение администратору")}><textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} maxLength={1000} placeholder={tr("Хочу использовать этот способ входа в Blizu")} /></Field>
          <label className="profile-publication"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required /><span><small>{tr("Я согласен(на) передать указанные данные администратору Blizu и отправить ему письмо с запросом.")}</small></span></label>
          <FormError message={error} />
          <div className="profile-editor-actions">
            <button type="submit" className="button primary" disabled={pending || !consent || (mode === "login" && (!name.trim() || !contact.trim()))}>{pending ? tr("Отправляем…") : tr("Отправить запрос")}</button>
            <button type="button" className="button secondary" disabled={pending} onClick={() => { setSelected(null); setError(""); }}>{tr("Назад")}</button>
          </div>
        </form>
      )}
    </div>
  );
  if (mode === "profile" && (linked.isPending || providers.isPending)) return <div className="profile-linked-auth"><strong>{tr("Провайдеры авторизации")}</strong><span>{tr("Проверяем подключение…")}</span></div>;
  return (
    <section className={mode === "login" ? "telegram-bot-link glass-panel auth-messenger-placeholders" : "profile-linked-auth"} aria-label={tr("Провайдеры авторизации")}>
      <strong>{tr("Провайдеры авторизации")}</strong>
      <div className={mode === "login" ? "telegram-bot-link-actions" : "form-stack"}>
        <div className="auth-provider-item">
          <strong>Google</strong>
          {mode === "login" ? (providers.data?.google ? <a className="button secondary full" href="/api/auth/google/start">{tr("Продолжить с Google")}</a> : <span>{tr("Временно недоступно")}</span>) : active.includes("google") ? <span>{tr("Подключён")}</span> : providers.data?.google ? <button type="button" className="button secondary" disabled={linkingGoogle} onClick={async () => { setLinkingGoogle(true); try { const result = await api<{url:string}>("/auth/google/link", { method: "POST", body: json({}) }); window.location.assign(result.url); } catch (e) { toast((e as Error).message, "error"); setLinkingGoogle(false); } }}>{linkingGoogle ? tr("Подключаем…") : tr("Подключить Google")}</button> : <span>{tr("Недоступно")}</span>}
        </div>
        <div className="auth-provider-item">
          <strong>Telegram</strong>
          {providers.data?.telegram && providers.data.telegramBotUsername ? mode === "login" ? <TelegramLoginWidget botUsername={providers.data.telegramBotUsername} onSuccess={onSuccess ?? (() => {})} onBlocked={onBlocked} /> : active.includes("telegram") ? <span>{tr("Вход через Telegram включён")}</span> : <TelegramLoginWidget linking botUsername={providers.data.telegramBotUsername} onSuccess={() => { for (const key of ["auth-identities", "telegram-chat-link"]) void client.invalidateQueries({ queryKey: [key] }); toast(tr("Способ входа успешно подключён."), "success"); }} /> : <span>{tr("Недоступно")}</span>}
        </div>
        {items.map((item) => <div className="auth-provider-item" key={item.id}>
          <strong>{item.label}</strong>
          <span>{tr("Пока не подключён")}</span>
          <button type="button" className="button secondary" onClick={() => { setSelected(item.id); setName(""); setContact(""); setMessage(""); setConsent(false); setError(""); }}>{mode === "login" ? tr("Запросить") : tr("Запросить подключение")}</button>
        </div>)}
      </div>
    </section>
  );
}
