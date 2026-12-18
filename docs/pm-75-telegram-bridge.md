# PM-75 — Telegram bridge (Test only)

## Scope

Implement the first external messenger adapter for unified Blizu conversations. The internal `conversations` and `conversation_messages` tables remain the source of truth. Telegram is an optional delivery channel, not a second chat database.

- Text messages only.
- Private bot chats only; no groups, channels, media, voice, calls, reactions, edits, deletes, or polls.
- Free official Telegram Bot API only. No paid gateways or third-party messaging providers.
- Feature work and validation target the `Test` branch/environment only. Never deploy to Production as part of PM-75.

## User linking and consent

1. An authenticated Blizu user explicitly starts Telegram linking from account settings.
2. Blizu creates a cryptographically random, short-lived, single-use link token; only its hash is stored.
3. Blizu opens `https://t.me/<configured_bot>?start=<opaque_token>`.
4. The user presses Start and the bot receives `/start <opaque_token>`.
5. The webhook validates Telegram's `X-Telegram-Bot-Api-Secret-Token`, consumes the token atomically, and binds the Telegram private chat to the initiating Blizu account.
6. Linking is explicit opt-in. Users can disconnect Telegram at any time. A Telegram identity already linked to another Blizu account cannot be reassigned silently.
7. Do not treat a Telegram Login Widget identity alone as permission to deliver chat messages; linking must prove control of the private bot chat.

## Message routing

- When a participant sends a new internal conversation message, persist it first in `conversation_messages`.
- If the recipient has an active Telegram link and has opted in, enqueue an outbound delivery record referencing the internal message ID and destination account.
- A worker sends the text with Telegram Bot API `sendMessage`; persist Telegram message ID, status, attempts, and safe error metadata.
- Incoming Telegram text is accepted only from a linked private chat. Resolve the linked Blizu user, then require exactly one active conversation explicitly selected by the user. Never trust a conversation ID supplied in arbitrary Telegram text.
- Telegram commands: `/chats` lists up to 10 recent conversations available to that account; `/use N` selects one from a server-stored, 15-minute choice list; `/stop` clears the selection. Ordinary text is sent to the selected conversation. Replies to a mapped Blizu message continue to use that message's conversation, regardless of the current selection.
- Do not guess a conversation based on recency. A missing or expired selection must prompt the user to choose again.
- Store incoming messages in the same `conversation_messages` history with source metadata; notify the other participant through existing Blizu notification mechanisms.
- Deduplicate Telegram updates by `update_id` and outbound sends by internal message ID. Webhook retries must not duplicate messages.

## Security and operational constraints

- Verify webhook secret header using constant-time comparison.
- Accept only Telegram private chat updates and text messages in the initial release.
- Reject bot-originated messages and unsupported updates safely.
- Store Telegram chat IDs as strings; never expose bot token or webhook secret.
- Never log message contents, bot tokens, opaque link tokens, or full Telegram payloads.
- Use a separate environment variable for webhook secret; validate it at startup when the bridge is enabled.
- Do not call `setWebhook` automatically during app startup. Before activation, inspect `getWebhookInfo` because the configured bot may already have a webhook used by another service. Do not overwrite an existing webhook without explicit review.
- Telegram cloud Bot API supports HTTPS webhooks and `sendMessage`; users must start the bot before it can message them.

## Rollout sequence

1. Add schema, token/link endpoints, webhook verification, update deduplication, and tests.
2. Add outbound delivery/outbox and incoming message routing with strict conversation selection.
3. Add account-settings UI for connect/disconnect and opt-in controls.
4. Deploy only to Test; verify linking, both directions, duplicate webhook delivery, unauthorized chat rejection, unlinking, and existing Telegram login.
5. Only after Test validation, document the exact bot/webhook activation steps. Do not touch Production.

## Official references

- Telegram Bot API: https://core.telegram.org/bots/api
- Telegram bot deep linking: https://core.telegram.org/bots/features#deep-linking
