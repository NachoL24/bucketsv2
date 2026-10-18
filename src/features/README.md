# Frontend feature boundaries

Routes in `app/` compose feature entry points. Compatibility exports in `components/`
keep existing routes and callers stable while extraction happens incrementally.

- `movements/page`: manual entry, offline submission and rule review orchestration.
- `movements/history`: filtered read model and CSV export on web and local Android.
- `recoveries/panel`: recovery queries, request identity across retries, mutations and cache invalidation.
- `recurring/panel`: active rules and pending reminders; queries run when the panel is mounted.
- `notifications/use-inbox`: native inbox loading and status persistence; web and native adapters inject canonical movement submission into the same review view. Native offline review keeps the candidate actionable until online confirmation.
- `buckets/funding-form`: currency/rate input and payload construction, independently testable without router or ledger fixtures.
- `dashboard/content`: shared presentation; critical warnings remain outside configurable modules.
- `dashboard/settings`: scoped preferences, presets and offline preference cache.
- `installments`, `rules`, `contacts`, `reports`: domain screens shared with the local shell.

`shared/client` is transport only. Domain operations are registered separately in
`server/features/*-handlers`; ownership and all accounting stay in backend services.
There is no generic financial form, duplicated ledger calculation or frontend balance mutation.

`financial-features.spec.ts` exercises authenticated projections, rule previews,
contact balances, report drilldowns, CSV and dashboard persistence against `buckets_test`.
Vitest uses the same automatic JSX runtime as Next/Vite so extracted forms are tested
with their real UI primitives.
