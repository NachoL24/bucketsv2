import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const app = read("../package-lock.json");
const manifest = read("./staging-migration-deps/package.json");
const lock = read("./staging-migration-deps/package-lock.json");
const cli = app.packages["node_modules/prisma"].version;

assert.deepEqual(manifest.dependencies, { prisma: cli }, "Pin the canary Prisma CLI to the application lockfile version");
assert.deepEqual(lock.packages[""].dependencies, manifest.dependencies);
assert.equal(lock.packages["node_modules/prisma"].version, cli);
assert.equal(lock.packages["node_modules/@prisma/engines"].version, cli);
assert.ok(!lock.packages["node_modules/next"], "Do not ship application dependencies in the migration toolchain");
