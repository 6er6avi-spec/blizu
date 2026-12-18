# PM-75 — Unified conversations migration plan

Base branch: `Test`  
Feature branch: `pm-75-unified-conversations`

## Agreed product rules

- One conversation per listing and customer. Creating an order for that listing continues the same conversation.
- One separate conversation per request and responding provider. Accepting an offer continues that provider's conversation; other providers must never gain access to it.
- Different listings and different requests never share a conversation, even when the same two users participate.
- Existing message history, authors, timestamps, and access rules must be preserved.
- The internal Blizu conversation store remains authoritative. Messenger delivery is a later adapter layer; Telegram is first. No paid provider/API/tariff/number may be activated without explicit approval.
- Production must not be changed as part of this work.

## Current schema observed on Test

- SQLite schema version: 7.
- Listing conversations: `listing_conversations` and `listing_messages`.
- Request/order workflow: `requests`, `offers`, `orders`, and order `messages`.
- An order references its request through `orders.requestId`; it does not currently reference a conversation.
- Offer uniqueness is `UNIQUE(requestId, providerId)`; therefore a request can have multiple provider conversations.
- Order creation currently happens in `POST /api/offers/:id/accept`. Order messages are written by `POST /api/orders/:id/messages`.
- Listing chat UI is currently in `src/ConversationPages.tsx`.

## Target logical model

- `conversations`: one row per listing/customer or request/provider pair; stores the two authorized participants and the relevant context.
- `conversation_messages`: unified ordered message history with author, text, timestamp, source, and optional order context.
- `conversation_orders`: links an order to the conversation that belongs to its accepted offer.
- `messenger_accounts`, `messenger_deliveries`, and `messenger_events`: add only when the internal conversation migration is stable.

The final physical schema and naming must be checked against existing conventions before implementation.

## Deterministic legacy mapping

1. Each `listing_conversations` row maps to one listing conversation. Preserve its identity through an explicit legacy mapping or stable migration key.
2. Each `listing_messages` row maps to exactly one unified message, retaining author and `createdAt`.
3. Each `offers` row maps to a request conversation keyed by (`requestId`, `providerId`). This isolates competing providers.
4. The accepted offer is identified by the order's `requestId` and `providerId`; link that order to the matching request conversation.
5. Each legacy order `messages` row maps to that request conversation and retains its `orderId` context, author, and timestamp.
6. The offer's initial `message` is not automatically duplicated as a chat message unless product behavior confirms it was not already represented elsewhere. Preserve it as offer context if necessary.
7. Orphaned or inconsistent legacy rows must be reported and must not be silently discarded or assigned to a guessed conversation.

## Migration and rollout safety

- Additive migration only: retain old tables until post-deployment verification and an explicit cleanup decision.
- Run schema creation and data copy transactionally; make the migration idempotent.
- Do not rewrite historical IDs or timestamps unnecessarily.
- Before production use, take a database backup and verify row counts, per-conversation counts, authorship, timestamps, foreign keys, and participant access.
- Add tests for fresh databases, populated legacy databases, repeated migration, multiple offers for one request, accepted order continuation, duplicate prevention, and unauthorized cross-provider access.
- Keep legacy APIs compatible during the transition or switch them together with the UI in one tested release.
- Test only on the Test environment. No Production deployment or database mutation is authorized by this task.

## Implementation sequence

1. Add schema and deterministic migration with tests.
2. Add a single conversation service and authorization checks.
3. Route listing chat and request/order chat APIs through the service.
4. Update the UI to show context (listing/request and linked order) in one thread.
5. Verify all old history and permissions on Test.
6. Add Telegram only after the unified internal chat is stable.
7. Reassess Viber/WhatsApp against official free-use constraints before implementation.
