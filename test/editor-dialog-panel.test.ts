import { describe, expect, it } from "vitest";
import * as vscodeModule from "vscode";
import { EditorDialogPanel } from "../src/extension/views/editor-dialog-panel";

const stub = (vscodeModule as unknown as { __stub: { panels: Array<{ webview: { html: string; __receive?: (message: unknown) => void }; __receive: (message: unknown) => void; dispose: () => void }> } }).__stub;

describe("EditorDialogPanel 草稿保留（T160）", () => {
  it("同一请求重开不重写 html；关闭后重开用最新草稿", () => {
    const responses: string[] = [];
    const panel = new EditorDialogPanel({
      onRespond: (_id, value) => responses.push(value),
      onCancel: () => undefined,
      getLocale: () => "zh-CN",
      log: () => undefined,
    });
    const request = { id: "ed-1", method: "editor" as const, title: "编辑", prefill: "初始" };
    panel.open(request);
    const view = stub.panels[stub.panels.length - 1]!;
    expect(view.webview.html).toContain("初始");

    // 写入草稿并标记 html，再 open 同一请求：不能重写 html 弄丢正在编辑的内容
    view.__receive({ type: "draft", dialogId: "ed-1", value: "我改过了" });
    view.webview.html = "marker";
    panel.open(request);
    expect(view.webview.html).toBe("marker");

    // 模拟用户点 X 关闭面板（onDidDispose），再重开：应使用最新草稿
    view.dispose();
    panel.open(request);
    const reopened = stub.panels[stub.panels.length - 1]!;
    expect(reopened.webview.html).toContain("我改过了");
    expect(reopened.webview.html).not.toContain("初始");
    // 提交仍生效
    reopened.__receive({ type: "submit", dialogId: "ed-1", value: "最终" });
    expect(responses).toEqual(["最终"]);
    panel.dispose();
  });

  it("不同 id 的草稿消息被丢弃", () => {
    const panel = new EditorDialogPanel({
      onRespond: () => undefined,
      onCancel: () => undefined,
      getLocale: () => "zh-CN",
      log: () => undefined,
    });
    panel.open({ id: "ed-2", method: "editor", title: "编辑", prefill: "旧" });
    const view = stub.panels[stub.panels.length - 1]!;
    view.__receive({ type: "draft", dialogId: "other", value: "外来" });
    panel.open({ id: "ed-2", method: "editor", title: "编辑", prefill: "旧" });
    view.dispose();
    panel.open({ id: "ed-2", method: "editor", title: "编辑", prefill: "旧" });
    const reopened = stub.panels[stub.panels.length - 1]!;
    expect(reopened.webview.html).toContain("旧");
    expect(reopened.webview.html).not.toContain("外来");
    panel.dispose();
  });
});
