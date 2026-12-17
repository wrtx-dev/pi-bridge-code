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

    await expect(readProposal(dir, "tc-1", "session-1")).resolves.toEqual({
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

    const detail = await readProposalDetail(dir, "tc-1", "session-1");
    expect(detail?.toolName).toBe("edit");
    expect(detail?.files[0]).toMatchObject({ path: "src/a.ts", before: "a", after: "b" });
    expect(detail?.files[1]).toMatchObject({ path: "src/new.ts", before: null, after: "x", truncated: true });
  });

  it("无 sessionId：唯一严格匹配时仍能读到（含 guard 的 unknown 目录），多个会话同名则拒（T149）", async () => {
    const dir = await spool();
    await mkdir(join(dir, "session-a"), { recursive: true });
    await mkdir(join(dir, "unknown-1"), { recursive: true });
    await writeFile(join(dir, "session-a", "tc-10.json"), JSON.stringify({ ...proposal, toolCallId: "tc-10" }));
    // guard 拿不到 sessionId 时的隔离桶目录也能按唯一匹配读到
    await writeFile(join(dir, "unknown-1", "tc-14.json"), JSON.stringify({ ...proposal, toolCallId: "tc-14" }));
    await expect(readProposal(dir, "tc-10")).resolves.toMatchObject({ toolName: "edit" });
    await expect(readProposal(dir, "tc-14")).resolves.toMatchObject({ toolName: "edit" });
    // 两个会话里都存在同名提案：无法判断归属，宁可返回 null
    await mkdir(join(dir, "session-b"), { recursive: true });
    await writeFile(join(dir, "session-b", "tc-10.json"), JSON.stringify({ ...proposal, toolCallId: "tc-10" }));
    await expect(readProposal(dir, "tc-10")).resolves.toBeNull();
    // 带了 sessionId 时只读自己的目录（即使根目录有同名平铺文件）
    await writeFile(join(dir, "tc-15.json"), JSON.stringify({ ...proposal, toolCallId: "tc-15" }));
    await expect(readProposal(dir, "tc-15", "session-a")).resolves.toBeNull();
  });

  it("toolCallId 严格匹配：错位、缺 id 的提案一律拒收（T149）", async () => {
    const dir = await spool();
    // 平铺文件存在但 toolCallId 对不上：不能张冠李戴
    await writeFile(join(dir, "tc-11.json"), JSON.stringify({ ...proposal, toolCallId: "someone-else" }));
    await expect(readProposal(dir, "tc-11")).resolves.toBeNull();
    // 缺 toolCallId 的旧提案也不再盲信
    await writeFile(join(dir, "tc-12.json"), JSON.stringify({ ...proposal, toolCallId: undefined }));
    await expect(readProposal(dir, "tc-12")).resolves.toBeNull();
    // 会话目录里的错位文件也不能被接受
    await mkdir(join(dir, "session-x"), { recursive: true });
    await writeFile(join(dir, "session-x", "tc-16.json"), JSON.stringify({ ...proposal, toolCallId: "wrong-id" }));
    await expect(readProposal(dir, "tc-16")).resolves.toBeNull();
    // A 会话错位 + B 会话正确 → 唯一匹配应当命中 B
    await mkdir(join(dir, "session-y"), { recursive: true });
    await writeFile(join(dir, "session-y", "tc-17.json"), JSON.stringify({ ...proposal, toolCallId: "tc-17", toolName: "write" }));
    await expect(readProposal(dir, "tc-17")).resolves.toMatchObject({ toolName: "write" });
  });

  it("非法的 sessionId 直接返回空，不回退全局扫描（T149）", async () => {
    const dir = await spool();
    await mkdir(join(dir, "session-a"), { recursive: true });
    await writeFile(join(dir, "session-a", "tc-13.json"), JSON.stringify({ ...proposal, toolCallId: "tc-13" }));
    await writeFile(join(dir, "tc-13.json"), JSON.stringify({ ...proposal, toolCallId: "tc-13" }));
    for (const bad of ["..", "a/b", "../session-a", ""]) {
      // 空串当非法：不能回退到全局/平铺
      await expect(readProposal(dir, "tc-13", bad), bad).resolves.toBeNull();
    }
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
