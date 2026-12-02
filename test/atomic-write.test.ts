import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeFileAtomic } from "../src/extension/core/atomic-write";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function makeDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "atomic-write-"));
  dirs.push(dir);
  return dir;
}

describe("writeFileAtomic", () => {
  it("覆盖写入完整内容，不留下临时文件", async () => {
    const dir = await makeDir();
    const path = join(dir, "config.json");
    await writeFile(path, '{"old":true}');
    await writeFileAtomic(path, '{"new":true}\n');
    expect(await readFile(path, "utf8")).toBe('{"new":true}\n');
    expect(await readdir(dir)).toEqual(["config.json"]);
  });

  it("失败时抛出并清理临时文件", async () => {
    const dir = await makeDir();
    // rename 到目录会被拒绝，用来模拟写失败。
    await expect(writeFileAtomic(dir, "x")).rejects.toThrow();
    expect(await readdir(dir)).toEqual([]);
  });
});
