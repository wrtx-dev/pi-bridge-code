import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { safeProposalPath } from "../src/pi-guard/proposal-path";

describe("safeProposalPath", () => {
  it("正常 id 原样落盘", () => {
    expect(safeProposalPath("/spool", "sess-1/tc-1.json")).toBe(join("/spool", "sess-1", "tc-1.json"));
  });

  it("sessionId 穿越退化到 session 目录", () => {
    expect(safeProposalPath("/spool", "../../etc/passwd")).toBe(join("/spool", "session", "passwd"));
    expect(safeProposalPath("/spool", "../evil/tc-1.json")).toBe(join("/spool", "session", "tc-1.json"));
  });

  it("非法文件名退化到 proposal.json", () => {
    expect(safeProposalPath("/spool", "sess/..")).toBe(join("/spool", "sess", "proposal.json"));
    expect(safeProposalPath("/spool", "sess/bad name.json")).toBe(join("/spool", "sess", "proposal.json"));
  });
});
