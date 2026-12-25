# Responsive Inicio
Locator: odd/tasks/responsive-inicio.md
Branch: feat/responsive-inicio from staging 9f8332c2bb8a9a1e162ae29c9561c16be127c553.
Goal: bring envelopes and activity into view without crowding the financial summary.
Authorization: local presentation and tests only. Preserve actual amounts, currency semantics, safeguards, warnings, disclosures, settings and routes. No remote operations, database changes, push, PR or merge.
References: desktop 46020760, portrait 71ba83ae, landscape 2cc1a4e4, mobile 6dd78e24/a26a52b6.
- [x] H1 — Implement the approved responsive home as one coherent view including its route-specific navigation, controls and regression tests. Use aligned columns on wide screens, bottom navigation at narrower widths, readable envelopes and three recent rows, accessible floating registration with clearance. No unrelated screen changes.
Route: delegated; 4+ files mapped by mapping, shared shell and dashboard require 2+ nontrivial files. Controls and layout share breakpoints and must ship together.
TDD: unconfigured (no current preference; earlier decisions scoped to other features). Ordinary checks, focused Vitest via npm run test:run -- src/features/dashboard/content.test.tsx src/features/shell/app-navigation.test.tsx; scoped ESLint, npm run typecheck, git diff --check and local synthetic responsive QA. Next 15.5.19 lacks dist/docs; avoid Next API changes.
Delivery: exception-ok, user authorized one local commit for 494 changed lines (forecast 350–500). RDD global on; pre-commit assessment medium, under_budget.
H1 implemented and verified, one local work unit. Scoped web shell and shared presentation only, no financial changes. Healthy notice moved below rows; warnings remain prominent. A dedicated FAB clearance prevents covering content.
Checks: 92 Vitest tests across 10 suites passed (pre-existing DashboardSettings act warnings), npm run typecheck passed after local Prisma regeneration, scoped ESLint passed except unconfigured ui-review/main.jsx (loaded by Vite), git diff --check passed. Local synthetic QA: 10/10 light/dark at 390x844, 834x1194, 1194x834, 1280x716, 1440x900; manual browser inspection incl 320px long and empty cases and disclosures. No production build, DB integration or authenticated E2E.
H1 commit: feat(dashboard): adapt Inicio to desktop, tablet and mobile (git log -1 --diff-filter=A -- odd/tasks/responsive-inicio.md). Next: post-commit assessment; no publication.

H1 shipped to feature branch only: a26fa12 (494 lines, medium under_budget). User reported that the fixed clearance clipped content.
- [x] H2 — Float registration over the full scroll surface and reserve space only at the scroll end. Preserve focus clearance, bottom navigation and calculations. Local demo only, no push.
Route: delegated writer (coupled CSS and browser assertion); ordinary checks per H1, node ui-review/summary-fidelity-qa.mjs in isolated preview and manual local scroll. Forecast 30 lines. Verified 12 Chromium size/theme cases, scoped ESLint, diff check and manual 839x634 demo scroll. H2 commit: fix(dashboard): let content scroll behind the floating action (git log -1 --grep="let content scroll").
