/**
 * 设置面板（编辑器区 WebviewPanel）。
 *
 * 面板只展示与转发；写入由宿主校验后调用 `workspace.getConfiguration().update`。
 */
import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { t } from "../../shared/i18n";
import type { Locale } from "../../shared/protocol";
import { renderSettingsPanelHtml } from "./settings-panel-html";
import type { SettingsGroup, SettingField } from "./settings-schema";

export type SettingsSetKind = SettingField["kind"];

export interface SettingsPanelDeps {
  onSet: (key: string, kind: SettingsSetKind, value: string | number | boolean | string[]) => void;
  onOpen: (target: "pi-settings" | "vscode-settings") => void;
  getLocale: () => Locale;
  log: (line: string) => void;
}

export class SettingsPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | null = null;

  constructor(private readonly deps: SettingsPanelDeps) {}

  get visible(): boolean {
    return this.panel !== null;
  }

  /** 打开或复用面板并渲染当前配置。 */
  show(groups: readonly SettingsGroup[]): void {
    if (this.panel) {
      this.panel.webview.html = this.render(groups, this.panel.webview.cspSource);
      this.panel.reveal();
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      "piBridge.settings",
      `Pi Bridge · ${t(this.deps.getLocale(), "settings.title")}`,
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true },
    );
    this.panel = panel;
    panel.webview.html = this.render(groups, panel.webview.cspSource);

    panel.webview.onDidReceiveMessage(
      (message: unknown) => {
        const payload = message as {
          type?: unknown;
          key?: unknown;
          kind?: unknown;
          value?: unknown;
        };
        if (payload.type === "set" && typeof payload.key === "string") {
          const kind = payload.kind;
          if (kind !== "boolean" && kind !== "number" && kind !== "string" && kind !== "enum" && kind !== "stringArray") {
            return;
          }
          const value = payload.value;
          if (
            typeof value === "string" ||
            typeof value === "number" ||
            typeof value === "boolean" ||
            (Array.isArray(value) && value.every((item) => typeof item === "string"))
          ) {
            this.deps.onSet(payload.key, kind, value);
          }
          return;
        }
        if (payload.type === "open-pi-settings") this.deps.onOpen("pi-settings");
        if (payload.type === "open-vscode-settings") this.deps.onOpen("vscode-settings");
      },
      undefined,
    );

    panel.onDidDispose(
      () => {
        this.panel = null;
        this.deps.log("[settings-panel] closed");
      },
      undefined,
    );
  }

  /** 只同步控件值（外部快捷条改配置）；不替换 HTML，保留焦点与草稿。 */
  syncValues(groups: readonly SettingsGroup[], keys?: readonly string[]): void {
    if (!this.panel) return;
    const allowed = keys ? new Set(keys) : null;
    const values: Record<string, unknown> = {};
    for (const group of groups) {
      for (const field of group.fields) {
        if (!field.readOnly && (!allowed || allowed.has(field.key))) values[field.key] = field.value;
      }
    }
    // 面板在 await 期间可能已关闭：postMessage 的拒绝要吞掉，不能成 unhandledRejection（T235）。
    void this.panel.webview.postMessage({ type: "sync", values }).then(undefined, () => undefined);
  }

  /** 面板已打开时刷新内容（语言变化等需要重绘标签的场景）；未打开不主动创建。 */
  refresh(groups: readonly SettingsGroup[]): void {
    if (!this.panel) return;
    this.panel.webview.html = this.render(groups, this.panel.webview.cspSource);
  }

  close(): void {
    const panel = this.panel;
    this.panel = null;
    panel?.dispose();
  }

  dispose(): void {
    this.close();
  }

  private render(groups: readonly SettingsGroup[], cspSource: string): string {
    return renderSettingsPanelHtml({
      nonce: randomBytes(16).toString("base64"),
      cspSource,
      locale: this.deps.getLocale(),
      groups,
    });
  }
}
