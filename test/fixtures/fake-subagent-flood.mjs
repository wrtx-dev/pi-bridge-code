#!/usr/bin/env node
/**
 * 假子代理：先发 390k 未换行碎行，再发 20k 尾段 + 合法帧（超过 2x 缓冲上限）。
 * 用来验证超限时只丢未完成行、不丢后续完整帧（T167）。
 */
process.stdin.once("data", () => {
  process.stdout.write("x".repeat(390_000));
  setTimeout(() => {
    process.stdout.write(`${"y".repeat(20_000)}\n`);
    process.stdout.write(
      `${JSON.stringify({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "完成" }] } })}\n`,
    );
    process.stdout.write(`${JSON.stringify({ type: "agent_settled" })}\n`);
  }, 120);
});
setInterval(() => undefined, 1_000);
