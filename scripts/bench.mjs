/**
 * 本地基准：协议帧、事件归约、diff 计算与产物体积。
 *
 * 目标是给出"改坏了会变慢"的可复现数字，而不是严格门槛；
 * CI 里可以按输出做趋势对比（M5）。
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { performance } from "node:perf_hooks";
import { Buffer } from "node:buffer";
import { URL } from "node:url";
import { createRecordDecoder } from "../dist-bench/rpc/framing.js";
import { reduceTranscript, createTranscriptState } from "../dist-bench/core/transcript.js";
import { toPiEvent } from "../dist-bench/rpc/records.js";
import { computeDiff } from "../dist-bench/core/diff.js";

const FIXTURE = new URL("../test/fixtures/rpc/pi-1.7.0-bash-ls.jsonl", import.meta.url);

/** 多次运行取中位数，降低抖动。 */
async function measure(label, iterations, fn) {
  await fn(); // warmup
  const samples = [];
  for (let i = 0; i < iterations; i += 1) {
    const started = performance.now();
    await fn();
    samples.push(performance.now() - started);
  }
  samples.sort((a, b) => a - b);
  const median = samples[Math.floor(samples.length / 2)];
  console.log(`${label.padEnd(38)} ${median.toFixed(2).padStart(8)} ms`);
  return median;
}

const raw = await readFile(FIXTURE, "utf8");
const lines = raw.split("\n").filter(Boolean);
const events = lines
  .map((line) => JSON.parse(line))
  .filter((record) => record.type !== "response")
  .map((record) => toPiEvent(record));

console.log(`fixture: ${lines.length} records / ${events.length} events\n`);

await measure("framing: 92 条记录 × 1", 30, () => {
  const decoder = createRecordDecoder(() => undefined);
  decoder.push(raw);
});

await measure("transcript: 回放一次 fixture", 30, () => {
  let state = createTranscriptState();
  for (const event of events) state = reduceTranscript(state, event);
});

const before = Array.from({ length: 800 }, (_, index) => `line ${index}`).join("\n");
const after = before
  .split("\n")
  .map((line, index) => (index % 37 === 0 ? `${line} changed` : line))
  .join("\n");
const started = performance.now();
computeDiff(before, after);
console.log(`${"diff: 800 行 / 约 22 处变更".padEnd(38)} ${(performance.now() - started).toFixed(2).padStart(8)} ms`);

const extension = (await stat("dist/extension.js")).size;
const guard = (await stat("dist/pi-guard.js")).size;
const assetFiles = await readdir("dist/webview/assets");
const jsAsset = assetFiles.find((name) => name.endsWith(".js"));
const webviewJs = jsAsset ? await readFile(`dist/webview/assets/${jsAsset}`) : Buffer.alloc(0);
console.log(`\ndist/extension.js  ${(extension / 1024).toFixed(1)} KB`);
console.log(`dist/pi-guard.js   ${(guard / 1024).toFixed(1)} KB`);
console.log(`webview js (gzip)  ${(gzipSync(webviewJs).length / 1024).toFixed(1)} KB`);
