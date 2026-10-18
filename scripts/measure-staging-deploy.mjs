import { spawn } from "node:child_process";
import { readFileSync, statfsSync } from "node:fs";
import { pathToFileURL } from "node:url";

const MIB = 1024 * 1024;

export function parseCpuCounters(stat) {
  const line = stat.split("\n").find((entry) => /^cpu\s/.test(entry));
  if (!line) throw new Error("aggregate CPU counters are missing");
  const counters = line.trim().split(/\s+/).slice(1).map(Number);
  if (counters.length < 5 || counters.some((value) => !Number.isFinite(value))) {
    throw new Error("aggregate CPU counters are invalid");
  }
  return {
    total: counters.slice(0, 8).reduce((sum, value) => sum + value, 0),
    idle: counters[3],
    iowait: counters[4],
  };
}

export function parseMemoryInfo(info) {
  const values = new Map(
    info.split("\n").flatMap((line) => {
      const match = /^(MemTotal|MemAvailable|MemFree|SwapTotal|SwapFree):\s+(\d+)\s+kB$/.exec(line);
      return match ? [[match[1], Number(match[2]) * 1024]] : [];
    }),
  );
  const total = values.get("MemTotal");
  const available = values.get("MemAvailable") ?? values.get("MemFree");
  const swapTotal = values.get("SwapTotal") ?? 0;
  const swapFree = values.get("SwapFree") ?? 0;
  if (total === undefined || available === undefined) {
    throw new Error("memory counters are missing");
  }
  return { total, available, swapUsed: Math.max(0, swapTotal - swapFree) };
}

export function parsePressureSome(pressure) {
  const line = pressure.split("\n").find((entry) => entry.startsWith("some "));
  if (!line) return null;
  const match = /(?:^|\s)avg10=(\d+(?:\.\d+)?)/.exec(line);
  return match ? Number(match[1]) : null;
}

function getDiskFreeBytes(path) {
  try {
    const stats = statfsSync(path);
    return stats.bavail * stats.bsize;
  } catch {
    return null;
  }
}

function readSnapshot() {
  const cpu = parseCpuCounters(readFileSync("/proc/stat", "utf8"));
  const memory = parseMemoryInfo(readFileSync("/proc/meminfo", "utf8"));
  let ioPressure = null;
  try {
    ioPressure = parsePressureSome(readFileSync("/proc/pressure/io", "utf8"));
  } catch {
    // Pressure stall information is optional on older Linux kernels.
  }
  return {
    time: process.hrtime.bigint(),
    cpu,
    memory,
    ioPressure,
    rootFree: getDiskFreeBytes("/"),
    dockerFree: getDiskFreeBytes("/var/lib/docker"),
  };
}

function mib(bytes) {
  return bytes === null ? null : Math.round(bytes / MIB);
}

function weightedAverage(samples, key) {
  const duration = samples.reduce((sum, entry) => sum + entry.elapsed, 0);
  return duration
    ? samples.reduce((sum, entry) => sum + entry[key] * entry.elapsed, 0) / duration
    : null;
}

function maximum(values) {
  return values.length ? Math.max(...values) : null;
}

export async function measureCommand(name, command, args) {
  if (!name || !command) throw new Error("usage: measure-staging-deploy.mjs NAME -- COMMAND [ARG ...]");

  const samples = [];
  let previous = readSnapshot();
  const started = process.hrtime.bigint();
  const sample = () => {
    const current = readSnapshot();
    const elapsed = Number(current.time - previous.time);
    const total = current.cpu.total - previous.cpu.total;
    const idle = current.cpu.idle - previous.cpu.idle;
    const iowait = current.cpu.iowait - previous.cpu.iowait;
    if (total > 0) {
      samples.push({
        cpuBusy: Math.max(0, ((total - idle - iowait) / total) * 100),
        cpuIowait: Math.max(0, (iowait / total) * 100),
        elapsed,
        memoryAvailable: current.memory.available,
        swapUsed: current.memory.swapUsed,
        ioPressure: current.ioPressure,
      });
    }
    previous = current;
    return current;
  };

  const before = previous;
  const interval = setInterval(sample, 2_000);
  interval.unref();

  const exitCode = await new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      resolve(code ?? (signal ? 1 : 0));
    });
    for (const signal of ["SIGINT", "SIGTERM"]) {
      process.once(signal, () => child.kill(signal));
    }
  }).finally(() => clearInterval(interval));

  const after = sample();
  const durationSeconds = Number(process.hrtime.bigint() - started) / 1e9;
  const metrics = {
    step: name,
    duration_seconds: Math.round(durationSeconds * 10) / 10,
    sample_count: samples.length,
    cpu_busy_avg_pct: samples.length ? Math.round(weightedAverage(samples, "cpuBusy") * 10) / 10 : null,
    cpu_busy_max_pct: samples.length ? Math.round(maximum(samples.map((entry) => entry.cpuBusy)) * 10) / 10 : null,
    cpu_iowait_max_pct: samples.length ? Math.round(maximum(samples.map((entry) => entry.cpuIowait)) * 10) / 10 : null,
    memory_available_min_mib: samples.length ? mib(Math.min(...samples.map((entry) => entry.memoryAvailable))) : mib(after.memory.available),
    swap_used_max_mib: samples.length ? mib(maximum(samples.map((entry) => entry.swapUsed))) : mib(after.memory.swapUsed),
    root_free_before_mib: mib(before.rootFree),
    root_free_after_mib: mib(after.rootFree),
    docker_free_before_mib: mib(before.dockerFree),
    docker_free_after_mib: mib(after.dockerFree),
    io_pressure_some_avg10_max_pct: samples.length
      ? maximum(samples.flatMap((entry) => entry.ioPressure === null ? [] : [entry.ioPressure]))
      : after.ioPressure,
    exit_code: exitCode,
  };
  process.stdout.write(`[staging-deploy-metrics] ${JSON.stringify(metrics)}\n`);
  return exitCode;
}

async function main(argv) {
  const separator = argv.indexOf("--");
  if (separator < 0) throw new Error("expected -- before the command to measure");
  const [name, ...command] = argv.slice(0, separator).concat(argv.slice(separator + 1));
  const exitCode = await measureCommand(name, command[0], command.slice(1));
  process.exitCode = exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`staging deploy measurement failed: ${error.message}\n`);
    process.exitCode = 1;
  });
}
