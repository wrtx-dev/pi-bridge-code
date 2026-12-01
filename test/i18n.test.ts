/**
 * 文案表守卫：中英两列的占位符与空值必须对齐。
 *
 * 单列文案表（`shared/i18n.ts`）的代价是"新增一条只写一边也不会报错"，
 * 这里把它变成 CI 红灯：占位符缺失会让 `t()` 原样吐出 `{count}`，空串会让按钮变成空白。
 */
import { describe, expect, it } from "vitest";
import { MESSAGES, resolveLocale, t } from "../src/shared/i18n";

/** 提取模板里的占位符名集合（排序后拼接，便于比较）。 */
function placeholders(text: string): string {
  return [...text.matchAll(/\{(\w+)\}/g)]
    .map((match) => match[1])
    .sort()
    .join(",");
}

describe("i18n 文案表", () => {
  it("中英占位符集合一致", () => {
    const mismatched = Object.entries(MESSAGES)
      .filter(([, value]) => placeholders(value.en) !== placeholders(value["zh-CN"]))
      .map(([key]) => key);
    expect(mismatched).toEqual([]);
  });

  it("每条文案两种语言都非空", () => {
    const empty = Object.entries(MESSAGES)
      .filter(([, value]) => value.en.trim().length === 0 || value["zh-CN"].trim().length === 0)
      .map(([key]) => key);
    expect(empty).toEqual([]);
  });

  it("缺失 key 回退成 key 本身而不是抛错", () => {
    expect(t("zh-CN", "no.such.key" as never)).toBe("no.such.key");
  });

  it("未提供的占位符原样保留，提供的被替换", () => {
    expect(t("zh-CN", "time.minutesAgo", { count: 3 })).toBe("3 分钟前");
    expect(t("zh-CN", "time.minutesAgo")).toContain("{count}");
  });

  it("auto 模式按 VS Code 语言标签解析", () => {
    expect(resolveLocale("zh-cn", "auto")).toBe("zh-CN");
    expect(resolveLocale("zh-Hans", "auto")).toBe("zh-CN");
    expect(resolveLocale("en-US", "auto")).toBe("en");
    expect(resolveLocale("ja", "auto")).toBe("en");
    expect(resolveLocale("en-US", "zh-CN")).toBe("zh-CN");
  });
});
