import { useQuery } from "@tanstack/react-query";
import { api, useAuth } from "./lib";

/** The signed-in buyer's chat about this listing, if one has already been started. */
export function useListingConversation(listingId: string, enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["listing-conversation", user?.id, listingId],
    queryFn: () =>
      api<{ id: string | null }>(`/listings/${listingId}/conversation`),
    enabled: enabled && !!user,
  });
}
