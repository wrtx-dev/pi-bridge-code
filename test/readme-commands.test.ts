/**
 * 文档同步守卫：README 的命令表必须覆盖 `package.json` 里声明的每条命令。
 *
 * 人类读的是 README，命令面板读的是 package.json；两边漂移的结果是
 * "新命令没人知道"。这里用 nls 里的英文标题做匹配，允许把几条只读命令合并成一行。
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** 读取仓库根目录的 JSON。 */
function readJson(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url), "utf8"));
}

const pkg = readJson("package.json") as { contributes: { commands: Array<{ command: string }> } };
const nls = readJson("package.nls.json") as Record<string, string>;
const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const readmeZh = readFileSync(new URL("../README.zh-CN.md", import.meta.url), "utf8");

describe("README 命令表", () => {
  it("每条命令的英文标题都出现在 README.md", () => {
    for (const { command } of pkg.contributes.commands) {
      const key = `command.${command.split(".", 2)[1]}.title`;
      const title = nls[key];
      expect(title, `${key} 缺少 nls 标题`).toBeTruthy();
      expect(readme, `README.md 未提到命令 ${command}（${title}）`).toContain(title as string);
    }
  });

  it("中文版命令表条目数与英文版一致", () => {
    const rowsEn = readme.match(/^\| Pi Bridge: .*\|$/gm) ?? [];
    const rowsZh = readmeZh.match(/^\| Pi Bridge: .*\|$/gm) ?? [];
    expect(rowsZh.length).toBe(rowsEn.length);
  });
});
