#!/usr/bin/env node
/** 假的子代理进程：按任务标记决定行为，供 subagent.test.ts 使用。 */
const args = process.argv.slice(2);
if (args.includes("__hang__")) {
  process.stdout.write("started\n");
  setInterval(() => undefined, 1_000);
} else if (args.includes("__fail__")) {
  process.stderr.write("boom\n");
  process.exit(3);
} else {
  process.stdout.write(`done: ${args.join(" ")}\n`);
  process.exit(0);
}
