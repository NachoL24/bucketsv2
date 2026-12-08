import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const workflow = read("../.github/workflows/deploy-staging.yml");
const publishStep = workflow.split("\n  publish:\n")[1];
const validation = workflow.split("\n  validate:\n")[1]?.split("\n  publish:\n")[0];
assert.ok(validation && publishStep);
assert.deepEqual([...workflow.matchAll(/runs-on: (.+)/g)].map(match => match[1]),
  ["ubuntu-latest", "ubuntu-latest", "ubuntu-latest"]);
assert.doesNotMatch(workflow, /self-hosted|pull_request_target|github\.event\.repository\.private/);
assert.doesNotMatch(validation, /packages:\s*write|REGISTRY_TOKEN|docker build|migrate deploy/);
for (const step of ["npm run typecheck", "npm run lint", "npm run test:unit"]) {
  assert.ok(validation.includes(step), step);
}
assert.match(validation, /needs\.pr-proof\.outputs\.reusable != 'true'/);
assert.ok(publishStep.includes("github.event_name == 'push' && github.ref == 'refs/heads/staging'"));
assert.ok(publishStep.includes("needs.validate.result == 'success'"));
assert.ok(publishStep.includes("needs.pr-proof.outputs.reusable == 'true'"));
assert.match(publishStep, /packages: write/);
const deploy = read("./deploy-hosted-staging-image.sh");
assert.match(deploy, /docker pull "\$image"/);
assert.match(deploy, /up -d --no-build --pull never --no-deps app/);
assert.doesNotMatch(deploy, /docker (build|buildx)|npm (ci|install|test|run)|migrate status/);
assert.ok(deploy.indexOf("docker pull") < deploy.indexOf(" migrate deploy"));
assert.ok(deploy.indexOf(" migrate deploy") < deploy.indexOf('docker image tag "$image" "$local_tag"'));
const publish = read("./publish-hosted-staging-image.sh");
assert.equal([...publish.matchAll(/docker buildx build/g)].length, 1);
assert.ok(publish.indexOf("docker buildx build") < publish.indexOf("docker login"));
assert.match(publish, /staging-release\.txt/);
console.log("Hosted staging workflow gates verified.");
