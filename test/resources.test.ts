import { describe, expect, it } from "vitest";
import { readProcessRss } from "../src/extension/core/resources";

describe("readProcessRss", () => {
  it.skipIf(process.platform === "win32")("读取当前进程的 RSS", async () => {
    const rss = await readProcessRss(process.pid);
    expect(rss).not.toBeNull();
    expect(rss ?? 0).toBeGreaterThan(1024 * 1024);
  });

  it("无效 pid 返回 null", async () => {
    await expect(readProcessRss(0)).resolves.toBeNull();
    await expect(readProcessRss(null)).resolves.toBeNull();
    await expect(readProcessRss(999_999_999)).resolves.toBeNull();
  });
});
