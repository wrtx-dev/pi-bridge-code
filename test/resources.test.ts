import { describe, expect, it } from "vitest";
import { parseTasklistRss, readProcessRss } from "../src/extension/core/resources";

describe("readProcessRss", () => {
  it.skipIf(process.platform === "win32")("读取当前进程的 RSS", async () => {
    const rss = await readProcessRss(process.pid);
    expect(rss).not.toBeNull();
    expect(rss ?? 0).toBeGreaterThan(1024 * 1024);
  });

  it("解析 Windows tasklist CSV 的内存列", () => {
    expect(parseTasklistRss('"node.exe","1234","Console","1","12,345 K"\r\n')).toBe(12_345 * 1024);
    expect(parseTasklistRss("")).toBeNull();
    expect(parseTasklistRss("INFO: No tasks are running")).toBeNull();
  });

  it("无效 pid 返回 null", async () => {
    await expect(readProcessRss(0)).resolves.toBeNull();
    await expect(readProcessRss(null)).resolves.toBeNull();
    await expect(readProcessRss(999_999_999)).resolves.toBeNull();
  });
});
