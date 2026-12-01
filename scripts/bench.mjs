/**
 * 本地基准：协议帧、事件归约、diff 计算与产物体积。
 *
 * 结果写入 `bench-results.json`，并与仓库内 `bench-baseline.json` 比对：
 * - 体积：超过基线 20% 直接失败（确定性指标）
 * - 时间：超过基线 3 倍失败（不同机器/负载差异大，3x 用于兜底严重回归）
 * `node scripts/bench.mjs --update-baseline` 更新基线。
 */
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { performance } from "node:perf_hooks";
import { URL } from "node:url";
import { createRecordDecoder } from "../dist-bench/rpc/framing.js";
import { reduceTranscript, createTranscriptState } from "../dist-bench/core/transcript.js";
import { toPiEvent } from "../dist-bench/rpc/records.js";
import { computeDiff } from "../dist-bench/core/diff.js";

const FIXTURE = new URL("../test/fixtures/rpc/pi-1.7.0-bash-ls.jsonl", import.meta.url);
const RESULTS = "bench-results.json";
const BASELINE = "bench-baseline.json";
const UPDATE = process.argv.includes("--update-baseline");

/** 多次运行取中位数，降低抖动。 */
async function measure(iterations, fn) {
  await fn();
  const samples = [];
  for (let i = 0; i < iterations; i += 1) {
    const started = performance.now();
    await fn();
    samples.push(performance.now() - started);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)];
}

const raw = await readFile(FIXTURE, "utf8");
const lines = raw.split("\n").filter(Boolean);
const events = lines
  .map((line) => JSON.parse(line))
  .filter((record) => record.type !== "response")
  .map((record) => toPiEvent(record));

console.log(`fixture: ${lines.length} records / ${events.length} events\n`);

const framingMs = await measure(30, () => {
  const decoder = createRecordDecoder(() => undefined);
  decoder.push(raw);
});
const transcriptMs = await measure(30, () => {
  let state = createTranscriptState();
  for (const event of events) state = reduceTranscript(state, event);
});

const before = Array.from({ length: 800 }, (_, index) => `line ${index}`).join("\n");
const after = before
  .split("\n")
  .map((line, index) => (index % 37 === 0 ? `${line} changed` : line))
  .join("\n");
const diffStarted = performance.now();
computeDiff(before, after);
const diffMs = performance.now() - diffStarted;

const extensionBytes = (await stat("dist/extension.js")).size;
const guardBytes = (await stat("dist/pi-guard.js")).size;
const assets = await readdir("dist/webview/assets");
const jsAsset = assets.find((name) => name.endsWith(".js"));
const cssAsset = assets.find((name) => name.endsWith(".css"));
let webviewGzipBytes = 0;
if (jsAsset) webviewGzipBytes += gzipSync(await readFile(`dist/webview/assets/${jsAsset}`)).length;
if (cssAsset) webviewGzipBytes += gzipSync(await readFile(`dist/webview/assets/${cssAsset}`)).length;

const results = { framingMs, transcriptMs, diffMs, extensionBytes, guardBytes, webviewGzipBytes };
console.log(`framing            ${framingMs.toFixed(2)} ms`);
console.log(`transcript replay  ${transcriptMs.toFixed(2)} ms`);
console.log(`diff 800 lines     ${diffMs.toFixed(2)} ms`);
console.log(`extension          ${(extensionBytes / 1024).toFixed(1)} KB`);
console.log(`guard              ${(guardBytes / 1024).toFixed(1)} KB`);
console.log(`webview gzip       ${(webviewGzipBytes / 1024).toFixed(1)} KB`);

if (UPDATE || !existsSync(BASELINE)) {
  await writeFile(BASELINE, `${JSON.stringify(results, null, 2)}\n`);
  await writeFile(RESULTS, `${JSON.stringify(results, null, 2)}\n`);
  console.log(`\nbaseline ${UPDATE ? "updated" : "created"}: ${BASELINE}`);
  process.exit(0);
}

const baseline = JSON.parse(await readFile(BASELINE, "utf8"));
const problems = [];
const sizeKeys = ["extensionBytes", "guardBytes", "webviewGzipBytes"];
const timeKeys = ["framingMs", "transcriptMs", "diffMs"];
for (const key of sizeKeys) {
  const limit = baseline[key] * 1.2;
  if (results[key] > limit) problems.push(`${key} 超过基线 20%（${results[key]} > ${limit.toFixed(0)}）`);
}
// 时间阈值有两层：3 倍基线，外加 5ms 的地板。
// 微基准（framing ~0.08ms）在共享 runner 上是纯噪声，地板避免"CI 慢 0.2ms 就红"；
// diff 这种量级（~3.5ms）仍然由 3 倍基线把关。
const TIME_FLOOR_MS = 5;
for (const key of timeKeys) {
  const limit = Math.max(baseline[key] * 3, TIME_FLOOR_MS);
  if (results[key] > limit) problems.push(`${key} 超过阈值（${results[key].toFixed(2)} > ${limit.toFixed(2)}ms）`);
}
await writeFile(RESULTS, `${JSON.stringify(results, null, 2)}\n`);

if (problems.length > 0) {
  console.error("\n基准回归：");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log("\n✓ 与基线对比通过（体积 ≤1.2x，时间 ≤max(3x, 5ms)）");
