/**
 * 完成通知策略：never / unfocused / always；目标进行中不发通用完成通知（T201）。
 */
import { describe, expect, it } from "vitest";
import { shouldNotify, shouldNotifyComplete } from "../src/extension/core/notify";

describe("shouldNotify", () => {
  it("never 不发，always 总发，unfocused 仅在失焦时发", () => {
    expect(shouldNotify("never", false)).toBe(false);
    expect(shouldNotify("always", true)).toBe(true);
    expect(shouldNotify("always", false)).toBe(true);
    expect(shouldNotify("unfocused", true)).toBe(false);
    expect(shouldNotify("unfocused", false)).toBe(true);
  });
});

describe("shouldNotifyComplete", () => {
  it("目标 active 时抑制通用完成通知（避免每轮弹一次）", () => {
    expect(shouldNotifyComplete("always", false, true)).toBe(false);
    expect(shouldNotifyComplete("unfocused", false, true)).toBe(false);
  });

  it("没有 active 目标时按策略决定", () => {
    expect(shouldNotifyComplete("always", true, false)).toBe(true);
    expect(shouldNotifyComplete("never", false, false)).toBe(false);
    expect(shouldNotifyComplete("unfocused", false, false)).toBe(true);
    expect(shouldNotifyComplete("unfocused", true, false)).toBe(false);
  });
});
