# Payment correction QA

Synthetic PostgreSQL only: `127.0.0.1:55439/buckets_test`. Never point this harness
at staging. Build/start Next on port 3139 with that DATABASE_URL and
DATABASE_DIRECT_URL, a synthetic AUTH_SECRET, NEXTAUTH_URL=http://127.0.0.1:3139
and AUTH_TRUST_HOST=true. Start Vite with this directory's vite.config.ts, then
run Playwright with this directory's playwright.config.ts and the same DB URL.
Do not run concurrently with Vitest, which resets the isolated database.

Verified web 1280×900 and shared native recent-movements view 390×844 against
the real local API. Both pass cancellation without writes, required reason,
balance preview, lost response after commit, double-click/retry using one UUID,
one correction, unchanged recovery/contact ledger/receipt and no extra income.
Screenshots: test-results/payment-correction-*/{web,native}-{preview,result}.png.
No physical device or APK was tested. Backend tests additionally verify existing
card debt, partial and open recovery, foreign funding provenance, stale previews,
ownership, simultaneous requests, later collection/reversal and spent reserves.

No schema migration or historical backfill is needed. Correction changes the
original expense's account legs and links a zero-cash audit movement to it.
Original category consumption and funded slices stay unchanged. Existing cash
receipts fund only the remaining card coverage gap through separately audited
bucket movements; netting and open recoveries do not create cash coverage.
Receipt reversal releases these later reserves atomically. There is no automatic
payment-correction undo; deleting its audit, funding or original expense is blocked.

Rollback boundary: the payment-correction UI can be removed independently. Once
a real correction is applied, retain the backend audit protection and receipt
reversal support; reverting those would lose the interpretation of its funding.
