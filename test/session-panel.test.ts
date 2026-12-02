import { describe, expect, it } from "vitest";
import { renderSessionPanelHtml } from "../src/extension/views/session-panel-html";

const base = {
  name: "<b>会话</b>",
  file: "/tmp/a.jsonl",
  id: "s1",
  connection: "ready" as const,
  model: "p/m",
  thinking: "high",
  messages: 3,
  pending: 0,
  stats: {
    tokens: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, total: 15 },
    cost: 0.01,
    context: { tokens: 15, contextWindow: 1000, percent: 1.5 },
    toolCalls: 2,
  },
  process: { pid: 1, restarts: 0, executable: "pi", rssBytes: null },
  remote: null,
};

describe("session panel html", () => {
  it("转义 HTML 并展示统计", () => {
    const html = renderSessionPanelHtml(base, "vscode-webview:", "zh-CN");
    expect(html).toContain("&lt;b&gt;会话&lt;/b&gt;");
    expect(html).not.toContain("<b>会话</b>");
    expect(html).toContain("15/1000");
    expect(html).toContain("$0.01");
    expect(html).toContain("本地");
    // 内联 <style> 必须被 CSP 允许，否则面板无样式。
    expect(html).toContain("style-src vscode-webview: 'unsafe-inline'");
  });

  it("缺 stats 时用占位符，不显示 0", () => {
    const html = renderSessionPanelHtml({ ...base, stats: null }, "vscode-webview:", "en");
    expect(html).toContain("—");
    expect(html).not.toContain("$0.00");
  });
});
