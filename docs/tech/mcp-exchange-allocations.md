# Existing currency exchanges: budget-only MCP allocation

1. Find the real exchange ID using `list_movements`. Choose by confirmed intent, not proximity of date or amount. Do not add another exchange.
2. Call `preview_exchange_allocation` with `exchangeId` and no selections to see available budget slices, exchange capacity and audit receipts. This requires `buckets:read`.
3. Optionally set `budgetMonth` to `YYYY-MM` in the user’s timezone (from the original exchange month to the current month). Preview explicit selections (`bucketFromId`, `bucketToId`, `amountFrom` in the source currency). Review the result with the user, including the before/after funds available to assign today and, when a month is specified, the affected bucket slices at that month’s close, at later closes with activity, and in the current month. The ratio comes from the original exchange, not today's reference rate.
4. Call `apply_exchange_allocation` with the exact reviewed month (if specified), selections, exchange ID, preview token and a stable UUID `clientMutationId`. This requires `buckets:write`. After a lost response retry the identical payload/key; after a stale preview refresh and review again.

This is the same budget-only service as “Confirmar solo asignaciones” on the web.
If you omit the month, the allocation is recorded today as before. An explicit prior month posts the budget-only movements at that local month’s close while keeping the original exchange and the confirmation timestamp unchanged. Any effect carries forward; the allocation does not consume a later month’s reservations to cover an earlier month. Payment reserve conversions remain current-month only. Reversals post in the current month and keep the original record visible.

The operation never changes cash accounts, creates another exchange, or pays a card.
