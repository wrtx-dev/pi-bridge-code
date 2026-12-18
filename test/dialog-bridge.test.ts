import { describe, expect, it } from "vitest";
import type { DialogResponse, Notice } from "../src/shared/protocol";
import { DialogBridge, normalizeDialogResponse, toDialogRequest } from "../src/extension/core/dialog-bridge";
import { SessionViewModel } from "../src/extension/core/session-view-model";
import type { ExtensionUiRequestRecord } from "../src/extension/rpc/records";
import { createFakeClock } from "./helpers";
import { HOST_CALL_PREFIX, encodeHostCall, encodeHostReply } from "../src/shared/host-call";

/** 组装 bridge + 真实 VM，记录回包与通知。 */
function setup(
  options: {
    dialogTimeoutMs?: number;
    notifyToast?: boolean;
    isActive?: () => boolean;
    hostCall?: (request: { tool: string; params: Record<string, unknown> }) => Promise<
      { ok: true; data: unknown } | { ok: false; error: string }
    >;
  } = {},
) {
  const vm = new SessionViewModel("zh-CN");
  const fake = createFakeClock();
  const sent: Array<{ id: string; response: DialogResponse }> = [];
  const notified: Array<{ level: Notice["level"]; text: string }> = [];
  const logs: string[] = [];
  let composerText = "";

  const bridge = new DialogBridge(vm, {
    clock: fake.clock,
    getLocale: () => "zh-CN",
    sendResponse: (id, response) => sent.push({ id, response }),
    notify: (level, text) => notified.push({ level, text }),
    appendNotice: (level, text, options) => vm.addNotice(level, text, options),
    setComposerText: (text) => {
      composerText = text;
    },
    log: (line) => logs.push(line),
    dialogTimeoutMs: options.dialogTimeoutMs ?? 0,
    notifyToast: options.notifyToast ?? true,
    ...(options.isActive ? { isActive: options.isActive } : {}),
    ...(options.hostCall ? { hostCall: options.hostCall as never } : {}),
  });

  return { vm, bridge, fake, sent, notified, logs, getComposerText: () => composerText };
}

/** 构造一条线上请求。 */
function request(overrides: Partial<ExtensionUiRequestRecord> & { id: string; method: string }): ExtensionUiRequestRecord {
  return { type: "extension_ui_request", title: "Request", ...overrides };
}

describe("DialogBridge 宿主桥（D30）", () => {
  it("`pi-bridge:host:` 的 input 在入队前分流：不进对话框队列、不回 cancelled", async () => {
    const calls: string[] = [];
    const { bridge, sent, vm } = setup({
      hostCall: async (request) => {
        calls.push(request.tool);
        return { ok: true, data: { text: "12 errors" } };
      },
    });
    bridge.handleRequest(
      request({
        id: "ui-host",
        method: "input",
        title: encodeHostCall({ v: 1, tool: "vscode_diagnostics", params: { limit: 2 } }),
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toEqual(["vscode_diagnostics"]);
    // 队列里没有"等待用户"的对话框。
    expect(vm.getState().dialogs ?? []).toHaveLength(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.response).toEqual({ value: encodeHostReply({ ok: true, data: { text: "12 errors" } }) });
  });

  it("宿主 promise 永不 settle 时本端超时也会回包（T145）", () => {
    const { bridge, sent, fake, logs } = setup({
      hostCall: () => new Promise(() => undefined),
    });
    bridge.handleRequest(
      request({
        id: "ui-slow",
        method: "input",
        title: encodeHostCall({ v: 1, tool: "vscode_editor", params: {}, timeoutMs: 1000 }),
      }),
    );
    expect(sent).toEqual([]);
    // 宿侧主超时 1000ms 先到；本端兜底多等 1000ms 宽限
    fake.advance(1999);
    expect(sent).toEqual([]);
    fake.advance(1);
    expect(sent).toHaveLength(1);
    const value = (sent[0]?.response as { value?: string }).value ?? "";
    expect(value).toContain("vscode_editor host call timed out after 2000ms");
    expect(value).toContain("fall back");
    expect(logs.some((line) => line.includes("超时"))).toBe(true);
    expect(fake.pending()).toBe(0);
    // 超时后原调用再回来也不能重复回包
    fake.advance(10_000);
    expect(sent).toHaveLength(1);
  });

  it("宿主桥抛错也回包（否则 pi 侧工具永久挂起）", async () => {
    const { bridge, sent } = setup({
      hostCall: async () => {
        throw new Error("bridge down");
      },
    });
    bridge.handleRequest(
      request({
        id: "ui-host-2",
        method: "input",
        title: encodeHostCall({ v: 1, tool: "vscode_diagnostics", params: {} }),
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent).toHaveLength(1);
    const value = (sent[0]?.response as { value?: string }).value ?? "";
    expect(value).toContain("bridge down");
  });

  it("在飞的宿主调用被 cancelAll 收掉：只回一次 cancelled，迟到结果不再回包", async () => {
    const deferred: { resolve?: (value: { ok: true; data: unknown }) => void } = {};
    const { bridge, sent, fake } = setup({
      hostCall: () =>
        new Promise((resolve) => {
          deferred.resolve = resolve;
        }),
    });
    bridge.handleRequest(
      request({
        id: "ui-late",
        method: "input",
        title: encodeHostCall({ v: 1, tool: "vscode_diagnostics", params: {} }),
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    bridge.cancelAll(false);
    bridge.cancelAll(false); // 幂等：不产生第二条回包
    expect(fake.pending()).toBe(0);
    deferred.resolve?.({ ok: true, data: { text: "late" } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent).toEqual([{ id: "ui-late", response: { cancelled: true } }]);
  });

  it("切后台只取消对话框，不取消在飞的宿主调用", async () => {
    const deferred: { resolve?: (value: { ok: true; data: unknown }) => void } = {};
    const { bridge, sent, fake } = setup({
      hostCall: () =>
        new Promise((resolve) => {
          deferred.resolve = resolve;
        }),
    });
    bridge.handleRequest(
      request({
        id: "ui-bg-call",
        method: "input",
        title: encodeHostCall({ v: 1, tool: "vscode_diagnostics", params: {} }),
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    bridge.cancelAll(false, { hostCalls: false });
    // 定时器仍在（切后台不取消在飞调用）
    expect(fake.pending()).toBe(1);
    deferred.resolve?.({ ok: true, data: { text: "done" } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent).toHaveLength(1);
    expect((sent[0]?.response as { value?: string }).value).toContain("done");
    expect(fake.pending()).toBe(0);
  });

  it("前缀带上了但载荷坏掉：直接回取消（不把巨型 JSON 渲染成输入框）", () => {
    const { bridge, vm, sent, logs } = setup({});
    bridge.handleRequest(request({ id: "ui-bad", method: "input", title: `${HOST_CALL_PREFIX}not-json` }));
    expect((vm.getState().dialogs ?? []).length).toBe(0);
    expect(sent).toEqual([{ id: "ui-bad", response: { cancelled: true } }]);
    expect(logs.some((line) => line.includes("载荷无法解析"))).toBe(true);
  });
});

describe("DialogBridge", () => {
  it("后台写盘提案留在队列，由 approval timeout 兜底，不立刻假拒绝", () => {
    const { bridge, sent, fake } = setup({ isActive: () => false });
    bridge.handleRequest(
      request({
        id: "ui-bg",
        method: "select",
        title: "pi-bridge:proposal:tc-bg",
        options: ["Apply", "Reject"],
        timeout: 120_000,
      }),
    );
    expect(sent).toEqual([]);
    expect(bridge.pendingCount).toBe(1);
    fake.advance(119_500);
    expect(sent).toEqual([{ id: "ui-bg", response: { cancelled: true } }]);
    bridge.dispose();
  });

  it("后台提案 120s 兜底定时器在会话激活后撤销（T241）", () => {
    let active = false;
    const { bridge, sent, fake } = setup({ isActive: () => active });
    bridge.handleRequest(
      request({
        id: "ui-bg2",
        method: "select",
        title: "pi-bridge:proposal:tc-bg2",
        options: ["Apply", "Reject"],
      }),
    );
    expect(bridge.pendingCount).toBe(1);
    active = true;
    bridge.onSessionActivated();
    fake.advance(200_000);
    expect(sent).toEqual([]);
    expect(bridge.pendingCount).toBe(1);
    bridge.dispose();
  });

  it("confirm 入队 → 等待用户 → 回包后出队", () => {
    const { vm, bridge, sent } = setup();

    bridge.handleRequest(request({ id: "ui-1", method: "confirm", title: "Clear?", message: "All messages" }));

    expect(vm.getState().dialogs).toHaveLength(1);
    // waiting-user 必须与 running 区分（rpc-adapter.md §6）。
    expect(vm.getState().run).toBe("waiting-user");

    bridge.respond("ui-1", { confirmed: true });

    expect(sent).toEqual([{ id: "ui-1", response: { confirmed: true } }]);
    expect(vm.getState().dialogs).toHaveLength(0);
    expect(vm.getState().run).toBe("idle");
  });

  it("FIFO：两个请求按到达顺序排队，一次只有一个队首", () => {
    const { vm, bridge, sent } = setup();
    bridge.handleRequest(request({ id: "ui-1", method: "select", options: ["a", "b"] }));
    bridge.handleRequest(request({ id: "ui-2", method: "select", options: ["c"] }));

    expect(bridge.pendingCount).toBe(2);
    expect(vm.getState().dialogs.map((dialog) => dialog.id)).toEqual(["ui-1", "ui-2"]);

    bridge.respond("ui-1", { value: "b" });
    expect(vm.getState().dialogs.map((dialog) => dialog.id)).toEqual(["ui-2"]);
    expect(sent).toEqual([{ id: "ui-1", response: { value: "b" } }]);
  });

  it("请求到达与处理都不往消息流里写记录（回归：曾每来一个就追加一行）", () => {
    const { vm, bridge } = setup();

    // 三种形态各来一个，再逐个处理：消息流里不应留下任何痕。
    bridge.handleRequest(request({ id: "ui-1", method: "confirm", title: "A" }));
    bridge.handleRequest(request({ id: "ui-2", method: "select", options: ["x", "y"] }));
    bridge.handleRequest(request({ id: "ui-3", method: "input", title: "名字" }));
    expect(vm.getState().notices).toEqual([]);

    bridge.respond("ui-1", { confirmed: true });
    bridge.respond("ui-2", { value: "x" });
    bridge.respond("ui-3", { value: "n" });

    // 待决状态由卡片 / 头部「还有 N 个」/ 标题栏 badge 表达，不靠流水账（rpc-adapter §5.4）。
    expect(vm.getState().notices).toEqual([]);
    expect(vm.getState().dialogs).toEqual([]);
  });

  it("请求自带 timeout：在 timeout-500ms 主动取消并提示", () => {
    const { vm, bridge, sent, fake } = setup();
    bridge.handleRequest(request({ id: "ui-1", method: "confirm", timeout: 10_000 }));

    fake.advance(9_499);
    expect(sent).toHaveLength(0);

    fake.advance(1);
    expect(sent).toEqual([{ id: "ui-1", response: { cancelled: true } }]);
    expect(vm.getState().dialogs).toHaveLength(0);
    const timeoutNotice = vm.getState().notices.find((notice) => notice.text.includes("超时"));
    expect(timeoutNotice?.transient).toBe(true);
  });

  it("没有 timeout 时用 dialogTimeoutMs 兜底；0 表示一直等", () => {
    const configured = setup({ dialogTimeoutMs: 3000 });
    configured.bridge.handleRequest(request({ id: "ui-1", method: "input" }));
    configured.fake.advance(2500);
    expect(configured.sent[0]?.response).toEqual({ cancelled: true });

    const waiting = setup({ dialogTimeoutMs: 0 });
    waiting.bridge.handleRequest(request({ id: "ui-2", method: "input" }));
    waiting.fake.advance(3_600_000);
    expect(waiting.sent).toHaveLength(0);
    expect(waiting.bridge.pendingCount).toBe(1);
  });

  it("过期回包被忽略，不会二次发送", () => {
    const { bridge, sent, logs } = setup();
    bridge.handleRequest(request({ id: "ui-1", method: "confirm" }));
    bridge.respond("ui-1", { confirmed: false });
    bridge.respond("ui-1", { confirmed: true });

    expect(sent).toHaveLength(1);
    expect(logs.some((line) => line.includes("已失效"))).toBe(true);
  });

  it("cancelAll 对全部 pending 回 cancelled（进程退出 / abort）", () => {
    const { bridge, vm, sent } = setup();
    bridge.handleRequest(request({ id: "ui-1", method: "confirm" }));
    bridge.handleRequest(request({ id: "ui-2", method: "input" }));

    bridge.cancelAll(true);

    expect(sent.map((item) => item.response)).toEqual([{ cancelled: true }, { cancelled: true }]);
    expect(vm.getState().dialogs).toHaveLength(0);
    expect(vm.getState().notices.some((notice) => notice.text.includes("取消"))).toBe(true);
  });

  it("notify 同文 10s 去重，warning 映射为 warn", () => {
    const { bridge, notified, vm } = setup();

    bridge.handleRequest(request({ id: "ui-1", method: "notify", message: "same", notifyType: "warning" }));
    bridge.handleRequest(request({ id: "ui-2", method: "notify", message: "same", notifyType: "warning" }));
    expect(notified).toHaveLength(1);
    expect(notified[0]?.level).toBe("warn");
    expect(vm.getState().notices.some((notice) => notice.text === "same")).toBe(true);
  });

  it("extensionUiNotices=false 时只弹通知，不写流", () => {
    const { bridge, notified, vm } = setup({ notifyToast: false });
    bridge.handleRequest(request({ id: "ui-1", method: "notify", message: "only toast" }));

    expect(notified).toHaveLength(1);
    expect(vm.getState().notices.some((notice) => notice.text === "only toast")).toBe(false);
  });

  it("setStatus 按 key 覆盖，清除单个不影响其他", () => {
    const { bridge, vm } = setup();
    bridge.handleRequest(request({ id: "ui-1", method: "setStatus", statusKey: "a", statusText: "A" }));
    bridge.handleRequest(request({ id: "ui-2", method: "setStatus", statusKey: "b", statusText: "B" }));
    expect(vm.getState().chips.map((chip) => chip.key)).toEqual(["a", "b"]);

    bridge.handleRequest(request({ id: "ui-3", method: "setStatus", statusKey: "a" }));
    expect(vm.getState().chips).toEqual([{ key: "b", text: "B" }]);
  });

  it("setWidget 支持上下两个位置并可按 key 清除", () => {
    const { bridge, vm } = setup();
    bridge.handleRequest(
      request({ id: "ui-1", method: "setWidget", widgetKey: "w1", widgetLines: ["a"], widgetPlacement: "aboveEditor" }),
    );
    bridge.handleRequest(
      request({ id: "ui-2", method: "setWidget", widgetKey: "w2", widgetLines: ["b"], widgetPlacement: "belowEditor" }),
    );
    expect(vm.getState().widgets.map((widget) => widget.placement)).toEqual(["aboveEditor", "belowEditor"]);

    bridge.handleRequest(request({ id: "ui-3", method: "setWidget", widgetKey: "w1" }));
    expect(vm.getState().widgets.map((widget) => widget.key)).toEqual(["w2"]);
  });

  it("set_editor_text 写入输入框，setTitle 只记日志", () => {
    const setupResult = setup();
    setupResult.bridge.handleRequest(request({ id: "ui-1", method: "set_editor_text", text: "prefilled" }));
    expect(setupResult.getComposerText()).toBe("prefilled");

    setupResult.bridge.handleRequest(request({ id: "ui-2", method: "setTitle", title: "title" }));
    expect(setupResult.logs.some((line) => line.includes("setTitle"))).toBe(true);
  });

  it("写盘审批：加载提案摘要并附着到 select，回包仍是 guard 的原始选项", async () => {
    const { vm, bridge, sent } = setup();
    const proposal = {
      toolName: "edit",
      command: null,
      files: [{ path: "src/a.ts", existed: true, additions: 2, deletions: 1 }],
    };
    const bridgeWithProposal = new DialogBridge(vm, {
      clock: createFakeClock().clock,
      getLocale: () => "zh-CN",
      sendResponse: (id, response) => sent.push({ id, response }),
      notify: () => undefined,
      appendNotice: () => undefined,
      setComposerText: () => undefined,
      log: () => undefined,
      dialogTimeoutMs: 0,
      notifyToast: true,
      loadProposal: async (toolCallId) => (toolCallId === "tc-1" ? proposal : null),
    });

    bridgeWithProposal.handleRequest(
      request({
        id: "ui-proposal",
        method: "select",
        title: "pi-bridge:proposal:tc-1",
        options: ["Apply", "Reject", "Apply all"],
      }),
    );

    // 提案是异步读的，等一轮微任务
    await new Promise((resolve) => setTimeout(resolve, 0));
    const dialog = vm.getState().dialogs[0];
    expect(dialog?.method).toBe("select");
    expect(dialog?.method === "select" ? dialog.proposal : null).toEqual(proposal);

    bridgeWithProposal.respond("ui-proposal", { value: "Apply" });
    expect(sent).toEqual([{ id: "ui-proposal", response: { value: "Apply" } }]);
    bridgeWithProposal.dispose();
    void bridge;
  });

  it("自动批复：提案就绪后直接回 Apply，队列清空且不产生等待", async () => {
    const { vm, sent } = setup();
    const decided: string[] = [];
    const bridge = new DialogBridge(vm, {
      clock: createFakeClock().clock,
      getLocale: () => "zh-CN",
      sendResponse: (id, response) => sent.push({ id, response }),
      notify: () => undefined,
      appendNotice: () => undefined,
      setComposerText: () => undefined,
      log: () => undefined,
      dialogTimeoutMs: 0,
      notifyToast: true,
      loadProposal: async () => ({ toolName: "edit", command: null, files: [] }),
      // 只有写盘提案被放行（策略由宿主判定，这里模拟"开了 write"）。
      autoDecide: (request) => {
        const proposal = request.method === "select" ? request.proposal : undefined;
        decided.push(proposal?.toolName ?? "");
        return proposal?.toolName === "edit";
      },
    });

    bridge.handleRequest(
      request({ id: "ui-auto", method: "select", title: "pi-bridge:proposal:tc-1", options: ["Apply", "Reject"] }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(decided).toEqual(["edit"]);
    expect(sent).toEqual([{ id: "ui-auto", response: { value: "Apply" } }]);
    expect(vm.getState().dialogs).toHaveLength(0);
    expect(bridge.pendingCount).toBe(0);
    bridge.dispose();
  });

  it("自动批复成功时不再触发 onProposalAttached（不弹带 Apply 的 diff 面板）", async () => {
    const { vm, sent } = setup();
    const attached: string[] = [];
    const bridge = new DialogBridge(vm, {
      clock: createFakeClock().clock,
      getLocale: () => "zh-CN",
      sendResponse: (id, response) => sent.push({ id, response }),
      notify: () => undefined,
      appendNotice: () => undefined,
      setComposerText: () => undefined,
      log: () => undefined,
      dialogTimeoutMs: 0,
      notifyToast: true,
      loadProposal: async () => ({ toolName: "write", command: null, files: [] }),
      // 新文件也是写入提案：自动批复后不该再让人看到审批面板。
      autoDecide: () => true,
      onProposalAttached: (id) => attached.push(id),
    });

    bridge.handleRequest(
      request({ id: "ui-newfile", method: "select", title: "pi-bridge:proposal:tc-new", options: ["Apply", "Reject"] }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(sent).toEqual([{ id: "ui-newfile", response: { value: "Apply" } }]);
    expect(attached).toEqual([]);
    bridge.dispose();
  });

  it("不自动批复时仍然触发 onProposalAttached（用户需要审阅）", async () => {
    const { vm, sent } = setup();
    const attached: string[] = [];
    let proposalVisible = false;
    const bridge = new DialogBridge(vm, {
      clock: createFakeClock().clock,
      getLocale: () => "zh-CN",
      sendResponse: (id, response) => sent.push({ id, response }),
      notify: () => undefined,
      appendNotice: () => undefined,
      setComposerText: () => undefined,
      log: () => undefined,
      dialogTimeoutMs: 0,
      notifyToast: true,
      loadProposal: async () => ({ toolName: "write", command: null, files: [] }),
      autoDecide: () => false,
      onProposalAttached: (id) => {
        attached.push(id);
        // 宿主回调里要能通过 vm.dialogs 找到提案；否则 diff 面板永远打不开。
        proposalVisible = vm.getState().dialogs.some((dialog) => dialog.method === "select" && dialog.proposal);
      },
    });

    bridge.handleRequest(
      request({ id: "ui-manual", method: "select", title: "pi-bridge:proposal:tc-2", options: ["Apply", "Reject"] }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(sent).toEqual([]);
    expect(attached).toEqual(["ui-manual"]);
    expect(proposalVisible).toBe(true);
    bridge.dispose();
  });

  it("自动批复：普通 shell 确认（选项 Apply/Reject）也回 Apply", async () => {
    const { vm, sent } = setup();
    const bridge = new DialogBridge(vm, {
      clock: createFakeClock().clock,
      getLocale: () => "zh-CN",
      sendResponse: (id, response) => sent.push({ id, response }),
      notify: () => undefined,
      appendNotice: () => undefined,
      setComposerText: () => undefined,
      log: () => undefined,
      dialogTimeoutMs: 0,
      notifyToast: true,
      loadProposal: async () => ({ toolName: "bash", command: "ls", files: [] }),
      autoDecide: () => true,
    });
    bridge.handleRequest(
      request({ id: "ui-run", method: "select", title: "pi-bridge:proposal:tc-run", options: ["Apply", "Reject"] }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent).toEqual([{ id: "ui-run", response: { value: "Apply" } }]);
    bridge.dispose();
  });

  it("危险命令选项（Run/Edit & run/Reject）永不被自动批复（T147）", async () => {
    const { vm, sent } = setup();
    let decided = 0;
    const bridge = new DialogBridge(vm, {
      clock: createFakeClock().clock,
      getLocale: () => "zh-CN",
      sendResponse: (id, response) => sent.push({ id, response }),
      notify: () => undefined,
      appendNotice: () => undefined,
      setComposerText: () => undefined,
      log: () => undefined,
      dialogTimeoutMs: 0,
      notifyToast: true,
      loadProposal: async () => ({ toolName: "bash", command: "rm -rf /", files: [] }),
      autoDecide: () => {
        decided += 1;
        return true;
      },
    });
    bridge.handleRequest(
      request({
        id: "ui-danger",
        method: "select",
        title: "pi-bridge:proposal:tc-danger",
        options: ["Run", "Edit & run", "Reject"],
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    // 白名单里没有 Run：连策略回调都不调，等真人按
    expect(decided).toBe(0);
    expect(sent).toEqual([]);
    expect(bridge.pendingCount).toBe(1);
    bridge.dispose();
  });

  it("自动批复不猜接受值：选项里没有 Apply 时改为等待用户并记日志（T147）", async () => {
    const { vm, sent } = setup();
    const attached: string[] = [];
    const logs: string[] = [];
    let decided = 0;
    const bridge = new DialogBridge(vm, {
      clock: createFakeClock().clock,
      getLocale: () => "zh-CN",
      sendResponse: (id, response) => sent.push({ id, response }),
      notify: () => undefined,
      appendNotice: () => undefined,
      setComposerText: () => undefined,
      log: (line) => logs.push(line),
      dialogTimeoutMs: 0,
      notifyToast: true,
      loadProposal: async () => ({ toolName: "bash", command: "ls", files: [] }),
      autoDecide: () => {
        decided += 1;
        return true;
      },
      onProposalAttached: (id) => attached.push(id),
    });
    bridge.handleRequest(
      request({
        id: "ui-odd",
        method: "select",
        title: "pi-bridge:proposal:tc-odd",
        options: ["Edit & run", "Reject"],
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(decided).toBe(0);
    expect(sent).toEqual([]);
    expect(attached).toEqual(["ui-odd"]);
    expect(bridge.pendingCount).toBe(1);
    expect(logs.some((line) => line.includes("找不到可接受的选项"))).toBe(true);
    bridge.dispose();
  });

  it("后台会话不自动批复也不弹 diff 面板（T147）", async () => {
    const { vm, sent } = setup();
    let decided = 0;
    const attached: string[] = [];
    const bridge = new DialogBridge(vm, {
      clock: createFakeClock().clock,
      getLocale: () => "zh-CN",
      sendResponse: (id, response) => sent.push({ id, response }),
      notify: () => undefined,
      appendNotice: () => undefined,
      setComposerText: () => undefined,
      log: () => undefined,
      dialogTimeoutMs: 0,
      notifyToast: true,
      isActive: () => false,
      loadProposal: async () => ({ toolName: "write", command: null, files: [] }),
      autoDecide: () => {
        decided += 1;
        return true;
      },
      onProposalAttached: (id) => attached.push(id),
    });
    bridge.handleRequest(
      request({
        id: "ui-bg-auto",
        method: "select",
        title: "pi-bridge:proposal:tc-bg-auto",
        options: ["Apply", "Reject"],
        timeout: 120_000,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(decided).toBe(0);
    expect(sent).toEqual([]);
    expect(attached).toEqual([]);
    expect(bridge.pendingCount).toBe(1);
    bridge.dispose();
  });
  it("自动批复不越界：无提案的 select 与 confirm 仍等用户", async () => {
    const { vm, sent } = setup();
    const bridge = new DialogBridge(vm, {
      clock: createFakeClock().clock,
      getLocale: () => "zh-CN",
      sendResponse: (id, response) => sent.push({ id, response }),
      notify: () => undefined,
      appendNotice: () => undefined,
      setComposerText: () => undefined,
      log: () => undefined,
      dialogTimeoutMs: 0,
      notifyToast: true,
      autoDecide: () => true,
    });

    bridge.handleRequest(request({ id: "ui-plain", method: "select", options: ["a", "b"] }));
    bridge.handleRequest(request({ id: "ui-confirm", method: "confirm", title: "sure?" }));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(sent).toEqual([]);
    expect(bridge.pendingCount).toBe(2);
    bridge.dispose();
  });

  it("字段不完整的阻塞请求立即回 cancelled，避免 pi 挂死", () => {
    const { bridge, sent, vm } = setup();
    bridge.handleRequest(request({ id: "ui-1", method: "select" }));

    expect(sent).toEqual([{ id: "ui-1", response: { cancelled: true } }]);
    expect(bridge.pendingCount).toBe(0);
    expect(vm.getState().notices.some((notice) => notice.level === "warn")).toBe(true);
  });

  it("dispose 清空队列且不再回包", () => {
    const { bridge, sent, vm } = setup();
    bridge.handleRequest(request({ id: "ui-1", method: "confirm" }));
    bridge.dispose();

    expect(vm.getState().dialogs).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });
});

describe("dialog 请求/响应形状", () => {
  it("ask_user_question 的多选降级升级成 checkbox 表单，回包仍是 value 字符串", () => {
    const title = [
      "[Scope] 哪些平台需要发布？",
      "1. macOS — 桌面端",
      "2. Windows — 桌面端",
      "3. Linux — 服务器",
      'Enter the numbers of all that apply, comma-separated (e.g. "1,3").',
    ].join("\n\n");
    const dialog = toDialogRequest(
      request({ id: "ui-multi", method: "input", title, placeholder: "1,3; custom answer" }),
    );

    expect(dialog?.method).toBe("multiSelect");
    if (dialog?.method !== "multiSelect") return;
    expect(dialog.question).toBe("[Scope] 哪些平台需要发布？");
    expect(dialog.options.map((option) => option.label)).toEqual(["macOS", "Windows", "Linux"]);
    expect(dialog.options[0]?.description).toBe("桌面端");
    // 回包形状与 input 一致，扩展侧不需要改。
    expect(normalizeDialogResponse("multiSelect", { value: "1,3" })).toEqual({ value: "1,3" });
    expect(normalizeDialogResponse("multiSelect", { confirmed: true })).toEqual({ cancelled: true });
  });

  it("线上请求窄化成四种对话框", () => {
    expect(toDialogRequest(request({ id: "1", method: "confirm", message: "m" }))).toMatchObject({ method: "confirm" });
    expect(toDialogRequest(request({ id: "2", method: "select", options: ["a"] }))).toMatchObject({
      method: "select",
      options: ["a"],
    });
    expect(toDialogRequest(request({ id: "3", method: "input", placeholder: "p" }))).toMatchObject({
      method: "input",
      placeholder: "p",
    });
    expect(toDialogRequest(request({ id: "4", method: "editor", prefill: "x" }))).toMatchObject({
      method: "editor",
      prefill: "x",
    });
    expect(toDialogRequest(request({ id: "5", method: "notify" }))).toBeNull();
  });

  it("回包形状必须与 method 匹配，混用一律按取消处理", () => {
    expect(normalizeDialogResponse("confirm", { confirmed: true })).toEqual({ confirmed: true });
    expect(normalizeDialogResponse("select", { value: "a" })).toEqual({ value: "a" });
    expect(normalizeDialogResponse("confirm", { value: "a" })).toEqual({ cancelled: true });
    expect(normalizeDialogResponse("select", { confirmed: true })).toEqual({ cancelled: true });
  });
});
