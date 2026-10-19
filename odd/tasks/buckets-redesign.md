# Shared Desktop and Mobile Frontend Redesign

Implement the accepted shared frontend redesign for desktop and mobile while preserving every current user-facing capability. This document tracks the substantial implementation before any source changes; no implementation, branch, or commit is authorized by this tracking step alone.

## Objective and problem

The current dashboard and native shell do not provide a complete, consistent route through the product. The redesign must share presentation and user workflows across web and native clients without replacing real financial behavior with mock screens or weakening server-authoritative accounting.

**Why:** The user explicitly authorized implementation of the accepted desktop/mobile proposal, with all implementation work delegated to Luna subagents. The parent completed a read-only map and identified integration and readiness gates that must be resolved before source implementation.

## Approved proposal

- Visual/reference proposal: `/Users/nacho/.codex/visualizations/2026/10/19/01a1542a-9d88-7b83-891b-d70054812f71/buckets-redesign-complete.html`
- Feature identity: `buckets-redesign`
- Local integration branch: `codex/shared-frontend-redesign` (to be created from the verified baseline; no remote counterpart or PR is authorized)
- Repository baseline at tracking-document creation: `5d658ac2e3e3ebfe79128133bfe22cd7433ec42d` (`main`, clean before this document)

## Authorized scope and constraints

### In scope

- Shared responsive presentation and navigation for all current product domains: Summary, Accounts, Buckets, Register, and More; desktop navigation groups; and header notices.
- An at-a-glance summary with eight modules: money, worth, distribution, health, cards, activity, accounts, and recoveries. Support three presets, draft/save/order/hide, and cross-device persistence/cache behavior.
- Five manual-entry flows using a real canonical movement command and existing validated backend services, with authentication, idempotency, and current business rules preserved.
- Native mounting of the real forms, options/refresh, outbox/error/pending states, and real navigation destinations, while retaining all existing web functionality.
- Functional, visual, and regression verification across desktop and mobile viewports and actual available native/API/outbox checks.

### Required capability parity

Retain reachable behavior for account types/opening/adjust/reconcile/archive; funding, withdrawal, targets, FX, reservations, and payments; history filters/flags/CSV/delete guard/correction; contacts and current-account/recoveries; recurring movements; installments; reports; rules; native inbox; and Google OAuth authentication.

### Out of scope / prohibited shortcuts

- Do not invent imports, bank sync, profile editing, or generic bucket transfer (API-only today).
- Do not introduce fake pages or placeholder detail destinations. Android account and bucket detail links currently resolve to lists; preserve honest navigation until a real adapter/detail integration is established.
- Do not invent card-firm DTOs, financial math, or duplicate accounting logic. Financial semantics remain server-authoritative.
- No remote staging/production work, ambient credentials, GitHub API, push, PR creation, or merge is authorized.
- Do not run integration tests against review, staging, or production data. Confirm or provision an isolated local test database before running integration tests; necessary safe local test setup is authorized.
- Every implementation delegation must be to a Luna subagent. The parent owns unresolved product/readiness decisions and must not let a worker assume them.

## Readiness gates before first source write

1. **Resolved — TDD is ON by explicit user instruction in the current turn.** Source: explicit user instruction. Use `npm run test:run -- <focusedpaths>` for focused Vitest runs and `npm run test:e2e` for Playwright. Require observed RED → GREEN → REFACTOR for each behavior work unit. No RED evidence has been observed yet.
2. **Documentation evidence recorded.** The installed `node_modules/next/dist/docs/` directory is absent. The exact-version official Link guide was retrieved: [Next.js v15.5.19 Link](https://raw.githubusercontent.com/vercel/next.js/v15.5.19/docs/01-app/03-api-reference/02-components/link.mdx). Official Context7 docs for composition, layout, `useRouter`, and loading were read at v15.1.11 as an explicitly disclosed major-version fallback, not as exact-patch evidence. Before an affected write, each worker must read the retrieved Link guide and fallback context, preserve established APIs, and verify any new patch-sensitive API against v15.5.19 official docs. Composition/layout/redirect exact-version paths had cache misses while DNS was blocked; this does not establish that those guides are absent. No blanket Next.js documentation gate or new user question is implied.
3. RDD is enabled by default at the global level. The native candidate assessment was unassessable because `.git` review-index access returned `EPerm`; this does not veto source implementation. Re-attempt the required native assessment/preflight for the actual work-unit review candidate and follow its consent/authority transitions. Do not assess or start a review before a candidate commit exists, infer low risk from the failed assessment, or fabricate review authority.
4. The forecast exceeds ~400 authored lines, so `ask-on-risk` required a chain strategy before crossing the threshold. **Resolved — the user selected `feature-branch-chain` in the current turn**, local-only until complete.
5. Before implementation, create `codex/shared-frontend-redesign` from verified baseline `5d658ac2e3e3ebfe79128133bfe22cd7433ec42d`; commit the task document as a planning work unit. This is local-only.

## Delivery and verification policy

- Delivery strategy: `ask-on-risk`. Chain strategy: `feature-branch-chain`, explicitly selected by the user in the current turn. Keep the integration branch and slice branches local until complete. No push, PR, or merge to `main` is authorized.
- Integration branch: `codex/shared-frontend-redesign`, rooted at baseline `5d658ac2e3e3ebfe79128133bfe22cd7433ec42d`. It accumulates completed local work-unit commits. Slice branch names are local boundary pointers created after their commits; do not switch/reset the shared working tree while delegated writers are active.
- Planned local slice chain (estimates are provisional authored additions plus deletions; each slice should stay near or below 400 changed lines, and exact ranges will be recorded from commits):
  1. `codex/shared-frontend-redesign-s1-shell-foundation` — T1 visual foundation; base: integration branch; estimated 200–350 lines.
  2. `codex/shared-frontend-redesign-s2-navigation` — T1 responsive navigation/routes; base: slice 1; estimated 200–350 lines.
  3. `codex/shared-frontend-redesign-s3-summary` — T2 modules and presets; base: slice 2; estimated 200–350 lines.
  4. `codex/shared-frontend-redesign-s4-movement-transport` — T3 canonical command/transport; base: slice 3; estimated 250–400 lines.
  5. `codex/shared-frontend-redesign-s5-manual-forms` — T3 five forms; base: slice 4; estimated 300–400 lines; split further only if observed authored range requires it.
  6. `codex/shared-frontend-redesign-s6-native-parity` — T4 native mounts/destinations and T5 parity verification; base: slice 5; estimated 250–400 lines; split further only if a cohesive bounded slice requires it.
- This is a local implementation/review chain plan only; it does not create PRs or authorize remote operations. Slice refs are commit-boundary pointers on the integration branch, with each slice depending on its immediate predecessor. Record exact commits, base/end identities, and actual line counts as work lands. If a cohesive unit cannot fit after one honest slicing pass, preserve it and report the overage rather than shrinking code/tests/docs.
- Planning work unit `a10c0af9c05bbf71297dad1ac9d7a63dd00d2d46`: `docs(odd): track shared frontend redesign chain`; 100 authored additions, task document only. `git diff --cached --check` passed. Runtime harness: N/A (planning-document-only change). Rollback boundary: revert this commit to remove only the redesign tracking document; no application behavior is affected.
- RDD assessment of `5d658ac2e3e3ebfe79128133bfe22cd7433ec42d..a10c0af9c05bbf71297dad1ac9d7a63dd00d2d46` with committed-only selectors completed after permitted local `.git` access: `risk=passive`, `review_due=false`, `review_due_reason=passive`, `changed_paths=1`, `changed_lines=100`. The initial unprivileged attempt returned `.git` review-index `EPerm`; the authorized escalated assessment succeeded. No review/consent ceremony was indicated. This passive outcome advances the reviewed boundary to commit `a10c0af9c05bbf71297dad1ac9d7a63dd00d2d46`.
- Local integration branch `codex/shared-frontend-redesign` now exists at the verified baseline plus planning commit. No local slice pointer branches have been created yet; create each after its corresponding bounded work-unit commit. No remote branch, PR, push, or merge.
- Next.js documentation evidence: exact v15.5.19 Link guide retrieved; official v15.1.11 composition/layout/`useRouter`/loading context read as disclosed fallback. Future writers read the retrieved material and verify new patch-sensitive APIs against official v15.5.19 documentation before the affected write.
- Effective TDD mode: ON, source explicit user instruction in the current turn. Required sequence for every behavior work unit: observe RED, implement to GREEN, then REFACTOR and re-run checks. No RED has been observed yet.
- Known forecast: approximately 1,450–2,400 authored additions plus deletions across tasks 1–4, before unresolved detail integration and test adjustments. This is a forecast, not a cap. Count actual authored additions plus deletions from work-unit commits; exclude generated files. Do not code-golf, minify, omit tests, or split artificially to fit a budget.
- Aim for coherent work units with tests and docs alongside behavior. Each completed task requires at least one Conventional Commit on the feature branch, exact commit identity, focused test command/result, runtime-harness command/result or justified `N/A`, and rollback boundary in this document. Never add AI attribution or `Co-Authored-By`.
- The first RDD review boundary is the branch point. Record assessed tier and disposition for each work-unit commit when available. The prior unassessable status is not a blanket source-write veto; for the actual candidate, unavailable assessment remains due and must follow native preflight, not be treated as low risk.
- Run functional checks per task and full applicable regression checks at closure. Record failed, skipped, unavailable, or pending checks honestly. No actual-device claim without observed device verification.

## Task checklist

| ID | Task and implementation route | Acceptance and checks | Estimate / status |
|---|---|---|---|
| T1 | **Shared visual foundation and real responsive navigation.** Delegated direct, Luna writer; trigger: multiple non-trivial files. | Shared visual foundation and navigation make Summary, Accounts, Buckets, Register, and More genuinely reachable on desktop/mobile; desktop groups and header notices remain available; neutral Spanish UI matches current product language; no fake pages. Add focused component/navigation tests and relevant docs. | 400–650 authored lines; pending readiness gates. |
| T2 | **Summary modules, presets, and personalization.** Delegated direct, Luna writer; trigger: multiple non-trivial files. | Implement eight modules (money, worth, distribution, health, cards, activity, accounts, recoveries); three presets; draft/save/order/hide and cross-device cache/persistence. Preserve mandatory integrity/reconciliation and nominal currencies; group distribution by currency. No invented DTOs or financial calculations. Add focused tests/docs. | 200–350 authored lines; pending readiness gates. |
| T3 | **Shared manual-entry transport and five real forms.** Delegated direct, Luna writer; trigger: multiple non-trivial files and broad API/service coupling. | Establish a real canonical movement command through validated feature handlers and existing backend services; preserve auth, idempotency, and business rules without duplicate accounting. Extract Next/tRPC coupling from the large `MovimientosPage`. Cover decimal strings, local-noon dates, and five existing form flows, including shared/free reference, contact paid, matched FX, and firm-backed cards. Add focused tests/docs. | 600–950 authored lines; pending readiness gates. |
| T4 | **Native forms, outbox states, and actual destinations.** Delegated direct, Luna writer; trigger: multiple non-trivial files. | Mount actual shared forms and options/refresh in native app; integrate pending/error/outbox states and real navigation destinations while preserving existing web functions. Investigate adapter reuse; avoid accounting rewrites. Account/bucket detail currently collapses to lists; do not fake detail screens. Estimate the real detail adapter scope before implementing it. | 250–450 authored lines plus unresolved detail-adapter estimate; pending readiness gates. |
| T5 | **Parity and release regression verification.** Route is deferred until implementation surface is known; use fresh Luna test/review workers only as applicable. | Verify capability parity, functional regressions, and visual behavior at desktop 1440px and mobile 390px/320px; run actual native build/API/outbox checks where available. Report environment/device limitations honestly. Include necessary test/docs adjustments and final regression evidence; no claim of real-device coverage without a device. | Estimate pending implementation and check availability; pending. |

## Progress and evidence

- [x] P0 — Read-only exploration, feature boundary, and initial forecast completed by Luna exploration, parent-orchestrated; baseline verified as clean `main` at `5d658ac2e3e3ebfe79128133bfe22cd7433ec42d` before this tracking document.
- [x] P1 — Create this recovery document before source implementation.
- [x] P2a — Resolve effective TDD mode: ON by explicit user instruction; record runner and RED → GREEN → REFACTOR requirement. No RED evidence yet.
- [x] P2b — Record Next.js documentation evidence and fallback with version limits; resolve any newly introduced patch-sensitive API against official v15.5.19 docs at its affected write.
- [x] P2c — User selected `feature-branch-chain` for local-only delivery.
- [x] P2d — Created local integration branch from verified baseline and committed the planning work unit; recorded commit, checks, rollback, and passive RDD assessment outcome.
- [ ] P3 — Execute T1–T5 task by task with Luna-only implementation delegation, required checks, and work-unit commit evidence.
- [ ] P4 — Reconcile task document and Engram mirror; close with final functional evidence and next step.

## Next step

TDD is ON by explicit user instruction, but no RED has been observed yet. Next.js documentation evidence is recorded: use the retrieved v15.5.19 Link guide and disclosed v15.1.11 fallback, and verify any newly introduced patch-sensitive API against official v15.5.19 docs before that affected write. The user selected a local-only `feature-branch-chain`; the next action is create `codex/shared-frontend-redesign` from the verified baseline and commit this planning document only. After that, delegated Luna workers may implement against the shared integration branch with TDD. Native RDD assessment/preflight belongs to the actual candidate review, not a blanket source-write gate. No push, PR, or merge to `main`.

## Relevant files

- `odd/tasks/buckets-redesign.md` — authoritative repository recovery document and task checklist.
- `src/features/dashboard` — existing dashboard surface to map during implementation.
- `src/features/movements` — current movement feature and manual-entry behavior.
- `src/mobile-shell` — existing native navigation and shell.
- `src/server/features` — feature API handlers; current movement-create registration is missing.
- `src/server/trpc/routers/movement.ts` — existing movement backend boundary to inspect before transport changes.
