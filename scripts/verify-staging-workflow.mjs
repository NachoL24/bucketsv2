import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const workflow = readFileSync(
  new URL("../.github/workflows/deploy-staging.yml", import.meta.url),
  "utf8",
);
assert.ok(!existsSync(new URL("../.github/workflows/validate-registry-canary.yml", import.meta.url)));
assert.ok(!existsSync(new URL("../.github/workflows/validate-feature-pr.yml", import.meta.url)));
for (const file of ["build-capacitor-android.yml", "build-mobile-apk.yml"]) {
  const mobile = readFileSync(new URL("../.github/workflows/" + file, import.meta.url), "utf8");
  assert.match(mobile, /^  workflow_dispatch:/m);
  assert.doesNotMatch(mobile, /^  (?:pull_request|push):/m);
}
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
  "the existing staging deployment must remain on the self-hosted runner",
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

function extractJob(name) {
  const lines = workflow.split("\n");
  const start = lines.findIndex((line) => line === "  " + name + ":");
  assert.notEqual(start, -1, "workflow must define the " + name + " job");
  const end = lines.findIndex(
    (line, index) => index > start && /^  [A-Za-z0-9_-]+:/.test(line),
  );
  return lines.slice(start, end === -1 ? lines.length : end).join("\n");
}

const canaryGuard = "if: github.event_name == 'workflow_dispatch' && inputs.registry_canary && github.ref == 'refs/heads/staging' && github.repository_id == '1262412117' && github.event.repository.private";
const publishJob = extractJob("publish-canary");
const pullJob = extractJob("pull-canary");
assert.ok(pullJob.includes(canaryGuard));
assert.match(publishJob, /github.event_name == 'workflow_dispatch'/);
assert.ok(publishJob.includes("&& inputs.registry_canary"));
assert.match(publishJob, /github.ref == 'refs\/heads\/staging'\s+&& github.repository_id == '1262412117' && github.event.repository.private/);
assert.match(publishJob, /runs-on: \[self-hosted, staging\][\s\S]*packages: write/);
assert.match(pullJob, /needs: publish-canary[\s\S]*runs-on: \[self-hosted, staging\][\s\S]*packages: read/);
assert.doesNotMatch(pullJob, /staging\.env|athlium_default|docker compose|packages: write/);
assert.match(workflow, /registry_canary:[\s\S]*?type: boolean\n\s+default: false/);
const deployJob = extractJob("deploy");
assert.match(deployJob, /github.event_name != 'pull_request' && github.ref == 'refs\/heads\/staging'/);
assert.match(deployJob, /!inputs.registry_canary && !inputs.registry_deploy/);
for (const job of [deployJob, publishJob]) {
  assert.ok(job.includes("needs: [pr-proof, validate]"));
  assert.ok(job.includes("(needs.validate.result == 'success' ||"));
  assert.ok(job.includes("(needs.validate.result == 'skipped' && needs.pr-proof.result == 'success' && needs.pr-proof.outputs.reusable == 'true')"));
}
const validationJob = extractJob("validate");
assert.doesNotMatch(validationJob, /build:mobile-shell|financial-features\.spec\.ts|ui-review\/card-payment/);
assert.ok(validationJob.includes("github.event.pull_request.head.repo.id == github.event.repository.id"));
assert.ok(validationJob.includes("needs.pr-proof.outputs.reusable != 'true'"));
assert.ok(validationJob.includes("runs-on: [self-hosted, staging]"));
assert.ok(validationJob.includes("bash scripts/publish-validated-staging-image.sh"));
assert.ok(validationJob.indexOf("id: candidate") < validationJob.indexOf("id: tested-tree"));
assert.ok(validationJob.includes('staging-image-${{ github.run_attempt }}-${{ steps.candidate.outputs.tree }}-${{ steps.candidate.outputs.digest }}'));
assert.ok(validationJob.includes("bash scripts/validate-staging-on-host.sh"));
assert.doesNotMatch(workflow, /runs-on: ubuntu/);
assert.ok(validationJob.indexOf("id: tested-tree") > validationJob.indexOf("Run the suite with disposable PostgreSQL"));
assert.ok(validationJob.includes('staging-tested-${{ github.run_attempt }}-${{ steps.tested-tree.outputs.tree }}'));

const imageDeployJob = extractJob("deploy-registry");
const imageDeployGuard = canaryGuard.replace("&& inputs.registry_canary", "&& inputs.registry_deploy && !inputs.registry_canary");
assert.ok(imageDeployJob.includes(imageDeployGuard), "only a private manual staging run may replace staging from GHCR");
assert.match(workflow, /registry_deploy:[\s\S]*?type: boolean\n\s+default: false/);
assert.match(imageDeployJob, /needs: pr-proof[\s\S]*runs-on: \[self-hosted, staging\][\s\S]*packages: read/);
assert.ok(imageDeployJob.includes("needs.pr-proof.outputs.image"));
assert.doesNotMatch(imageDeployJob, /packages: write/);
for (const job of [deployJob, imageDeployJob]) assert.match(job, /concurrency:\n\s+group: buckets-staging-host\n\s+cancel-in-progress: false/);
const nodeSetupStart = deployJob.indexOf("      - name: Set up Node");
const nodeSetupEnd = deployJob.indexOf("\n      - name:", nodeSetupStart + 1);
const nodeSetupStep = deployJob.slice(
  nodeSetupStart,
  nodeSetupEnd === -1 ? undefined : nodeSetupEnd,
);
const migrationStep = deployJob.indexOf("- name: Run DB migrations");
assert.ok(
  nodeSetupStart >= 0 && migrationStep > nodeSetupStart,
  "self-hosted staging deploy must set up Node before the migration script",
);
assert.ok(
  nodeSetupStep.includes("uses: actions/setup-node@v5") &&
    nodeSetupStep.includes('node-version: "20"'),
  "self-hosted staging deploy must pin Node 20 with setup-node",
);

const suite = readFileSync(new URL("./validate-staging-on-host.sh", import.meta.url), "utf8");
assert.ok(suite.includes("--network none"));
const dependencies = suite.match(/docker run --name "\$install_job"[\s\S]*?prisma generate/)?.[0] ?? "";
assert.ok(dependencies.includes('DATABASE_URL=$test_db_url'));
assert.ok(dependencies.includes('DATABASE_DIRECT_URL=$test_db_url'));
assert.ok(suite.includes('--network "container:$db"'));
for (const unsafe of ["staging.env", "docker.sock", "--privileged", "--network host"]) {
  assert.ok(!suite.includes(unsafe));
}
assert.ok(suite.includes("bash scripts/test-deploy-staging-registry.sh"));
assert.ok(suite.includes("bash scripts/test-staging-pr-validation.sh"));
for (const gate of [
  "npm ci",
  "npx --no-install prisma generate",
  "npx --no-install prisma migrate deploy",
  "npm run typecheck",
  "npm run lint",
  "npm run test:run",
  "npm run test:deploy-metrics",
  "OAUTH_BROWSER_TESTS=1 npm run test:run -- src/app/oauth/oauth-browser.test.tsx",
  "npm run test:e2e -- e2e/login.spec.ts",
]) {
  assert.ok(suite.includes(gate), `staging validation must run: ${gate}`);
}

const suiteStart = suite.indexOf('docker run --name "$test_job"');
const suiteEnd = suite.indexOf("\n  '", suiteStart);
assert.ok(suiteStart >= 0 && suiteEnd > suiteStart, "the isolated suite container must exist");
assert.doesNotMatch(suite.slice(suiteStart, suiteEnd), /npm run build|docker buildx build/,
  "the offline database namespace must not run the production build");
const fallbackBuild = suite.slice(suiteEnd);
assert.ok(fallbackBuild.includes('if [[ "${BUCKETS_VALIDATE_IMAGE_BUILD:-0}" != 1 ]]; then'),
  "do not duplicate the production build when the PR candidate will build it");
assert.match(fallbackBuild, /git archive[^\n]*\n\s*docker buildx build --platform linux\/amd64 --target builder/);
assert.match(fallbackBuild, /--output=type=cacheonly "\$scratch\/build-source"/);

const candidateScript = readFileSync(new URL("./publish-validated-staging-image.sh", import.meta.url), "utf8");
assert.match(dockerfile, /FROM base AS migration-deps/);
assert.ok(dockerfile.includes("COPY --link --from=migration-deps /migration/node_modules /opt/buckets-migrate/node_modules"));
assert.ok(dockerfile.includes("ARG BUCKETS_PR_LINT_ALREADY_PASSED=0"));
assert.ok(candidateScript.includes("--build-arg BUCKETS_PR_LINT_ALREADY_PASSED=1"));
assert.ok(validationJob.indexOf("Run the suite with disposable PostgreSQL") < validationJob.indexOf("id: candidate"));
assert.ok(suite.includes("node scripts/verify-staging-migration-deps.mjs"));
assert.ok(suite.indexOf('"${npm_cache[@]}"') < suite.indexOf('docker run --name "$test_job"'));
assert.ok(!suite.slice(suiteStart, suiteEnd).includes("npm_cache"));

console.log("staging workflow quality gates are enforced before deploy");
