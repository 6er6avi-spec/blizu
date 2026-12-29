import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Pencil } from "lucide-react";
import { serviceAreaTypeOf } from "../../shared/service-area";
import type { ServiceRequest } from "../../shared/types";
import { api, json, useToast, useUiText } from "../lib";
import { ServiceAreaPicker } from "./ServiceAreaPicker";
import { Field, FormError, Modal } from "./ui";

/** Действия автора открытой заявки: изменить её или закрыть без сделки. */
export function RequestAuthorActions({ item }: { item: ServiceRequest }) {
  const tr = useUiText();
  const [open, setOpen] = useState<"edit" | "close" | null>(null);
  const dismiss = () => setOpen(null);
  return (
    <div className="request-author-actions">
      <button type="button" className="button secondary" onClick={() => setOpen("edit")}>
        <Pencil size={16} aria-hidden="true" /> {tr("Изменить заявку")}
      </button>
      <button type="button" className="button secondary" onClick={() => setOpen("close")}>
        {tr("Закрыть заявку")}
      </button>
      {open === "edit" && <EditRequest item={item} close={dismiss} />}
      {open === "close" && <CloseRequest item={item} close={dismiss} />}
    </div>
  );
}

function EditRequest({ item, close }: { item: ServiceRequest; close: () => void }) {
  const tr = useUiText();
  const toast = useToast();
  const queryClient = useQueryClient();
  const cities = item.serviceCities?.length ? item.serviceCities : [item.city];
  const save = useMutation({
    mutationFn: (values: FormData) =>
      api(`/requests/${item.id}`, {
        method: "PATCH",
        body: json({
          title: values.get("title"),
          description: values.get("description"),
          budget: Number(values.get("budget") || 0),
          serviceAreaType: values.get("serviceAreaType"),
          serviceCities: JSON.parse(String(values.get("serviceCities") || "[]")),
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      toast(tr("Заявка обновлена"), "success");
      close();
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save.mutate(new FormData(event.currentTarget));
  }
  return (
    <Modal
      title={tr("Изменить заявку")}
      className="publication-modal listing-editor"
      onClose={() => { if (!save.isPending) close(); }}
    >
      <form className="form-stack" onSubmit={submit}>
        <fieldset className="listing-editor-fields form-stack" disabled={save.isPending}>
          <Field label={tr("Коротко о задаче")}>
            <input name="title" defaultValue={item.title} minLength={5} maxLength={120} required />
          </Field>
          <Field label={tr("Подробности")}>
            <textarea name="description" defaultValue={item.description} rows={5} minLength={15} maxLength={5000} required />
          </Field>
          <Field label={tr("Бюджет, €")} hint={tr("Можно оставить 0 — обсудите в откликах.")}>
            <input name="budget" type="number" inputMode="decimal" min={0} max={1000000} step="0.01"
              defaultValue={item.budget || ""} placeholder={tr("По договорённости")} />
          </Field>
          <ServiceAreaPicker defaultCities={cities} defaultType={serviceAreaTypeOf(cities)} />
        </fieldset>
        <FormError message={save.error?.message} />
        <div className="listing-editor-submit">
          <button className="button secondary" type="button" onClick={close} disabled={save.isPending}>{tr("Отмена")}</button>
          <button className="button primary" type="submit" disabled={save.isPending} aria-busy={save.isPending}>
            <Check size={17} aria-hidden="true" /> {save.isPending ? tr("Сохраняем…") : tr("Сохранить изменения")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CloseRequest({ item, close }: { item: ServiceRequest; close: () => void }) {
  const tr = useUiText();
  const toast = useToast();
  const queryClient = useQueryClient();
  const finish = useMutation({
    mutationFn: () => api(`/requests/${item.id}/close`, { method: "POST", body: json({}) }),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      toast(tr("Заявка закрыта."), "success");
      close();
    },
  });
  return (
    <Modal title={tr("Закрыть заявку?")} onClose={() => { if (!finish.isPending) close(); }}>
      <div className="form-stack">
        <p>{tr("Она пропадёт из открытых, и откликнуться на неё будет нельзя. Те, кто уже откликнулся, получат уведомление. Открыть заявку снова не получится.")}</p>
        <FormError message={finish.error?.message} />
        <div className="listing-editor-submit">
          <button className="button secondary" type="button" onClick={close} disabled={finish.isPending}>{tr("Отмена")}</button>
          <button className="button primary" type="button" onClick={() => finish.mutate()} disabled={finish.isPending} aria-busy={finish.isPending}>
            {tr("Закрыть заявку")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
