import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { api, json, useUiText } from "../lib";
import { Field, FormError, Modal } from "./ui";

/** Заказчик предлагает автору объявления сделку: что нужно, цена, срок. */
export function ListingDealForm({
  listing,
  onClose,
}: {
  listing: { id: string; title: string; price?: number };
  onClose: () => void;
}) {
  const tr = useUiText();
  const navigate = useNavigate();
  const client = useQueryClient();
  const propose = useMutation({
    mutationFn: (form: FormData) =>
      api<{ conversationId: string }>(`/listings/${listing.id}/deals`, {
        method: "POST",
        body: json({
          description: form.get("description"),
          price: Number(form.get("price")),
          eta: form.get("eta"),
        }),
      }),
    onSuccess: ({ conversationId }) => {
      void client.invalidateQueries({ queryKey: ["conversation"] });
      void client.invalidateQueries({ queryKey: ["conversations"] });
      void client.invalidateQueries({ queryKey: ["listing-conversation"] });
      onClose();
      navigate(`/dashboard/messages/${conversationId}`);
    },
  });
  return (
    <Modal title={tr("Предложить сделку")} onClose={onClose}>
      <p className="modal-description">{listing.title}</p>
      <form
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (!propose.isPending) propose.mutate(new FormData(event.currentTarget));
        }}
      >
        <Field label={tr("Что нужно")}>
          <textarea name="description" required minLength={10} maxLength={1500} rows={4}
            placeholder={tr("Опишите задачу и что должно получиться")} />
        </Field>
        <Field label={tr("Ваша цена, €")}>
          <input name="price" type="number" inputMode="decimal" required min={0} max={1000000} step="0.01"
            defaultValue={listing.price} placeholder={tr("0, если без оплаты")} />
        </Field>
        <Field label={tr("Срок")}>
          <input name="eta" required minLength={3} maxLength={120} placeholder={tr("Например, завтра после 14:00")} />
        </Field>
        <FormError message={propose.error?.message} />
        <button className="button primary full" disabled={propose.isPending}>
          <Send size={16} /> {propose.isPending ? tr("Отправляем…") : tr("Отправить автору")}
        </button>
      </form>
    </Modal>
  );
}
