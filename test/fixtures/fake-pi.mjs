#!/usr/bin/env node
/**
 * 假 pi：只实现测试需要的 RPC 子集，用来在 CI 里跑完整宿主链路（不装 pi、不花 token）。
 *
 * - 命令响应按 id 回包
 * - prompt 后回放录制的真实 fixture 事件（agent_start → ... → agent_settled）
 * - 退出由 stdin EOF 触发
 */
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FIXTURE = fileURLToPath(new URL("./rpc/pi-1.7.0-bash-ls.jsonl", import.meta.url));
const records = readFileSync(FIXTURE, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line))
  .filter((record) => record.type !== "response");

const model = {
  id: "fake-model",
  name: "Fake Model",
  api: "openai-completions",
  provider: "fake",
  reasoning: true,
  input: ["text"],
  contextWindow: 100000,
  maxTokens: 4096,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

let streaming = false;
let aborted = false;
/** 模拟"模型最后一条回复"：默认空串（视为未完成），`FAKE_PI_GOAL_DONE=1` 时返回完成标记。 */
let lastAssistantText = "";
let sessionFile = process.env.FAKE_PI_SESSION_FILE || undefined;
let sessionName;
const promptLog = process.env.FAKE_PI_PROMPT_LOG ?? "";
/** 回放事件前的人为延迟（测试“响应已回、agent_start 未到”的窗口）。 */
const eventDelayMs = Number(process.env.FAKE_PI_EVENT_DELAY_MS ?? "0") || 0;
/** 第 N 次 prompt 直接回 success:false（1 基，0 = 不启用）。 */
const rejectPromptIndex = Number(process.env.FAKE_PI_REJECT_PROMPT_INDEX ?? "0") || 0;
let promptCount = 0;

const send = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const respond = (command, id, data) => send({ id, type: "response", command, success: true, data });
const fail = (command, id, error) => send({ id, type: "response", command, success: false, error });

/** 回放 fixture 里的会话事件；assistant 的流式内容直接一次发完。 */
function replay() {
  for (const record of records) {
    if (record.type === "agent_settled") {
      streaming = false;
      send({ type: "agent_settled", aborted });
      aborted = false;
      continue;
    }
    send(record);
  }
}

function handle(command) {
  switch (command.type) {
    case "get_state":
      respond("get_state", command.id, {
        model,
        thinkingLevel: "high",
        isStreaming: streaming,
        isCompacting: false,
        steeringMode: "one-at-a-time",
        followUpMode: "one-at-a-time",
        sessionId: "fake-session",
        sessionFile,
        sessionName,
        autoCompactionEnabled: true,
        messageCount: 0,
        pendingMessageCount: 0,
      });
      return;
    case "get_messages":
      respond("get_messages", command.id, { messages: [] });
      return;
    case "get_available_models":
      respond("get_available_models", command.id, { models: [model] });
      return;
    case "get_available_thinking_levels":
      respond("get_available_thinking_levels", command.id, { levels: ["low", "high"] });
      return;
    case "bash":
      if (process.env.FAKE_PI_BASH_LOG) {
        appendFileSync(process.env.FAKE_PI_BASH_LOG, `${JSON.stringify(command)}\n`);
      }
      respond("bash", command.id, {
        output: `ran: ${command.command}`,
        exitCode: 0,
        cancelled: false,
      });
      return;
    case "get_commands": {
      const commands = process.env.FAKE_PI_COMMANDS ? JSON.parse(process.env.FAKE_PI_COMMANDS) : [];
      respond("get_commands", command.id, { commands });
      return;
    }
    case "get_last_assistant_text":
      respond("get_last_assistant_text", command.id, { text: lastAssistantText });
      return;
    case "get_session_stats":
      respond("get_session_stats", command.id, {
        tokens: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0, total: 120 },
        cost: 0.01,
        contextUsage: { tokens: 120, contextWindow: 100000, percent: 1 },
        toolCalls: 1,
      });
      return;
    case "get_fork_messages":
      respond("get_fork_messages", command.id, { messages: [] });
      return;
    case "get_tree":
      respond("get_tree", command.id, { tree: [], leafId: null });
      return;
    case "steer":
    case "follow_up":
    case "prompt": {
      if (command.type === "prompt") promptCount += 1;
      if (command.type === "prompt" && rejectPromptIndex > 0 && promptCount === rejectPromptIndex) {
        fail("prompt", command.id, "fake pi: prompt rejected by test");
        return;
      }
      // 记录收到的 prompt/steer/follow_up，测试用来断言"命令没有被转发"。
      if (promptLog) appendFileSync(promptLog, `${JSON.stringify({ type: command.type, message: command.message })}\n`);
      respond("prompt", command.id, { disposition: "started" });
      streaming = true;
      const finish = () => {
        replay();
        lastAssistantText = process.env.FAKE_PI_GOAL_DONE === "1" ? "GOAL_DONE" : "fake assistant reply";
      };
      if (eventDelayMs > 0) setTimeout(finish, eventDelayMs);
      else finish();
      return;
    }
    case "abort":
      aborted = true;
      streaming = false;
      respond("abort", command.id, undefined);
      send({ type: "agent_settled", aborted: true });
      return;
    case "clear_queue":
      respond("clear_queue", command.id, { steering: [], followUp: [] });
      return;
    case "set_model":
      respond("set_model", command.id, { model });
      return;
    case "set_session_name":
      sessionName = typeof command.name === "string" ? command.name : sessionName;
      respond("set_session_name", command.id, undefined);
      return;
    case "set_thinking_level":
    case "set_steering_mode":
    case "set_follow_up_mode":
    case "set_auto_compaction":
    case "set_auto_retry":
    case "abort_retry":
    case "abort_bash":
      respond(command.type, command.id, undefined);
      return;
    case "switch_session":
      if (process.env.FAKE_PI_CANCEL_SWITCH === "1") {
        respond("switch_session", command.id, { cancelled: true });
        return;
      }
      if (typeof command.sessionPath === "string") sessionFile = command.sessionPath;
      respond("switch_session", command.id, { cancelled: false });
      return;
    case "fork":
    case "clone":
      sessionFile = `${sessionFile ?? "/tmp/fake-session"}.${command.type}`;
      respond(command.type, command.id, { cancelled: false });
      return;
    case "export_html":
      respond("export_html", command.id, { path: "/tmp/fake-export.html" });
      return;
    default:
      fail(command.type, command.id, `fake pi: unsupported command ${command.type}`);
  }
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf("\n")) !== -1) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (!line.trim()) continue;
    try {
      handle(JSON.parse(line));
    } catch {
      send({ type: "response", command: "parse", success: false, error: "fake pi parse error" });
    }
  }
});
process.stdin.on("end", () => process.exit(0));
