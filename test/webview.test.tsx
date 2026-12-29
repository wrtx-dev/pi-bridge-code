// @vitest-environment jsdom
/**
 * webview 渲染冒烟：不依赖 VS Code，验证"宿主消息 → 组件树"这条链路。
 *
 * 重点不是像素，而是：消息补丁能渲染、交互按钮能回意图、引导页可操作。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createInitialChatState, type ChatState, type MessageNode } from "../src/shared/protocol";
import { useAppStore } from "../src/webview/state/store";
import { detectTrigger, historyFromMessages } from "../src/webview/surfaces/Composer";
import { choosePresentation, isLongTitle } from "../src/webview/surfaces/DialogLayer";
import { postMessage } from "./setup-webview";

/** 渲染 App 并注入状态/消息；返回宿主消息分发函数。 */
async function mountWith(state: ChatState, messages: MessageNode[] = []): Promise<void> {
  const { App } = await import("../src/webview/App");
  render(<App />);
  await act(async () => {
    window.dispatchEvent(new MessageEvent("message", { data: { kind: "state", state } }));
    window.dispatchEvent(new MessageEvent("message", { data: { kind: "transcript", ops: [{ kind: "reset", nodes: messages }] } }));
  });
}

/** 基础可用状态。 */
function readyState(overrides: Partial<ChatState> = {}): ChatState {
  const base = createInitialChatState("zh-CN");
  return {
    ...base,
    connection: "ready",
    model: {
      id: "claude-test",
      name: "Test Model",
      provider: "test",
      contextWindow: 200000,
      maxTokens: 8000,
      reasoning: true,
      cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
    },
    thinking: { current: "high", available: ["low", "high"] },
    models: [
      {
        id: "claude-test",
        name: "Test Model",
        provider: "test",
        contextWindow: 200000,
        maxTokens: 8000,
        reasoning: true,
        cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
      },
      {
        id: "other",
        name: "Other Model",
        provider: "test",
        contextWindow: 100000,
        maxTokens: 4000,
        reasoning: true,
        cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
      },
    ],
    identity: { sessionId: "s1", sessionFile: "/tmp/s1.jsonl", name: "fixture" },
    stats: {
      tokens: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0, total: 120 },
      cost: 0.02,
      context: { tokens: 1000, contextWindow: 200000, percent: 12 },
    },
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  postMessage.mockClear();
  // zustand store 是模块级的，测试之间要清掉输入框与 transcript 残留（T250）。
  useAppStore.setState({
    composerText: "",
    pills: [],
    completion: null,
    statusOpen: false,
    messages: [],
    transcriptRev: 0,
    revision: 0,
    historyVersion: 0,
    toolCallIds: new Set<string>(),
    pendingHostText: null,
    composerSource: null,
    thumbnails: {},
  });
});

describe("detectTrigger", () => {
  it("只识别行首或空白后的 @，以及整条输入是 /token 的情况", () => {
    expect(detectTrigger("看下 @src/a", 9)).toEqual({ kind: "file", query: "src/a", start: 3, end: 9 });
    expect(detectTrigger("/com", 4)).toEqual({ kind: "command", query: "com", start: 0, end: 4 });
    expect(detectTrigger("a/b 不是命令", 3)).toBeNull();
    expect(detectTrigger("email@x.com", 11)).toBeNull();
    expect(detectTrigger("/compact 参数", 13)).toBeNull();
  });
});

describe("choosePresentation（rpc-adapter §5.2）", () => {
  it("设置可强制 inline / drawer", () => {
    const long = { id: "1", method: "select" as const, title: "t", options: ["a", "b", "c", "d", "e", "f"] };
    expect(choosePresentation(long, "inline")).toBe("inline");
    const short = { id: "1", method: "select" as const, title: "t", options: ["a"] };
    expect(choosePresentation(short, "drawer")).toBe("drawer");
    expect(choosePresentation(short, "auto")).toBe("inline");
  });

  it("短选项内联，长选项或多选项升格抽屉", () => {
    expect(choosePresentation({ id: "1", method: "confirm", title: "t" })).toBe("inline");
    expect(choosePresentation({ id: "1", method: "input", title: "t" })).toBe("inline");
    expect(choosePresentation({ id: "1", method: "select", title: "t", options: ["a", "b"] })).toBe("inline");
    expect(
      choosePresentation({
        id: "1",
        method: "select",
        title: "t",
        options: ["这是一个超过二十四个字符的长选项文本，用来触发抽屉", "b"],
      }),
    ).toBe("drawer");
    expect(choosePresentation({ id: "1", method: "select", title: "t", options: ["1", "2", "3", "4", "5", "6"] })).toBe(
      "drawer",
    );
    // 选项长度按码点判定：12 个 emoji 的 UTF-16 长度是 24，但字符数只有 12
    expect(choosePresentation({ id: "1", method: "select", title: "t", options: ["😀".repeat(12), "b"] })).toBe(
      "inline",
    );
    expect(choosePresentation({ id: "1", method: "select", title: "t", options: ["😀".repeat(23)] })).toBe(
      "inline",
    );
    expect(choosePresentation({ id: "1", method: "select", title: "t", options: ["😀".repeat(24)] })).toBe(
      "drawer",
    );
  });

  it("长标题判定覆盖多行与单行超长", () => {
    expect(isLongTitle("短标题")).toBe(false);
    expect(isLongTitle("一\n二\n三")).toBe(false);
    expect(isLongTitle("一\n二\n三\n四")).toBe(true);
    expect(isLongTitle("x".repeat(161))).toBe(true);
    expect(isLongTitle("x".repeat(160))).toBe(false);
    // 码点计数：160 个 emoji 不会被 UTF-16 双单元误判为超长
    expect(isLongTitle("😀".repeat(160))).toBe(false);
    expect(isLongTitle("😀".repeat(161))).toBe(true);
  });

  it("长标题 select 自动升格抽屉（D32）", () => {
    const longTitle = ["确认目标草案", "细节一", "细节二", "细节三"].join("\n");
    expect(
      choosePresentation({ id: "1", method: "select", title: longTitle, options: ["确认", "取消"] }),
    ).toBe("drawer");
    expect(
      choosePresentation(
        { id: "1", method: "select", title: longTitle, options: ["确认", "取消"] },
        "inline",
      ),
    ).toBe("inline");
  });
});

describe("webview App", () => {
  const longOptions = Array.from(
    { length: 8 },
    (_, index) => `选项${index + 1}：这是一个很长的选项文本，用来触发抽屉形态并验证滚动`,
  );

  it("长列表 select 走抽屉，点击选项回原文", async () => {
    await mountWith(
      readyState({ dialogs: [{ id: "ui-drawer", method: "select", title: "选一个环境", options: longOptions }] }),
    );

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("选一个环境")).toBeTruthy();
    expect(within(dialog).getByText("1 / 8")).toBeTruthy();

    fireEvent.click(within(dialog).getByText(longOptions[1] as string));
    expect(postMessage).toHaveBeenCalledWith({
      kind: "dialog/respond",
      id: "ui-drawer",
      response: { value: longOptions[1] },
    });
  });

  it("抽屉 Esc 取消（回 cancelled，而不是空串）", async () => {
    await mountWith(
      readyState({ dialogs: [{ id: "ui-drawer", method: "select", title: "选一个", options: longOptions }] }),
    );
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(postMessage).toHaveBeenCalledWith({ kind: "dialog/dismiss", id: "ui-drawer" });
  });

  it("input 的长标题折叠：输入框不被整段问题/预览顶出视口", async () => {
    const longTitle = [
      "[界面形态] 界面主形态选哪种？",
      "",
      "1. 单轨波形编辑器 — 推荐",
      "2. 多轨",
      "--- 1. 单轨预览 ---",
      "| | | | |",
      "Type your answer:",
    ].join("\n");
    await mountWith(readyState({ dialogs: [{ id: "ui-long", method: "input", title: longTitle }] }));
    expect(screen.getByText("展开完整内容")).toBeTruthy();
    expect(screen.getByText("[界面形态] 界面主形态选哪种？")).toBeTruthy();
    // 输入框仍然存在且可输入。
    const input = document.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "自定义" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(postMessage).toHaveBeenCalledWith({ kind: "dialog/respond", id: "ui-long", response: { value: "自定义" } });
  });

  it("长标题 select 强制内联时折叠标题，选项在卡体内仍可点击（D32）", async () => {
    const longTitle = [
      "Confirm Goal Draft Budget: none",
      "",
      "● Goal draft ready for confirmation.",
      "——— Draft Details ———",
      "Mode: Normal goal | Auto-continue: yes",
      "1. 调整一下贴焊元件",
      "2. 排针排母做成单列",
    ].join("\n");
    const initial = readyState({
      dialogs: [
        { id: "ui-long-select", method: "select", title: longTitle, options: ["Confirm", "Edit", "Cancel"] },
      ],
    });
    await mountWith({ ...initial, settings: { ...initial.settings, extensionUiLayout: "inline" } });

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Confirm Goal Draft Budget: none")).toBeTruthy();
    expect(within(dialog).getByText("展开完整内容")).toBeTruthy();
    const details = dialog.querySelector("details");
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);
    expect(details?.querySelector('[class*="dialogTitleBody"]')?.textContent).toBe(longTitle);
    // aria-labelledby 只指向首行摘要，不把「展开完整内容」拼进可访问名称。
    const labelled = document.getElementById("dialog-title-ui-long-select");
    expect(labelled?.textContent).toBe("Confirm Goal Draft Budget: none");
    expect(labelled?.textContent).not.toContain("展开完整内容");
    const body = dialog.querySelector('[class*="dialogBody"]');
    expect(body).not.toBeNull();
    const option = within(dialog).getByRole("button", { name: "Confirm" });
    expect(body?.contains(option)).toBe(true);
    fireEvent.click(option);
    expect(postMessage).toHaveBeenCalledWith({
      kind: "dialog/respond",
      id: "ui-long-select",
      response: { value: "Confirm" },
    });
  });

  it("单行超长标题首行预览最多 160 个码点且不拆开代理对（D32）", async () => {
    const huge = "😀".repeat(200);
    const initial = readyState({
      dialogs: [{ id: "ui-long-line", method: "input", title: huge }],
    });
    await mountWith(initial);
    const lead = document.querySelector('[class*="dialogTitleLead"]');
    const chars = Array.from(lead?.textContent ?? "");
    expect(chars).toHaveLength(160);
    expect(chars[159]).toBe("…");
    expect(chars.slice(0, 159).every((char) => char === "😀")).toBe(true);
  });

  it("askForm 长问题折叠标题且选项仍可提交（D32）", async () => {
    const longQuestion = ["请选择部署策略", "1. 蓝绿", "2. 滚动", "3. 重建"].join("\n");
    await mountWith(
      readyState({
        dialogs: [
          {
            id: "d-ask-long",
            method: "askForm",
            title: "长问题",
            questions: [
              {
                id: "q1",
                question: longQuestion,
                options: [{ label: "蓝绿" }, { label: "滚动" }],
              },
            ],
          },
        ],
      }),
    );
    expect(screen.getByText("展开完整内容")).toBeTruthy();
    const details = document.querySelector("details");
    expect(details?.open).toBe(false);
    expect(details?.querySelector('[class*="dialogTitleBody"]')?.textContent).toBe(longQuestion);
    fireEvent.click(screen.getByRole("radio", { name: /蓝绿/ }));
    fireEvent.click(screen.getByRole("button", { name: "提交" }));
    expect(postMessage).toHaveBeenCalledWith({
      kind: "dialog/respond",
      id: "d-ask-long",
      response: { value: JSON.stringify({ q1: "蓝绿" }) },
    });
  });

  it("长标题 select 默认走抽屉：头部折叠标题且选项可见（D32）", async () => {
    const longTitle = ["选择发布环境", "第一段说明", "第二段说明", "第三段说明"].join("\n");
    await mountWith(
      readyState({
        dialogs: [
          { id: "ui-drawer-long", method: "select", title: longTitle, options: ["dev", "staging", "prod"] },
        ],
      }),
    );

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("选择发布环境")).toBeTruthy();
    expect(within(dialog).getByText("展开完整内容")).toBeTruthy();
    expect(within(dialog).getByText("1 / 3")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("option", { name: "staging" }));
    expect(postMessage).toHaveBeenCalledWith({
      kind: "dialog/respond",
      id: "ui-drawer-long",
      response: { value: "staging" },
    });
  });

  it("input 卡片 Esc 只回一次 dismiss", async () => {
    await mountWith(
      readyState({ dialogs: [{ id: "ui-input", method: "input", title: "补充说明", placeholder: "输入" }] }),
    );
    const input = document.querySelector("input") as HTMLInputElement;
    fireEvent.keyDown(input, { key: "Escape" });
    const dismisses = postMessage.mock.calls.filter(
      ([message]) => (message as { kind?: string }).kind === "dialog/dismiss",
    );
    expect(dismisses).toHaveLength(1);
  });

  it("抽屉选项上的 Enter 不被抽屉重复处理", async () => {
    await mountWith(
      readyState({ dialogs: [{ id: "ui-drawer", method: "select", title: "选一个", options: longOptions }] }),
    );
    fireEvent.keyDown(screen.getByRole("option", { name: longOptions[0] }), { key: "Enter" });
    const responses = postMessage.mock.calls.filter(
      ([message]) => (message as { kind?: string }).kind === "dialog/respond",
    );
    expect(responses).toHaveLength(0);
  });

  it("editor 请求通过「在编辑器中打开」进入面板形态", async () => {
    await mountWith(
      readyState({ dialogs: [{ id: "ui-editor", method: "editor", title: "编辑说明", prefill: "预填" }] }),
    );
    expect(screen.getByText(/多行编辑在编辑器面板中完成/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "在编辑器中打开" }));
    expect(postMessage).toHaveBeenCalledWith({ kind: "dialog/open-editor", id: "ui-editor" });
  });

  it("写盘审批卡展示文件与增删行数，按钮显示中文但回传原始选项", async () => {
    await mountWith(
      readyState({
        dialogs: [
          {
            id: "ui-proposal",
            method: "select",
            title: "pi-bridge:proposal:tc-1",
            options: ["Apply", "Reject", "Apply all"],
            proposal: {
              toolName: "edit",
              command: null,
              files: [
                { path: "src/a.ts", existed: true, additions: 2, deletions: 1 },
                { path: "src/b.ts", existed: false, additions: 5, deletions: 0, truncated: true },
              ],
            },
          },
        ],
      }),
    );

    expect(screen.getByText("写入审批 · edit")).toBeTruthy();
    expect(screen.getByText("2 个文件")).toBeTruthy();
    expect(screen.getByText("src/a.ts")).toBeTruthy();
    expect(screen.getByText("+2")).toBeTruthy();
    expect(screen.getByText("文件过大，未计算 diff")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "审阅 diff" }));
    expect(postMessage).toHaveBeenCalledWith({ kind: "dialog/open-diff", id: "ui-proposal" });

    fireEvent.click(screen.getByRole("button", { name: "应用" }));
    expect(postMessage).toHaveBeenCalledWith({
      kind: "dialog/respond",
      id: "ui-proposal",
      response: { value: "Apply" },
    });
  });

  it("有可撤销文件时状态行显示撤销按钮；非 git 仓库时禁用", async () => {
    await mountWith(readyState({ git: { isRepo: true, revertableFiles: 2 } }));
    const button = screen.getByRole("button", { name: "撤销 2" });
    fireEvent.click(button);
    expect(postMessage).toHaveBeenCalledWith({ kind: "action", action: "revert" });

    cleanup();
    await mountWith(readyState({ git: { isRepo: false, revertableFiles: 2 } }));
    const disabled = screen.getByRole("button", { name: "撤销 2" }) as HTMLButtonElement;
    expect(disabled.disabled).toBe(true);
  });

  it("read / edit / write 卡片显示缩略内容（不铺全文）", async () => {
    const fileContent = Array.from({ length: 20 }, (_, index) => `line ${index}`).join("\n");
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "tool-read-2",
        toolCallId: "tc-read2",
        toolName: "read",
        args: { path: "src/big.ts" },
        status: "ok",
        output: fileContent,
        ts: 1,
      },
      {
        kind: "tool",
        id: "tool-edit-2",
        toolCallId: "tc-edit2",
        toolName: "edit",
        args: { path: "src/a.ts", oldText: "const a = 1;", newText: "const a = 2;" },
        status: "ok",
        output: "ok",
        ts: 2,
      },
      {
        kind: "tool",
        id: "tool-write-2",
        toolCallId: "tc-write2",
        toolName: "write",
        args: { path: "src/new.ts", content: "export const x = 1;\nexport const y = 2;" },
        status: "ok",
        output: "ok",
        ts: 3,
      },
    ]);

    // read：前三行缩略，其余不铺
    expect(screen.getByText("line 0")).toBeTruthy();
    expect(screen.getByText("line 2")).toBeTruthy();
    expect(screen.queryByText("line 3")).toBeNull();
    expect(screen.getByText("还有 17 行")).toBeTruthy();

    // edit：旧行标 −、新行标 +
    expect(screen.getByText("const a = 1;")).toBeTruthy();
    expect(screen.getByText("const a = 2;")).toBeTruthy();

    // write：内容缩略为 +
    expect(screen.getByText("export const x = 1;")).toBeTruthy();
  });

  it("Markdown 表格渲染成 table（含表头与对齐）", async () => {
    await mountWith(readyState(), [
      {
        kind: "assistant",
        id: "a-table",
        ts: 1,
        streaming: false,
        blocks: [
          {
            kind: "text",
            done: true,
            text: "| 名称 | 值 |\n| --- | ---: |\n| a | **1** |",
          },
        ],
      },
    ]);
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "名称" })).toBeTruthy();
    const cell = screen.getByRole("cell", { name: "1" });
    // 右对齐来自分隔行 `---:`；加粗由 Inline 渲染。
    expect(cell.getAttribute("style")).toContain("right");
    expect(cell.querySelector("strong")?.textContent).toBe("1");
  });

  it("图片工具卡片请求缩略图，回包后渲染 img", async () => {
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "tool-img",
        toolCallId: "tc-img",
        toolName: "read",
        args: { path: "docs/shot.png" },
        status: "ok",
        output: "(binary)",
        ts: 1,
      },
    ]);

    expect(postMessage).toHaveBeenCalledWith({
      kind: "tool/thumbnail/request",
      requestId: "docs/shot.png",
      path: "docs/shot.png",
    });
    // 图片不铺文本缩略
    expect(screen.queryByText("(binary)")).toBeNull();

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { kind: "tool/thumbnail", requestId: "docs/shot.png", dataUrl: "data:image/png;base64,AAAA" },
        }),
      );
    });

    const img = document.querySelector("img");
    expect(img?.getAttribute("src")).toBe("data:image/png;base64,AAAA");
  });

  it("工具卡片不再渲染原始参数（edit 的 args 含整段文件内容）", async () => {
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "tool-raw",
        toolCallId: "tc-raw",
        toolName: "edit",
        args: { path: "src/a.ts", oldText: "const a = 1;", "newText": "const a = 2;" },
        status: "ok",
        output: "ok",
        approval: "applied",
        ts: 1,
      },
    ]);
    expect(screen.queryByText("原始参数")).toBeNull();
    expect(screen.queryByText("Raw arguments")).toBeNull();
    // 摘要还在：路径必须可见。
    expect(screen.getByText("src/a.ts")).toBeTruthy();
  });

  it("read 不铺文件内容，失败时才显示错误文本", async () => {
    const content = Array.from({ length: 30 }, (_, index) => `line ${index}`).join("\n");
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "tool-read",
        toolCallId: "tc-read",
        toolName: "read",
        args: { path: "src/big.ts" },
        status: "ok",
        output: content,
        ts: 1,
      },
      {
        kind: "tool",
        id: "tool-read-err",
        toolCallId: "tc-read-err",
        toolName: "read",
        args: { path: "src/missing.ts" },
        status: "error",
        output: "ENOENT: no such file",
        isError: true,
        ts: 2,
      },
    ]);
    // 成功读文件 → 只给 3 行缩略，后面的行不铺。
    expect(screen.getByText("line 0")).toBeTruthy();
    expect(screen.queryByText("line 5")).toBeNull();
    // 失败 → 默认折叠，展开后可见错误文本。
    expect(screen.queryByText("ENOENT: no such file")).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: /展开/ })[0] as HTMLElement);
    expect(screen.getByText("ENOENT: no such file")).toBeTruthy();
  });

  it("bash 输出折叠到配置行数，可展开与收起", async () => {
    const output = Array.from({ length: 12 }, (_, index) => `out-${index}`).join("\n");
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "tool-bash",
        toolCallId: "tc-bash",
        toolName: "bash",
        args: { command: "ls" },
        status: "ok",
        output,
        durationMs: 1800,
        ts: 1,
      },
    ]);

    expect(screen.getByText("展开 12 行")).toBeTruthy();
    expect(screen.queryByText(/out-11/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "展开 12 行" }));
    expect(screen.getByText(/out-11/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "收起" }));
    expect(screen.queryByText(/out-11/)).toBeNull();
  });

  it("运行中的工具也不主动铺输出，点击后才展开", async () => {
    const output = Array.from({ length: 12 }, (_, index) => `run-${index}`).join("\n");
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "tool-run-output",
        toolCallId: "tc-run-output",
        toolName: "bash",
        args: { command: "long" },
        status: "running",
        output,
        ts: 1,
      },
    ]);
    expect(screen.queryByText(/run-0/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "展开 12 行" }));
    expect(screen.getByText(/run-11/)).toBeTruthy();
  });

  it("空白输出不显示假的展开按钮，成功工具显示「无输出」", async () => {
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "tool-empty",
        toolCallId: "tc-empty",
        toolName: "bash",
        args: { command: "true" },
        status: "ok",
        output: "\n  \n",
        ts: 1,
      },
    ]);
    expect(screen.getByText("无输出")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /展开/ })).toBeNull();
  });

  it("失败工具也默认折叠，展开后显示全部错误", async () => {
    const output = Array.from({ length: 12 }, (_, index) => `err-${index}`).join("\n");
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "tool-err",
        toolCallId: "tc-err",
        toolName: "bash",
        args: { command: "false" },
        status: "error",
        isError: true,
        output,
        ts: 1,
      },
    ]);
    expect(screen.queryByText(/err-0/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "展开 12 行" }));
    expect(screen.getByText(/err-11/)).toBeTruthy();
  });

  it("运行中的工具不喊「无输出」", async () => {
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "tool-running",
        toolCallId: "tc-running",
        toolName: "bash",
        args: { command: "npm test" },
        status: "running",
        ts: 1,
      },
    ]);
    expect(screen.queryByText("无输出")).toBeNull();
    expect(screen.getByText("运行中")).toBeTruthy();
  });

  it("工具卡片显示审批结果徽标", async () => {
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "tool-1",
        toolCallId: "tc-1",
        toolName: "edit",
        args: { path: "src/a.ts" },
        status: "ok",
        output: "ok",
        approval: "applied",
        ts: 1,
      },
    ]);
    expect(screen.getByText("已应用")).toBeTruthy();
  });

  it("危险 shell 允许运行后显示「已批准」，不是「已拒绝」", async () => {
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "tool-bash",
        toolCallId: "tc-bash",
        toolName: "bash",
        args: { command: "rm -rf build" },
        status: "ok",
        output: "done",
        approval: "approved",
        ts: 1,
      },
    ]);
    expect(screen.getByText("已批准")).toBeTruthy();
    expect(screen.queryByText("已拒绝")).toBeNull();
  });

  it("MCP 工具卡片：显示工具名 + 首个字符串参数与输出", async () => {
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "tool-mcp",
        toolCallId: "tc-mcp",
        toolName: "mcp__mock__echo",
        args: { text: "hello" },
        status: "ok",
        output: "echo: hello",
        ts: 1,
      },
    ]);
    expect(screen.getByText("mcp__mock__echo · hello")).toBeTruthy();
    expect(screen.queryByText("echo: hello")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "展开 1 行" }));
    expect(screen.getByText("echo: hello")).toBeTruthy();
  });

  it("MCP 摘要支持数组参数并截断", async () => {
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "tool-mcp-arr",
        toolCallId: "tc-mcp-arr",
        toolName: "mcp__mock__search",
        args: { query: ["a", "b"] },
        status: "ok",
        output: "ok",
        ts: 1,
      },
    ]);
    expect(screen.getByText("mcp__mock__search · a b")).toBeTruthy();
  });

  it("非内置的未知工具也走兜底卡片（参数摘要 + 输出）", async () => {
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "tool-web",
        toolCallId: "tc-web",
        toolName: "web_search",
        args: { query: "pi bridge" },
        status: "ok",
        output: "results",
        ts: 1,
      },
    ]);
    expect(screen.getByText("web_search")).toBeTruthy();
    expect(screen.getByText('{"query":"pi bridge"}')).toBeTruthy();
    expect(screen.queryByText("results")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "展开 1 行" }));
    expect(screen.getByText("results")).toBeTruthy();
  });

  it("主 agent 的 pi_subagent 工具卡片：显示角色与任务摘要", async () => {
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "tool-sub",
        toolCallId: "tc-sub",
        toolName: "pi_subagent",
        args: { task: "审一下这个 diff", role: "review" },
        status: "ok",
        output: "发现一处边界条件缺失",
        ts: 1,
      },
    ]);
    expect(screen.getByText("review · 审一下这个 diff")).toBeTruthy();
    expect(screen.queryByText("发现一处边界条件缺失")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "展开 1 行" }));
    expect(screen.getByText("发现一处边界条件缺失")).toBeTruthy();
  });

  it("子代理失败：卡片显示失败原因与执行过程", async () => {
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "pi-agent-fail",
        toolCallId: "pi-agent-fail",
        toolName: "pi-agent",
        args: { task: "找出登录入口", role: "explore" },
        status: "error",
        isError: true,
        output: "pi exited with code 1 before finishing",
        agentError: "pi exited with code 1 before finishing",
        trace: [
          { kind: "text", text: "先看 **路由入口**" },
          { kind: "tool", id: "t1", tool: "grep", args: { pattern: "login" }, status: "error", output: "no matches" },
        ],
        ts: 1,
      },
    ]);
    expect(screen.getByText("失败原因")).toBeTruthy();
    // 失败原因块与输出区各出现一次，都属于"能看见原因"。
    expect(screen.getAllByText("pi exited with code 1 before finishing").length).toBeGreaterThan(0);
    // 结束态默认折叠，点开回看。
    fireEvent.click(screen.getByText("执行过程（2 步）"));
    expect(screen.getByText("隐藏执行过程")).toBeTruthy();
    // 文字步骤按 Markdown 渲染。
    expect(screen.getByText("路由入口").tagName).toBe("STRONG");
  });

  it("主 agent 的 pi_subagent 卡片也能展开执行过程与失败原因", async () => {
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "tool-sub2",
        toolCallId: "tc-sub2",
        toolName: "pi_subagent",
        args: { task: "审一下", role: "review" },
        status: "error",
        isError: true,
        output: "子代理报告",
        agentError: "pi exited with code 1",
        trace: [
          { kind: "text", text: "先看 **路由**" },
          { kind: "tool", id: "t1", tool: "grep", args: { pattern: "login" }, status: "ok", output: "hit" },
        ],
        ts: 1,
      },
    ]);
    expect(screen.getByText("失败原因")).toBeTruthy();
    fireEvent.click(screen.getByText("执行过程（2 步）"));
    expect(screen.getByText("grep")).toBeTruthy();
    expect(screen.getByText("路由").tagName).toBe("STRONG");
  });

  it("子代理运行但 phase 仍为 thinking 时，状态仍是工作中", async () => {
    await mountWith(readyState({ run: "running", phase: { kind: "thinking" } }), [
      {
        kind: "tool",
        id: "pi-agent-live",
        toolCallId: "pi-agent-live",
        toolName: "pi-agent",
        args: { task: "找入口" },
        status: "running",
        trace: [],
        ts: 1,
      },
    ]);
    expect(screen.getByText("工作中")).toBeTruthy();
  });

  it("子代理运行中默认折叠，点按钮才展开", async () => {
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "pi-agent-live",
        toolCallId: "pi-agent-live",
        toolName: "pi-agent",
        args: { task: "找入口" },
        status: "running",
        trace: [{ kind: "tool", id: "t1", tool: "grep", args: { pattern: "login" }, status: "running" }],
        ts: 1,
      },
    ]);
    // 默认折叠，不主动展开。
    expect(screen.getByText("执行过程（1 步）")).toBeTruthy();
    expect(screen.queryByText("grep")).toBeNull();
    fireEvent.click(screen.getByText("执行过程（1 步）"));
    expect(screen.getByText("grep")).toBeTruthy();
    expect(screen.getByText("隐藏执行过程")).toBeTruthy();
  });

  it("子代理卡片：完成后可「发给 pi」，运行中可取消", async () => {
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "pi-agent-1",
        toolCallId: "pi-agent-1",
        toolName: "pi-agent",
        args: { task: "找出登录入口" },
        status: "ok",
        output: "入口在 src/auth.ts",
        ts: 1,
      },
      {
        kind: "tool",
        id: "pi-agent-2",
        toolCallId: "pi-agent-2",
        toolName: "pi-agent",
        args: { task: "看看测试" },
        status: "running",
        ts: 2,
      },
    ]);
    expect(screen.getByText("发给 pi")).toBeTruthy();
    expect(screen.getByText("取消")).toBeTruthy();
  });

  it("重试倒计时归零后显示「正在重试」，不再显示 0s", async () => {
    const base = readyState();
    await mountWith({
      ...base,
      retry: {
        attempt: 2,
        maxAttempts: 3,
        delayMs: 2000,
        errorMessage: "529",
        // 起点在很久以前 → 倒计时已经归零，但重试还没结束
        startedAt: Date.now() - 60_000,
      },
    });
    expect(screen.getByText(/正在重试/)).toBeTruthy();
    expect(screen.queryByText(/0s 后重试/)).toBeNull();
  });

  it("自动重试条显示次数/原因并可停止", async () => {
    await mountWith(
      readyState({
        retry: {
          attempt: 1,
          maxAttempts: 3,
          delayMs: 2000,
          errorMessage: "529 overloaded",
          startedAt: Date.now(),
        },
      }),
    );

    expect(screen.getByText(/重试中 1\/3/)).toBeTruthy();
    expect(screen.getByText("529 overloaded")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "停止重试" }));
    expect(postMessage).toHaveBeenCalledWith({ kind: "retry/abort" });
  });

  it("工作区未信任时显示黄条与信任入口", async () => {
    await mountWith(readyState({ trusted: false }));
    expect(screen.getByText(/工作区未信任/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "信任并继续" }));
    expect(postMessage).toHaveBeenCalledWith({ kind: "action", action: "trust" });
  });

  it("状态抽屉按需展开，显示 pid 与能力", async () => {
    await mountWith(
      readyState({
        process: { pid: 4321, restarts: 2, executable: "/bin/pi", rssBytes: 200 * 1024 * 1024 },
        capabilities: { models: true, thinking: false, commands: 3 },
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "详情" }));
    expect(await screen.findByText("4321")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
    expect(screen.getByText("200MB")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "收起" }));
    expect(screen.queryByText("4321")).toBeNull();
  });

  it("已有工具卡时不再渲染 assistant 的 toolCall 行（不重复）", async () => {
    await mountWith(readyState(), [
      {
        kind: "assistant",
        id: "a-tool",
        blocks: [{ kind: "toolcall", toolCallId: "c1", name: "bash", argsJson: "{}", done: true }],
        streaming: false,
        ts: 1,
      },
      {
        kind: "tool",
        id: "tool-c1",
        toolCallId: "c1",
        toolName: "bash",
        args: { command: "ls" },
        status: "ok",
        output: "ok",
        isError: false,
        ts: 2,
      },
    ]);
    expect(screen.getAllByText("bash")).toHaveLength(1);
  });

  it("系统提示直接渲染在消息流内，不再有浮动 toast / 关闭按钮", async () => {
    await mountWith(
      readyState({
        notices: [
          { id: "n-info", level: "info", text: "普通通知", ts: 1 },
          { id: "n-warn", level: "warn", text: "需要处理", ts: 2 },
        ],
      }),
      [{ kind: "user", id: "u1", text: "hi", ts: 1 }],
    );
    const info = document.querySelector('[data-notice-id="n-info"]');
    const warn = document.querySelector('[data-notice-id="n-warn"]');
    expect(info?.textContent).toContain("普通通知");
    expect(warn?.textContent).toContain("需要处理");
    expect(warn?.getAttribute("data-notice-level")).toBe("warn");
    expect(screen.queryByRole("button", { name: "关闭" })).toBeNull();
    // 最新一条系统提示由 App 的 polite 区域播报（D33）。
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toContain("需要处理");
  });

  it("空会话下系统提示仍在流内展示，并保留空态", async () => {
    await mountWith(
      readyState({ notices: [{ id: "n-empty", level: "info", text: "已切换会话", ts: 1 }] }),
    );
    expect(document.querySelector('[data-notice-id="n-empty"]')?.textContent).toContain("已切换会话");
    expect(screen.getByText("开始新对话")).toBeTruthy();
  });

  it("系统提示按锚点插在工具卡之间，并保持同锚点创建顺序", async () => {
    await mountWith(
      readyState({
        notices: [
          { id: "n-mid", level: "info", text: "切换提示", ts: 2000, afterId: "t1" },
          { id: "n-mid2", level: "info", text: "第二条提示", ts: 2001, afterId: "t1" },
        ],
      }),
      [
        {
          kind: "tool",
          id: "t1",
          toolCallId: "c1",
          toolName: "read",
          args: { path: "a.ts" },
          status: "ok",
          output: "a",
          isError: false,
          ts: 1,
        },
        {
          kind: "tool",
          id: "t2",
          toolCallId: "c2",
          toolName: "read",
          args: { path: "b.ts" },
          status: "ok",
          output: "b",
          isError: false,
          ts: 2,
        },
      ],
    );
    const order = Array.from(
      screen.getByRole("log").querySelectorAll("[data-node-id],[data-notice-id]"),
    ).map((element) => element.getAttribute("data-node-id") ?? element.getAttribute("data-notice-id"));
    expect(order).toEqual(["t1", "n-mid", "n-mid2", "t2"]);
  });

  it("锚点已被裁剪/缺失的提示归入消息流最前", async () => {
    await mountWith(
      readyState({ notices: [{ id: "n-lost", level: "error", text: "旧错误", ts: 1000, afterId: "gone" }] }),
      [
        { kind: "user", id: "u1", text: "第一条消息", ts: 2000 },
        { kind: "user", id: "u2", text: "第二条消息", ts: 3000 },
      ],
    );
    const order = Array.from(
      screen.getByRole("log").querySelectorAll("[data-node-id],[data-notice-id]"),
    ).map((element) => element.getAttribute("data-node-id") ?? element.getAttribute("data-notice-id"));
    expect(order).toEqual(["n-lost", "u1", "u2"]);
  });

  it("系统提示到期自动消失；error 常驻，且不再回退播报旧错误", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(100_000);
      await mountWith(
        readyState({
          notices: [
            { id: "n-err-old", level: "error", text: "旧错误", ts: 50_000 },
            { id: "n-exp", level: "info", text: "已切换会话", ts: 100_000, ttlMs: 8_000 },
          ],
        }),
      );
      expect(document.querySelector('[data-notice-id="n-exp"]')).not.toBeNull();
      expect(document.querySelector('[data-notice-id="n-err-old"]')).not.toBeNull();
      expect(document.querySelector('[aria-live="polite"]')?.textContent).toContain("已切换会话");
      act(() => {
        vi.advanceTimersByTime(8_000);
      });
      expect(document.querySelector('[data-notice-id="n-exp"]')).toBeNull();
      expect(document.querySelector('[data-notice-id="n-err-old"]')).not.toBeNull();
      const polite = document.querySelector('[aria-live="polite"]')?.textContent ?? "";
      expect(polite).not.toContain("已切换会话");
      expect(polite).not.toContain("旧错误");
    } finally {
      vi.useRealTimers();
    }
  });

  it("跨会话复用相同提示 id 时仍按 id+ts 识别新提示并播报", async () => {
    const base = readyState({
      notices: [{ id: "notice-1", level: "info", text: "旧会话提示", ts: 1000 }],
    });
    await mountWith(base);
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toContain("旧会话提示");

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "state",
            state: {
              ...base,
              notices: [
                { id: "notice-1", level: "info", text: "新会话提示", ts: 2000, ttlMs: 8_000 },
              ],
            },
          },
        }),
      );
    });
    const polite = document.querySelector('[aria-live="polite"]')?.textContent ?? "";
    expect(polite).toContain("新会话提示");
    expect(polite).not.toContain("旧会话提示");
  });

  it("宿主状态里的非法 ttlMs / afterId 被拦截", async () => {
    const base = readyState();
    await mountWith(base);
    const invalid = [
      { id: "n-bad-str", level: "info", text: "x", ts: 1, ttlMs: "8s" },
      { id: "n-bad-neg", level: "info", text: "x", ts: 1, ttlMs: -1 },
      { id: "n-bad-float", level: "info", text: "x", ts: 1, ttlMs: 0.5 },
      { id: "n-bad-after", level: "info", text: "x", ts: 1, afterId: "" },
      { id: "n-bad-after2", level: "info", text: "x", ts: 1, afterId: 42 },
    ];
    for (const notice of invalid) {
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent("message", {
            data: { kind: "state", state: { ...base, notices: [notice] } },
          }),
        );
      });
      expect(useAppStore.getState().state.notices).toEqual(base.notices);
    }
  });

  it("危险命令审批卡：显示命中规则，选项本地化为「运行 / 编辑后运行」", async () => {
    await mountWith(
      readyState({
        dialogs: [
          {
            id: "d-danger",
            method: "select",
            title: "pi-bridge:proposal:tc-danger",
            options: ["Run", "Edit & run", "Reject"],
            proposal: {
              toolName: "bash",
              command: "rm -rf /tmp/build",
              files: [],
              reason: "命中规则：\\\\brm\\\\s+",
            },
          },
        ],
      }),
    );

    expect(screen.getByText(/命中规则/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "运行" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "编辑后运行" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "驳回" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "编辑后运行" }));
    expect(postMessage).toHaveBeenCalledWith({
      kind: "dialog/respond",
      id: "d-danger",
      response: { value: "Edit & run" },
    });
  });

  it("写入卡片结束后有「查看 diff ↗」，点击按 toolCallId 请求（F01）", async () => {
    await mountWith(readyState(), [
      {
        kind: "tool",
        id: "tool-edit-done",
        toolCallId: "tc-edit-done",
        toolName: "edit",
        args: { path: "src/a.ts" },
        status: "ok",
        output: "ok",
        approval: "applied",
        ts: 1,
      },
      {
        kind: "tool",
        id: "tool-edit-running",
        toolCallId: "tc-edit-running",
        toolName: "edit",
        args: { path: "src/b.ts" },
        status: "running",
        ts: 2,
      },
    ]);

    // 结束的写入卡片有入口（只有一个：运行中的没有）
    const buttons = screen.getAllByRole("button", { name: /查看 diff/ });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0] as HTMLElement);
    expect(postMessage).toHaveBeenCalledWith({ kind: "tool/open-diff", toolCallId: "tc-edit-done" });
  });

  it("没有文件的提案（MCP）不显示「审阅 diff」入口", async () => {
    await mountWith(
      readyState({
        dialogs: [
          {
            id: "d-mcp-2",
            method: "select",
            title: "pi-bridge:proposal:tc-mcp-2",
            options: ["Apply", "Reject"],
            proposal: { toolName: "mcp__x__y", command: null, files: [], argsPreview: "{}" },
          },
        ],
      }),
    );
    expect(screen.queryByRole("button", { name: /审阅/ })).toBeNull();
  });

  it("MCP 工具审批卡显示工具名与参数摘要（F03）", async () => {
    await mountWith(
      readyState({
        dialogs: [
          {
            id: "d-mcp",
            method: "select",
            title: "pi-bridge:proposal:tc-mcp",
            options: ["Apply", "Reject"],
            proposal: {
              toolName: "mcp__github__create_issue",
              command: null,
              files: [],
              argsPreview: '{"owner":"wrtx-dev","title":"bug"}',
            },
          },
        ],
      }),
    );

    expect(screen.getByText(/mcp__github__create_issue/)).toBeTruthy();
    expect(screen.getByText(/wrtx-dev/)).toBeTruthy();
  });

  it("ask_questions 问卷一次显示多题，提交 JSON 答案", async () => {
    await mountWith(
      readyState({
        dialogs: [
          {
            id: "d-ask",
            method: "askForm",
            title: "用哪个数据库？",
            questions: [
              {
                id: "db",
                question: "用哪个数据库？",
                options: [{ label: "SQLite" }, { label: "Postgres" }],
              },
              { id: "note", question: "其它要求", options: [], allowOther: true },
            ],
          },
        ],
      }),
    );

    expect(screen.getByText("用哪个数据库？")).toBeTruthy();
    expect(screen.getByText("其它要求")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /SQLite/ }));
    fireEvent.change(screen.getByPlaceholderText("或直接输入答案"), { target: { value: "要迁移脚本" } });
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    expect(postMessage).toHaveBeenCalledWith({
      kind: "dialog/respond",
      id: "d-ask",
      response: { value: JSON.stringify({ db: "SQLite", note: "要迁移脚本" }) },
    });
  });

  it("多道单选题的 radio 按题目分组（同名不会互相取消）（T154）", async () => {
    await mountWith(
      readyState({
        dialogs: [
          {
            id: "d-ask-2",
            method: "askForm",
            title: "两个选择",
            questions: [
              {
                id: "db",
                question: "用哪个数据库？",
                options: [{ label: "SQLite" }, { label: "Postgres" }],
              },
              {
                id: "pkg",
                question: "用哪个包管理器？",
                options: [{ label: "npm" }, { label: "pnpm" }],
              },
            ],
          },
        ],
      }),
    );
    const sqlite = screen.getByRole("radio", { name: /SQLite/ }) as HTMLInputElement;
    const postgres = screen.getByRole("radio", { name: /Postgres/ }) as HTMLInputElement;
    const npm = screen.getByRole("radio", { name: /^npm$/ }) as HTMLInputElement;
    const pnpm = screen.getByRole("radio", { name: /^pnpm$/ }) as HTMLInputElement;
    // 同一题同名，不同题不同名（否则第二题的选择会原生取消第一题）
    expect(sqlite.name).toBe(postgres.name);
    expect(npm.name).toBe(pnpm.name);
    expect(sqlite.name).not.toBe(npm.name);
    expect(sqlite.name).not.toBe("");
    // 真实回归：先选第一题再选第二题，第一题不能被原生取消；提交应包含两题答案
    fireEvent.click(sqlite);
    fireEvent.click(npm);
    expect(sqlite.checked).toBe(true);
    expect(npm.checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "提交" }));
    const respondCall = postMessage.mock.calls
      .map((args) => args[0] as { kind?: string; id?: string; response?: { value?: string } })
      .find((message) => message.kind === "dialog/respond" && message.id === "d-ask-2");
    expect(JSON.parse(respondCall?.response?.value ?? "{}")).toEqual({ db: "SQLite", pkg: "npm" });
  });

  it("askForm 选项与自定义答案互斥，不会勾着选项却回文本", async () => {
    await mountWith(
      readyState({
        dialogs: [
          {
            id: "d-ask-exclusive",
            method: "askForm",
            title: "选择或输入",
            questions: [
              {
                id: "q",
                question: "选择或输入",
                options: [{ label: "A" }],
                allowOther: true,
              },
            ],
          },
        ],
      }),
    );
    fireEvent.click(screen.getByRole("radio", { name: /A/ }));
    fireEvent.change(screen.getByPlaceholderText("或直接输入答案"), { target: { value: "自定义" } });
    expect((screen.getByRole("radio", { name: /A/ }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "提交" }));
    expect(postMessage).toHaveBeenCalledWith({
      kind: "dialog/respond",
      id: "d-ask-exclusive",
      response: { value: JSON.stringify({ q: "自定义" }) },
    });
  });

  it("3 题以上用向导：上一步保留答案，最后确认后提交", async () => {
    await mountWith(
      readyState({
        dialogs: [
          {
            id: "d-wizard",
            method: "askForm",
            title: "第一题",
            questions: [
              { id: "q1", question: "第一题", options: [{ label: "A1" }, { label: "A2" }] },
              { id: "q2", question: "第二题", options: [{ label: "B1" }, { label: "B2" }] },
              { id: "q3", question: "第三题", options: [], allowOther: true },
            ],
          },
        ],
      }),
    );

    expect(screen.getByText("第 1 / 3 题")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /A1/ }));
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    expect(screen.getByText("第 2 / 3 题")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "上一步" }));
    expect((screen.getByRole("radio", { name: /A1/ }) as HTMLInputElement).checked).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    fireEvent.click(screen.getByRole("radio", { name: /B2/ }));
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    fireEvent.change(screen.getByPlaceholderText("或直接输入答案"), { target: { value: "自由答案" } });
    fireEvent.click(screen.getByRole("button", { name: "确认答案" }));
    expect(screen.getByText("自由答案")).toBeTruthy();
    // 确认页可以回退修改，不是只能取消。
    fireEvent.click(screen.getByRole("button", { name: "上一步" }));
    expect(screen.getByText("第 3 / 3 题")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "确认答案" }));
    fireEvent.click(screen.getByRole("button", { name: "提交" }));
    expect(postMessage).toHaveBeenCalledWith({
      kind: "dialog/respond",
      id: "d-wizard",
      response: { value: JSON.stringify({ q1: "A1", q2: "B2", q3: "自由答案" }) },
    });
  });

  it("多选降级渲染成 checkbox，勾选后回包是编号串", async () => {
    await mountWith(
      readyState({
        dialogs: [
          {
            id: "d-multi",
            method: "multiSelect",
            title: "哪些平台需要发布？",
            question: "哪些平台需要发布？",
            options: [
              { label: "macOS", description: "桌面端" },
              { label: "Windows", description: "桌面端" },
              { label: "Linux", description: "服务器" },
            ],
            instructions: 'Enter the numbers of all that apply (e.g. "1,3").',
          },
        ],
      }),
    );

    expect(screen.getByText("哪些平台需要发布？")).toBeTruthy();
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);

    fireEvent.click(screen.getAllByRole("checkbox")[0] as HTMLElement);
    fireEvent.click(screen.getAllByRole("checkbox")[2] as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    expect(postMessage).toHaveBeenCalledWith({
      kind: "dialog/respond",
      id: "d-multi",
      response: { value: "1,3" },
    });
  });

  it("多选支持自定义答案：勾选与文本一起回包", async () => {
    await mountWith(
      readyState({
        dialogs: [
          {
            id: "d-multi2",
            method: "multiSelect",
            title: "哪些平台需要发布？",
            question: "哪些平台需要发布？",
            options: [{ label: "macOS" }, { label: "Linux" }],
          },
        ],
      }),
    );

    fireEvent.click(screen.getAllByRole("checkbox")[1] as HTMLElement);
    fireEvent.change(screen.getByLabelText("自定义答案（可选）"), { target: { value: "顺便发到内网" } });
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    expect(postMessage).toHaveBeenCalledWith({
      kind: "dialog/respond",
      id: "d-multi2",
      response: { value: "2; 顺便发到内网" },
    });
  });

  it("输入框 ↑ 调出历史消息，↓ 翻回后恢复草稿", async () => {
    await mountWith(readyState(), [
      { kind: "user", id: "u1", text: "第一条", ts: 1 },
      { kind: "assistant", id: "a1", blocks: [], streaming: false, ts: 2 },
      { kind: "user", id: "u2", text: "第二条", ts: 3 },
    ]);

    const textarea = screen.getByLabelText("给 pi 发消息…") as HTMLTextAreaElement;
    // 先写一段草稿：翻历史要能回来。
    fireEvent.change(textarea, { target: { value: "未发送的草稿" } });
    textarea.setSelectionRange(0, 0);

    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("第二条");
    expect(screen.getByText("历史 2/2 · Esc 退出")).toBeTruthy();

    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("第一条");
    expect(screen.getByText("历史 1/2 · Esc 退出")).toBeTruthy();

    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    expect(textarea.value).toBe("第二条");

    // 翻过最新一条 → 回到进入前的草稿，并退出浏览。
    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    expect(textarea.value).toBe("未发送的草稿");
    expect(screen.queryByText(/历史 \d+\/\d+/)).toBeNull();
  });

  it("历史浏览中 Esc 退出并恢复草稿（不中止运行）", async () => {
    await mountWith(readyState(), [{ kind: "user", id: "u1", text: "上一条", ts: 1 }]);
    const textarea = screen.getByLabelText("给 pi 发消息…") as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: "草稿" } });
    textarea.setSelectionRange(0, 0);
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("上一条");

    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(textarea.value).toBe("草稿");
    expect(postMessage).not.toHaveBeenCalledWith({ kind: "abort" });
  });

  it("光标不在开头时 ↑ 不抢历史导航", async () => {
    await mountWith(readyState(), [{ kind: "user", id: "u1", text: "上一条", ts: 1 }]);
    const textarea = screen.getByLabelText("给 pi 发消息…") as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: "多行草稿" } });
    textarea.setSelectionRange(2, 2);
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("多行草稿");
  });

  it("状态抽屉显示环境行：本地显示「本地」，远端显示 remoteName", async () => {
    await mountWith(readyState());
    fireEvent.click(screen.getByRole("button", { name: "详情" }));
    expect(screen.getByText("本地")).toBeTruthy();

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", { data: { kind: "state", state: readyState({ remoteName: "SSH: build-host" }) } }),
      );
    });
    expect(screen.getByText("SSH: build-host")).toBeTruthy();
  });

  it("状态抽屉显示自动批复策略（按档位显示有/—）", async () => {
    await mountWith(
      readyState({
        settings: { ...readyState().settings, approval: { write: "autoApprove", bash: "deny-dangerous", other: "off" } },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "详情" }));
    expect(screen.getByText(/写入\s自动批复/)).toBeTruthy();
    expect(screen.getByText(/shell\s拒绝危险/)).toBeTruthy();
  });

  it("RSS 超过阈值时提供重启入口", async () => {
    await mountWith(
      readyState({
        process: { pid: 4321, restarts: 0, executable: "/bin/pi", rssBytes: 2 * 1024 ** 3 },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "详情" }));
    fireEvent.click(screen.getByRole("button", { name: "重启会话" }));
    expect(postMessage).toHaveBeenCalledWith({ kind: "action", action: "restart" });
  });

  it("RSS 不可用时隐藏状态行", async () => {
    await mountWith(
      readyState({
        process: { pid: 4321, restarts: 0, executable: "/bin/pi", rssBytes: null },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "详情" }));
    expect(screen.queryByText("内存 (RSS)")).toBeNull();
  });

  it("运行态变化通过 assertive 区域播报", async () => {
    await mountWith(readyState({ run: "running" }));
    const live = document.querySelector('[aria-live="assertive"]');
    expect(live?.textContent).toBe("运行中…");

    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: { kind: "state", state: readyState({ run: "waiting-user" }) } }));
    });
    expect(document.querySelector('[aria-live="assertive"]')?.textContent).toBe("等待你操作");
  });

  it("挂载后向宿主报到一次", async () => {
    await mountWith(readyState());
    expect(postMessage).toHaveBeenCalledWith({ kind: "webview/ready" });
  });

  it("渲染会话名、用户消息与工具卡片", async () => {
    await mountWith(readyState(), [
      { kind: "user", id: "u1", text: "列出当前目录的文件", ts: 1 },
      {
        kind: "tool",
        id: "tool-1",
        toolCallId: "call-1",
        toolName: "bash",
        args: { command: "ls -la" },
        status: "ok",
        output: "total 8\nAGENTS.md",
        durationMs: 17,
        ts: 2,
      },
      {
        kind: "assistant",
        id: "a1",
        blocks: [{ kind: "text", text: "文件如下：\n```text\nAGENTS.md\n```", done: true }],
        streaming: false,
        stopReason: "stop",
        usage: { input: 10, output: 5, total: 15, cost: 0.001 },
        ts: 3,
      },
    ]);

    expect(screen.getByText("列出当前目录的文件")).toBeTruthy();
    expect(screen.getByText("bash")).toBeTruthy();
    expect(screen.getAllByText(/AGENTS\.md/).length).toBeGreaterThan(0);
    expect(screen.getByText("1k/200k")).toBeTruthy();
  });

  it("空会话显示最近会话与新建会话；可切入历史会话", async () => {
    await mountWith(
      readyState({
        recentSessions: [{ file: "/sessions/a.jsonl", label: "登录测试修复", meta: "sonnet · 2 分钟前" }],
      }),
    );

    expect(screen.getByText("开始新对话")).toBeTruthy();
    expect(screen.getByText("登录测试修复")).toBeTruthy();

    fireEvent.click(screen.getByText("登录测试修复"));
    expect(postMessage).toHaveBeenCalledWith({ kind: "session/open", file: "/sessions/a.jsonl" });

    fireEvent.click(screen.getByRole("button", { name: "＋ 新建会话" }));
    expect(postMessage).toHaveBeenCalledWith({ kind: "action", action: "new-session" });
  });

  it("输入框左上角的 + 请求宿主打开文件选择器", async () => {
    await mountWith(readyState());
    const attach = screen.getByRole("button", { name: "添加文件" });
    expect(attach.textContent).toBe("+");

    fireEvent.click(attach);
    expect(postMessage).toHaveBeenCalledWith({ kind: "composer/attach" });
  });

  it("编辑器「Add to Pi Bridge」把文本追加到输入框（不覆盖草稿）", async () => {
    await mountWith(readyState());
    const textarea = screen.getByLabelText("给 pi 发消息…") as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: "已有草稿" } });
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { kind: "composer/append", text: "@src/a.ts\n\n```ts\nconst a = 1;\n```" },
        }),
      );
    });

    expect(textarea.value.startsWith("已有草稿")).toBe(true);
    expect(textarea.value).toContain("@src/a.ts");
    expect(textarea.value).toContain("const a = 1;");
  });

  it("宿主插入 @path 时追加到输入框", async () => {
    await mountWith(readyState());
    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" }) as HTMLTextAreaElement;

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", { data: { kind: "composer/mention", path: "src/a.ts" } }),
      );
    });

    await waitFor(() => expect(textarea.value).toBe("@src/a.ts "));
  });



  it("助手消息渲染 Markdown（标题/粗体/列表/行内代码）", async () => {
    await mountWith(readyState(), [
      {
        kind: "assistant",
        id: "a-md",
        blocks: [
          {
            kind: "text",
            text: "# 标题\n\n**粗体** 和 `code`\n\n- 一\n- 二",
            done: true,
          },
        ],
        streaming: false,
        stopReason: "stop",
        ts: 1,
      },
    ]);

    expect(screen.getByText("标题")).toBeTruthy();
    expect(document.querySelector("strong")?.textContent).toBe("粗体");
    expect(document.querySelector("code")?.textContent).toBe("code");
    expect(screen.getByText("一")).toBeTruthy();
    expect(screen.getByText("二")).toBeTruthy();
  });

  it("Markdown 链接点击交给宿主 openExternal", async () => {
    await mountWith(readyState(), [
      {
        kind: "assistant",
        id: "a-link",
        blocks: [{ kind: "text", text: "看 [文档](https://example.com/x)", done: true }],
        streaming: false,
        stopReason: "stop",
        ts: 1,
      },
    ]);

    fireEvent.click(screen.getByText("文档"));
    expect(postMessage).toHaveBeenCalledWith({ kind: "link/open", url: "https://example.com/x" });
  });

  it("输入区状态只有工作中/等待输入两态", async () => {
    const base = readyState();
    await mountWith({
      ...base,
      run: "running",
      runStartedAt: Date.now() - 3000,
      phase: { kind: "tool", tool: "bash" },
    });

    expect(screen.getByText("工作中")).toBeTruthy();
    expect(screen.queryByText("调用 bash")).toBeNull();

    // 空闲：回到等待输入
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { kind: "state", state: { ...base, run: "idle", runStartedAt: null, phase: null } },
        }),
      );
    });
    expect(screen.getByText("等待输入")).toBeTruthy();
  });

  it("等待回答时显示等待输入", async () => {
    const base = readyState();
    await mountWith({ ...base, run: "waiting-user", phase: { kind: "waiting" }, dialogs: [] });
    expect(screen.getByText("等待输入")).toBeTruthy();
  });

  it("连接未就绪时不显示输入区状态", async () => {
    await mountWith(readyState({ connection: "starting", run: "idle" }));
    expect(screen.queryByText("等待输入")).toBeNull();
  });

  it("运行中即使还没有 stats，状态行也显示运行态", async () => {
    const base = readyState();
    await mountWith({ ...base, run: "running", stats: null });
    // 状态行自身要有运行态（不能只靠屏幕外的播报区）
    const statusLine = document.querySelector('[class*="statusLine"]');
    expect(statusLine?.textContent).toContain("运行中");
  });

  it("输入框上方有自动批复快捷开关，点击只切换对应档位", async () => {
    await mountWith(readyState());
    const write = screen.getByRole("button", { name: /写入/ });
    const bash = screen.getByRole("button", { name: /shell/ });

    // 默认写盘=预览；点击循环到下一档（逐工具）。
    expect(write.textContent).toContain("预览");
    expect(bash.textContent).toContain("拒绝危险");

    fireEvent.click(write);
    expect(postMessage).toHaveBeenCalledWith({ kind: "approval/mode", key: "write", value: "perTool" });

    // 宿主回写状态后按钮变成选中态
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "state",
            state: readyState({
              settings: { ...readyState().settings, approval: { write: "autoApprove", bash: "deny-dangerous", other: "off" } },
            }),
          },
        }),
      );
    });
    expect(screen.getByRole("button", { name: /写入/ }).textContent).toContain("自动批复");
  });

  it("输入提示在输入框上方", async () => {
    await mountWith(readyState());
    const hint = screen.getByText("Enter 发送 · Shift+Enter 换行 · ↑ 历史");
    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" });
    expect(hint.compareDocumentPosition(textarea) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("队列条列出所有排队消息（steering 在前，followUp 在后）", async () => {
    await mountWith(
      readyState({
        queue: {
          steering: ["先跑单测", "再看 lint"],
          followUp: ["最后更新文档", "提交并推送"],
        },
      }),
    );

    // 四条消息都要在，不能只显示首条
    for (const text of ["先跑单测", "再看 lint", "最后更新文档", "提交并推送"]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    // 头部是分组计数
    expect(screen.getByText("插话 2 · 后续 2")).toBeTruthy();
    // 每行都带自己的标签
    expect(screen.getAllByText("插话")).toHaveLength(2);
    expect(screen.getAllByText("后续")).toHaveLength(2);
  });

  it("用户消息显示图片数量，队列条可一键清空", async () => {
    await mountWith(
      readyState({ queue: { steering: ["换个方向"], followUp: [] } }),
      [{ kind: "user", id: "u-img", text: "看看这两张", ts: 1, imageCount: 2 }],
    );

    expect(screen.getByText("🖼 2 张图片")).toBeTruthy();
    // 头部是分组计数，行内是标签：两处都出现"插话"，用精确文本各取一处。
    expect(screen.getByText("插话 1")).toBeTruthy();
    expect(screen.getByText("换个方向")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "清空" }));
    expect(postMessage).toHaveBeenCalledWith({ kind: "queue/clear" });
  });

  it("模型与 thinking 下拉在输入区，切换时回传意图（D20）", async () => {
    await mountWith(readyState());

    const modelSelect = screen.getByRole("combobox", { name: "模型" }) as HTMLSelectElement;
    expect(modelSelect.value).toBe("test/claude-test");
    expect(within(modelSelect).getByText("Other Model")).toBeTruthy();
    fireEvent.change(modelSelect, { target: { value: "test/other" } });
    expect(postMessage).toHaveBeenCalledWith({ kind: "set-model", provider: "test", modelId: "other" });

    const thinkingSelect = screen.getByRole("combobox", { name: "推理等级" }) as HTMLSelectElement;
    expect(thinkingSelect.value).toBe("high");
    fireEvent.change(thinkingSelect, { target: { value: "low" } });
    expect(postMessage).toHaveBeenCalledWith({ kind: "set-thinking", level: "low" });
  });

  it("历史提取只取用户消息、去空白、连续去重、留最近 100 条（T156）", () => {
    const node = (id: string, text: string) => ({
      id,
      kind: "user" as const,
      text,
      ts: 0,
    });
    const messages = [
      node("u1", "  你好  "),
      node("u2", "你好"),
      { id: "a1", kind: "assistant" as const, blocks: [], streaming: false, ts: 0 },
      node("u3", "   "),
      node("u4", "第二条"),
      node("g1", "[[pi-goal]]A goal is now active for this session."),
      node("g2", "[[pi-goal]]Continue working toward the active goal.\n\nRound: 2/50"),
    ];
    expect(historyFromMessages(messages)).toEqual(["你好", "第二条"]);
    const many = Array.from({ length: 130 }, (_, index) => node(`m${index}`, `msg-${index}`));
    const history = historyFromMessages(many);
    expect(history).toHaveLength(100);
    expect(history[0]).toBe("msg-30");
    expect(history[99]).toBe("msg-129");
  });

  it("宿主消息形状校验：畸形消息被丢弃不影响后续渲染（T222）", async () => {
    await mountWith(readyState());
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { kind: "transcript", ops: [{ kind: "reset", nodes: "bad" }], rev: 2 },
        }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { kind: "transcript", ops: [{ kind: "upsert", index: 1.5, node: null }], rev: 3 },
        }),
      );
      window.dispatchEvent(new MessageEvent("message", { data: { kind: "state", state: {} } }));
      window.dispatchEvent(
        new MessageEvent("message", { data: { kind: "composer/pill", pill: { id: "x", kind: "selection" } } }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { kind: "completion/result", requestId: "r", items: [{ label: "missing insert" }] },
        }),
      );
      // 过浅校验会放行但渲染会崩的节点（assistant 缺 blocks / tool 缺 args）也必须被丢弃。
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "transcript",
            ops: [
              {
                kind: "reset",
                nodes: [
                  { kind: "assistant", id: "bad-a", ts: 1 },
                  { kind: "tool", id: "bad-t", toolCallId: "c", toolName: "bash", status: "ok", ts: 2 },
                  { kind: "assistant", id: "bad-a2", blocks: [{ kind: "text" }], streaming: false, ts: 3 },
                ],
              },
            ],
            rev: 4,
          },
        }),
      );
    });
    expect(useAppStore.getState().messages).toHaveLength(0);
    expect(useAppStore.getState().pills).toHaveLength(0);
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "transcript",
            ops: [{ kind: "reset", nodes: [{ kind: "user", id: "u1", text: "正常消息", ts: 1 }] }],
          },
        }),
      );
    });
    expect(await screen.findByText("正常消息")).toBeTruthy();
  });

  it("divider/error 节点没有 ts 也能通过校验并持续渲染后续消息（T248）", async () => {
    await mountWith(readyState());
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "transcript",
            ops: [
              {
                kind: "reset",
                nodes: [
                  { kind: "user", id: "u1", text: "第一问", ts: 1 },
                  { kind: "divider", id: "c1", variant: "compaction", detail: "auto" },
                  { kind: "error", id: "e1", text: "extension boom" },
                ],
              },
            ],
            rev: 1,
          },
        }),
      );
    });
    expect(await screen.findByText("第一问")).toBeTruthy();
    expect(useAppStore.getState().messages.map((node) => node.kind)).toEqual(["user", "divider", "error"]);

    // 含无 ts 节点的包不能被整条丢弃：rev 必须继续递增，后续用户/助手消息照常显示。
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "transcript",
            ops: [{ kind: "upsert", index: 3, node: { kind: "user", id: "u2", text: "第二问", ts: 2 } }],
            rev: 2,
          },
        }),
      );
    });
    expect(await screen.findByText("第二问")).toBeTruthy();
    expect(postMessage).not.toHaveBeenCalledWith({ kind: "webview/resync" });
  });

  it("divider 各变体与 upsert 无 ts 节点都能通过（T248/T250）", async () => {
    await mountWith(readyState());
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "transcript",
            ops: [
              {
                kind: "reset",
                nodes: [
                  { kind: "user", id: "u1", text: "消息一", ts: 1 },
                  { kind: "divider", id: "d1", variant: "branch" },
                  { kind: "divider", id: "d2", variant: "trimmed", detail: "12" },
                  { kind: "divider", id: "d3", variant: "aborted" },
                ],
              },
            ],
            rev: 1,
          },
        }),
      );
    });
    expect(await screen.findByText("消息一")).toBeTruthy();
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "transcript",
            ops: [
              { kind: "upsert", index: 4, node: { kind: "divider", id: "d4", variant: "compaction", detail: "auto" } },
              { kind: "upsert", index: 5, node: { kind: "error", id: "e1", text: "extension boom" } },
            ],
            rev: 2,
          },
        }),
      );
    });
    expect(useAppStore.getState().messages.map((node) => node.kind)).toEqual([
      "user",
      "divider",
      "divider",
      "divider",
      "divider",
      "error",
    ]);
    expect(postMessage).not.toHaveBeenCalledWith({ kind: "webview/resync" });
  });

  it("单条非法节点不连坐同包合法节点，未知节点不会冻结消息流（T250）", async () => {
    await mountWith(readyState());
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "transcript",
            ops: [
              {
                kind: "reset",
                nodes: [
                  { kind: "user", id: "u1", text: "保留的合法消息", ts: 1 },
                  { kind: "unknown", id: "x1" },
                  { kind: "divider", id: "bad-div", variant: "bogus" },
                ],
              },
            ],
            rev: 1,
          },
        }),
      );
    });
    expect(await screen.findByText("保留的合法消息")).toBeTruthy();
    expect(useAppStore.getState().messages).toHaveLength(1);
    expect(useAppStore.getState().transcriptRev).toBe(1);

    // upsert 坏节点：该 op 丢弃但 rev 仍前进，后续合法消息照常到达。
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "transcript",
            ops: [
              {
                kind: "upsert",
                index: 1,
                node: { kind: "tool", id: "bad", ts: 1, toolCallId: "c", toolName: "bash", status: "ok", args: [] },
              },
            ],
            rev: 2,
          },
        }),
      );
    });
    expect(useAppStore.getState().transcriptRev).toBe(2);
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "transcript",
            ops: [
              {
                kind: "upsert",
                index: 1,
                node: { kind: "assistant", id: "a1", ts: 2, streaming: false, blocks: [{ kind: "text", text: "后续回复", done: true }] },
              },
            ],
            rev: 3,
          },
        }),
      );
    });
    expect(await screen.findByText("后续回复")).toBeTruthy();
    expect(useAppStore.getState().transcriptRev).toBe(3);
    expect(postMessage).not.toHaveBeenCalledWith({ kind: "webview/resync" });
  });

  it("稀疏 blocks 与畸形可选字段被安全清洗，不丢整条消息（T250）", async () => {
    await mountWith(readyState());
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "transcript",
            ops: [
              {
                kind: "reset",
                nodes: [
                  {
                    kind: "assistant",
                    id: "a-sparse",
                    ts: 1,
                    streaming: false,
                    blocks: [
                      { kind: "text", text: "前段", done: true },
                      undefined,
                      null,
                      { kind: "text", text: "后段", done: true },
                    ],
                    usage: { input: "bad" },
                  },
                  {
                    kind: "tool",
                    id: "t-opt",
                    ts: 2,
                    toolCallId: "tc",
                    toolName: "pi_subagent",
                    args: { task: "x" },
                    status: "ok",
                    output: 123,
                    trace: [
                      { kind: "tool", id: "step1", tool: "grep", args: {}, status: "running" },
                      { kind: "bogus" },
                    ],
                    durationMs: "bad",
                    approval: "bogus",
                  },
                ],
              },
            ],
            rev: 1,
          },
        }),
      );
    });
    expect(await screen.findByText("前段")).toBeTruthy();
    expect(await screen.findByText("后段")).toBeTruthy();
    const messages = useAppStore.getState().messages;
    expect(messages).toHaveLength(2);
    const assistant = messages[0];
    if (assistant?.kind !== "assistant") throw new Error("expected assistant");
    expect(assistant.blocks).toHaveLength(2);
    expect(assistant.usage).toBeUndefined();
    const tool = messages[1];
    if (tool?.kind !== "tool") throw new Error("expected tool");
    expect(tool.output).toBeUndefined();
    expect(tool.trace).toHaveLength(1);
    expect(tool.durationMs).toBeUndefined();
    expect(tool.approval).toBeUndefined();
  });

  it("resync 快照含 divider/error 无 ts 节点也能接受（T248/T250）", async () => {
    await mountWith(readyState());
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "transcript",
            ops: [{ kind: "reset", nodes: [{ kind: "user", id: "u1", text: "一", ts: 1 }] }],
            rev: 1,
          },
        }),
      );
    });
    expect(await screen.findByText("一")).toBeTruthy();
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "transcript",
            ops: [{ kind: "upsert", index: 1, node: { kind: "user", id: "u2", text: "跳号", ts: 2 } }],
            rev: 5,
          },
        }),
      );
    });
    expect(postMessage).toHaveBeenCalledWith({ kind: "webview/resync" });
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "transcript",
            ops: [
              {
                kind: "reset",
                nodes: [
                  { kind: "divider", id: "d1", variant: "compaction", detail: "auto" },
                  { kind: "user", id: "u3", text: "快照恢复", ts: 3 },
                  { kind: "error", id: "e1", text: "extension boom" },
                ],
              },
            ],
            rev: 6,
          },
        }),
      );
    });
    expect(await screen.findByText("快照恢复")).toBeTruthy();
    expect(useAppStore.getState().messages.map((node) => node.kind)).toEqual([
      "divider",
      "user",
      "error",
    ]);
  });

  it("isPill 与 ChatState 嵌套字段校验拦截畸形消息（T250）", async () => {
    const base = readyState();
    await mountWith(base);
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { kind: "composer/pill", pill: { id: "p", kind: "selection", path: "a", label: "b" } },
        }),
      );
    });
    expect(useAppStore.getState().pills).toHaveLength(0);

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "state",
            state: {
              ...base,
              connection: "crashed",
              settings: { ...base.settings, approval: { write: "preview" } },
            },
          },
        }),
      );
    });
    expect(useAppStore.getState().state.connection).toBe("ready");

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "composer/pill",
            pill: {
              id: "sel-ok",
              kind: "selection",
              path: "src/a.ts",
              startLine: 1,
              endLine: 2,
              language: "ts",
              code: "const a = 1;",
              label: "src/a.ts:1-2",
            },
          },
        }),
      );
    });
    expect(useAppStore.getState().pills).toHaveLength(1);
  });

  it("输入并发送时只发意图，不自造消息", async () => {
    await mountWith(readyState());
    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" }) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "你好" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(postMessage).toHaveBeenCalledWith({ kind: "prompt", text: "你好", pills: [], mode: "send" });
    expect(textarea.value).toBe("");
  });

  it("输入法合成中的 Enter/Esc 不发送、不提交对话（T137）", async () => {
    await mountWith(readyState());
    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" }) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "你好" } });
    fireEvent.keyDown(textarea, { key: "Enter", keyCode: 229 });
    expect(postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "prompt" }));
    expect(textarea.value).toBe("你好");
    // 普通 Enter 仍能发送（不误伤）
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ kind: "prompt", text: "你好" }));

    cleanup();
    await mountWith(readyState({ dialogs: [{ id: "ui-ime", method: "input", title: "补充" }] }));
    const input = document.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "abc" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.keyDown(input, { key: "Escape", keyCode: 229 });
    expect(postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "dialog/respond" }));
    expect(postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "dialog/dismiss" }));
  });

  it("sendKey=mod+enter 时 Enter 不发送，⌘/Ctrl+Enter 发送", async () => {
    await mountWith(
      readyState({
        settings: {
          ...createInitialChatState("zh-CN").settings,
          sendKey: "mod+enter",
        },
      }),
    );
    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" }) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "你好" } });

    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "prompt" }),
    );

    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    expect(postMessage).toHaveBeenCalledWith({
      kind: "prompt",
      text: "你好",
      pills: [],
      mode: "send",
    });
  });

  it("queueModifier=mod：运行中 ⌘/Ctrl+Enter 排队，Alt+Enter 走默认动作", async () => {
    const base = readyState();
    await mountWith({
      ...base,
      run: "running",
      settings: { ...base.settings, sendKey: "enter", queueModifier: "mod", streamingDefault: "steer" },
    });
    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" });

    fireEvent.change(textarea, { target: { value: "排一条" } });
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "prompt", text: "排一条", mode: "followUp" }),
    );

    postMessage.mockClear();
    fireEvent.change(textarea, { target: { value: "插一句" } });
    fireEvent.keyDown(textarea, { key: "Enter", altKey: true });
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "prompt", text: "插一句", mode: "steer" }),
    );
  });

  it("sendKey=mod+enter 时排队固定用 Alt，⌘/Ctrl+Enter 仍然是发送", async () => {
    const base = readyState();
    await mountWith({
      ...base,
      run: "running",
      settings: { ...base.settings, sendKey: "mod+enter", queueModifier: "mod", streamingDefault: "steer" },
    });
    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" });

    fireEvent.change(textarea, { target: { value: "用 alt 排队" } });
    fireEvent.keyDown(textarea, { key: "Enter", altKey: true });
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "prompt", text: "用 alt 排队", mode: "followUp" }),
    );
  });

  it("运行中 Enter 走 steer，Alt+Enter 走 followUp", async () => {
    await mountWith(readyState({ run: "running" }));
    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" }) as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: "换个方向" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(postMessage).toHaveBeenCalledWith({ kind: "prompt", text: "换个方向", pills: [], mode: "steer" });

    fireEvent.change(textarea, { target: { value: "做完再看这个" } });
    fireEvent.keyDown(textarea, { key: "Enter", altKey: true });
    expect(postMessage).toHaveBeenCalledWith({ kind: "prompt", text: "做完再看这个", pills: [], mode: "followUp" });
  });

  it("运行中提示按实际键位显示，不把 Enter 和 Ctrl+Enter 都说成排队", async () => {
    await mountWith(readyState({ run: "running" }));
    expect(screen.getAllByText(/运行中：Enter 插入引导 · ⌥\/Alt\+Enter 排队后续/).length).toBeGreaterThan(0);

    await mountWith(
      readyState({
        run: "running",
        settings: { ...readyState().settings, streamingDefault: "followUp", queueModifier: "mod" },
      }),
    );
    expect(
      screen.getAllByText(/运行中：Enter 排队后续 · ⌘\/Ctrl\+Enter 插入引导/).length,
    ).toBeGreaterThan(0);
  });

  it("等待输入时不说成“运行中”，但仍给出排队键位与 Esc", async () => {
    await mountWith(readyState({ run: "waiting-user" }));
    // 审批/对话框阻塞中：指示器是“等待输入”，提示也不能说“运行中”。
    expect(screen.queryByText(/运行中：/)).toBeNull();
    expect(screen.getAllByText(/等待你回答：Enter 插入引导 · ⌥\/Alt\+Enter 排队后续 · Esc 停止/).length).toBeGreaterThan(0);
  });

  it("运行中 Esc 先退出历史浏览，不触发 abort（T194）", async () => {
    await mountWith(readyState({ run: "running" }), [
      { id: "u1", kind: "user", text: "上一条", ts: 1 },
    ]);
    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" }) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "草稿" } });
    textarea.setSelectionRange(0, 0);
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("上一条");
    fireEvent.keyDown(textarea, { key: "Escape" });
    // 只退出历史浏览并还原草稿，不能中止运行
    expect(postMessage).not.toHaveBeenCalledWith({ kind: "abort" });
    expect(textarea.value).toBe("草稿");
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(postMessage).toHaveBeenCalledWith({ kind: "abort" });
  });

  it("运行中按 Esc 回 abort（宿主负责 clear_queue）", async () => {
    await mountWith(readyState({ run: "running" }));
    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" });
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(postMessage).toHaveBeenCalledWith({ kind: "abort" });
  });

  it("/ 补全：请求、结果与插入", async () => {
    await mountWith(
      readyState({ commands: [{ name: "compact", description: "压缩上下文", source: "local" }] }),
    );
    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" }) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "/" } });

    await waitFor(() => {
      expect(postMessage.mock.calls.some(([message]) => (message as { kind?: string }).kind === "completion/request")).toBe(true);
    });
    const request = postMessage.mock.calls
      .map(([message]) => message as { kind: string; requestId?: string })
      .find((message) => message.kind === "completion/request");

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "completion/result",
            requestId: request?.requestId ?? "",
            items: [{ label: "/compact", detail: "压缩上下文", insertText: "/compact " }],
          },
        }),
      );
    });

    const listbox = await screen.findByRole("listbox");
    const item = within(listbox).getByRole("option");
    fireEvent.mouseDown(item);
    await waitFor(() => expect(textarea.value).toBe("/compact "));
  });

  it("外部写入输入框时清掉旧的补全范围与候选（T220）", async () => {
    await mountWith(
      readyState({ commands: [{ name: "compact", description: "压缩上下文", source: "local" }] }),
    );
    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" }) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "/" } });
    await waitFor(() => {
      expect(
        postMessage.mock.calls.some(([message]) => (message as { kind?: string }).kind === "completion/request"),
      ).toBe(true);
    });
    const request = postMessage.mock.calls
      .map(([message]) => message as { kind: string; requestId?: string })
      .find((message) => message.kind === "completion/request");
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "completion/result",
            requestId: request?.requestId ?? "",
            items: [{ label: "/compact", detail: "压缩上下文", insertText: "/compact " }],
          },
        }),
      );
    });
    expect(await screen.findByRole("listbox")).toBeTruthy();
    // 本地继续输入不得被误判为外部写入：防抖与查询仍工作。
    fireEvent.change(textarea, { target: { value: "/c" } });
    await waitFor(() => {
      expect(
        postMessage.mock.calls.some(([message]) => {
          const msg = message as { kind?: string; query?: string };
          return msg.kind === "completion/request" && msg.query === "c";
        }),
      ).toBe(true);
    });
    const secondRequest = postMessage.mock.calls
      .map(([message]) => message as { kind: string; requestId?: string; query?: string })
      .filter((message) => message.kind === "completion/request")
      .at(-1);
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "completion/result",
            requestId: secondRequest?.requestId ?? "",
            items: [{ label: "/compact", detail: "压缩上下文", insertText: "/compact " }],
          },
        }),
      );
    });
    expect(await screen.findByRole("listbox")).toBeTruthy();
    // 模拟 Add to Pi Bridge 外部追加文本：补全必须收起，不能再插入 /compact。
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: { kind: "composer/append", text: "外部文本" } }));
    });
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(textarea.value).toContain("外部文本");
    fireEvent.keyDown(textarea, { key: "Enter" });
    await waitFor(() => {
      const prompts = postMessage.mock.calls
        .map(([message]) => message as { kind: string; text?: string })
        .filter((message) => message.kind === "prompt");
      expect(prompts.at(-1)?.text).toContain("外部文本");
      expect(prompts.at(-1)?.text).not.toContain("/compact");
    });
  });

  it("补全回包按 requestId 校验：查询已变时旧结果不会插入新查询（T155）", async () => {
    await mountWith(
      readyState({ commands: [{ name: "compact", description: "压缩上下文", source: "local" }] }),
    );
    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" }) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "/" } });
    await waitFor(() => {
      expect(
        postMessage.mock.calls.some(([message]) => (message as { kind?: string }).kind === "completion/request"),
      ).toBe(true);
    });
    const request = postMessage.mock.calls
      .map(([message]) => message as { kind: string; requestId?: string })
      .find((message) => message.kind === "completion/request");

    // 删除触发词（改为纯文本）：等超过防抖窗口，不得再发出请求；旧回包到达也不能弹候选
    fireEvent.change(textarea, { target: { value: "普通文本" } });
    await new Promise((resolve) => setTimeout(resolve, 250));
    const requestCountAfterClear = postMessage.mock.calls.filter(
      ([message]) => (message as { kind?: string }).kind === "completion/request",
    ).length;
    expect(requestCountAfterClear).toBe(1);
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "completion/result",
            requestId: request?.requestId ?? "",
            items: [{ label: "/compact", detail: "压缩上下文", insertText: "/compact " }],
          },
        }),
      );
    });
    expect(screen.queryByRole("listbox")).toBeNull();

    // 换成另一个查询后，不等新请求发出就收到旧查询回包：旧结果必被丢弃（pending 已作废）
    fireEvent.change(textarea, { target: { value: "@a" } });
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "completion/result",
            requestId: request?.requestId ?? "",
            items: [{ label: "/compact", detail: "旧候选", insertText: "/compact " }],
          },
        }),
      );
    });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("选区 pill 渲染、随消息发送并在发送后清空", async () => {
    await mountWith(readyState());
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            kind: "composer/pill",
            pill: {
              id: "sel-1",
              kind: "selection",
              path: "src/a.ts",
              startLine: 10,
              endLine: 12,
              language: "ts",
              code: "const a = 1;",
              label: "src/a.ts:10-12",
            },
          },
        }),
      );
    });

    expect(screen.getByText(/⧉ src\/a\.ts:10-12/)).toBeTruthy();

    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" }) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "看看这段" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    const call = postMessage.mock.calls
      .map(([message]) => message as { kind: string; pills?: unknown[] })
      .find((message) => message.kind === "prompt");
    expect(call?.pills).toHaveLength(1);
    await waitFor(() => expect(screen.queryByText(/⧉ src\/a\.ts/)).toBeNull());
  });

  it("输入 ! 前缀时显示 shell 直通标签，并按普通 prompt 发出", async () => {
    await mountWith(readyState());
    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" }) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "!ls -la" } });
    expect(screen.getByText("bash · shell 直通")).toBeTruthy();

    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(postMessage).toHaveBeenCalledWith({ kind: "prompt", text: "!ls -la", pills: [], mode: "send" });
  });

  it("运行中显示停止并回 abort", async () => {
    await mountWith(readyState({ run: "running" }));
    fireEvent.click(screen.getByRole("button", { name: /停止/ }));
    expect(postMessage).toHaveBeenCalledWith({ kind: "abort" });
  });

  it("confirm 对话框点「是」回 confirmed:true", async () => {
    await mountWith(
      readyState({
        dialogs: [{ id: "ui-1", method: "confirm", title: "继续吗？", message: "会修改文件" }],
      }),
    );

    expect(screen.getByText("继续吗？")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "是" }));
    expect(postMessage).toHaveBeenCalledWith({
      kind: "dialog/respond",
      id: "ui-1",
      response: { confirmed: true },
    });
  });

  it("渲染扩展 setStatus 的 chips", async () => {
    await mountWith(readyState({ chips: [{ key: "ext", text: "Working on it" }] }));
    expect(screen.getByText("Working on it")).toBeTruthy();
  });

  it("set_editor_text 在有草稿时先确认：覆盖 / 追加 / 取消", async () => {
    await mountWith(readyState());
    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" }) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "我的草稿" } });

    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: { kind: "composer/text", text: "来自扩展" } }));
    });

    // 未确认前不改动原文
    expect(textarea.value).toBe("我的草稿");
    expect(screen.getByText("扩展要写入输入框")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "覆盖" }));
    await waitFor(() => expect(textarea.value).toBe("来自扩展"));
    expect(screen.getByText("来自扩展", { selector: "div" })).toBeTruthy();

    // 再来一次，选择追加
    fireEvent.change(textarea, { target: { value: "我的草稿" } });
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: { kind: "composer/text", text: "第二段" } }));
    });
    fireEvent.click(screen.getByRole("button", { name: "追加" }));
    await waitFor(() => expect(textarea.value).toBe("我的草稿\n\n第二段"));
  });

  it("空输入框时扩展写入直接生效并打标", async () => {
    await mountWith(readyState());
    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" }) as HTMLTextAreaElement;

    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: { kind: "composer/text", text: "扩展预填" } }));
    });

    await waitFor(() => expect(textarea.value).toBe("扩展预填"));
    expect(screen.queryByText("扩展要写入输入框")).toBeNull();
    expect(screen.getByText("来自扩展", { selector: "div" })).toBeTruthy();
  });

  it("引导页展示安装命令与重新检测", async () => {
    await mountWith(
      readyState({
        connection: "missing",
        guide: { reason: "pi-missing", installCommand: "npm i -g @earendil-works/pi-coding-agent" },
      }),
    );

    expect(screen.getByText("未找到 pi")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重新检测" }));
    expect(postMessage).toHaveBeenCalledWith({ kind: "action", action: "detect" });
  });

  it("启动失败引导不展示原始错误与安装命令（T250）", async () => {
    await mountWith(
      readyState({
        connection: "crashed",
        guide: {
          reason: "startup-failed",
          detail: "boom secret",
          installCommand: "npm i -g @earendil-works/pi-coding-agent",
        },
      }),
    );
    expect(screen.getByText("启动 pi 失败")).toBeTruthy();
    expect(screen.queryByText("boom secret")).toBeNull();
    expect(screen.queryByText("npm i -g @earendil-works/pi-coding-agent")).toBeNull();
    expect(screen.getByRole("button", { name: "重新检测" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "打开设置" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "显示日志" })).toBeTruthy();
  });
});
