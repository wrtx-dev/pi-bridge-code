/**
 * 审批 spool 清理：超期删除、会话体积裁剪、空目录回收。
 */
import { mkdir, mkdtemp, rm, stat, writeFile, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pruneProposalSpool } from "../src/extension/core/spool";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function makeSpool(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "spool-test-"));
  dirs.push(root);
  return root;
}

/** 造一个提案文件并设置 mtime。 */
async function writeProposal(root: string, session: string, name: string, bytes: number, ageMs: number): Promise<string> {
  const dir = join(root, session);
  await mkdir(dir, { recursive: true });
  const path = join(dir, name);
  await writeFile(path, "x".repeat(bytes));
  const time = new Date(Date.now() - ageMs);
  await utimes(path, time, time);
  return path;
}

describe("pruneProposalSpool", () => {
  it("删除超期文件，保留未超期文件", async () => {
    const root = await makeSpool();
    const old = await writeProposal(root, "s1", "old.json", 10, 25 * 60 * 60 * 1000);
    const fresh = await writeProposal(root, "s1", "fresh.json", 10, 60 * 1000);

    const result = await pruneProposalSpool(root);
    expect(result.removed).toBe(1);
    await expect(stat(old)).rejects.toThrow();
    await expect(stat(fresh)).resolves.toBeTruthy();
  });

  it("单会话超过体积上限时从最旧开始删", async () => {
    const root = await makeSpool();
    await writeProposal(root, "s1", "a.json", 80, 3_000);
    await writeProposal(root, "s1", "b.json", 80, 2_000);
    const newest = await writeProposal(root, "s1", "c.json", 80, 1_000);

    const result = await pruneProposalSpool(root, { maxBytesPerSession: 100 });
    expect(result.removed).toBe(2);
    expect(result.bytes).toBe(80);
    await expect(stat(newest)).resolves.toBeTruthy();
  });

  it("删空目录；目录不存在时不抛错", async () => {
    const root = await makeSpool();
    await mkdir(join(root, "empty"), { recursive: true });
    await pruneProposalSpool(root);
    await expect(stat(join(root, "empty"))).rejects.toThrow();
    await expect(pruneProposalSpool(join(root, "missing"))).resolves.toEqual({ removed: 0, bytes: 0 });
  });
});
