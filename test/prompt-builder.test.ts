import { describe, expect, it } from "vitest";
import { buildPrompt, selectionBlock, type PromptLimits } from "../src/extension/core/prompt-builder";
import { normalizeImageBase64 } from "../src/shared/image";
import type { ComposerPill } from "../src/shared/protocol";
import { filterCommandCandidates, filterFileCandidates } from "../src/extension/core/completions";
import { mergeCommands, parseSlashIntent } from "../src/extension/core/slash";

const LIMITS: PromptLimits = { maxSelectionLines: 3, maxImages: 2, maxImageBytes: 100 };

const selection = (overrides: Partial<ComposerPill & { kind: "selection" }> = {}): ComposerPill => ({
  id: "sel-1",
  kind: "selection",
  path: "src/a.ts",
  startLine: 10,
  endLine: 12,
  language: "ts",
  code: "const a = 1;\nconst b = 2;",
  label: "src/a.ts:10-12",
  ...overrides,
});

const image = (name: string, bytes: number, overrides: Partial<Extract<ComposerPill, { kind: "image" }>> = {}): ComposerPill => ({
  id: `img-${name}`,
  kind: "image",
  mimeType: "image/png",
  // 生成带真实填充的标准 base64（解码字节数恰好为 bytes）
  data: Buffer.alloc(Math.max(1, bytes)).toString("base64"),
  name,
  bytes,
  ...overrides,
});

describe("selectionBlock", () => {
  it("生成带 path / lines 元信息的 fenced block", () => {
    const { block, truncated } = selectionBlock(selection() as Extract<ComposerPill, { kind: "selection" }>, 10);
    expect(truncated).toBe(false);
    expect(block).toBe("```ts path=src/a.ts lines=10-12\nconst a = 1;\nconst b = 2;\n```");
  });

  it("超过行数上限时截断并标注剩余行数", () => {
    const code = ["1", "2", "3", "4", "5"].join("\n");
    const { block, truncated } = selectionBlock(
      selection({ code }) as Extract<ComposerPill, { kind: "selection" }>,
      3,
    );
    expect(truncated).toBe(true);
    expect(block).toContain("1\n2\n3\n… 已截断（剩余 2 行未发送）");
  });

  it("代码里含反引号时加长围栏，避免提前闭合", () => {
    const { block } = selectionBlock(
      selection({ code: "```inner```" }) as Extract<ComposerPill, { kind: "selection" }>,
      10,
    );
    expect(block.startsWith("````ts")).toBe(true);
    expect(block.endsWith("\n````")).toBe(true);
  });
});

describe("buildPrompt", () => {
  it("选区代码块在前，用户文本在后，@ 原样保留", () => {
    const built = buildPrompt("顺便看下 @src/a.test.ts", [selection()], LIMITS);
    expect(built.message.startsWith("```ts path=src/a.ts")).toBe(true);
    expect(built.message.endsWith("顺便看下 @src/a.test.ts")).toBe(true);
    expect(built.images).toHaveLength(0);
    expect(built.warnings).toHaveLength(0);
  });

  it("图片超过体积或数量上限时拒绝并给出原因", () => {
    const tooBig = buildPrompt("看这两张", [image("a.png", 10), image("b.png", 10), image("big.png", 500)], LIMITS);
    expect(tooBig.images).toHaveLength(2);
    expect(tooBig.warnings.map((warning) => warning.reason)).toEqual(["imageTooLarge"]);

    const tooMany = buildPrompt("三张", [image("a.png", 10), image("b.png", 10), image("c.png", 10)], LIMITS);
    expect(tooMany.images).toHaveLength(2);
    expect(tooMany.warnings.map((warning) => warning.reason)).toEqual(["imageTooMany"]);
  });

  it("图片字节按 base64 实际长度校验，不信任声明值；非法 MIME/数据被拒（T150）", () => {
    // 声明 1 字节，实际解码 501 字节：必须拒绝
    const lying = buildPrompt("x", [image("lie.png", 500, { bytes: 1 })], LIMITS);
    expect(lying.images).toHaveLength(0);
    expect(lying.warnings.map((warning) => warning.reason)).toEqual(["imageTooLarge"]);
    // 声明很大但实际很小：按实际放行
    const honestSmall = buildPrompt("x", [image("small.png", 12, { bytes: 999_999 })], LIMITS);
    expect(honestSmall.images).toHaveLength(1);
    expect(honestSmall.warnings).toHaveLength(0);

    const badMime = buildPrompt("x", [image("x.svg", 12, { mimeType: "image/svg+xml" })], LIMITS);
    expect(badMime.images).toHaveLength(0);
    expect(badMime.warnings.map((warning) => warning.reason)).toEqual(["imageInvalid"]);
    const badData = buildPrompt("x", [image("x.png", 12, { data: "not base64!" })], LIMITS);
    expect(badData.images).toHaveLength(0);
    expect(badData.warnings.map((warning) => warning.reason)).toEqual(["imageInvalid"]);
  });

  it("normalizeImageBase64：规范化与边界（T150）", () => {
    expect(normalizeImageBase64("AAAA")).toEqual({ data: "AAAA", bytes: 3 });
    expect(normalizeImageBase64("AAA=")).toEqual({ data: "AAA=", bytes: 2 });
    expect(normalizeImageBase64("AA==")).toEqual({ data: "AA==", bytes: 1 });
    // 无填充自动补齐；含空白先剔除
    expect(normalizeImageBase64("AA")).toEqual({ data: "AA==", bytes: 1 });
    expect(normalizeImageBase64("AAA")).toEqual({ data: "AAA=", bytes: 2 });
    expect(normalizeImageBase64("AA\n==")).toEqual({ data: "AA==", bytes: 1 });
    expect(normalizeImageBase64("abc")).toEqual({ data: "abc=", bytes: 2 });
    // 非法形状
    for (const bad of ["", "AAAAA", "not base64!", "A===", "AA=A", "AAA==", "AAAA="]) {
      expect(normalizeImageBase64(bad), bad).toBeNull();
    }
  });

  it("带填充的合法图片被放行，并写入规范化后的 base64（T150）", () => {
    const padded = { ...image("p.png", 2), data: "AAA=" };
    const built = buildPrompt("看", [padded], LIMITS);
    expect(built.images).toHaveLength(1);
    expect(built.images[0]?.data).toBe("AAA=");
    expect(built.warnings).toHaveLength(0);
    // 无填充输入也会补齐后发送
    const unpadded = { ...image("u.png", 2), data: "AAA" };
    expect(buildPrompt("x", [unpadded], LIMITS).images[0]?.data).toBe("AAA=");
  });

  it("只有选区没有文本时也能发送", () => {
    const built = buildPrompt("", [selection()], LIMITS);
    expect(built.message).toContain("```ts path=src/a.ts");
  });

  it("上下文全被拒且没有文本时 message 为空", () => {
    const built = buildPrompt("", [image("big.png", 500)], LIMITS);
    expect(built.message).toBe("");
    expect(built.warnings).toHaveLength(1);
  });
});

describe("completions", () => {
  const paths = ["src/auth.ts", "src/auth.test.ts", "docs/install.md", "package.json", "nested/src/deep/auth-util.ts"];

  it("文件名前缀优先，其次路径包含", () => {
    const items = filterFileCandidates(paths, "auth");
    expect(items[0]?.label).toBe("src/auth.ts");
    expect(items.some((item) => item.label === "nested/src/deep/auth-util.ts")).toBe(true);
    // 只在路径中段出现的不应排在 basename 命中之前
    expect(items.map((item) => item.label).indexOf("src/auth.test.ts")).toBeLessThan(
      items.map((item) => item.label).indexOf("nested/src/deep/auth-util.ts"),
    );
  });

  it("空查询返回前 N 个，且不超过 limit", () => {
    expect(filterFileCandidates(paths, "", 2)).toHaveLength(2);
  });

  it("含空格的路径排到末尾并提示手动处理", () => {
    const items = filterFileCandidates(
      ["dir/with space.ts", "src/plain.ts", "another dir/x.ts"],
      "",
      10,
      "zh-CN",
    );
    expect(items.slice(0, 1).map((item) => item.label)).toEqual(["src/plain.ts"]);
    expect(items.slice(1).every((item) => item.label.includes(" "))).toBe(true);
    expect(items[1]?.detail).toContain("含空格");
  });

  it("命令候选插入文本自带斜杠与空格", () => {
    const items = filterCommandCandidates(
      [
        { name: "compact", description: "压缩", source: "local" },
        { name: "fix-tests", description: "修测试", source: "prompt" },
      ],
      "com",
    );
    expect(items).toEqual([{ label: "/compact", detail: "压缩", insertText: "/compact " }]);
  });
});

describe("slash", () => {
  it("本地命令识别", () => {
    expect(parseSlashIntent("/new")).toEqual({ kind: "local", action: "new" });
    expect(parseSlashIntent("/stop")).toEqual({ kind: "local", action: "stop" });
    expect(parseSlashIntent("/compact 聚焦测试")).toEqual({ kind: "compact", instructions: "聚焦测试" });
    // `/pi-goal` 必须由宿主处理：pi 侧只有兜底通知的 handler（shim）。
    expect(parseSlashIntent("/pi-goal 让测试全绿")).toEqual({ kind: "goal", rest: "让测试全绿" });
    expect(parseSlashIntent("/pi-agent 找出登录入口")).toEqual({ kind: "agent", rest: "找出登录入口" });
  });

  it("其它命令与普通文本透传", () => {
    expect(parseSlashIntent("/fix-tests")).toEqual({ kind: "passthrough" });
    expect(parseSlashIntent("请 /new 一下")).toEqual({ kind: "passthrough" });
    expect(parseSlashIntent("hello")).toEqual({ kind: "passthrough" });
  });

  it("同名命令以 pi 的为准，本地命令只补充缺失项", () => {
    const merged = mergeCommands([
      { name: "new", description: "pi 的 new", source: "extension" },
      { name: "fix", description: "x", source: "prompt" },
    ]);
    expect(merged.find((command) => command.name === "new")?.description).toBe("pi 的 new");
    expect(merged.some((command) => command.name === "stop")).toBe(true);
    expect(merged.some((command) => command.name === "compact")).toBe(true);
    expect(merged.some((command) => command.name === "pi-goal")).toBe(true);
  });
});
