import { describe, expect, it } from "vitest";
import * as vscodeModule from "vscode";
import { panelMessageMatches, scriptJson } from "../src/extension/views/panel-message";
import { renderDiffPanelHtml } from "../src/extension/views/diff-panel-html";
import { DiffPanel } from "../src/extension/views/diff-panel";
import { EditorDialogPanel } from "../src/extension/views/editor-dialog-panel";

const stub = (vscodeModule as unknown as { __stub: { panels: Array<{ __receive: (message: unknown) => void }> } }).__stub;

describe("panelMessageMatches", () => {
  it("只有携带当前请求 id 的消息才归属当前请求", () => {
    expect(panelMessageMatches("tc-1", { dialogId: "tc-1" })).toBe(true);
    // 面板复用换页：旧页面迟到的决定必须被丢弃（T138）
    expect(panelMessageMatches("tc-2", { dialogId: "tc-1" })).toBe(false);
    expect(panelMessageMatches("tc-1", {})).toBe(false);
    expect(panelMessageMatches(null, { dialogId: "tc-1" })).toBe(false);
    expect(panelMessageMatches("", { dialogId: "" })).toBe(false);
  });

  it("scriptJson 转义 </script> 与行分隔符", () => {
    const literal = scriptJson("</script>\u2028x");
    expect(literal).not.toContain("</script>");
    expect(literal).toContain("\\u003c/script>");
    expect(literal).not.toContain("\u2028");
  });

  it("diff 面板 HTML 把请求 id 随消息回传", () => {
    const html = renderDiffPanelHtml({
      nonce: "n",
      cspSource: "csp",
      locale: "zh-CN",
      toolName: "edit",
      command: null,
      files: [],
      dialogId: "tc-123",
    });
    expect(html).toContain('const dialogId = "tc-123"');
    expect(html).toContain("postMessage({ type: \"decision\", dialogId");
  });
});

describe("面板实例的消息归属", () => {
  const files = [{ path: "src/a.ts", hunks: [] }];
  const request = (id: string, readOnly = false) => ({
    id,
    title: "提案",
    toolName: "edit",
    command: null,
    files,
    readOnly,
  });

  it("diff 面板：旧页面迟到的决定与 close 被丢弃（T138）", () => {
    const decisions: Array<{ id: string; response: unknown }> = [];
    const panel = new DiffPanel({
      onDecision: (id, response) => decisions.push({ id, response }),
      getLocale: () => "zh-CN",
      log: () => undefined,
    });
    panel.show(request("tc-1"));
    const view = stub.panels[stub.panels.length - 1]!;
    // 换页到另一条提案
    panel.show(request("tc-2"));
    view.__receive({ type: "decision", dialogId: "tc-1", decision: "apply" });
    view.__receive({ type: "close", dialogId: "tc-1" });
    view.__receive({ type: "close" });
    view.__receive(null);
    expect(decisions).toEqual([]);
    // 当前请求的决定才生效
    view.__receive({ type: "decision", dialogId: "tc-2", decision: "apply" });
    expect(decisions).toEqual([{ id: "tc-2", response: { value: "Apply" } }]);
    panel.dispose();
  });

  it("diff 面板：只读快照忽略迟到决定", () => {
    const decisions: Array<{ id: string; response: unknown }> = [];
    const panel = new DiffPanel({
      onDecision: (id, response) => decisions.push({ id, response }),
      getLocale: () => "zh-CN",
      log: () => undefined,
    });
    panel.show(request("tc-1", true));
    const view = stub.panels[stub.panels.length - 1]!;
    view.__receive({ type: "decision", dialogId: "tc-1", decision: "apply" });
    expect(decisions).toEqual([]);
    panel.dispose();
  });

  it("editor 面板：id 不匹配或面板已关的 submit/cancel 被丢弃", () => {
    const responses: string[] = [];
    const cancels: string[] = [];
    const panel = new EditorDialogPanel({
      onRespond: (id, value) => responses.push(`${id}:${value}`),
      onCancel: (id) => cancels.push(id),
      getLocale: () => "zh-CN",
      log: () => undefined,
    });
    panel.open({ id: "ed-1", method: "editor", title: "编辑", prefill: "" });
    const view = stub.panels[stub.panels.length - 1]!;
    view.__receive({ type: "submit", dialogId: "ed-0", value: "x" });
    view.__receive({ type: "cancel", dialogId: "ed-0" });
    view.__receive(123);
    expect(responses).toEqual([]);
    expect(cancels).toEqual([]);
    view.__receive({ type: "submit", dialogId: "ed-1", value: "done" });
    expect(responses).toEqual(["ed-1:done"]);
    // 面板已关（current=null）后，迟到消息不能再落到请求上
    view.__receive({ type: "cancel", dialogId: "ed-1" });
    expect(cancels).toEqual([]);
    panel.dispose();
  });
});
