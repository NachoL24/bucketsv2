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
  /measure-staging-deploy\.mjs docker-build/,
  "staging image build must emit bounded host metrics",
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
assert.doesNotMatch(validationJob, /publish-validated-staging-image|smoke-staging-image|registry-canary|packages: write|docker build/);
const dockerBuild = "docker compose -f docker-compose.staging.yml build app";
const stageTag = 'BUCKETS_STAGING_IMAGE="$BUCKETS_STAGING_CANDIDATE"';
const promoteTag = 'docker image tag "$BUCKETS_STAGING_CANDIDATE" buckets-staging:latest';
const dockerRestart = "docker compose -f docker-compose.staging.yml up -d --no-build";
assert.ok(compose.includes('image: ${BUCKETS_STAGING_IMAGE:-buckets-staging:latest}'));
assert.ok(deployJob.includes('buckets-staging:candidate-${{ github.sha }}-${{ github.run_id }}-${{ github.run_attempt }}'));
assert.ok(deployJob.includes(stageTag));
assert.ok(deployJob.includes(promoteTag));
assert.ok(deployJob.includes('docker image rm "$BUCKETS_STAGING_CANDIDATE"'));
assert.ok(deployJob.includes(dockerBuild));
assert.ok(deployJob.includes(dockerRestart));
assert.doesNotMatch(deployJob, /up -d --build/);
assert.match(deployJob, /npx --yes prisma@[^ ]+ migrate deploy/);
assert.match(deployJob, /curl -fsS http:\/\/localhost:3000\/api\/health/);
assert.ok(validationJob.includes("bash scripts/validate-staging-on-host.sh"));
assert.ok(validationJob.includes('BUCKETS_REUSE_NPM_CACHE: "1"'));
assert.doesNotMatch(workflow, /runs-on: ubuntu/);
assert.ok(validationJob.indexOf("id: tested-tree") > validationJob.indexOf("Run unit tests without PostgreSQL"));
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
assert.ok(deployJob.indexOf(stageTag) < deployJob.indexOf(dockerBuild) &&
  deployJob.indexOf(dockerBuild) < migrationStep &&
  migrationStep < deployJob.indexOf(promoteTag) &&
  deployJob.indexOf(promoteTag) < deployJob.indexOf(dockerRestart),
  "build under a temporary tag before migrations; only promote after they succeed");
assert.doesNotMatch(deployJob.slice(migrationStep, deployJob.indexOf(promoteTag)), /continue-on-error|always\(\)/);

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
assert.ok(suite.includes('mktemp -d -- "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/buckets-ci.XXXXXXXX"'));
assert.ok(suite.includes("--network none"));
const dependencies = suite.match(/docker run --name "\$install_job"[\s\S]*?prisma generate/)?.[0] ?? "";
assert.ok(dependencies.includes('DATABASE_URL=$test_db_url'));
assert.ok(dependencies.includes('DATABASE_DIRECT_URL=$test_db_url'));
assert.ok(dependencies.includes('"${cache_args[@]}"'));
assert.match(dependencies, /npm ci --prefer-offline --no-audit --no-fund/);
assert.match(suite, /source=\$npm_cache,target=\/test-home\/\.npm\/_cacache/);
assert.equal(suite.match(/"\$\{cache_args\[@\]\}"/g)?.length, 1,
  "only the dependency installer may mount the shared npm cache");
assert.match(suite, /used > 1048576/);
assert.ok(suite.includes("flock -n 9"));
assert.ok(suite.includes('realpath -m -- "$npm_cache"'));
assert.ok(suite.includes('--network "container:$db"'));
for (const unsafe of ["staging.env", "docker.sock", "--privileged", "--network host"]) {
  assert.ok(!suite.includes(unsafe));
}
assert.ok(suite.includes("bash scripts/test-deploy-staging-registry.sh"));
assert.ok(suite.includes("bash scripts/test-staging-pr-validation.sh"));
const manualStart = suite.indexOf('if [[ "${BUCKETS_TEST_POSTGRES:-0}" == 1 ]]');
const suiteStart = suite.indexOf("# Default CI path");
assert.ok(manualStart >= 0 && suiteStart > manualStart);
const manualSuite = suite.slice(manualStart, suiteStart);
const unitSuite = suite.slice(suiteStart);
for (const gate of [
  "npx --no-install prisma migrate deploy", "npm run test:run",
  "OAUTH_BROWSER_TESTS=1 npm run test:run -- src/app/oauth/oauth-browser.test.tsx",
  "npm run test:e2e -- e2e/login.spec.ts", "exit 0",
]) {
  assert.ok(manualSuite.includes(gate), `manual validation must run: ${gate}`);
}
for (const gate of [
  "--network none", "npm run typecheck", "npm run lint", "npm run test:unit",
  "npm run test:deploy-metrics",
]) {
  assert.ok(unitSuite.includes(gate), `default validation must run: ${gate}`);
}
assert.doesNotMatch(unitSuite, /postgres:|prisma migrate|test:run|test:e2e|npm run build|docker buildx build/);
assert.doesNotMatch(validationJob, /BUCKETS_TEST_POSTGRES/);
console.log("staging workflow quality gates are enforced before deploy");
