import { mkdtemp, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDiagnosticLogger } from "../src/extension/diagnostics";

const tempDirs: string[] = [];

/** 建一个临时目录，测试结束统一清理。 */
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "pi-bridge-diag-"));
  tempDirs.push(dir);
  return join(dir, "storage");
}

/** 等异步队列落盘。 */
async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("等待超时");
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe("createDiagnosticLogger", () => {
  it("关闭时不建目录、不写文件", async () => {
    const storage = await tempDir();
    const log = createDiagnosticLogger(storage, false);
    log("activate:start");
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(existsSync(storage)).toBe(false);
  });

  it("开启时按 JSONL 追加，且并发调用保持顺序", async () => {
    const storage = await tempDir();
    const log = createDiagnosticLogger(storage, true);
    log("activate:start", { mode: 2 });
    log("session:start");
    log("session:start-result", { ok: true });

    const file = join(storage, "diagnostics.log");
    await waitFor(async () => {
      if (!existsSync(file)) return false;
      const lines = (await readFile(file, "utf8")).trim().split("\n");
      return lines.length === 3;
    });

    const records = (await readFile(file, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
    expect(records.map((record) => record.event)).toEqual(["activate:start", "session:start", "session:start-result"]);
    expect(records[0]).toMatchObject({ mode: 2 });
    expect(records[2]).toMatchObject({ ok: true });
    expect(typeof records[0]?.timestamp).toBe("string");
  });
});
