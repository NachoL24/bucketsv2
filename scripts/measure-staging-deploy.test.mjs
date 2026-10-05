import assert from "node:assert/strict";
import test from "node:test";
import {
  parseCpuCounters,
  parseMemoryInfo,
  parsePressureSome,
} from "./measure-staging-deploy.mjs";

test("parses aggregate CPU counters for busy and I/O wait measurements", () => {
  assert.deepEqual(
    parseCpuCounters("cpu  100 2 30 800 8 4 6 0 0 0\ncpu0 10 0 3 80 1 0 1 0"),
    { total: 950, idle: 800, iowait: 8 },
  );
});

test("parses available memory and used swap in bytes", () => {
  assert.deepEqual(
    parseMemoryInfo([
      "MemTotal:       1000 kB",
      "MemFree:         100 kB",
      "MemAvailable:    400 kB",
      "SwapTotal:       500 kB",
      "SwapFree:        125 kB",
    ].join("\n")),
    { total: 1_024_000, available: 409_600, swapUsed: 384_000 },
  );
});

test("reads optional I/O pressure and handles unavailable metrics", () => {
  assert.equal(parsePressureSome("some avg10=2.34 avg60=1.20 avg300=0.40 total=123"), 2.34);
  assert.equal(parsePressureSome("full avg10=0.00 avg60=0.00 avg300=0.00 total=0"), null);
  assert.equal(parsePressureSome(""), null);
});
