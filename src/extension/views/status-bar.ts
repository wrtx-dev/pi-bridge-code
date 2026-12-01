/**
 * 状态栏指示器（architecture.md §8、status-surfaces.md #5）。
 * 只显示四种稳定状态：未安装 / 就绪 / 运行中 / 等待用户 / 错误。
 */
import * as vscode from "vscode";
import { t } from "../../shared/i18n";
import type { ChatState } from "../../shared/protocol";

export class StatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;

  constructor() {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    this.item.name = "Pi Bridge";
    this.item.command = "piBridge.openChat";
    this.item.show();
  }

  /** 按 VM 状态刷新文字、图标与 tooltip。 */
  update(state: ChatState): void {
    const locale = state.locale;
    const label = this.label(state);

    switch (state.connection) {
      case "missing":
        // 没打开文件夹和没装 pi 是两件事，状态栏不能都说成"未找到 pi"。
        this.item.text =
          state.guide?.reason === "no-workspace"
            ? `$(folder) Pi Bridge: ${t(locale, "state.noWorkspace")}`
            : `$(warning) Pi Bridge: ${t(locale, "state.missing")}`;
        break;
      case "crashed":
        this.item.text = `$(error) Pi Bridge: ${t(locale, "state.crashed")}`;
        break;
      case "starting":
        this.item.text = `$(sync~spin) Pi Bridge: ${t(locale, "app.connecting")}`;
        break;
      case "ready":
        if (state.run === "running") this.item.text = `$(sync~spin) Pi Bridge: ${t(locale, "state.running")}`;
        else if (state.run === "waiting-user") this.item.text = `$(bell) Pi Bridge: ${t(locale, "state.waiting")}`;
        else this.item.text = `$(hubot) Pi Bridge: ${t(locale, "state.ready")}`;
        break;
      default:
        this.item.text = "$(hubot) Pi Bridge";
    }

    const warnOnly = state.connection === "crashed" || (state.connection === "missing" && state.guide?.reason !== "no-workspace");
    this.item.backgroundColor = warnOnly ? new vscode.ThemeColor("statusBarItem.warningBackground") : undefined;

    const lines = [label];
    if (state.model) lines.push(`${state.model.provider}/${state.model.id}`);
    if (state.thinking.current) lines.push(`${t(locale, "status.thinking")}: ${state.thinking.current}`);
    if (state.dialogs.length > 0) lines.push(t(locale, "status.dialogs", { count: state.dialogs.length }));
    if (state.process.pid) lines.push(`pid: ${state.process.pid}`);
    lines.push(t(locale, "status.open"));
    this.item.tooltip = lines.join("\n");
  }

  /** 状态栏用的短标签（与头部状态点一致，避免两套措辞）。 */
  private label(state: ChatState): string {
    switch (state.run) {
      case "running":
        return t(state.locale, "state.running");
      case "waiting-user":
        return t(state.locale, "state.waiting");
      case "aborted":
        return t(state.locale, "state.aborted");
      default:
        return t(state.locale, "state.ready");
    }
  }

  dispose(): void {
    this.item.dispose();
  }
}
