const activeConversations = new Map<string, number>();
const key = (userId: string, conversationId: string) => `${userId}:${conversationId}`;
const ACTIVE_TTL_MS = 45_000;

export function markConversationActive(userId: string, conversationId: string, active: boolean) {
  const id = key(userId, conversationId);
  if (active) activeConversations.set(id, Date.now() + ACTIVE_TTL_MS);
  else activeConversations.delete(id);
}

export function isConversationActive(userId: string, conversationId: string) {
  const id = key(userId, conversationId);
  const expiresAt = activeConversations.get(id);
  if (!expiresAt) return false;
  if (expiresAt <= Date.now()) {
    activeConversations.delete(id);
    return false;
  }
  return true;
}
