import { describe, expect, it, vi } from "vitest";
import { SessionViewModel } from "../src/extension/core/session-view-model";

describe("SessionViewModel 工具审批状态", () => {
  it("tool_execution_end 缺 start 时补卡片（guard 拒绝路径）", () => {
    const vm = new SessionViewModel("zh-CN");
    vm.applyEvent({
      type: "tool_execution_end",
      toolCallId: "tc-1",
      toolName: "edit",
      text: "命中受保护路径规则",
      isError: true,
    });

    const node = vm.getMessages()[0];
    expect(node?.kind).toBe("tool");
    if (node?.kind !== "tool") throw new Error("expected tool");
    expect(node.status).toBe("error");
    expect(node.output).toContain("受保护路径");
  });

  it("markToolApproval 更新卡片并发出增量补丁", () => {
    const vm = new SessionViewModel("zh-CN");
    vm.applyEvent({
      type: "tool_execution_start",
      toolCallId: "tc-2",
      toolName: "edit",
      args: { path: "src/a.ts" },
    });
    vm.applyEvent({
      type: "tool_execution_end",
      toolCallId: "tc-2",
      toolName: "edit",
      text: "ok",
      isError: false,
    });

    const patches: string[] = [];
    vm.onChange((change) => patches.push(change.ops.map((op) => op.kind).join(",")));
    vm.markToolApproval("tc-2", "applied");

    const node = vm.getMessages()[0];
    expect(node?.kind === "tool" ? node.approval : null).toBe("applied");
    expect(patches).toEqual(["upsert"]);
  });

  it("auto_retry_start/end 会触发 onChange（重试条需要即时更新）", () => {
    const vm = new SessionViewModel("zh-CN");
    let stateChanges = 0;
    vm.onChange((change) => {
      if (change.stateChanged) stateChanges += 1;
    });
    vm.applyEvent({ type: "auto_retry_start", attempt: 1, maxAttempts: 3, delayMs: 1000, errorMessage: "529" });
    expect(vm.getState().retry).not.toBeNull();
    expect(stateChanges).toBe(1);
    vm.applyEvent({ type: "auto_retry_end", success: false, attempt: 1, finalError: "boom" });
    expect(stateChanges).toBe(2);
  });

  it("message_start 清重试条与工具阶段变化也会置 stateChanged（T214）", () => {
    const vm = new SessionViewModel("zh-CN");
    const states: boolean[] = [];
    vm.onChange((change) => states.push(change.stateChanged));
    vm.applyEvent({ type: "agent_start" });
    vm.applyEvent({ type: "auto_retry_start", attempt: 1, maxAttempts: 3, delayMs: 1000, errorMessage: "529" });
    expect(vm.getState().retry).not.toBeNull();
    vm.applyEvent({ type: "message_start", message: { role: "assistant", content: "" } } as never);
    expect(vm.getState().retry).toBeNull();
    expect(states.at(-1)).toBe(true);
    vm.applyEvent({
      type: "tool_execution_start",
      toolCallId: "tc-1",
      toolName: "bash",
      args: { command: "ls" },
    });
    expect(vm.getState().phase).toEqual({ kind: "tool", tool: "bash" });
    expect(states.at(-1)).toBe(true);
    // 重复的 tool_execution_end：phase 仍是 thinking，不得额外报 stateChanged。
    const end = {
      type: "tool_execution_end" as const,
      toolCallId: "tc-1",
      toolName: "bash",
      text: "ok",
      isError: false,
    };
    vm.applyEvent(end);
    expect(vm.getState().phase).toEqual({ kind: "thinking" });
    const changesAfterFirstEnd = states.filter(Boolean).length;
    vm.applyEvent(end);
    expect(states.filter(Boolean).length).toBe(changesAfterFirstEnd);
  });

  it("超过消息窗口时发提示并用 reset 补丁同步", () => {
    const vm = new SessionViewModel("zh-CN");
    const kinds: string[] = [];
    vm.onChange((change) => {
      for (const op of change.ops) kinds.push(op.kind);
    });

    for (let index = 0; index < 2001; index += 1) {
      vm.applyEvent({ type: "message_start", message: { role: "user", content: `m${index}`, timestamp: index } });
    }

    const visible = vm.getMessages().filter((node) => !(node.kind === "divider" && node.variant === "trimmed"));
    expect(visible.length).toBeLessThanOrEqual(2000);
    expect(vm.getMessages().filter((node) => node.kind === "divider" && node.variant === "trimmed")).toHaveLength(1);
    // 裁剪不再额外生成系统提示（流内只有唯一 trimmed 分隔条，T99/T255）。
    expect(vm.getState().notices).toEqual([]);
    expect(kinds).toContain("reset");
  });

  it("trust 状态变化会发一次 state 变更", () => {
    const vm = new SessionViewModel("zh-CN");
    let stateChanges = 0;
    vm.onChange((change) => {
      if (change.stateChanged) stateChanges += 1;
    });

    vm.setTrusted(false);
    vm.setTrusted(false);
    expect(vm.getState().trusted).toBe(false);
    expect(stateChanges).toBe(1);
  });
});

describe("系统提示（消息流）", () => {
  it("addNotice 写入 notices，不再区分 transient", () => {
    const vm = new SessionViewModel("zh-CN");
    vm.addNotice("info", "已切换会话");
    vm.addNotice("info", "已保存");

    const [switched, saved] = vm.getState().notices;
    expect(switched).toMatchObject({ text: "已切换会话", level: "info" });
    expect(saved).toMatchObject({ text: "已保存", level: "info" });
    expect("transient" in (switched ?? {})).toBe(false);
  });

  it("flash() 与 addNotice 等价，均留在消息流系统提示中", () => {
    const vm = new SessionViewModel("zh-CN");
    vm.flash("warn", "设置已更新，重启 pi 后生效");

    expect(vm.getState().notices).toHaveLength(1);
    expect(vm.getState().notices[0]).toMatchObject({
      level: "warn",
      text: "设置已更新，重启 pi 后生效",
    });
  });

  it("info/warn 带 8s 过期时间，error 常驻；过期后 getState 不再返回", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(100_000);
      const vm = new SessionViewModel("zh-CN");
      vm.addNotice("info", "已切换会话");
      vm.addNotice("warn", "注意");
      vm.addNotice("error", "错误");
      const notices = vm.getState().notices;
      expect(notices[0]?.ttlMs).toBe(8_000);
      expect(notices[1]?.ttlMs).toBe(8_000);
      expect(notices[2]?.ttlMs).toBeUndefined();
      vi.advanceTimersByTime(8_001);
      expect(vm.getState().notices.map((notice) => notice.text)).toEqual(["错误"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("notice 记录创建时消息流最后一条消息作为插入锚点", () => {
    const vm = new SessionViewModel("zh-CN");
    vm.addNotice("info", "无消息时");
    expect(vm.getState().notices[0]?.afterId).toBeUndefined();

    vm.applyEvent({
      type: "message_start",
      message: { role: "user", content: "hi", timestamp: 10 },
    });
    const first = vm.getMessages()[0];
    vm.addNotice("info", "有消息时");
    expect(vm.getState().notices[1]?.afterId).toBe(first?.id);

    vm.applyEvent({
      type: "message_start",
      message: { role: "assistant", content: "", timestamp: 20 },
    });
    const second = vm.getMessages().at(-1);
    vm.addNotice("warn", "第二条消息后");
    expect(vm.getState().notices[2]?.afterId).toBe(second?.id);
  });

  it("超过 20 条封顶后 notice id 仍唯一（T225）", () => {
    const vm = new SessionViewModel("zh-CN");
    for (let index = 0; index < 30; index += 1) vm.addNotice("info", `提示 ${index}`);
    const ids = vm.getState().notices.map((notice) => notice.id);
    expect(ids).toHaveLength(20);
    expect(new Set(ids).size).toBe(20);
  });

  it("不同会话 VM 的 notice id 也全局唯一（T257）", () => {
    const firstVm = new SessionViewModel("zh-CN");
    const secondVm = new SessionViewModel("zh-CN");
    firstVm.addNotice("info", "a");
    secondVm.addNotice("info", "b");
    expect(firstVm.getState().notices[0]?.id).not.toBe(secondVm.getState().notices[0]?.id);
  });
});

describe("运行阶段（T30）", () => {

  it("agent_start 开始计时并进入思考；工具/压缩/重试切换阶段；settled 清空", () => {
    const vm = new SessionViewModel("zh-CN");
    expect(vm.getState().runStartedAt).toBeNull();
    expect(vm.getState().phase).toBeNull();

    vm.applyEvent({ type: "agent_start" });
    expect(vm.getState().run).toBe("running");
    expect(vm.getState().runStartedAt).toBeTypeOf("number");
    expect(vm.getState().phase).toEqual({ kind: "thinking" });

    vm.applyEvent({
      type: "tool_execution_start",
      toolCallId: "tc-1",
      toolName: "bash",
      args: { command: "ls" },
    });
    expect(vm.getState().phase).toEqual({ kind: "tool", tool: "bash" });

    vm.applyEvent({
      type: "tool_execution_end",
      toolCallId: "tc-1",
      toolName: "bash",
      text: "ok",
      isError: false,
    });
    expect(vm.getState().phase).toEqual({ kind: "thinking" });

    vm.applyEvent({ type: "compaction_start", reason: "manual" });
    expect(vm.getState().phase).toEqual({ kind: "compacting" });

    vm.applyEvent({ type: "auto_retry_start", attempt: 2, maxAttempts: 3, delayMs: 1000, errorMessage: "x" });
    expect(vm.getState().phase).toEqual({ kind: "retrying", attempt: 2, maxAttempts: 3 });

    vm.applyEvent({ type: "agent_settled", aborted: false } as never);
    expect(vm.getState().run).toBe("idle");
    expect(vm.getState().runStartedAt).toBeNull();
    expect(vm.getState().phase).toBeNull();
  });

  it("等待用户回答时阶段固定为 waiting，且不再显示计时", () => {
    const vm = new SessionViewModel("zh-CN");
    vm.applyEvent({ type: "agent_start" });
    vm.setDialogs([
      { id: "d1", method: "confirm", title: "Sure?" },
    ]);
    expect(vm.getState().run).toBe("waiting-user");
    expect(vm.getState().phase).toEqual({ kind: "waiting" });
    expect(vm.getState().runStartedAt).toBeNull();
  });
});

describe("运行计时回收（T31）", () => {
  it("setStreaming(false) 清掉计时与阶段（进程崩溃/握手判定空闲）", () => {
    const vm = new SessionViewModel("zh-CN");
    vm.applyEvent({ type: "agent_start" });
    expect(vm.getState().runStartedAt).toBeTypeOf("number");

    vm.setStreaming(false);
    expect(vm.getState().run).toBe("idle");
    expect(vm.getState().runStartedAt).toBeNull();
    expect(vm.getState().phase).toBeNull();
  });

  it("接管一个已在运行的会话时补上诊断起点", () => {
    const vm = new SessionViewModel("zh-CN");
    vm.setStreaming(true);
    expect(vm.getState().run).toBe("running");
    expect(vm.getState().runStartedAt).toBeTypeOf("number");
    expect(vm.getState().phase).toEqual({ kind: "thinking" });
  });

  it("重置消息树清掉运行态；重放历史不覆盖运行态（T144）", () => {
    const vm = new SessionViewModel("zh-CN");
    vm.applyEvent({ type: "agent_start" });
    vm.resetTranscript();
    expect(vm.getState().runStartedAt).toBeNull();
    expect(vm.getState().phase).toBeNull();

    // 接管正在跑的会话：get_state.isStreaming=true → 重放消息后仍为 running 且计时/阶段不被清
    vm.setStreaming(true);
    const started = vm.getState().runStartedAt;
    const phase = vm.getState().phase;
    vm.seedMessages([]);
    expect(vm.getState().run).toBe("running");
    expect(vm.getState().runStartedAt).toBe(started);
    expect(vm.getState().phase).toEqual(phase);

    // 空闲时重放（进程重启/切换）保持 idle
    vm.setStreaming(false);
    vm.seedMessages([]);
    expect(vm.getState().run).toBe("idle");
    expect(vm.getState().runStartedAt).toBeNull();
  });
});

describe("重试条何时消失（T42）", () => {
  const start = {
    type: "auto_retry_start" as const,
    attempt: 1,
    maxAttempts: 3,
    delayMs: 2000,
    errorMessage: "529",
  };

  it("重试成功后（auto_retry_end）立刻清掉", () => {
    const vm = new SessionViewModel("zh-CN");
    vm.applyEvent(start);
    expect(vm.getState().retry).not.toBeNull();

    vm.applyEvent({ type: "auto_retry_end", success: true, attempt: 2 });
    expect(vm.getState().retry).toBeNull();
  });

  it("重试真的开始跑（agent_start）就清掉，不必等结束事件", () => {
    const vm = new SessionViewModel("zh-CN");
    vm.applyEvent(start);
    vm.applyEvent({ type: "agent_start" });
    expect(vm.getState().retry).toBeNull();
  });

  it("本轮结束或来了新消息也清掉（上游事件顺序不一致时兜底）", () => {
    const first = new SessionViewModel("zh-CN");
    first.applyEvent(start);
    first.applyEvent({ type: "agent_settled", aborted: false } as never);
    expect(first.getState().retry).toBeNull();

    const second = new SessionViewModel("zh-CN");
    second.applyEvent(start);
    second.applyEvent({ type: "message_start", message: { role: "assistant", content: "" } } as never);
    expect(second.getState().retry).toBeNull();
  });

  it("重试失败时也清掉条子，并保留最终错误（session 侧写 notice）", () => {
    const vm = new SessionViewModel("zh-CN");
    vm.applyEvent(start);
    vm.applyEvent({ type: "auto_retry_end", success: false, attempt: 3, finalError: "boom" });
    expect(vm.getState().retry).toBeNull();
  });
});
