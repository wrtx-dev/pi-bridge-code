import { describe, expect, it } from "vitest";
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

  it("超过消息窗口时发提示并用 reset 补丁同步", () => {
    const vm = new SessionViewModel("zh-CN");
    const kinds: string[] = [];
    vm.onChange((change) => {
      for (const op of change.ops) kinds.push(op.kind);
    });

    for (let index = 0; index < 2001; index += 1) {
      vm.applyEvent({ type: "message_start", message: { role: "user", content: `m${index}`, timestamp: index } });
    }

    expect(vm.getMessages().length).toBeLessThanOrEqual(2000);
    expect(vm.getState().notices.some((notice) => notice.text.includes("丢弃"))).toBe(true);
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

describe("一次性通知", () => {
  it("transient 标记会落到 state，普通通知不带这个字段", () => {
    const vm = new SessionViewModel("zh-CN");
    vm.addNotice("info", "已切换会话", { transient: true });
    vm.addNotice("info", "已保存");

    const [switched, saved] = vm.getState().notices;
    expect(switched).toMatchObject({ text: "已切换会话", transient: true });
    expect(saved?.transient).toBeUndefined();
  });

  it("flash() 就是 transient 的简写，不写进流内记录", () => {
    const vm = new SessionViewModel("zh-CN");
    vm.flash("warn", "设置已更新，重启 pi 后生效");

    expect(vm.getState().notices).toHaveLength(1);
    expect(vm.getState().notices[0]).toMatchObject({ level: "warn", transient: true });
  });
});
