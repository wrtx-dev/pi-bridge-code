/**
 * i18n 回归守卫（review 建议）：中英文 key 与占位符集合必须一致。
 *
 * 新增文案漏翻一列、或某列少一个 `{count}`，都在这里变红。
 */
import { describe, expect, it } from "vitest";
import { MESSAGES } from "../src/shared/i18n";

/** 提取 `{name}` 占位符。 */
function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? "").sort();
}

describe("i18n 文案完整性", () => {
  it("每个 key 都有 en / zh-CN 两列且非空", () => {
    for (const [key, entry] of Object.entries(MESSAGES)) {
      expect(entry.en.trim().length, `${key} 缺 en`).toBeGreaterThan(0);
      expect(entry["zh-CN"].trim().length, `${key} 缺 zh-CN`).toBeGreaterThan(0);
    }
  });

  it("两种语言的占位符集合一致", () => {
    for (const [key, entry] of Object.entries(MESSAGES)) {
      expect(placeholders(entry.en), `${key} 占位符不一致`).toEqual(placeholders(entry["zh-CN"]));
    }
  });
});
