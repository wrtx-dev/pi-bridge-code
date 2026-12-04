/**
 * 宿主桥（D30）的真实 pi 端到端冒烟（默认跳过）。
 *
 * 运行：`PI_BRIDGE_LIVE=1 npx vitest run test/live-vscode-bridge.test.ts`
 *
 * 覆盖 shim ↔ 宿主的线上契约：idle 输入前请求 `context.summary`（带 1.2s 预算）、
 * 回包后用户消息里带摘要块、`[[pi-goal]]` 跳过、能力关闭/未实现时不发请求。
 * 不放进默认 CI：需要已安装并登录的 pi。
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HOST_CALL_PREFIX, type HostCallRequest } from "../src/shared/host-call";
import { resolvePiExecutable } from "../src/extension/rpc/supervisor";

const LIVE = process.env.PI_BRIDGE_LIVE === "1";
const SHIM = join(process.cwd(), "dist", "pi-bridge-vscode.js");

/** 假宿主回给 shim 的摘要（形状与 `buildContextSummary` 一致）。 */
const SUMMARY = [
  '<vscode_context source="pi-bridge">',
  "diagnostics: 0 errors, 0 warnings, 0 infos, 0 hints",
  "active: none",
  "unsaved changes: none",
  "editor: indent=2 spaces · eol=lf · trim=off",
  "</vscode_context>",
].join("\n");

interface ProbeResult {
  hostCalls: HostCallRequest[];
  userText: string;
  stderr: string[];
}

/**
 * 起一个真实 pi 进程：发一条 prompt，应答宿主调用，再拉一次 `get_messages` 后中止。
 *
 * transform 发生在模型调用之前，所以拿到用户消息就能验证注入，不必等模型答完。
 */
function probe(options: { tools: string; prompt: string; executable: string }): Promise<ProbeResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      options.executable,
      [
        "--mode",
        "rpc",
        "--no-session",
        "--no-extensions",
        "--no-mcp",
        "--no-skills",
        "--no-context-files",
        "--no-prompt-templates",
        "-e",
        SHIM,
      ],
      {
        env: { ...process.env, PI_BRIDGE_VSCODE_TOOLS: options.tools },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    const result: ProbeResult = { hostCalls: [], userText: "", stderr: [] };
    let buffer = "";
    const finish = (): void => {
      clearTimeout(timer);
      child.kill("SIGKILL");
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("宿主桥探针超时"));
    }, 60_000);
    const send = (record: unknown): void => {
      child.stdin.write(`${JSON.stringify(record)}\n`);
    };

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      const line = chunk.trim();
      if (line) result.stderr.push(line.slice(0, 200));
    });

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      let at: number;
      while ((at = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        if (!line.trim()) continue;
        let record: Record<string, unknown>;
        try {
          record = JSON.parse(line) as Record<string, unknown>;
        } catch {
          continue;
        }
        if (record.type === "extension_ui_request") {
          const title = typeof record.title === "string" ? record.title : "";
          if (record.method === "input" && title.startsWith(HOST_CALL_PREFIX)) {
            result.hostCalls.push(JSON.parse(title.slice(HOST_CALL_PREFIX.length)) as HostCallRequest);
            send({
              type: "extension_ui_response",
              id: record.id,
              value: JSON.stringify({ ok: true, data: { text: SUMMARY } }),
            });
          } else {
            send({ type: "extension_ui_response", id: record.id, cancelled: true });
          }
          continue;
        }
        if (record.type === "response" && record.id === "probe-messages") {
          const messages = (record.data as { messages?: unknown } | undefined)?.messages;
          const list = Array.isArray(messages) ? (messages as Array<{ role?: string; content?: unknown }>) : [];
          const lastUser = [...list].reverse().find((message) => message.role === "user");
          const content = lastUser?.content;
          result.userText = Array.isArray(content)
            ? content.flatMap((block) => (typeof block?.text === "string" ? [block.text] : [])).join("\n")
            : typeof content === "string"
              ? content
              : "";
          send({ id: "probe-abort", type: "abort" });
          finish();
        }
      }
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });

    // 给握手留点时间；prompt 之后 2.5s 再拉消息（transform 早已完成）。
    setTimeout(() => {
      send({ id: "probe-prompt", type: "prompt", message: options.prompt });
      setTimeout(() => send({ id: "probe-messages", type: "get_messages" }), 2_500);
    }, 800);
  });
}

describe.skipIf(!LIVE || process.platform === "win32")("宿主桥（真实 pi）", () => {
  it("idle 输入前请求 context.summary，回包后摘要进入用户消息", async () => {
    if (!existsSync(SHIM)) return;
    const executable = await resolvePiExecutable({ configured: "" });
    expect(executable, "需要已安装 pi").toBeTruthy();
    const result = await probe({
      tools: "diagnostics,editor",
      prompt: "why does the build fail?",
      executable: executable!.path,
    });

    expect(result.hostCalls.length).toBeGreaterThan(0);
    expect(result.hostCalls[0]?.tool).toBe("context.summary");
    expect(result.hostCalls[0]?.timeoutMs).toBe(1200);
    expect(result.userText).toContain('<vscode_context source="pi-bridge">');
    expect(result.userText).toContain("why does the build fail?");
  }, 90_000);

  it("[[pi-goal]] 脚手架不注入摘要", async () => {
    if (!existsSync(SHIM)) return;
    const executable = await resolvePiExecutable({ configured: "" });
    const result = await probe({
      tools: "diagnostics,editor",
      prompt: "[[pi-goal]]keep going",
      executable: executable!.path,
    });
    expect(result.hostCalls).toHaveLength(0);
  }, 90_000);

  it("能力关闭时没有任何宿主调用", async () => {
    if (!existsSync(SHIM)) return;
    const executable = await resolvePiExecutable({ configured: "" });
    const result = await probe({ tools: "", prompt: "why does the build fail?", executable: executable!.path });
    expect(result.hostCalls).toHaveLength(0);
  }, 90_000);

  it("未实现的能力（lsp/terminal）被跳过，不发宿主调用", async () => {
    if (!existsSync(SHIM)) return;
    const executable = await resolvePiExecutable({ configured: "" });
    const result = await probe({ tools: "lsp,terminal", prompt: "why does the build fail?", executable: executable!.path });
    expect(result.hostCalls).toHaveLength(0);
  }, 90_000);
});
