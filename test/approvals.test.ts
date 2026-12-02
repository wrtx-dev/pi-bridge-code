import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isSafeProposalId, readProposal, readProposalDetail } from "../src/extension/core/approvals";

const dirs: string[] = [];

/** 建一个临时 spool 目录。 */
async function spool(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "pi-bridge-spool-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

const proposal = {
  version: 1,
  toolCallId: "tc-1",
  toolName: "edit",
  cwd: "/work",
  createdAt: 1,
  command: null,
  files: [
    { path: "src/a.ts", existed: true, before: "a", after: "b", edits: 1, stats: { additions: 1, deletions: 1 } },
    { path: "src/new.ts", existed: false, before: null, after: "x", truncated: true },
    { notAPath: true },
  ],
};

describe("readProposal", () => {
  it("从 <spool>/<session>/<id>.json 读取并窄化字段", async () => {
    const dir = await spool();
    await mkdir(join(dir, "session-1"), { recursive: true });
    await writeFile(join(dir, "session-1", "tc-1.json"), JSON.stringify(proposal));

    await expect(readProposal(dir, "tc-1")).resolves.toEqual({
      toolName: "edit",
      command: null,
      files: [
        { path: "src/a.ts", existed: true, additions: 1, deletions: 1 },
        { path: "src/new.ts", existed: false, additions: 0, deletions: 0, truncated: true },
      ],
    });
  });

  it("也接受平铺结构", async () => {
    const dir = await spool();
    await writeFile(
      join(dir, "tc-2.json"),
      JSON.stringify({ ...proposal, toolCallId: "tc-2", toolName: "write" }),
    );
    await expect(readProposal(dir, "tc-2")).resolves.toMatchObject({ toolName: "write" });
  });

  it("scoped 读取只认自己的会话目录，且 toolCallId 必须一致", async () => {
    const dir = await spool();
    await mkdir(join(dir, "session-a"), { recursive: true });
    await mkdir(join(dir, "session-b"), { recursive: true });
    await writeFile(join(dir, "session-a", "tc-9.json"), JSON.stringify({ ...proposal, toolCallId: "tc-9" }));
    // 别的会话有同名文件：scoped 到 session-b 不能读到 A 的提案。
    await expect(readProposal(dir, "tc-9", "session-b")).resolves.toBeNull();
    await expect(readProposal(dir, "tc-9", "session-a")).resolves.toMatchObject({ toolName: "edit" });
  });

  it("详情读取保留 before/after 供 diff 面板使用", async () => {
    const dir = await spool();
    await mkdir(join(dir, "session-1"), { recursive: true });
    await writeFile(join(dir, "session-1", "tc-1.json"), JSON.stringify(proposal));

    const detail = await readProposalDetail(dir, "tc-1");
    expect(detail?.toolName).toBe("edit");
    expect(detail?.files[0]).toMatchObject({ path: "src/a.ts", before: "a", after: "b" });
    expect(detail?.files[1]).toMatchObject({ path: "src/new.ts", before: null, after: "x", truncated: true });
  });

  it("拒绝路径穿越、缺失与损坏的提案", async () => {
    const dir = await spool();
    await expect(readProposal(dir, "../../etc/passwd")).resolves.toBeNull();
    await expect(readProposal(dir, "missing")).resolves.toBeNull();

    await writeFile(join(dir, "broken.json"), "{not json");
    await expect(readProposal(dir, "broken")).resolves.toBeNull();
  });

  it("id 白名单只允许安全字符", () => {
    expect(isSafeProposalId("call_abc-123.x")).toBe(true);
    expect(isSafeProposalId("../x")).toBe(false);
    expect(isSafeProposalId("..")).toBe(false);
    expect(isSafeProposalId("a/b")).toBe(false);
  });
});
