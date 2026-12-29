import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "./db.js";
import {
  checkPm104Timeouts,
  recordPm104ConversationMessage,
  responseDeadline,
} from "./pm104-response-timeout.js";

test("PM-104 counts four hours only inside Montenegro working hours", () => {
  assert.equal(
    responseDeadline("2026-12-28T06:00:00.000Z"),
    "2026-12-28T11:00:00.000Z",
    "a 07:00 local message starts counting at 08:00",
  );
  assert.equal(
    responseDeadline("2026-12-28T20:00:00.000Z"),
    "2026-12-29T10:00:00.000Z",
    "one hour before 22:00 plus three hours next morning",
  );
  assert.equal(
    responseDeadline("2026-12-28T22:00:00.000Z"),
    "2026-12-29T11:00:00.000Z",
    "night hours are excluded",
  );
});

test("PM-104 starts on the first customer message and stops on an on-time provider reply", () => {
  const store = new Store(":memory:");
  try {
    store.run("INSERT INTO users(id,name,email,password,city,role,createdAt) VALUES ('customer','Customer','c@example.test','x','Бар','customer',?)", new Date().toISOString());
    store.run("INSERT INTO users(id,name,email,password,city,role,createdAt) VALUES ('provider','Provider','p@example.test','x','Бар','provider',?)", new Date().toISOString());
    store.run("INSERT INTO listings(id,providerId,title,description,category,city,price,unit,createdAt) VALUES ('listing','provider','Listing','Description','repair','Бар',10,'service',?)", new Date().toISOString());
    store.run("INSERT INTO conversations(id,kind,contextId,customerId,providerId,createdAt,updatedAt) VALUES ('conversation','listing','listing','customer','provider',?,?)", new Date().toISOString(), new Date().toISOString());
    recordPm104ConversationMessage(store, "conversation", "customer");
    const timer = store.get<{ dueAt: string; respondedAt: string | null }>("SELECT dueAt,respondedAt FROM pm104_response_timers WHERE conversationId='conversation'");
    assert.ok(timer);
    assert.equal(timer.respondedAt, null);
    recordPm104ConversationMessage(store, "conversation", "customer");
    assert.equal(store.get<{ count: number }>("SELECT COUNT(*) count FROM pm104_response_timers WHERE conversationId='conversation'")?.count, 1);
    recordPm104ConversationMessage(store, "conversation", "provider");
    assert.ok(store.get<{ respondedAt: string }>("SELECT respondedAt FROM pm104_response_timers WHERE conversationId='conversation'")?.respondedAt);
  } finally {
    store.close();
  }
});

test("PM-104 suspends the listing associated with the third missed response in 30 days", () => {
  const store = new Store(":memory:");
  try {
    const at = new Date("2026-12-28T12:00:00.000Z");
    for (const [id, listingId] of [["c1","l1"],["c2","l2"],["c3","l3"]]) {
      store.run("INSERT OR IGNORE INTO users(id,name,email,password,city,role,createdAt) VALUES ('customer-'||?,'Customer',?,'x','Бар','customer',?)", id, id+"@example.test", at.toISOString());
      store.run("INSERT OR IGNORE INTO users(id,name,email,password,city,role,createdAt) VALUES ('provider','Provider','provider@example.test','x','Бар','provider',?)", at.toISOString());
      store.run("INSERT INTO listings(id,providerId,title,description,category,city,price,unit,createdAt) VALUES (?, 'provider','Listing','Description','repair','Бар',10,'service',?)", listingId, at.toISOString());
      store.run("INSERT INTO conversations(id,kind,contextId,customerId,providerId,createdAt,updatedAt) VALUES (?,'listing',?,'customer-'||?,'provider',?,?)", id, listingId, id, at.toISOString(), at.toISOString());
      store.run("INSERT INTO pm104_response_timers(conversationId,listingId,providerId,openedAt,dueAt,createdAt) VALUES (?,?, 'provider',?,?,?)",
        id, listingId, "2026-12-27T08:00:00.000Z", "2026-12-27T12:00:00.000Z", "2026-12-27T08:00:00.000Z");
    }
    assert.equal(checkPm104Timeouts(store, at), 3);
    assert.equal(store.get<{ count: number }>("SELECT COUNT(*) count FROM pm104_response_timers WHERE providerId='provider' AND missedAt IS NOT NULL")?.count, 3);
    assert.equal(store.get<{ listingId: string }>("SELECT listingId FROM listing_response_suspensions WHERE providerId='provider'")?.listingId, "l3");
    // When the author returns and replies in the old conversation, the timeout
    // pause is lifted. Other moderation/account restrictions are independent.
    recordPm104ConversationMessage(store, "c3", "provider");
    assert.equal(store.get<{ count: number }>("SELECT COUNT(*) count FROM listing_response_suspensions WHERE listingId='l3'")?.count, 0);
  } finally {
    store.close();
  }
});
