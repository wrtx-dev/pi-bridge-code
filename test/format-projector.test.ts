import { describe, expect, it } from "vitest";
import {
  formatContextUsage,
  formatCost,
  formatBytes,
  formatDuration,
  formatPercent,
  formatRelativeTime,
  formatTokens,
  truncateText,
} from "../src/shared/format";
import { diffMessages } from "../src/extension/core/projector";
import type { MessageNode } from "../src/shared/protocol";

describe("format（status-surfaces.md §4）", () => {
  it("token：k / M，保留一位小数", () => {
    expect(formatTokens(0)).toBe("0");
    expect(formatTokens(999)).toBe("999");
    expect(formatTokens(1000)).toBe("1k");
    expect(formatTokens(3100)).toBe("3.1k");
    expect(formatTokens(1_000_000)).toBe("1M");
    expect(formatTokens(1_250_000)).toBe("1.3M");
    expect(formatTokens(null)).toBe("—");
    expect(formatTokens(Number.NaN)).toBe("—");
  });

  it("字节：KB / MB / GB，保留一位小数", () => {
    expect(formatBytes(0)).toBe("0KB");
    expect(formatBytes(1536)).toBe("2KB");
    expect(formatBytes(200 * 1024 * 1024)).toBe("200MB");
    expect(formatBytes(1.5 * 1024 ** 3)).toBe("1.5GB");
    expect(formatBytes(null)).toBe("—");
  });

  it("费用：两位小数，极小值显示 <$0.01，缺失显示 —", () => {
    expect(formatCost(0.07)).toBe("$0.07");
    expect(formatCost(0)).toBe("$0.00");
    expect(formatCost(0.001)).toBe("<$0.01");
    expect(formatCost(undefined)).toBe("—");
  });

  it("百分比：缺失显示 — 而不是 0%（压缩后 contextUsage 可能为 null）", () => {
    expect(formatPercent(32.4)).toBe("32%");
    expect(formatPercent(null)).toBe("—");
    expect(formatPercent(undefined)).toBe("—");
  });

  it("耗时：<1s 毫秒，否则一位小数秒", () => {
    expect(formatDuration(840)).toBe("840ms");
    expect(formatDuration(1800)).toBe("1.8s");
    expect(formatDuration(undefined)).toBe("—");
  });

  it("上下文用量：used/window，缺失显示 —", () => {
    expect(formatContextUsage(205_000, 1_000_000)).toBe("205k/1M");
    expect(formatContextUsage(1000, 200_000)).toBe("1k/200k");
    expect(formatContextUsage(null, 1_000_000)).toBe("—/1M");
    expect(formatContextUsage(205_000, 0)).toBe("205k");
    expect(formatContextUsage(null, null)).toBe("—");
  });

  it("相对时间：刚刚 / 分钟 / 小时 / 天 / 日期", () => {
    const now = Date.UTC(2026, 0, 10, 12, 0, 0);
    expect(formatRelativeTime(now - 10_000, "zh-CN", now)).toBe("刚刚");
    expect(formatRelativeTime(now - 5 * 60_000, "zh-CN", now)).toBe("5 分钟前");
    expect(formatRelativeTime(now - 3 * 3_600_000, "en", now)).toBe("3h ago");
    expect(formatRelativeTime(now - 2 * 86_400_000, "zh-CN", now)).toBe("2 天前");
    expect(formatRelativeTime(now - 30 * 86_400_000, "zh-CN", now)).toBe("2025-12-11");
  });

  it("截断保留前 N 个字符并给出标记", () => {
    expect(truncateText("abc", 10)).toEqual({ text: "abc", truncated: false });
    expect(truncateText("abcdef", 3)).toEqual({ text: "abc", truncated: true });
    // 代理对不被劈开（T164）
    expect(truncateText("😀😀", 1)).toEqual({ text: "😀", truncated: true });
    const cut = truncateText("a😀b", 2);
    expect(cut).toEqual({ text: "a😀", truncated: true });
    expect(cut.text.includes("\uFFFD")).toBe(false);
  });
});

describe("diffMessages", () => {
  const user = (id: string, text = "hi"): MessageNode => ({ kind: "user", id, text, ts: 0 });

  it("只发变化的后缀，未变节点保持引用", () => {
    const first = user("a");
    const second = user("b");
    const prev = [first, second];
    const next = [first, { ...second, text: "changed" }];

    const ops = diffMessages(prev, next);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ kind: "upsert", index: 1 });
  });

  it("追加只发新增节点", () => {
    const first = user("a");
    const ops = diffMessages([first], [first, user("b")]);
    expect(ops).toEqual([{ kind: "upsert", index: 1, node: user("b") }]);
  });

  it("长度变短退化为 reset", () => {
    const ops = diffMessages([user("a"), user("b")], [user("a")]);
    expect(ops).toEqual([{ kind: "reset", nodes: [user("a")] }]);
  });

  it("没有变化时返回空补丁", () => {
    const node = user("a");
    expect(diffMessages([node], [node])).toEqual([]);
  });
});
