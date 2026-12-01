/**
 * 贡献点 i18n 回归守卫：`package.json` 里的 `%key%` 必须在两份 nls 文件里都齐全。
 *
 * 为什么单独成篇：VS Code 只把 `%key%` 替换成**当前界面语言**的文案，缺 key 时会把
 * `%key%` 原样显示在命令面板/设置页；两份文件 key 集合不一致则会出现"切语言就丢文案"。
 * 这两类问题都不会让编译或激活失败，只能靠断言兜住。
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** 读取并解析仓库根目录下的 JSON 文件（本文件位于 `test/`）。 */
function readJson(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url), "utf8"));
}

/** 递归收集所有 `%key%` 占位符（贡献点里的标题/描述/枚举描述都在嵌套对象里）。 */
function collectPlaceholders(node: unknown, out = new Set<string>()): Set<string> {
  if (typeof node === "string") {
    for (const match of node.matchAll(/%([A-Za-z0-9_.-]+)%/g)) {
      if (match[1]) out.add(match[1]);
    }
    return out;
  }
  if (Array.isArray(node)) {
    for (const item of node) collectPlaceholders(item, out);
    return out;
  }
  if (node && typeof node === "object") {
    for (const value of Object.values(node as Record<string, unknown>)) collectPlaceholders(value, out);
  }
  return out;
}

/** 两份 nls 文案表（en 为默认 `package.nls.json`，zh-CN 为 `package.nls.zh-cn.json`）。 */
const en = readJson("package.nls.json") as Record<string, string>;
const zh = readJson("package.nls.zh-cn.json") as Record<string, string>;
/** `package.json` 贡献点里引用到的全部 key。 */
const used = collectPlaceholders((readJson("package.json") as { contributes: unknown }).contributes);

describe("贡献点 i18n（package.nls.*.json）", () => {
  it("package.json 至少要替换一处文案，避免守卫空转", () => {
    expect(used.size).toBeGreaterThan(50);
    // 命令标题与配置描述各抽查一条：硬编码中文会在这里变红。
    const commands = (readJson("package.json") as { contributes: { commands: { title: string }[] } }).contributes
      .commands;
    expect(commands.every((command) => /^%[^%]+%$/.test(command.title))).toBe(true);
  });

  it("每个被引用的 key 在 en / zh-CN 两份文件里都存在且非空", () => {
    for (const key of used) {
      expect(en[key]?.trim().length, `package.nls.json 缺 ${key}`).toBeGreaterThan(0);
      expect(zh[key]?.trim().length, `package.nls.zh-cn.json 缺 ${key}`).toBeGreaterThan(0);
    }
  });

  it("两份文件的 key 集合完全一致（含没有引用的遗留 key）", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
  });

  it("没有指向不存在 key 的占位符，也没有没人用的 key", () => {
    for (const key of used) {
      expect(key in en, `${key} 未在两份 nls 中定义`).toBe(true);
    }
    const unused = Object.keys(en).filter((key) => !used.has(key));
    expect(unused, `未被 package.json 引用的 nls key：${unused.join(", ")}`).toEqual([]);
  });
});
