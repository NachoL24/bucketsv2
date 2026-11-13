# Reviewed card payments with multi-currency reserves

A payment records money already sent to the card issuer. It never orders a bank
transaction. Account liquidity, card debt, firm payment reserves, foreign
reserves and estimated coverage are separate values in the preview.

## Accounting and atomicity

`card-payment.ts` runs preview/apply/reversal under the per-user budget lock.
Account and bucket rows are also locked against older archive paths. Apply checks
a hash of the reviewed request and relevant balances, quote and FX capacity.
Any change requires a new review. Cancellation and preview do not write.

For payment amount `P`, original firm `F`, free payment-currency funds `A`,
explicit FX allocation received `X` and remaining card debt `D'`:

- Optional free funding is `C = min(max(P - F - X, 0), max(A - X, 0))`.
- New firm is `F' = F + X + C - P`, including negative values.
- New bank balance and card debt each decrease by `P`.
- Payment itself is a settled budget effect. Its negative firm offsets its cash
  outflow in the derived Para asignar calculation; free funds decrease only by
  explicit coverage/FX allocation. Never clamp the negative firm to zero.
- Foreign reserves must back `max(D', 0) - F'`, when positive. This includes a
  firm deficit even when card debt is zero or negative after a refund/overpayment.
- Reuse `paymentReserveCoverage`: round required foreign coverage upward to four
  decimals and maximum release downward. Keep the requested extra nominal margin.
  Without a reference quote, retain foreign reserves while a coverage gap exists.
- A negative account balance is warned about, but does not block recording a real
  payment. No income or transfers from other categories are invented.

A synthetic reproduction of the reported amounts pays ARS 1,236,891.35 from
ARS 692,412.936 firm, adds ARS 544,478.414 from positive free funds and releases
USD 329.8638 once no debt/firm deficit needs that reserve. A separate USD 250
exchange for another purpose remains unselected and unchanged.

The form initially enables free-fund coverage and excess release, with zero extra
foreign margin. The exchange selection starts empty. Every effect is shown in the
preview and requires explicit confirmation; these defaults never write on their own.

## Already-recorded exchanges

The picker lists eligible exchanges and their unused allocation capacity. It
never selects one. An explicit source amount uses `allocateExchange`, its net
received amount, rounding and cap. Budget-only `bucket_exchange` children remain
attached to the original exchange; no new cash exchange is created. The payment
links the allocation receipt with an immutable zero-effect audit child. Capacity
is calculated by the same helper used by the existing FX previews, including
legacy marked exchanges and reversed allocations.

## Retry and reversal

The payment's unique `(userId, clientMutationId)` stores a payload signature,
complete result and child/FX receipt IDs in `notes`. Identical retries recover
that receipt before checking mutable balances; different payloads conflict.
All payment, coverage, release, link and receipt writes commit together.
A stale preview with a different key cannot repeat the operation.

The shared UI retains the exact uncertain request in session storage scoped by
user. Remount restores it; pressing “Recuperar resultado del pago” explicitly
replays it. Persistence is best-effort: if storage is unavailable, recovery remains
in memory until unmount. It does not persist a cached preview or queue this
compound operation offline. Double clicks share an in-flight guard.

Reversal compensates the cash/debt/firm legs and every child in one transaction,
then reverses the linked FX allocation. Signed `credit_payment` reversal legs
reuse the existing reducers and preserve cash/debt direction. It retains the
original audit and is idempotent by original payment ID. It refuses if doing so
would consume funds already used elsewhere, allowing restoration of an original
negative balance without worsening it. An FX receipt owned by a payment cannot
be reversed independently. Deleting the payment or its children is blocked.
The legacy foreign-release guard also requires firm to cover nonnegative debt;
a card credit cannot justify discarding the backing of negative firm. Card archival
is serialized with payments and requires zero debt and zero reserves, so neither
a deficit nor its foreign backing can disappear from the active overview.

Existing bare `credit_payment` creation remains supported for notifications and
old clients. It records the actual payment and preserves a negative firm deficit;
it performs no automatic coverage or release. A reused payment key with different
accounts, amount, date or description conflicts. Interactive web/native entry
uses the reviewed service. No migration or historical data rewrite is required.

## Interfaces

- Feature API: `cardPaymentPreview`, `cardPaymentApply`, `cardPaymentExchanges`,
  `cardPaymentReverse`.
- tRPC: the same procedures under `movement`.
- MCP: `preview_card_payment`, `register_card_payment`,
  `list_card_payment_exchanges`, `reverse_card_payment`. Preview/list need read
  scope; registration/reversal need write scope. Present warnings and explicit
  exchange choices before registration.
- Shared UI: `features/movements/card-payment.tsx`, used by web and the native
  shell. Reversal is also available from movement history/recent payments.

## Validation

Integration tests use only isolated `buckets_test`, with synthetic users. They
cover partial/unfunded payments, negative free funds, no FX, USD payment, card
credit, conservative rounding, margins, stale balances/capacity, duplicate keys,
concurrency, rollback after a late write failure, ownership, independent FX undo
protection and reversal after reuse of released funds. UI tests cover explicit
warnings, cancellation, lost responses, remount/user scope and stale previews.

The real-browser harness and exact commands are in
`ui-review/card-payment/README.md`. Physical Android devices, APK installation,
live bank transactions and production data are outside this validation.
