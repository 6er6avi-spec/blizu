import type { DatabaseSync } from "node:sqlite";

/**
 * Additive, repeatable migration from the split listing/order chat tables to
 * the unified conversation store. Legacy tables remain untouched.
 */
export function migrateUnifiedConversations(db: DatabaseSync): void {
  const version = Number(
    (db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined)
      ?.user_version ?? 0,
  );
  if (version >= 8) return;

  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK(kind IN ('listing','request','order')),
        contextId TEXT NOT NULL,
        customerId TEXT NOT NULL REFERENCES users(id),
        providerId TEXT NOT NULL REFERENCES users(id),
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        CHECK(customerId<>providerId),
        UNIQUE(kind,contextId,customerId,providerId)
      );
      CREATE TABLE IF NOT EXISTS conversation_participants (
        conversationId TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        joinedAt TEXT NOT NULL,
        PRIMARY KEY(conversationId,userId)
      );
      CREATE TABLE IF NOT EXISTS conversation_contexts (
        conversationId TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        contextType TEXT NOT NULL CHECK(contextType IN ('listing','request','offer','order')),
        contextId TEXT NOT NULL,
        PRIMARY KEY(conversationId,contextType,contextId)
      );
      CREATE TABLE IF NOT EXISTS conversation_messages (
        id TEXT PRIMARY KEY,
        conversationId TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        authorId TEXT NOT NULL REFERENCES users(id),
        text TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        sourceType TEXT NOT NULL CHECK(sourceType IN ('listing_message','order_message','offer_message','internal')),
        sourceId TEXT NOT NULL,
        orderId TEXT REFERENCES orders(id),
        UNIQUE(sourceType,sourceId)
      );
      CREATE TABLE IF NOT EXISTS conversation_orders (
        orderId TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
        conversationId TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        createdAt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS conversations_customer_updated
        ON conversations(customerId,updatedAt);
      CREATE INDEX IF NOT EXISTS conversations_provider_updated
        ON conversations(providerId,updatedAt);
      CREATE INDEX IF NOT EXISTS conversation_messages_thread
        ON conversation_messages(conversationId,createdAt,id);
      CREATE INDEX IF NOT EXISTS conversation_context_lookup
        ON conversation_contexts(contextType,contextId);
    `);

    // Existing listing conversations retain a deterministic, traceable ID.
    db.exec(`
      INSERT OR IGNORE INTO conversations
        (id,kind,contextId,customerId,providerId,createdAt,updatedAt)
      SELECT 'listing:'||c.id,'listing',c.listingId,c.customerId,c.providerId,
        c.updatedAt,c.updatedAt
      FROM listing_conversations c;

      INSERT OR IGNORE INTO conversation_participants(conversationId,userId,joinedAt)
      SELECT 'listing:'||c.id,c.customerId,c.updatedAt FROM listing_conversations c
      UNION ALL
      SELECT 'listing:'||c.id,c.providerId,c.updatedAt FROM listing_conversations c;

      INSERT OR IGNORE INTO conversation_contexts(conversationId,contextType,contextId)
      SELECT 'listing:'||c.id,'listing',c.listingId FROM listing_conversations c;

      INSERT OR IGNORE INTO conversation_messages
        (id,conversationId,authorId,text,createdAt,sourceType,sourceId,orderId)
      SELECT 'listing-message:'||m.id,'listing:'||m.conversationId,m.authorId,
        m.text,m.createdAt,'listing_message',m.id,NULL
      FROM listing_messages m;
    `);

    // Every request/provider offer gets its own private conversation.
    db.exec(`
      INSERT OR IGNORE INTO conversations
        (id,kind,contextId,customerId,providerId,createdAt,updatedAt)
      SELECT 'request:'||o.requestId||':'||o.providerId,'request',
        o.requestId,r.customerId,o.providerId,
        MIN(o.createdAt),MAX(o.createdAt)
      FROM offers o JOIN requests r ON r.id=o.requestId
      GROUP BY o.requestId,o.providerId,r.customerId;

      INSERT OR IGNORE INTO conversation_participants(conversationId,userId,joinedAt)
      SELECT 'request:'||o.requestId||':'||o.providerId,r.customerId,MIN(o.createdAt)
      FROM offers o JOIN requests r ON r.id=o.requestId
      GROUP BY o.requestId,o.providerId,r.customerId
      UNION ALL
      SELECT 'request:'||o.requestId||':'||o.providerId,o.providerId,MIN(o.createdAt)
      FROM offers o GROUP BY o.requestId,o.providerId;

      INSERT OR IGNORE INTO conversation_contexts(conversationId,contextType,contextId)
      SELECT 'request:'||o.requestId||':'||o.providerId,'request',o.requestId
      FROM offers o;
      INSERT OR IGNORE INTO conversation_contexts(conversationId,contextType,contextId)
      SELECT 'request:'||o.requestId||':'||o.providerId,'offer',o.id
      FROM offers o;

      INSERT OR IGNORE INTO conversation_messages
        (id,conversationId,authorId,text,createdAt,sourceType,sourceId,orderId)
      SELECT 'offer-message:'||o.id,'request:'||o.requestId||':'||o.providerId,
        o.providerId,o.message,o.createdAt,'offer_message',o.id,NULL
      FROM offers o;
    `);

    // Orders continue the conversation belonging to their accepted provider.
    // Historical orders without request links receive a private order thread.
    db.exec(`
      INSERT OR IGNORE INTO conversations
        (id,kind,contextId,customerId,providerId,createdAt,updatedAt)
      SELECT 'order:'||o.id,'order',o.id,o.customerId,o.providerId,o.createdAt,o.updatedAt
      FROM orders o
      WHERE o.requestId IS NULL
         OR NOT EXISTS (
           SELECT 1 FROM offers f
           WHERE f.requestId=o.requestId AND f.providerId=o.providerId
         );

      INSERT OR IGNORE INTO conversation_participants(conversationId,userId,joinedAt)
      SELECT 'order:'||o.id,o.customerId,o.createdAt FROM orders o
      WHERE o.requestId IS NULL
         OR NOT EXISTS (
           SELECT 1 FROM offers f
           WHERE f.requestId=o.requestId AND f.providerId=o.providerId
         )
      UNION ALL
      SELECT 'order:'||o.id,o.providerId,o.createdAt FROM orders o
      WHERE o.requestId IS NULL
         OR NOT EXISTS (
           SELECT 1 FROM offers f
           WHERE f.requestId=o.requestId AND f.providerId=o.providerId
         );

      INSERT OR IGNORE INTO conversation_contexts(conversationId,contextType,contextId)
      SELECT CASE
        WHEN o.requestId IS NOT NULL AND EXISTS (
          SELECT 1 FROM offers f
          WHERE f.requestId=o.requestId AND f.providerId=o.providerId
        ) THEN 'request:'||o.requestId||':'||o.providerId
        ELSE 'order:'||o.id END,
        'order',o.id
      FROM orders o;

      INSERT OR IGNORE INTO conversation_orders(orderId,conversationId,createdAt)
      SELECT o.id,
        CASE
          WHEN o.requestId IS NOT NULL AND EXISTS (
            SELECT 1 FROM offers f
            WHERE f.requestId=o.requestId AND f.providerId=o.providerId
          ) THEN 'request:'||o.requestId||':'||o.providerId
          ELSE 'order:'||o.id END,
        o.createdAt
      FROM orders o;

      UPDATE conversations
      SET updatedAt = MAX(updatedAt, (
        SELECT o.updatedAt FROM conversation_orders co
        JOIN orders o ON o.id=co.orderId
        WHERE co.conversationId=conversations.id
        ORDER BY o.updatedAt DESC LIMIT 1
      ))
      WHERE EXISTS (
        SELECT 1 FROM conversation_orders co
        WHERE co.conversationId=conversations.id
      );

      INSERT OR IGNORE INTO conversation_messages
        (id,conversationId,authorId,text,createdAt,sourceType,sourceId,orderId)
      SELECT 'order-message:'||m.id,co.conversationId,m.authorId,m.text,
        m.createdAt,'order_message',m.id,m.orderId
      FROM messages m
      JOIN conversation_orders co ON co.orderId=m.orderId;
    `);

    db.exec("PRAGMA user_version=8");
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
