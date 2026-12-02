#!/usr/bin/env node
/** 假子代理：一次回放 130 组 tool_start/end + 结束，用于测试 trace 截断与下标重建。 */
let started = false;
const send = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  if (started || !chunk.includes("pi-agent-prompt")) return;
  started = true;
  send({ id: "pi-agent-prompt", type: "response", command: "prompt", success: true });
  for (let index = 0; index < 130; index += 1) {
    const id = `call-${index}`;
    send({ type: "tool_execution_start", toolCallId: id, toolName: "read", args: { path: `f${index}.ts` } });
    send({ type: "tool_execution_end", toolCallId: id, toolName: "read", text: `out ${index}`, isError: false, durationMs: 1 });
  }
  send({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "done" }] } });
  send({ type: "agent_settled", aborted: false });
});
