# Google login for existing Buckets accounts

This draft adds a second authentication method to the **same User UUID**. It does not merge distinct users or create Google-only users. Register with a password first. No financial records are copied, moved or re-owned. Existing credentials/mobile login remains unchanged.

## First link

1. Open `/google-link` from login.
2. Confirm the current Buckets email/password (not your Google password).
3. Choose the Google account with the same verified email.
4. Buckets stores Google's immutable `sub` associated with your existing User ID. Future Google sign-ins resolve that association, never email alone. The Buckets password continues to work.

Email comparison is case-insensitive only after both proofs; no Gmail dot/plus alias normalization. Existing password lookup remains exact to avoid changing existing account semantics. An already-used Google identity cannot be moved to another user. A user can bind one Google identity. Change it by unlinking first with the current Buckets password. Unlink disables future Google login, but does not invalidate existing JWT sessions.

## Security model

Auth.js v5 built-in Google OIDC validates the OIDC response from Google’s TLS-authenticated token endpoint, including issuer/audience, with state, PKCE and nonce explicitly enabled. No dangerous email auto-linking and no Prisma Auth.js adapter (the financial `Account` model is unrelated). The callback assigns the existing user ID before JWT creation. Provider tokens are not stored or exposed.

A 256-bit proof cookie is HttpOnly, SameSite=Lax, host-only, path=/, Secure with `__Host-` prefix in production. Database stores only its SHA-256 digest, user ID, a password-hash fingerprint and five-minute expiry. A successful current-password check is required before issuing it. Intent consumption is conditional and atomic; mismatched, expired and replayed intents fail closed. Unique constraints protect subject/user ownership. User row locks serialize linking/unlinking. Password rotation invalidates earlier link proofs. Server Actions provide same-origin POST CSRF protection; never broaden `serverActions.allowedOrigins` to untrusted domains. Auth.js performs its own OAuth state checks.

Password verification is throttled per normalized email and globally with the repository's process-local limiter. This is appropriate only for the existing single-instance staging topology; use a shared store/edge limiter before multi-instance production. Like the existing login, this is not an account recovery flow.

## Configuration and rollout (not executed by this PR)

1. Review and apply `20261004223000_google_identity` through the normal approved migration process. It only adds identity/intent tables and does not change users/passwords/financial tables. Generate Prisma client.
2. In a Google Cloud OAuth web application, configure the consent screen and exact redirect URI `https://<YOUR_BUCKETS_HOST>/api/auth/callback/google`. Local development: `http://localhost:3000/api/auth/callback/google`.
3. Set `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` in the deployment secret manager. Keep the existing stable `AUTH_SECRET` and canonical HTTPS application URL. Never commit real secrets. Both Google variables must be set for the provider/button to be enabled; leave both empty otherwise.
4. Request only `openid email profile`. No Gmail API/mail access, no offline access, and no refresh tokens are needed.
5. Test with an existing staging password account: record its UUID and financial records, link the same Google email, verify identical UUID/data using Google then password, reject another email, unlink with the password, and verify Google fails while password still works. Test cancellation, Back, expiry, repeated click and replay.
6. Native Android Google auth is out of scope: use a supported external/system-browser flow before enabling this in embedded WebViews (Google may block embedded user agents).

Google project/consent setup, real credentials, live grants, deployed migrations, production sign-in, and deployment are intentionally not performed. Tests cover the verified-profile boundary and the actual installed Auth.js OAuth callback/JWT/session pipeline with mocked Google HTTP endpoints, plus database invariants on isolated PostgreSQL. These are not live Google end-to-end certification.

## Verification

Local verification on this draft: all 64 test files / 489 tests passed, including five real PostgreSQL identity/data-continuity/replay/concurrency cases. All 26 migrations applied successfully to an isolated ephemeral PostgreSQL 16.14 test database only. Typecheck and full ESLint passed. Production build did not complete because the environment could not fetch the existing Geist font from fonts.googleapis.com; no application build success is claimed. The staging workflow automatically runs validation (including build and login E2E) for this draft; the deployment job is excluded for pull_request events.


Run `npm ci`, `npx prisma generate` with a non-production placeholder DATABASE_URL, `npm run typecheck`, `npm run lint`, and focused tests `npm run test:run -- src/server/auth/google.test.ts src/server/auth/password.test.ts`. Full integration tests require the isolated `buckets_test` Postgres from `vitest.config.ts` and all migrations. Never run them against staging or production.

References: [Auth.js Google provider](https://authjs.dev/reference/core/providers/google), [Auth.js core callbacks](https://authjs.dev/reference/core), [Next.js Server Action security](https://nextjs.org/docs/app/guides/data-security).
