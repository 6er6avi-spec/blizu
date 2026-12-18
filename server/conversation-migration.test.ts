import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, seedDemo } from "./db.js";
import { migrateUnifiedConversations } from "./conversation-migration.js";

test("unified conversation migration preserves listing and order history and isolates request providers", () => {
  const store = new Store(":memory:");
  try {
    seedDemo(store);
    const at = "2026-12-18T10:00:00.000Z";
    store.run(
      "INSERT INTO listing_conversations VALUES (?,?,?,?,?)",
      "legacy-listing-thread",
      "l-repair",
      "demo-customer",
      "demo-provider",
      at,
    );
    store.run(
      "INSERT INTO listing_messages VALUES (?,?,?,?,?)",
      "legacy-listing-message",
      "legacy-listing-thread",
      "demo-customer",
      "Question about the listing",
      at,
    );

    store.run(
      `INSERT INTO requests
        (id,customerId,title,description,category,city,budget,kind,productUrl,origin,status,createdAt)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      "migration-request",
      "demo-customer",
      "Need a repair",
      "Please repair the appliance.",
      "repair",
      "Бар",
      100,
      "service",
      "",
      "",
      "open",
      at,
    );
    store.run(
      "INSERT INTO offers VALUES (?,?,?,?,?,?,?)",
      "migration-offer-provider",
      "migration-request",
      "demo-provider",
      60,
      "I can do this job",
      "Tomorrow",
      at,
    );
    store.run(
      "INSERT INTO offers VALUES (?,?,?,?,?,?,?)",
      "migration-offer-other",
      "migration-request",
      "demo-elena",
      70,
      "I can also do this job",
      "Next week",
      at,
    );
    store.run(
      `INSERT INTO orders
        (id,customerId,providerId,requestId,title,kind,city,price,status,createdAt,updatedAt)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      "migration-order",
      "demo-customer",
      "demo-provider",
      "migration-request",
      "Need a repair",
      "service",
      "Бар",
      60,
      "confirmed",
      at,
      at,
    );
    store.run(
      "INSERT INTO messages VALUES (?,?,?,?,?)",
      "legacy-order-message",
      "migration-order",
      "demo-customer",
      "Order follow-up message",
      at,
    );

    // Simulate an existing v7 database being upgraded by the startup migration.
    store.db.exec("PRAGMA user_version=7");
    migrateUnifiedConversations(store.db);

    const listing = store.get<{ id: string }>(
      "SELECT id FROM conversations WHERE id='listing:legacy-listing-thread'",
    );
    assert.ok(listing);
    assert.equal(
      store.get<{ text: string }>(
        "SELECT text FROM conversation_messages WHERE sourceType='listing_message' AND sourceId=?",
        "legacy-listing-message",
      )?.text,
      "Question about the listing",
    );

    const selectedThread = "request:migration-request:demo-provider";
    const otherThread = "request:migration-request:demo-elena";
    assert.ok(store.get("SELECT id FROM conversations WHERE id=?", selectedThread));
    assert.ok(store.get("SELECT id FROM conversations WHERE id=?", otherThread));
    assert.notEqual(selectedThread, otherThread);
    assert.equal(
      store.get<{ conversationId: string }>(
        "SELECT conversationId FROM conversation_orders WHERE orderId=?",
        "migration-order",
      )?.conversationId,
      selectedThread,
    );
    assert.equal(
      store.get<{ text: string; orderId: string }>(
        "SELECT text,orderId FROM conversation_messages WHERE sourceType='order_message' AND sourceId=?",
        "legacy-order-message",
      )?.text,
      "Order follow-up message",
    );
    assert.equal(
      store.get<{ n: number }>(
        "SELECT COUNT(*) n FROM conversation_messages WHERE conversationId=?",
        otherThread,
      )?.n,
      1,
      "the other provider has only their own offer message, not the selected order history",
    );
    assert.equal(
      store.get<{ text: string }>(
        "SELECT text FROM conversation_messages WHERE conversationId=?",
        otherThread,
      )?.text,
      "I can also do this job",
    );

    const before = store.get<{ n: number }>(
      "SELECT COUNT(*) n FROM conversation_messages",
    )?.n;
    migrateUnifiedConversations(store.db);
    assert.equal(
      store.get<{ n: number }>(
        "SELECT COUNT(*) n FROM conversation_messages",
      )?.n,
      before,
      "running the migration twice must not duplicate messages",
    );
    assert.equal(
      (store.get<{ user_version: number }>("PRAGMA user_version"))?.user_version,
      8,
    );
  } finally {
    store.close();
  }
});
