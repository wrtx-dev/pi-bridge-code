import { describe, expect, it, vi } from "vitest";
import {
  ApprovalLedger,
  approvalMarkFor,
  classifyApprovalAnswer,
  proposalToolCallId,
  type ApprovalLedgerPorts,
} from "../src/extension/core/approval-ledger";

/** 记录调用参数的假端口。 */
function makeLedger(overrides: Partial<ApprovalLedgerPorts> = {}) {
  const calls = { restore: [] as string[][], clean: [] as string[][], changes: [] as number[] };
  const ports: ApprovalLedgerPorts = {
    readProposal: async () => ({
      files: [
        { path: "tracked.txt", existed: true },
        { path: "created.txt", existed: false },
      ],
    }),
    isTracked: async (path) => path === "tracked.txt",
    restore: async (paths) => {
      calls.restore.push([...paths]);
      return paths.length;
    },
    clean: async (paths) => {
      calls.clean.push([...paths]);
      return paths.length;
    },
    onChange: (count) => calls.changes.push(count),
    ...overrides,
  };
  return { ledger: new ApprovalLedger(ports), calls };
}

describe("审批回包 → 卡片标记", () => {
  it("危险 shell 的 Run / Run anyway 是已批准，不是拒绝", () => {
    expect(classifyApprovalAnswer("Run")).toBe("approved");
    expect(classifyApprovalAnswer("Run anyway")).toBe("approved");
  });

  it("写入审批的 Apply 系列是已应用，Reject 是已拒绝", () => {
    expect(classifyApprovalAnswer("Apply")).toBe("applied");
    expect(classifyApprovalAnswer("Apply all")).toBe("applied");
    expect(classifyApprovalAnswer("Reject")).toBe("rejected");
    expect(classifyApprovalAnswer("Reject: 换个写法")).toBe("rejected");
  });

  it("大小写与首尾空白漂移仍能匹配", () => {
    expect(classifyApprovalAnswer(" apply ")).toBe("applied");
    expect(classifyApprovalAnswer("RUN ANYWAY")).toBe("approved");
    expect(classifyApprovalAnswer(" reject: 换个写法 ")).toBe("rejected");
  });

  it("无法识别的值不改变标记", () => {
    expect(classifyApprovalAnswer("something else")).toBeNull();
  });

  it("shell 提案没有文件：Apply 也要显示已批准", () => {
    expect(approvalMarkFor("Apply", 0)).toBe("approved");
    expect(approvalMarkFor("Run", 0)).toBe("approved");
    expect(approvalMarkFor("Apply", 2)).toBe("applied");
    expect(approvalMarkFor("Reject", 0)).toBe("rejected");
  });
});

describe("ApprovalLedger", () => {
  it("rememberProposal 按 existed 分到 restore/clean", async () => {
    const { ledger, calls } = makeLedger();
    await ledger.rememberProposal("tc-1");
    expect(ledger.snapshot()).toEqual({ applied: ["tracked.txt"], created: ["created.txt"] });
    expect(ledger.count).toBe(2);
    expect(calls.changes.at(-1)).toBe(2);
  });

  it("auto 模式：tracked → applied；只有原本不存在才进 created", async () => {
    const { ledger } = makeLedger();
    await ledger.recordAuto("tracked.txt");
    await ledger.recordAuto("new.txt", false);
    // 未跟踪但原本存在：没有基线可恢复，不能进 created（否则 clean 会删文件）。
    await ledger.recordAuto("existing-untracked.txt", true);
    expect(ledger.snapshot()).toEqual({ applied: ["tracked.txt"], created: ["new.txt"] });
  });

  it("已存在但未跟踪的文件不会进账本（undo 既不能 restore 也不该 clean）", async () => {
    const { ledger } = makeLedger({
      readProposal: async () => ({
        files: [
          { path: "tracked.txt", existed: true },
          { path: "untracked-existing.txt", existed: true },
          { path: "created.txt", existed: false },
        ],
      }),
    });
    await ledger.rememberProposal("tc-1");
    expect(ledger.snapshot()).toEqual({ applied: ["tracked.txt"], created: ["created.txt"] });
  });

  it("提案说 existed=false 但实际已被跟踪时按 applied 处理", async () => {
    const { ledger } = makeLedger({
      readProposal: async () => ({ files: [{ path: "tracked.txt", existed: false }] }),
    });
    await ledger.rememberProposal("tc-1");
    expect(ledger.snapshot()).toEqual({ applied: ["tracked.txt"], created: [] });
  });

  it("revert 分别调用 restore/clean 并在成功后清空", async () => {
    const { ledger, calls } = makeLedger();
    await ledger.rememberProposal("tc-1");
    const count = await ledger.revert();
    expect(count).toBe(2);
    expect(calls.restore).toEqual([["tracked.txt"]]);
    expect(calls.clean).toEqual([["created.txt"]]);
    expect(ledger.count).toBe(0);
    expect(calls.changes.at(-1)).toBe(0);
  });

  it("revert 失败时保留记录，用户可以重试", async () => {
    const { ledger } = makeLedger({
      restore: async () => {
        throw new Error("git failed");
      },
    });
    await ledger.rememberProposal("tc-1");
    await expect(ledger.revert()).rejects.toThrow("git failed");
    expect(ledger.count).toBe(2);
  });

  it("审批结果只取一次，避免 map 增长", () => {
    const { ledger } = makeLedger();
    ledger.mark("tc-1", "applied");
    expect(ledger.take("tc-1")).toBe("applied");
    expect(ledger.take("tc-1")).toBeUndefined();
  });

  it("标题前缀解析 toolCallId", () => {
    expect(proposalToolCallId("pi-bridge:proposal:tc-9")).toBe("tc-9");
    expect(proposalToolCallId("普通对话框")).toBe("");
  });

  it("没有变化时 revert 不调用 git", async () => {
    const { ledger, calls } = makeLedger();
    await expect(ledger.revert()).resolves.toBe(0);
    expect(calls.restore).toHaveLength(0);
    expect(calls.clean).toHaveLength(0);
  });

  it("提案读取失败不改变账本", async () => {
    const { ledger } = makeLedger({ readProposal: async () => null });
    await ledger.rememberProposal("tc-1");
    expect(ledger.count).toBe(0);
  });

  it("onChange 汇总为可撤销文件数", async () => {
    const { ledger, calls } = makeLedger();
    await ledger.rememberProposal("tc-1");
    await ledger.recordAuto("new.txt", false);
    expect(calls.changes).toEqual([2, 3]);
    expect(vi.isMockFunction(calls.changes.push)).toBe(false);
  });
});
