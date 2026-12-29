import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router-dom";
import type { ListingDeal } from "../../shared/types";
import { api, euro, json, useUiText } from "../lib";
import { FormError } from "./ui";

type Decision = "accept" | "decline" | "withdraw";

const statusText: Record<ListingDeal["status"], string> = {
  pending: "Ждёт ответа автора",
  accepted: "Автор подтвердил",
  declined: "Автор отказался",
  withdrawn: "Предложение отозвано",
};

/** Предложение сделки в переписке: условия, решение и кнопки того, чья очередь отвечать. */
export function ListingDealCard({ deal, userId }: { deal: ListingDeal; userId: string }) {
  const tr = useUiText();
  const client = useQueryClient();
  const decide = useMutation({
    mutationFn: (decision: Decision) =>
      api(`/deals/${deal.id}/${decision}`, { method: "POST", body: json({}) }),
    // И после ошибки: возможно, вторая сторона уже решила иначе.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["conversation"] });
      void client.invalidateQueries({ queryKey: ["conversations"] });
      void client.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
  const button = (decision: Decision, label: string, look: string) => (
    <button type="button" className={`button ${look}`} disabled={decide.isPending} onClick={() => decide.mutate(decision)}>
      {tr(label)}
    </button>
  );
  return (
    <div className="deal-card">
      <strong>{tr("Предложение сделки")}</strong>
      <p className="preserve-lines">{deal.description}</p>
      <dl>
        <div><dt>{tr("Цена")}</dt><dd>{deal.price ? euro(deal.price) : tr("Без оплаты")}</dd></div>
        <div><dt>{tr("Срок")}</dt><dd>{deal.eta}</dd></div>
      </dl>
      <p className={`deal-card-status is-${deal.status}`}>{tr(statusText[deal.status])}</p>
      <FormError message={decide.error?.message} />
      {deal.status === "pending" && (
        <div className="deal-card-actions">
          {deal.providerId === userId ? (
            <>
              {button("accept", "Подтвердить сделку", "primary")}
              {button("decline", "Отказаться", "secondary")}
            </>
          ) : (
            button("withdraw", "Отозвать предложение", "secondary")
          )}
        </div>
      )}
      {deal.orderId && (
        <Link className="button secondary" to={`/orders/${deal.orderId}`}>
          {tr("Открыть сделку")} <ArrowUpRight size={16} aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}
