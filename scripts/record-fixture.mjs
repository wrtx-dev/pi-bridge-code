/**
 * 录制真实 pi 的 RPC 输出为回放 fixture。
 *
 * 用法：node scripts/record-fixture.mjs "<prompt>" [输出文件]
 *
 * 两步：先录原始记录到内存，再用 `sanitize` 抹掉家目录、用户名与 session id，
 * 只把净化后的 JSONL 写进仓库（AGENTS R5：受版本控制的文件不得含个人信息）。
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

const prompt = process.argv[2] ?? "列出当前目录的文件";
const output = process.argv[3] ?? "test/fixtures/rpc/pi-1.7.0-bash-ls.jsonl";
const binary = process.env.PI_BIN ?? join(homedir(), ".pi", "agent", "bin", "pi");

const records = [];
const child = spawn(binary, ["--mode", "rpc", "--no-session"], {
  cwd: process.cwd(),
  stdio: ["pipe", "pipe", "pipe"],
});

let buffer = "";
child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf("\n")) !== -1) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    records.push(JSON.parse(line));
  }
});

child.stderr.setEncoding("utf8");
child.stderr.on("data", (chunk) => process.stderr.write(`[pi] ${chunk}`));

/** 递归净化：路径、用户名、会话标识，以及体积巨大的 system/agent_end 快照。 */
function sanitize(value) {
  if (typeof value === "string") {
    return value
      .replace(/\/Users\/[^/\s"']+/g, "/home/dev")
      .replace(/m0nk3y/g, "dev")
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "session-fixture");
  }
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === "object") {
    const isSystemMessage = value.role === "system";
    const out = {};
    for (const [key, entry] of Object.entries(value)) {
      // system prompt 有几万字符，对归约器没有价值，清空后 fixture 才可读。
      if (isSystemMessage && (key === "sections" || key === "toolsAdded" || key === "toolsRemoved")) continue;
      if (isSystemMessage && key === "content") {
        out[key] = "";
        continue;
      }
      // agent_end 的 messages 是整轮快照，归约器不读，保留类型但清空内容。
      if (key === "messages" && Array.isArray(entry) && value.type === "agent_end") {
        out[key] = [];
        continue;
      }
      out[key] = sanitize(entry);
    }
    return out;
  }
  return value;
}

/** 等到 prompt 的 agent_settled 后收尾；超时也写出已有记录，方便排查。 */
const settled = new Promise((resolve) => {
  const timer = setTimeout(resolve, 120_000);
  child.stdout.on("data", () => {
    if (records.some((record) => record.type === "agent_settled")) {
      clearTimeout(timer);
      resolve();
    }
  });
});

setTimeout(() => {
  child.stdin.write(`${JSON.stringify({ id: "req-prompt", type: "prompt", message: prompt })}\n`);
}, 800);

await settled;
child.stdin.end();
child.kill("SIGTERM");

const sanitized = records.filter((record) => record.type !== "response" || record.command === "prompt");
await mkdir(dirname(output), { recursive: true });
await writeFile(output, `${sanitized.map((record) => JSON.stringify(sanitize(record))).join("\n")}\n`, "utf8");
console.log(`wrote ${sanitized.length} records -> ${output}`);
process.exit(0);
