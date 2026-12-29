import { useUiText } from "./lib";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowUpRight, Handshake, MessageCircle, Send } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import type {
  ListingConversation,
  ListingDeal,
  ListingMessage,
  User,
} from "../shared/types";

import { api, date, json, useAuth } from "./lib";
import { Empty, ErrorState, Field, FormError, Loading } from "./components/ui";
import { ListingDealCard } from "./components/ListingDealCard";
import { ListingDealForm } from "./components/ListingDealForm";
import { TelegramBotLink } from "./components/TelegramBotLink";
import { WorkspaceFrame } from "./WorkspacePages";

type UnifiedConversation = ListingConversation & {
  kind: "listing" | "request" | "order";
  contextId: string;
  customerId: string;
};

export function ConversationsPage({
  requireLogin,
}: {
  requireLogin: () => void;
}) {
  const tr = useUiText();
  const { user, loading } = useAuth();
  const { id } = useParams();
  if (loading) return <Loading />;
  if (!user)
    return (
      <div className="page-shell">
        <Empty
          title={tr("Ваши сообщения")}
          description={tr("Войдите, чтобы продолжить переписку.")}
        >
          <button className="button primary" onClick={requireLogin}>
            {tr("Войти в аккаунт")}
          </button>
        </Empty>
      </div>
    );
  return (
    <WorkspaceFrame user={user}>
      {id ? (
        <ThreadView key={id} id={id} user={user} />
      ) : (
        <ConversationList userId={user.id} />
      )}
    </WorkspaceFrame>
  );
}

function ConversationList({ userId }: { userId: string }) {
  const tr = useUiText();
  const query = useQuery({
    queryKey: ["conversations", userId],
    queryFn: () => api<{ items: UnifiedConversation[] }>("/conversations"),
  });
  return (
    <>
      <div className="workspace-heading">
        <h1>{tr("Сообщения")}</h1>
      </div>
      <TelegramBotLink />
      {query.isPending ? (
        <Loading />
      ) : query.error ? (
        <ErrorState error={query.error} retry={query.refetch} />
      ) : query.data.items.length ? (
        <ul className="conversation-list">
          {query.data.items.map((item) => (
            <li key={item.id}>
              <Link
                to={`/dashboard/messages/${item.id}`}
                className="glass-panel"
              >
                <MessageCircle size={20} aria-hidden="true" />
                <span>
                  <strong>{item.participantName}</strong>
                  <small>{item.listingTitle}</small>
                </span>
                <ArrowUpRight size={16} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <Empty
          title={tr("Пока нет сообщений")}
          description={tr("Откройте объявление и нажмите «Написать автору».")}
          illustration="conversation"
        />
      )}
    </>
  );
}

function ThreadView({ id, user }: { id: string; user: User }) {
  const tr = useUiText();
  const [message, setMessage] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [dealOpen, setDealOpen] = useState(false);
  const client = useQueryClient();
  const queryKey = ["conversation", id, user.id];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      api<{ thread: UnifiedConversation; messages: ListingMessage[]; deals: ListingDeal[] }>(
        `/conversations/${id}`,
        { signal },
      ),
  });
  useEffect(() => {
    const updatePresence = (active: boolean) => {
      void api(`/conversations/${id}/active`, {
        method: "POST",
        body: json({ active }),
      }).catch(() => {});
    };
    const sync = () => {
      updatePresence(document.visibilityState === "visible" && document.hasFocus());
    };
    sync();
    const heartbeat = window.setInterval(sync, 15_000);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("focus", sync);
    window.addEventListener("blur", sync);
    return () => {
      window.clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("blur", sync);
      updatePresence(false);
    };
  }, [id]);
  const send = useMutation({
    mutationFn: ({ text, image }: { text: string; image: File | null }) => {
      const body = new FormData();
      if (text.trim()) body.append("text", text);
      if (image) body.append("image", image);
      return api(`/conversations/${id}/messages`, { method: "POST", body });
    },
    onSuccess: (_, payload) => {
      setMessage((current) => (current === payload.text ? "" : current));
      setImage(null);
      void client.invalidateQueries({ queryKey });
      void client.invalidateQueries({ queryKey: ["conversations"] });
    },
  });
  const dealFor = (messageId: string) => query.data?.deals.find((deal) => deal.messageId === messageId);
  const canProposeDeal =
    query.data?.thread.kind === "listing" &&
    query.data.thread.customerId === user.id &&
    !query.data.deals.some((deal) => deal.status === "pending");
  return (
    <>
      <Link to="/dashboard/messages" className="back-link">
        <ArrowLeft size={16} /> {tr("Все сообщения")}
      </Link>
      {query.isPending ? (
        <Loading />
      ) : query.error ? (
        <ErrorState error={query.error} retry={query.refetch} />
      ) : (
        <section className="conversation-thread glass-panel">
          <div className="workspace-heading">
            <div>
              <h1>{query.data.thread.participantName}</h1>
              <Link
                to={
                  query.data.thread.kind === "listing"
                    ? `/listings/${query.data.thread.contextId}`
                    : query.data.thread.kind === "request"
                      ? `/requests/${query.data.thread.contextId}`
                      : `/orders/${query.data.thread.contextId}`
                }
              >
                {query.data.thread.listingTitle} <ArrowUpRight size={14} />
              </Link>
            </div>
            {canProposeDeal && (
              <button type="button" className="button secondary" onClick={() => setDealOpen(true)}>
                <Handshake size={16} aria-hidden="true" /> {tr("Предложить сделку")}
              </button>
            )}
          </div>
          <ol
            className="conversation-messages"
            aria-label={tr("Переписка")}
            aria-live="polite"
          >
            {query.data.messages.map((item) => {
              const deal = dealFor(item.id);
              return <li
                key={item.id}
                className={item.authorId === user.id ? "own-message" : ""}
              >
                <span>
                  {item.authorName} ·{" "}
                  <time dateTime={item.createdAt}>{date(item.createdAt)}</time>
                </span>
                {item.attachmentUrl && <img className="conversation-attachment" src={item.attachmentUrl} alt={tr("Прикреплённое изображение")} loading="lazy" />}
                {deal
                  ? <ListingDealCard deal={deal} userId={user.id} />
                  : item.text && <p className="preserve-lines">{item.text}</p>}
              </li>;
            })}
          </ol>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if ((message.trim() || image) && !send.isPending) send.mutate({ text: message, image });
            }}
          >
            <Field label={tr("Сообщение")}>
              <textarea
                rows={2}
                maxLength={2000}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                onPaste={(event) => {
                  const item = Array.from(event.clipboardData.items).find((entry) => entry.type.startsWith("image/"));
                  const pasted = item?.getAsFile();
                  if (pasted) {
                    event.preventDefault();
                    setImage(pasted);
                  }
                }}
              />
            </Field>
            <label className="button secondary conversation-attach">
              {tr("Выбрать файлы")}
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden
                onChange={(event) => setImage(event.target.files?.[0] ?? null)} />
            </label>
            {image && <p className="conversation-attachment-name">{image.name}
              <button type="button" className="text-button" onClick={() => setImage(null)}>{tr("Удалить")}</button>
            </p>}
            <FormError message={send.error?.message} />
            <button className="button primary" disabled={send.isPending || (!message.trim() && !image)}>
              <Send size={16} /> {tr("Отправить")}
            </button>
          </form>
          <TelegramBotLink />
          {dealOpen && (
            <ListingDealForm
              listing={{ id: query.data.thread.contextId, title: query.data.thread.listingTitle }}
              onClose={() => setDealOpen(false)}
            />
          )}
        </section>
      )}
    </>
  );
}
