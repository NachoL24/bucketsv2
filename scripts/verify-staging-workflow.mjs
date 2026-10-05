import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const workflow = readFileSync(
  new URL("../.github/workflows/deploy-staging.yml", import.meta.url),
  "utf8",
);
const compose = readFileSync(
  new URL("../docker-compose.staging.yml", import.meta.url),
  "utf8",
);
const dockerfile = readFileSync(
  new URL("../Dockerfile", import.meta.url),
  "utf8",
);

assert.match(
  workflow,
  /--network athlium_default/,
  "staging migrations must use the shared PostgreSQL network",
);
assert.match(
  compose,
  /name: athlium_default/,
  "staging app must join the same external PostgreSQL network",
);
assert.match(
  dockerfile,
  /--mount=type=cache,id=buckets-next-build-cache,target=\/app\/\.next\/cache/,
  "Next build cache must persist in the local BuildKit builder",
);

assert.match(
  workflow,
  /^\s{2}pull_request:\n\s{4}branches: \[staging\]\s*$/m,
  "staging validation must run on pull requests targeting staging",
);
assert.match(
  workflow,
  /runs-on: \[self-hosted, staging\]/,
  "staging image build must remain on the self-hosted runner",
);
assert.match(
  workflow,
  /measure-staging-deploy\.mjs db-migrations/,
  "staging migrations must emit bounded host metrics",
);
assert.match(
  workflow,
  /measure-staging-deploy\.mjs docker-build-and-restart/,
  "staging image build and restart must emit bounded host metrics",
);
assert.match(
  workflow,
  /^\s{2}validate:\s*$/m,
  "staging workflow must define a validation job",
);
assert.match(
  workflow,
  /^\s{2}deploy:\n(?:.|\n)*?^\s{4}if: github\.event_name != 'pull_request'\s*$/m,
  "staging deploy must not run for pull-request validation",
);
assert.match(
  workflow,
  /^\s{2}deploy:\n(?:.|\n)*?^\s{4}needs:\s*validate\s*$/m,
  "staging deploy must depend on successful validation",
);

for (const gate of [
  "npm ci",
  "npx prisma generate",
  "npx prisma migrate deploy",
  "npm run typecheck",
  "npm run lint",
  "npm run test:run",
  "npm run test:deploy-metrics",
  "npm run build",
  "npx playwright install --with-deps chromium",
  "OAUTH_BROWSER_TESTS=1 npm run test:run -- src/app/oauth/oauth-browser.test.tsx",
  "npm run test:e2e -- e2e/login.spec.ts",
]) {
  const line = gate === "npm run test:e2e -- e2e/login.spec.ts"
    ? new RegExp(`^\\s*run: ${gate}$`, "m")
    : null;
  assert.ok(
    line ? line.test(workflow) : workflow.includes(gate),
    `staging validation must run: ${gate}`,
  );
}

console.log("staging workflow quality gates are enforced before deploy");
