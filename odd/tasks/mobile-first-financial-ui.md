# Mobile-First Financial UI

Implement the approved mobile-first financial interface as a shared responsive web/native experience, preserving existing product behavior and authoritative financial semantics. The approved prototype is a visual reference, not a production contract or source of business logic.

## Current status

| Item | State |
|---|---|
| Project / feature | `bucketsv2` / `mobile-first-financial-ui` |
| Approved prototype | `/Users/nacho/.codex/visualizations/2026/10/19/01a1542a-9d88-7b83-891b-d70054812f71/buckets-mobile-future.html` |
| Authorization | Parent-confirmed user authorization to implement the approved prototype; Luna-only implementation, TDD, local-only, no push/PR/merge. |
| Feature branch | `codex/mobile-first-financial-ui`, created from `578a4529e40b34e71967c9e7098b74cc3bd21bd5` (`codex/shared-frontend-redesign`). |
| Prior feature | `odd/tasks/buckets-redesign.md` remains separate and unchanged; its implementation is complete. |
| Existing local change | Preserve the unrelated whitespace-only edit to `src/server/features/options-handlers.ts`; do not stage or revert it. |
| Previous RDD boundary | `ededebec6580a17a5c90bdd7089b9da65b35ea85` after the acknowledged M1+M3 native review. M2's prior acknowledged candidate began at `f2fe88e694e224290903bf92232808988db62703`; its 9-path/448-line projection included prior-feature shell/doc deltas retained in that boundary range, not only the six M2 commit paths. |
| Effective TDD | ON, explicitly selected by the user for this implementation. Vitest: `npm run test:run -- <focusedpaths>`; Playwright: `npm run test:e2e`. |
| RDD | Global mode ON. Parent confirmed the user's blanket authorization for remaining native reviews applies to this frontend work; native reviewer is `gpt-6.1-sol` only. Refresh assessment/STATUS and follow exact provider-issued transitions for each immutable candidate. |
| Delivery | `ask-on-risk`; cached chain strategy `feature-branch-chain`, local only. No PRs, pushes, or merges. |
| Forecast | Approximately 2,500–4,000 authored changed lines, excluding generated output; estimate is advisory and will be updated from work-unit diffs. |
| Source implementation | M1–M3 are committed and natively acknowledged. M4, M5a, and M5b are frozen/green but uncommitted. M6 final verification remains pending. Keep every other worker-owned path unstaged unless individually frozen. |

## Objective and constraints

Build mobile-first, responsive shared UI using the approved graphite concept: prioritize inclusive total wealth, keep primary registration clear without duplicate/overlapping CTAs, and adapt the same shared components for desktop. Preserve real current feature entrypoints and operations; do not replace them with mock capability lists or prototype-only behavior.

Financial semantics stay server-authoritative. The wealth view must include active non-card account balances, subtract card debt once, include receivable/payable positions without double counting contact-ledger recoveries, and never treat buckets as additional assets. Show ARS/USD equivalents only when a valid reference FX quote exists; a missing quote is unavailable, not zero. Prototype fixtures, arithmetic, and simplified forms are not production logic.

Retain all current account, bucket, manual movement, contacts/current-account, recovery, recurring, rules, reports, installment, history, reconciliation, offline-sync, and authentication behaviors. Reuse canonical services/commands; no duplicate ledger/accounting implementation, fake routes, bank imports/sync, unsupported native OAuth bridge, or unverified device-parity claims. Keep the existing web authentication path and all unrelated code/user changes intact.

## Approved work plan

All implementation and tests are delegated to Luna workers. Parent/controller owns only task tracking, Git administration, and native review. Route evidence: broad mapping spans four or more files, so the read-only mapper completed before this plan; every implementation task touches multiple non-trivial files and is delegated. TDD evidence is recorded per unit; never infer RED or REFACTOR when not observed.

| ID | Task | Dependencies | Route / estimated authored lines | Status |
|---|---|---|---:|---|
| M1 | Add canonical inclusive-wealth projection, typed response/adapter, and regression tests. Cover account balances, card debt, contact-ledger lineage and legacy recoveries, FX equivalents/missing quote, and offline adapter use; preserve deduplication and server authority. | — | Delegated Luna writer (4+ file mapping); 350–600 | **Committed and acknowledged:** `35038e537c60190b32cc67baf84d62c20fce9b22` (`feat(overview): project inclusive personal wealth`). `balances.test.ts` + `dashboard-overview-adapter.test.ts`: RED 6 failed/48 passed → GREEN 54/54; `overview.test.ts`: RED 1 failed/12 passed → GREEN 13/13 against isolated localhost:5432 DB. Reran non-DB focused suite 54/54; combined-tree typecheck, scoped ESLint, diff check passed. Native assessment alone was 9 paths/322 lines, medium `under_budget`; M1 was later included in M1+M3's acknowledged 15-path/999-line candidate. |
| M2 | Establish shared graphite design tokens/shell and mobile-first navigation; retain desktop groups and notices, remove duplicate/overlapping Register affordances while preserving all quick actions/routes. | — | Delegated Luna writer (multi-file UI behavior); 350–600 | **Committed and acknowledged:** `1534516b83dbb73b4757a05e257fff1b9b0dfee0` (`feat(ui): establish graphite mobile-first shell`). Layout RED 1 failed/2 passed (global QuickAdd mount), nav RED 1 failed/4 passed (Register label); GREEN combined suite 2 files/8 tests. After GREEN, consolidated duplicated CSS token declarations and reran 8/8; scoped ESLint on TS/TSX and `git diff --check` pass; combined-tree typecheck passed. Native review acknowledged lineage `review-802e2b16659c5f1c`, target `sha256:a42b2696fb62c2cae7a6ac054bb73456bc26f33254e933a3d67eae01290bca27`, result `sha256:18170ad86c48eb1ae41025eb74f5554f188eb0655111ad65bd2aa8705d5d53fa`; reliability lens, no findings. |
| M3 | Recompose shared Summary around inclusive wealth and the existing eight modules; retain all three presets, customization/save/order/hide/cache behavior, and add compact integrity cues. | M1, M2 | Delegated Luna writer (multi-file shared UI); 350–650 | **Committed and acknowledged:** `ededebec6580a17a5c90bdd7089b9da65b35ea85` (`feat(dashboard): prioritize inclusive wealth summary`). RED on wealth hero, duplicate Register, and settings-sheet behaviors → 19 focused tests green; reran focused trio 19/19, scoped ESLint and diff check passed. Combined native M1+M3 candidate was 15 paths/999 lines, medium; reliability lens reported no findings (result `sha256:808777a55a6f1b15085034a1324db06166017db05cdc358ea8fee4fb2d7a6e55`); acknowledged lineage `review-47380700caecb2e9`, target `sha256:4a8a31d3ca5203384bcca7311b05342e95c0f79201fe33acd8aeda6000b5c133`. |
| M4 | Recompose the shared Register for mobile-first use across all five canonical movement flows; preserve real validated forms, rules, transport, and user-scoped offline outbox/sync. | M2 | Delegated Luna writer (multi-file form/transport integration); 350–650 | Frozen/green; chooser RED 14 failures → GREEN 29; liability-vs-receivable regression RED 1 failure/20 passing → final movement tests 30/30; typecheck, scoped ESLint, diff check passed. Commit/RDD pending. |
| M5a | Add the native `userFxRateSet` handler/registry/route adapter and wire the shared reference-rate editor through the existing authenticated operation; no user-ID UI or new ledger logic. | M1, M2 | Delegated Luna writer; included in M5 estimate | Frozen/green; handler RED 6/6 missing-operation failures and native overview RED 2/9 missing-callback failures; final focused suite 3 files/21 tests green, including callback-rejection regression. Typecheck, scoped ESLint, diff check passed. Commit/RDD pending. |
| M5b | Align contextual Accounts and Buckets workspaces with the shared visual system and real web/native entrypoints; preserve all existing account/bucket operations and truthful unsupported-detail states. | M2 | Delegated Luna writer (multi-file workspace integration); included in M5 estimate | Frozen/green; contextual action disclosure RED for missing actions → focused two-file suite 29 tests green; typecheck, scoped ESLint, diff check passed. Commit/RDD pending. |
| M6 | Run final functional/parity regression, desktop/mobile visual QA, responsive viewport checks, native build/API/outbox checks where infrastructure permits; document skips and limitations. | M1–M5b | Delegated Luna verification workers as needed; 300–800 | Preliminary visual QA at 320/390/1440 reported no overflow, one Register affordance, wealth hero, settings sheet, eight module toggles/reorder, reconciliation cue, and five movement flows with card review/back behavior; final QA remains pending. The preferences/offline banner mismatch was traced to browsing `127.0.0.1` while `NEXTAUTH_URL` uses `localhost`; recheck via `http://localhost:3000`, without changing auth/security config. |

## Acceptance and verification

- Inclusive wealth is correct by currency, receivables/payables are not double counted, card debt is counted once, buckets are excluded as separate assets, and missing reference FX is visibly unavailable rather than zero.
- Summary, Register, Accounts, and Buckets retain all existing behaviors and remain reachable on web and supported native routes; no placeholder pages or duplicate Register CTA.
- Financial writes continue through authenticated canonical commands/services; offline mutations remain owner-scoped, idempotent, and expose pending/error state honestly.
- For each behavior change, observe RED → GREEN → REFACTOR with focused Vitest tests. Run relevant API/integration tests only against the isolated local test DB at `localhost:5432` after verifying readiness; never use review/staging/production data or reset an uncoordinated DB.
- Verify responsive layouts at 320, 390, and desktop widths; run applicable full suite, typecheck, lint, web/mobile builds, diff checks, and available runtime/device checks. Report unavailable device infrastructure without claiming device E2E.
- Every task closes with a Conventional Commit work unit including behavior/tests and its evidence. Assess each immutable commit against the last reviewed boundary; document passive/under-budget/due outcomes and exact native receipts. Do not push, create PRs, or merge.
- Keep this full document mirrored under Engram topic `odd/mobile-first-financial-ui/tasks`, with repository-relative locator `odd/tasks/mobile-first-financial-ui.md`; read back both copies after every update.

## Next step

Commit and assess frozen M4 using only its exact paths plus this task document; exclude all other worker-owned dirty paths. The acknowledged M1+M3 range advances the RDD boundary to `ededebec6580a17a5c90bdd7089b9da65b35ea85`. Continue M5a/M5b after their dependencies and work-unit boundaries are verified; final QA remains pending. The M5a/b decomposition is an implementation-boundary clarification, not a business-scope expansion.
