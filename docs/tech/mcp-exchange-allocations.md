# Existing currency exchanges: budget-only MCP allocation

1. Find the real exchange ID using `list_movements`. Choose by confirmed intent, not proximity of date or amount. Do not add another exchange.
2. Call `preview_exchange_allocation` with `exchangeId` and no selections to see available budget slices, exchange capacity and audit receipts. This requires `buckets:read`.
3. Preview explicit selections (`bucketFromId`, `bucketToId`, `amountFrom` in the source currency). Review the result with the user, including the before/after funds available to assign. The ratio comes from the original exchange, not today's reference rate.
4. Call `apply_exchange_allocation` with the exact reviewed selections, exchange ID, preview token and a stable UUID `clientMutationId`. This requires `buckets:write`. After a lost response retry the identical payload/key; after a stale preview refresh and review again.

This is the same budget-only service as “Confirmar solo asignaciones” on the web.
It records an auditable allocation today linked to the original exchange. It
does not backdate the allocation, change cash accounts, create an exchange,
pay a card, or rewrite a closed month.
