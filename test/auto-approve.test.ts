/**
 * 自动批复判定（D23）：只对"会弹确认的提案"生效，普通扩展对话永不代答。
 *
 * 这里测的是纯逻辑；桥接层的"自动回包后队列是否清空"在 `dialog-bridge.test.ts` 里验证。
 */
import { describe, expect, it } from "vitest";
import { autoApproveCategory, planAutoApproval, shouldAutoApprove } from "../src/extension/core/auto-approve";
import { PROPOSAL_TITLE_PREFIX, type ApprovalModes, type DialogRequest } from "../src/shared/protocol";

const OFF: ApprovalModes = { write: "preview", bash: "deny-dangerous", other: "off" };

/** 构造一条带提案的 select。 */
function proposalDialog(toolName: string): DialogRequest {
  return {
    id: "d-1",
    method: "select",
    title: `${PROPOSAL_TITLE_PREFIX}tc-1`,
    options: ["Apply", "Reject"],
    proposal: { toolName, command: toolName === "bash" ? "ls" : null, files: [] },
  };
}

describe("自动批复策略", () => {
  it("工具名归到 write / bash / other 三档", () => {
    expect(autoApproveCategory("edit")).toBe("write");
    expect(autoApproveCategory("write")).toBe("write");
    expect(autoApproveCategory("bash")).toBe("bash");
    expect(autoApproveCategory("mcp__fs__read")).toBe("other");
    expect(autoApproveCategory("some-future-tool")).toBe("other");
  });

  it("默认全关：任何提案都不自动批复", () => {
    for (const tool of ["edit", "write", "bash", "mcp__x__y"]) {
      expect(shouldAutoApprove(proposalDialog(tool), OFF)).toBe(false);
    }
  });

  it("按档位分别放行，互不影响", () => {
    expect(shouldAutoApprove(proposalDialog("edit"), { ...OFF, write: "autoApprove" })).toBe(true);
    expect(shouldAutoApprove(proposalDialog("bash"), { ...OFF, write: "autoApprove" })).toBe(false);
    expect(shouldAutoApprove(proposalDialog("bash"), { ...OFF, bash: "autoApprove" })).toBe(true);
    expect(shouldAutoApprove(proposalDialog("edit"), { ...OFF, bash: "autoApprove" })).toBe(false);
    expect(shouldAutoApprove(proposalDialog("mcp__x__y"), { ...OFF, other: "autoApprove" })).toBe(true);
  });

  it("批复计划返回 toolCallId，供宿主先记账再回包", () => {
    const policy: ApprovalModes = { write: "autoApprove", bash: "deny-dangerous", other: "off" };
    expect(planAutoApproval(proposalDialog("edit"), policy)).toBe("tc-1");
    expect(planAutoApproval(proposalDialog("bash"), policy)).toBeNull();

    // 标题里没有 toolCallId 的提案（理论上不该出现）也不批：账本无从记录。
    const broken: DialogRequest = {
      id: "d-9",
      method: "select",
      title: `${PROPOSAL_TITLE_PREFIX}`,
      options: ["Apply"],
      proposal: { toolName: "edit", command: null, files: [] },
    };
    expect(planAutoApproval(broken, policy)).toBeNull();
  });

  it("危险命令提案（带命中规则）永不被自动批复：选项里没有 Apply", () => {
    const policy: ApprovalModes = { write: "autoApprove", bash: "autoApprove", other: "autoApprove" };
    const dangerous: DialogRequest = {
      id: "d-danger",
      method: "select",
      title: `${PROPOSAL_TITLE_PREFIX}tc-9`,
      options: ["Run", "Edit & run", "Reject"],
      proposal: { toolName: "bash", command: "rm -rf /tmp/x", files: [], reason: "命中规则：rm" },
    };
    expect(shouldAutoApprove(dangerous, policy)).toBe(false);
    expect(planAutoApproval(dangerous, policy)).toBeNull();
  });

  it("扩展的普通提问永不被自动批复（哪怕开了 other）", () => {
    const policy: ApprovalModes = { write: "autoApprove", bash: "autoApprove", other: "autoApprove" };
    const confirm: DialogRequest = { id: "d-2", method: "confirm", title: "Delete all?", message: "真的？" };
    const select: DialogRequest = { id: "d-3", method: "select", title: "选环境", options: ["dev", "prod"] };
    const input: DialogRequest = { id: "d-4", method: "input", title: "名字" };
    const editor: DialogRequest = { id: "d-5", method: "editor", title: "编辑" };

    expect(shouldAutoApprove(confirm, policy)).toBe(false);
    expect(shouldAutoApprove(select, policy)).toBe(false);
    expect(shouldAutoApprove(input, policy)).toBe(false);
    expect(shouldAutoApprove(editor, policy)).toBe(false);
  });
});
