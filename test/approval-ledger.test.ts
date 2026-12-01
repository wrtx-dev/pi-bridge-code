import { describe, expect, it, vi } from "vitest";
import { ApprovalLedger, proposalToolCallId, type ApprovalLedgerPorts } from "../src/extension/core/approval-ledger";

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

describe("ApprovalLedger", () => {
  it("rememberProposal 按 existed 分到 restore/clean", async () => {
    const { ledger, calls } = makeLedger();
    await ledger.rememberProposal("tc-1");
    expect(ledger.snapshot()).toEqual({ applied: ["tracked.txt"], created: ["created.txt"] });
    expect(ledger.count).toBe(2);
    expect(calls.changes.at(-1)).toBe(2);
  });

  it("auto 模式按 git tracked 决定归类", async () => {
    const { ledger } = makeLedger();
    await ledger.recordAuto("tracked.txt");
    await ledger.recordAuto("new.txt");
    expect(ledger.snapshot()).toEqual({ applied: ["tracked.txt"], created: ["new.txt"] });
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
    await ledger.recordAuto("new.txt");
    expect(calls.changes).toEqual([2, 3]);
    expect(vi.isMockFunction(calls.changes.push)).toBe(false);
  });
});
