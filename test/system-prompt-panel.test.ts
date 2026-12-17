/**
 * 系统提示词面板 HTML（D31）：只读、分段导航、动作按钮与降级文案。
 *
 * 这里最容易漂移的是“面板说了什么”和“读不到时说什么”，所以按文案与结构断言。
 */
import { describe, expect, it } from "vitest";
import { renderSystemPromptPanelHtml } from "../src/extension/views/system-prompt-panel-html";
import { buildSystemPromptPanelData, type SystemPromptPanelData } from "../src/extension/core/system-prompt";

const base = {
  nonce: "n0nce",
  cspSource: "vscode-webview://test",
  locale: "zh-CN" as const,
};

/** 用真实的组装函数造面板数据（不手搓，避免绕过降级分支）。 */
function data(
  messages: Array<Record<string, unknown>> = [],
  overrides: Partial<Parameters<typeof buildSystemPromptPanelData>[0]> = {},
): SystemPromptPanelData {
  return buildSystemPromptPanelData({
    sessionName: "登录测试修复",
    modelName: "claude-sonnet-4.5",
    messageCount: 7,
    hasSession: true,
    messages,
    ...overrides,
  });
}

describe("renderSystemPromptPanelHtml", () => {
  it("分段名命中原型链（constructor/toString/__proto__）不崩，原样显示（T159）", () => {
    // 用 JSON.parse 造出自有的 __proto__ 键（字面量 `__proto__: x` 只会设原型）
    const sections = JSON.parse(
      '{"constructor":"a","toString":"b","__proto__":"d","custom_section":"c"}',
    ) as Record<string, string>;
    const weird = data([{ role: "system", sections }]);
    const html = renderSystemPromptPanelHtml({ ...base, data: weird });
    // 导航标签（sectionLabel 的输出）必须是原名，而不是被原型链函数/错值替换
    for (const name of ["constructor", "toString", "__proto__", "custom_section"]) {
      expect(html, name).toContain(`class="navItem">${name}</a>`);
    }
    expect(html).toContain("Content-Security-Policy");
  });

  it("渲染元信息、分段导航、正文与三个动作", () => {
    const withPrompt = data([{ role: "system", sections: { preamble: "You are pi.", tools: "- read", cwd: "/work" } }]);
    const html = renderSystemPromptPanelHtml({ ...base, data: withPrompt });
    expect(html).toContain("Content-Security-Policy");
    expect(html).toContain('nonce="n0nce"');
    expect(html).toContain("系统提示词");
    expect(html).toContain("登录测试修复");
    expect(html).toContain("7 条消息");
    expect(html).toContain("只读 · 来自当前会话上下文");
    // 分段名走 i18n（zh-CN），slug 原样保留便于对照 pi 的段名
    expect(html).toContain("角色");
    expect(html).toContain("工具");
    expect(html).toContain("工作目录");
    expect(html).toContain("cwd");
    for (const action of ["copy", "copy-json", "refresh"]) {
      expect(html).toContain(`data-action="${action}"`);
    }
    expect(html).toContain("You are pi.");
  });

  it("补丁过的提示词标出 replay 条数（不是假装只有一条）", () => {
    const withPrompt = data([
      { role: "system", sections: { preamble: "PRE" } },
      { role: "system", sections: { rules: "RULES" } },
    ]);
    const html = renderSystemPromptPanelHtml({ ...base, data: withPrompt });
    expect(html).toContain("由 2 条 system 消息 replay 得到");
    expect(html).toContain("RULES");
  });

  it("转义正文里的 HTML（提示词里有用户项目内容）", () => {
    const withPrompt = data([{ role: "system", content: "<script>alert(1)</script>" }]);
    const html = renderSystemPromptPanelHtml({ ...base, data: withPrompt });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("读不到时给可操作文案，且不渲染复制按钮", () => {
    const html = renderSystemPromptPanelHtml({ ...base, data: data([]) });
    expect(html).toContain("先发一条消息");
    expect(html).not.toContain('data-action="copy"');
    expect(html).toContain('data-action="refresh"');
  });

  it("没有会话 / 没有消息 / 拉取失败三种降级说的是不同的事", () => {
    const noSession = renderSystemPromptPanelHtml({ ...base, data: data([], { hasSession: false }) });
    expect(noSession).toContain("当前没有会话");
    const noMessages = renderSystemPromptPanelHtml({ ...base, data: data([]) });
    expect(noMessages).toContain("还没有上下文");
    const failed = renderSystemPromptPanelHtml({ ...base, data: data([], { error: "EACCES" }) });
    expect(failed).toContain("读取系统提示词失败");
    expect(failed).toContain("EACCES");
  });

  it("工具列表来自 replay，segment 折叠时给出折叠说明", () => {
    const withPrompt = data([
      { role: "system", sections: { preamble: "P" } },
      { role: "system", toolsAdded: [{ name: "grep" }] },
    ]);
    const html = renderSystemPromptPanelHtml({ ...base, data: withPrompt });
    expect(html).toContain("此时的工具：grep");
    expect(html).not.toContain("展示已折叠");
  });

  it("折叠只影响展示：面板标注、复制仍是完整文本", () => {
    const huge = "x".repeat(60_000);
    const withPrompt = data([{ role: "system", sections: { preamble: "P", project_context: huge } }]);
    const html = renderSystemPromptPanelHtml({ ...base, data: withPrompt });
    expect(html).toContain("长分段在展示时折叠");
    expect(html).toContain("共 60000 字符");
    // 展示里不含完整 6 万字符（被折叠），但数据本身仍是完整文本。
    expect(html.length).toBeLessThan(huge.length);
    expect(withPrompt.read.record?.text.length).toBe(huge.length + "P\n\n".length);
  });

  it("content 与 sections 同时存在时两段都展示（顺序与 pi 一致：content 在前）", () => {
    const withPrompt = data([{ role: "system", content: "BASE", sections: { rules: "RULES" } }]);
    const html = renderSystemPromptPanelHtml({ ...base, data: withPrompt });
    expect(withPrompt.sections.map((section) => section.name)).toEqual(["content", "rules"]);
    expect(html.indexOf("BASE")).toBeGreaterThan(-1);
    expect(html.indexOf("BASE")).toBeLessThan(html.indexOf("RULES"));
    // 合成段的标签也走 i18n（不能显示成 slug 或裸英文）。
    expect(html).toContain("指令正文");
  });
});
