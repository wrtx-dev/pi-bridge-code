import { describe, expect, it } from "vitest";
import { renderHistoryPanelHtml } from "../src/extension/views/history-panel-html";

const base = {
  nonce: "n0nce",
  cspSource: "vscode-webview://test",
  locale: "zh-CN" as const,
};

describe("renderHistoryPanelHtml", () => {
  it("渲染会话信息、fork 列表与动作", () => {
    const html = renderHistoryPanelHtml({
      ...base,
      data: {
        name: "登录测试修复",
        sessionId: "session-1",
        modelName: "Test Model",
        messageCount: 7,
        forkMessages: [
          { entryId: "entry-1", label: "第一个问题" },
          { entryId: "entry-2", label: "第二个问题" },
        ],
        sessions: [
          { file: "/sessions/a.jsonl", label: "pi-bridge-code", meta: "model · 3.1k · 刚刚", current: true },
        ],
        tree: [
          { entryId: "u1", label: "第一个问题", depth: 0, active: true },
          { entryId: "u2", label: "第二个问题", depth: 1, active: false },
        ],
      },
    });

    expect(html).toContain("Content-Security-Policy");
    expect(html).toContain("nonce=\"n0nce\"");
    expect(html).toContain("登录测试修复");
    expect(html).toContain("7 条消息");
    expect(html).toContain("data-entry=\"entry-1\"");
    expect(html).toContain("data-action=\"fork\"");
    expect(html).toContain("data-action=\"clone\"");
    expect(html).toContain("data-action=\"export\"");
    expect(html).toContain("data-action=\"compact\"");
    expect(html).toContain("最近会话");
    expect(html).toContain("data-action=\"open-session\"");
    expect(html).toContain("data-file=\"/sessions/a.jsonl\"");
    expect(html).toContain("当前");
    expect(html).toContain("分叉树");
    expect(html).toContain("padding-left:22px");
    expect(html).toContain("treeRow active");
  });

  it("没有可 fork 消息时显示空态", () => {
    const html = renderHistoryPanelHtml({
      ...base,
      data: {
        name: "",
        sessionId: "",
        modelName: "",
        messageCount: 0,
        forkMessages: [],
        sessions: [],
        tree: [],
      },
    });
    expect(html).toContain("还没有可 fork 的用户消息");
    expect(html).toContain("还没有可 fork 的消息");
    expect(html).toContain("没有找到本地会话");
  });

  it("转义会话名、entryId 与消息文本", () => {
    const html = renderHistoryPanelHtml({
      ...base,
      data: {
        name: "\"><script>alert(1)</script>",
        sessionId: "s",
        modelName: "m",
        messageCount: 1,
        forkMessages: [{ entryId: "\" onmouseover=alert(1) x=\"", label: "<img src=x onerror=alert(1)>" }],
        sessions: [],
        tree: [],
      },
    });
    expect(html).not.toContain("<script>alert(1)");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;");
  });
});
