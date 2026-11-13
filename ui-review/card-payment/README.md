# Card payment QA

Only local synthetic PostgreSQL: `127.0.0.1:5432/buckets_test` (the same isolated
database used by Vitest). The browser spec refuses another database target.
Do not run while Vitest is resetting that database. No staging/production data.

After installing dependencies, generating Prisma and applying migrations to that
isolated DB:

```sh
export DATABASE_URL='postgresql://buckets:buckets@127.0.0.1:5432/buckets_test?schema=public'
export DATABASE_DIRECT_URL="$DATABASE_URL"
export AUTH_SECRET='synthetic-card-payment-only-not-for-deployment'
export NEXTAUTH_URL='http://127.0.0.1:3139'
export PLAYWRIGHT_BROWSERS_PATH=/tmp/buckets-browsers
npm run build
npx playwright install chromium
npx playwright test --config ui-review/card-payment/playwright.config.ts
```

The config starts the built Next application on 3139 and the shared native form
harness on 3140. Credentials and balances are generated synthetic fixtures.
Desktop 1280×900 and mobile 390×844 exercise the same production service via the
real API: cancel without writes, review exact four-decimal coverage/release,
leave an unrelated exchange unselected, commit with a lost response, reload and
retry the same UUID, verify no duplicate cash/budget movements, and reverse the
whole operation. Screenshots are under `test-results/card-payment-*/`.

The mobile harness renders the shared production form with the native Bearer
transport; it is not a physical Android device test. No APK is installed.
The existing colors, typography, form controls and page geometry are preserved.
No new design system or third-party assets are introduced.
