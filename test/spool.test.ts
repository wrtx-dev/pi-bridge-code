/**
 * 审批 spool 清理：超期删除、会话体积裁剪、空目录回收。
 */
import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from "node:fs/promises";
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

  it("平铺提案参与超期与预算清理（T152）", async () => {
    const root = await makeSpool();
    const oldFlat = join(root, "old-flat.json");
    await writeFile(oldFlat, "x".repeat(10));
    const oldTime = new Date(Date.now() - 30 * 60 * 60 * 1000);
    await utimes(oldFlat, oldTime, oldTime);
    const freshFlat = join(root, "fresh-flat.json");
    await writeFile(freshFlat, "y".repeat(10));
    const freshTime = new Date(Date.now() - 60 * 1000);
    await utimes(freshFlat, freshTime, freshTime);

    const result = await pruneProposalSpool(root, { maxBytesPerSession: 100 });
    expect(result.removed).toBe(1);
    await expect(stat(oldFlat)).rejects.toThrow();
    await expect(stat(freshFlat)).resolves.toBeTruthy();
    expect(result.bytes).toBe(10);
  });

  it("平铺提案超预算时按最旧删除（T152）", async () => {
    const root = await makeSpool();
    const a = join(root, "a.json");
    const b = join(root, "b.json");
    const c = join(root, "c.json");
    for (const [file, age] of [[a, 3_000], [b, 2_000], [c, 1_000]] as const) {
      await writeFile(file, "z".repeat(80));
      const time = new Date(Date.now() - age);
      await utimes(file, time, time);
    }
    const result = await pruneProposalSpool(root, { maxBytesPerSession: 100 });
    expect(result.removed).toBe(2);
    expect(result.bytes).toBe(80);
    await expect(stat(c)).resolves.toBeTruthy();
  });

  it("删除失败的超期/超预算文件仍计入 kept/bytes（T152）", async () => {
    const root = await makeSpool();
    const oldLocked = await writeProposal(root, "s1", "locked.json", 60, 30 * 60 * 60 * 1000);
    const fresh = await writeProposal(root, "s1", "fresh.json", 10, 60 * 1000);

    // 模拟 locked.json 删不掉，其它文件真实删除（注入实现不删盘，必须自己调 rm）
    const removeAllButLocked = async (path: string): Promise<boolean> => {
      if (path === oldLocked) return false;
      try {
        await rm(path);
        return true;
      } catch {
        return false;
      }
    };
    const ageResult = await pruneProposalSpool(root, { remove: removeAllButLocked });
    expect(ageResult.removed).toBe(0);
    expect(ageResult.bytes).toBe(70);
    await expect(stat(oldLocked)).resolves.toBeTruthy();
    await expect(stat(fresh)).resolves.toBeTruthy();

    // 预算裁剪：最旧的 locked.json 删不掉 → 它仍计入预算，改删较新的 fresh.json
    const budget = await pruneProposalSpool(root, {
      maxBytesPerSession: 40,
      remove: removeAllButLocked,
    });
    expect(budget.removed).toBe(1);
    expect(budget.bytes).toBe(60);
    await expect(stat(oldLocked)).resolves.toBeTruthy();
    await expect(stat(fresh)).rejects.toThrow();
  });

  it("平铺目录里的非提案 json 不被误删（T152）", async () => {
    const root = await makeSpool();
    const stray = join(root, "my notes.json");
    await writeFile(stray, "keep me");
    const oldTime = new Date(Date.now() - 30 * 60 * 60 * 1000);
    await utimes(stray, oldTime, oldTime);
    await pruneProposalSpool(root);
    await expect(stat(stray)).resolves.toBeTruthy();
  });

  it("删空目录；目录不存在时不抛错", async () => {
    const root = await makeSpool();
    await mkdir(join(root, "empty"), { recursive: true });
    await pruneProposalSpool(root);
    await expect(stat(join(root, "empty"))).rejects.toThrow();
    await expect(pruneProposalSpool(join(root, "missing"))).resolves.toEqual({ removed: 0, bytes: 0 });
  });
});
