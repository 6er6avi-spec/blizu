import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff } from "lucide-react";
import type { Listing } from "../../shared/types";
import { api, json, useToast, useUiText } from "../lib";

/** Кнопка автора: снять объявление с витрины или вернуть обратно. */
export function ListingWithdrawButton({
  listing,
  className,
}: {
  listing: Pick<Listing, "id" | "title" | "withdrawn">;
  className: string;
}) {
  const tr = useUiText();
  const toast = useToast();
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: (withdrawn: boolean) =>
      api<{ withdrawn: boolean; visible: boolean }>(`/listings/${listing.id}/withdrawn`, {
        method: "PUT",
        body: json({ withdrawn }),
      }),
    onSuccess: async ({ withdrawn, visible }) => {
      await queryClient.invalidateQueries();
      if (withdrawn) toast(tr("Объявление снято с витрины. Переписка сохранена."));
      else if (visible) toast(tr("Объявление снова в каталоге."));
      else toast(tr("Ваше снятие отменено, но объявление скрыто сервисом и в каталоге не появится."));
    },
    onError: (error) => toast(error.message, "error"),
  });
  const label = listing.withdrawn ? tr("Вернуть на витрину") : tr("Снять с витрины");
  const Icon = listing.withdrawn ? Eye : EyeOff;
  return (
    <button
      type="button"
      className={className}
      disabled={change.isPending}
      aria-label={`${label}: ${listing.title}`}
      onClick={() => change.mutate(!listing.withdrawn)}
    >
      <Icon size={16} aria-hidden="true" /> {label}
    </button>
  );
}
