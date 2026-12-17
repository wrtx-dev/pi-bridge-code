import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseSessionFile, parseSessionHeader, readSessionFileHeader } from "../src/extension/core/session-file";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe("会话文件头校验", () => {
  it("接受合法 header", () => {
    expect(
      parseSessionHeader('{"type":"session","version":3,"id":"abc","cwd":"/repo"}'),
    ).toEqual({ id: "abc", cwd: "/repo" });
  });

  it("拒绝非 JSON / 非 session / 缺 id 或 cwd", () => {
    expect(parseSessionHeader("nope")).toBeNull();
    expect(parseSessionHeader('{"type":"message"}')).toBeNull();
    expect(parseSessionHeader('{"type":"session","id":"x"}')).toBeNull();
    expect(parseSessionHeader('{"type":"session","cwd":"/x"}')).toBeNull();
  });

  it("只读文件头即可判断", async () => {
    const dir = await mkdtemp(join(tmpdir(), "session-file-"));
    dirs.push(dir);
    const path = join(dir, "a.jsonl");
    await writeFile(path, '{"type":"session","id":"a","cwd":"/r"}\n{"type":"message"}\n');
    expect(await readSessionFileHeader(path)).toEqual({ id: "a", cwd: "/r" });
  });

  it("缺失/目录返回 null；BOM 与长首行（>8KB）仍可解析（T171）", async () => {
    const dir = await mkdtemp(join(tmpdir(), "session-file-"));
    dirs.push(dir);
    await expect(readSessionFileHeader(join(dir, "missing.jsonl"))).resolves.toBeNull();
    await expect(readSessionFileHeader(dir)).resolves.toBeNull();

    const bomPath = join(dir, "bom.jsonl");
    await writeFile(bomPath, '\uFEFF{"type":"session","id":"b","cwd":"/r"}\n');
    await expect(readSessionFileHeader(bomPath)).resolves.toEqual({ id: "b", cwd: "/r" });

    const longPath = join(dir, "long.jsonl");
    const pad = "p".repeat(10_000);
    await writeFile(longPath, `{"type":"session","id":"c","cwd":"/r","pad":"${pad}"}\n{"type":"message"}\n`);
    await expect(readSessionFileHeader(longPath)).resolves.toEqual({ id: "c", cwd: "/r" });
  });

  it("从完整文本取第一行", () => {
    expect(parseSessionFile('{"type":"session","id":"a","cwd":"/r"}\n{"type":"message"}')).toEqual({
      id: "a",
      cwd: "/r",
    });
  });
});
