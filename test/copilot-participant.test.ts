/**
 * `@pi` 参与者：流式写出、引用重组、失败与空输入、回侧边栏出口。
 *
 * 真机里这条链路只能靠 Copilot Chat 手动触发，所以用桩把行为钉住。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vscode from "./stubs/vscode";
import { PARTICIPANT_ID, registerPiParticipant, type ParticipantDeps } from "../src/extension/copilot/participant";

/** 收集 `stream.markdown` 的文本。 */
function makeStream() {
  const chunks: string[] = [];
  return {
    chunks,
    markdown: vi.fn((text: string) => chunks.push(text)),
    progress: vi.fn(),
    button: vi.fn(),
  };
}

/** 取消令牌桩：永不取消。 */
const token = {
  isCancellationRequested: false,
  onCancellationRequested: () => ({ dispose: () => undefined }),
};

/** 依赖：默认返回一段流式文本。 */
function deps(overrides: Partial<ParticipantDeps> = {}): ParticipantDeps {
  return {
    log: () => undefined,
    runReadOnly: vi.fn(async (prompt: string, options: { onDelta(text: string): void }) => {
      options.onDelta(`answer for ${prompt.length}`);
      return { status: "ok", text: `final answer for ${prompt.length}` };
    }),
    continueInSidebar: vi.fn(),
    getLocale: () => "en",
    ...overrides,
  };
}

/** 取已注册的参与者 handler。 */
function handler(): (...args: unknown[]) => unknown {
  const entry = vscode.__stub.chatParticipants.get(PARTICIPANT_ID);
  if (!entry) throw new Error("participant not registered");
  return entry.handler;
}

/** 发一次请求。 */
async function ask(prompt: string, references: unknown[] = [], stream = makeStream()) {
  await handler()({ prompt, references }, {}, stream, token);
  return stream;
}

afterEach(() => {
  vscode.__stub.chatParticipants.clear();
});

describe("registerPiParticipant", () => {
  it("用约定的 id 注册参与者", () => {
    const disposable = registerPiParticipant(deps());
    expect(disposable).not.toBeNull();
    expect(vscode.__stub.chatParticipants.has(PARTICIPANT_ID)).toBe(true);
  });

  it("空输入时给提示且不启动进程", async () => {
    const run = vi.fn();
    registerPiParticipant(deps({ runReadOnly: run as never }));
    const stream = await ask("   ");
    expect(stream.chunks.join("")).toContain("Ask pi a question");
    expect(run).not.toHaveBeenCalled();
  });

  it("流式增量写入，且不再重复最终文本", async () => {
    registerPiParticipant(deps());
    const stream = await ask("why");
    expect(stream.chunks.join("")).toBe("answer for 3");
  });

  it("没有增量时回退最终文本", async () => {
    registerPiParticipant(
      deps({ runReadOnly: async () => ({ status: "ok", text: "only final" }) }),
    );
    const stream = await ask("why");
    expect(stream.chunks.join("")).toBe("only final");
  });

  it("没有增量且输出是协议回放时，不把 JSONL 当回答写进 Chat", async () => {
    const dump = ['{"type":"agent_start"}', '{"type":"tool_execution_start"}', '{"type":"agent_settled"}'].join("\n");
    registerPiParticipant(deps({ runReadOnly: async () => ({ status: "ok", text: dump }) }));
    const text = (await ask("why")).chunks.join("");
    expect(text).toContain("protocol records");
    expect(text).not.toContain("agent_start");
  });

  it("失败时追加原因，并保留已流出的内容", async () => {
    registerPiParticipant(
      deps({
        runReadOnly: async (_prompt, options) => {
          options.onDelta("partial");
          return { status: "timeout", text: "partial", error: "timed out" };
        },
      }),
    );
    const stream = await ask("why");
    const text = stream.chunks.join("");
    expect(text).toContain("partial");
    expect(text).toContain("pi stopped: timed out");
  });

  it("宿主抛错时也给可读文本", async () => {
    registerPiParticipant(
      deps({
        runReadOnly: async () => {
          throw new Error("spawn failed");
        },
      }),
    );
    const stream = await ask("why");
    expect(stream.chunks.join("")).toContain("spawn failed");
  });

  it("忙与取消用本地文案，而不是把宿主英文原因直接贴上去", async () => {
    registerPiParticipant(
      deps({ runReadOnly: async () => ({ status: "busy", text: "", error: "another read-only pi request" }) }),
    );
    const busy = (await ask("why")).chunks.join("");
    expect(busy).toContain("another read-only pi request is still running");

    vscode.__stub.chatParticipants.clear();
    registerPiParticipant(
      deps({ runReadOnly: async () => ({ status: "cancelled", text: "", error: "cancelled before start" }) }),
    );
    expect((await ask("why")).chunks.join("")).toContain("cancelled");
  });

  it("结束时给「在 Pi Bridge 中继续」按钮，参数是原话", async () => {
    registerPiParticipant(deps());
    const stream = await ask("refactor this");
    expect(stream.button).toHaveBeenCalledWith(
      expect.objectContaining({ command: "piBridge.continueInChat", arguments: ["refactor this"] }),
    );
  });

  it("文件引用转 @路径，选区引用读成围栏代码块", async () => {
    const run = vi.fn(async (prompt: string) => ({ status: "ok", text: prompt }));
    registerPiParticipant(deps({ runReadOnly: run }));
    const location = {
      uri: vscode.Uri.file(`${process.cwd()}/src/a.ts`),
      range: new vscode.Range(2, 0, 4, 0),
    };
    const stream = await ask(
      "explain",
      [{ value: vscode.Uri.file(`${process.cwd()}/src/b.ts`) }, { value: location }],
      makeStream(),
    );
    const prompt = (run.mock.calls[0] as unknown[])[0] as string;
    expect(prompt).toContain("@src/b.ts");
    // Range 结束在 (4,0)：实际末尾行是第 4 行，不能报 3-5。
    expect(prompt).toContain("```typescript path=src/a.ts lines=3-4");
    expect(prompt).toContain("const answer = 42;");
    expect(stream.chunks.length).toBeGreaterThan(0);
  });

  it("工作区外的引用不塞给 pi（@ 展开会失败），并在 Chat 里说明被忽略", async () => {
    const run = vi.fn(async (prompt: string) => ({ status: "ok", text: prompt }));
    registerPiParticipant(deps({ runReadOnly: run }));
    const stream = await ask("explain", [{ value: vscode.Uri.file("/elsewhere/c.ts") }], makeStream());
    const prompt = (run.mock.calls[0] as unknown[])[0] as string;
    expect(prompt).not.toContain("/elsewhere/c.ts");
    expect(prompt).not.toContain("@");
    expect(stream.chunks.join("")).toContain("Ignored 1 attached reference");
  });

  it("无工作区文件夹时不把绝对路径发给模型（T237）", async () => {
    const run = vi.fn(async (prompt: string) => ({ status: "ok", text: prompt }));
    registerPiParticipant(deps({ runReadOnly: run }));
    const workspace = vscode.workspace as unknown as { workspaceFolders: unknown };
    const previous = workspace.workspaceFolders;
    try {
      workspace.workspaceFolders = undefined;
      const stream = await ask("explain", [{ value: vscode.Uri.file("/elsewhere/c.ts") }], makeStream());
      const prompt = (run.mock.calls[0] as unknown[])[0] as string;
      expect(prompt).not.toContain("/elsewhere/c.ts");
      expect(prompt).toContain("[external] c.ts");
      expect(prompt).not.toContain("@[external]");
      expect(stream.chunks.length).toBeGreaterThan(0);
    } finally {
      workspace.workspaceFolders = previous;
    }
  });

  it("空白选区引用被计入 dropped（用户要知道没带上）", async () => {
    const run = vi.fn(async (prompt: string) => ({ status: "ok", text: prompt }));
    registerPiParticipant(deps({ runReadOnly: run }));
    const location = { uri: vscode.Uri.file(`${process.cwd()}/src/a.ts`), range: new vscode.Range(1, 0, 3, 0) };
    const spy = vi.spyOn(vscode.workspace, "openTextDocument").mockResolvedValue({
      languageId: "typescript",
      getText: () => "\n\n",
      uri: location.uri,
    } as never);
    const stream = await ask("explain", [{ value: location }], makeStream());
    spy.mockRestore();
    const prompt = (run.mock.calls[0] as unknown[])[0] as string;
    expect(prompt).not.toContain("path=src/a.ts");
    expect(stream.chunks.join("")).toContain("Ignored 1 attached reference");
  });

  it("回答流写入抛错时不把 handler 弄 reject", async () => {
    registerPiParticipant(deps());
    const stream = makeStream();
    // 模拟用户取消后流已关闭：markdown 与 button 都抛。
    stream.markdown.mockImplementation(() => {
      throw new Error("stream closed");
    });
    stream.button.mockImplementation(() => {
      throw new Error("stream closed");
    });
    await expect(handler()({ prompt: "why", references: [] }, {}, stream, token)).resolves.toEqual({});
  });
});
