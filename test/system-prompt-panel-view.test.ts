import { describe, expect, it } from "vitest";
import * as vscodeModule from "vscode";
import { SystemPromptPanel } from "../src/extension/views/system-prompt-panel";
import { buildSystemPromptPanelData } from "../src/extension/core/system-prompt";

const stub = (vscodeModule as unknown as {
  __stub: { panels: Array<{ webview: { html: string }; dispose: () => void }> };
}).__stub;

const sampleData = () =>
  buildSystemPromptPanelData({
    sessionName: "s",
    modelName: "m",
    messageCount: 1,
    hasSession: true,
    messages: [],
  });

describe("SystemPromptPanel 守卫（T185）", () => {
  it("close/dispose 递增 epoch 并清空数据，迟到刷新可据 epoch 丢弃", () => {
    const panel = new SystemPromptPanel({
      onAction: () => undefined,
      getLocale: () => "zh-CN",
      log: () => undefined,
    });
    panel.show(sampleData());
    const epochOpen = panel.epoch;
    expect(panel.data).not.toBeNull();
    panel.close();
    expect(panel.epoch).toBeGreaterThan(epochOpen);
    expect(panel.data).toBeNull();
    expect(stub.panels.length).toBeGreaterThan(0);
    // 重新打开：epoch 再次变化，旧刷新结果不能用于新面板
    panel.show(sampleData());
    expect(panel.epoch).toBeGreaterThan(epochOpen + 1);
    panel.dispose();
    expect(panel.data).toBeNull();
  });
});
