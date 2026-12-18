#!/usr/bin/env node
/** 假的子代理进程：按任务标记决定行为，供 subagent.test.ts 使用。 */
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

const args = process.argv.slice(2);
if (args.includes("__orphan__")) {
  // 模拟孙进程继承 stdio：自身立即 exit，但 close 要等孙进程结束（T215/T239）。
  const child = spawn(process.execPath, ["-e", "setInterval(() => undefined, 1000)"], {
    stdio: ["ignore", "inherit", "inherit"],
  });
  if (process.env.FAKE_SUBAGENT_PID_FILE) {
    writeFileSync(process.env.FAKE_SUBAGENT_PID_FILE, String(child.pid));
  }
  process.exit(0);
} else if (args.includes("__hang__")) {
  process.stdout.write("started\n");
  setInterval(() => undefined, 1_000);
} else if (args.includes("__fail__")) {
  process.stderr.write("boom\n");
  process.exit(3);
} else {
  process.stdout.write(`done: ${args.join(" ")}\n`);
  process.exit(0);
}
