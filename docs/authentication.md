# Authentication providers

PM-42 adds optional passwordless and provider-based sign-in while retaining email/password as a fallback.

## Providers and server configuration

- **Email one-time code:** configure `RESEND_API_KEY`, a verified `EMAIL_FROM` sender and a long random `AUTH_CODE_PEPPER`. Codes are six digits, expire after 10 minutes, are HMAC-hashed at rest, allow at most five verification attempts and have a one-minute resend cooldown. The email flow is disabled when these values are absent.
- **Telegram:** configure `TELEGRAM_BOT_TOKEN` and `TELEGRAM_BOT_USERNAME` from BotFather. The token is server-only. The Login Widget payload is checked using Telegram's official HMAC procedure and a one-day freshness window.
- **Google:** configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and the exact `GOOGLE_REDIRECT_URI` registered in Google Cloud Console. The flow uses OpenID Connect Authorization Code with PKCE, state and nonce; the ID token signature and claims are verified against Google's published signing keys.

Provider secrets must be set only in the Test/Production environment configuration. Never commit them to Git or expose them to the browser.

## Account linking

Provider identities are stored separately from the user email. A provider login is not automatically merged with an existing account just because the email addresses match. Sign in to the existing account first, then use **Profile → Account → Sign-in methods** to link Google or Telegram. A provider identity already linked to another account is rejected.

## Rules acceptance

When `REQUIRE_CHARTER=true`, the current `CHARTER_VERSION` must be accepted after every new account login before member-only API routes are available. The database stores the account, version and timestamp. Changing the version requires renewed acceptance. The current UI text is explicitly a test summary, not a legally approved Terms of Use; approve the complete legal text and privacy policy before enabling this on Production.

## Test-only configuration

Do not add real tokens or credentials to `.env.example`. Configure them separately in the Test environment. Provider buttons are shown only when the corresponding provider is configured.
